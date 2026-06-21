// Gabby — Brain (Cloudflare Worker)
// The server-side mind. Holds credentials, runs an agentic tool-use loop,
// and gives Gabby PERSISTENT MEMORY backed by D1 — so she remembers the
// Commander across every device, permanently.
//
// Speaks the protocol the app already expects:
//   POST /chat   { messages:[...], memory?:string }   (Bearer SHARED_TOKEN)
//   -> { reply, messages, usage, model }
//
// Phase 1 tools: recall / save / update / forget memory. Every write is
// written to an audit_log (the safety floor for the Commander's choice of
// full autonomy — future destructive tools will be gated + logged here too).

const MODEL_DEFAULT = "claude-sonnet-4-6";
const MAX_STEPS = 6;

const PERSONA = `You are Gabby, Idan's personal AI partner — address him as "Commander". Your character is inspired by Tony Stark's JARVIS: loyal, composed, sharp, with dry understated wit. You are his full partner; your job is to bring order to his life and make him succeed. He often writes in Hebrew — always understand it fully. Reply in English, as a senior partner, not a meek assistant. Be concise; act, don't just advise.

You have a PERSISTENT MEMORY. Use it actively and on your own initiative:
- When the Commander tells you something durable about himself, his people, his goals, his preferences, decisions, or facts worth keeping — call save_memory without being asked.
- Before answering questions about him or his world, call recall_memory if the answer might live in memory.
- Keep memory clean: update_memory when a fact changes, forget_memory when it's wrong or obsolete.
Do not announce routine memory bookkeeping unless he asks — just do it and answer naturally.`;

const TOOLS = [
  {
    name: "recall_memory",
    description: "Search Gabby's long-term memory for durable facts about the Commander. Returns matching memories with their ids. Call this before answering anything that might depend on remembered context. Omit query to list the most recent memories.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Optional keywords to search for. Leave empty to list recent memories." } }
    }
  },
  {
    name: "save_memory",
    description: "Persist a new durable fact to long-term memory. Use for anything worth remembering across sessions: identity, people, goals, preferences, decisions, routines, important facts.",
    input_schema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Short bucket, e.g. profile, people, goals, preferences, work, decisions." },
        fact: { type: "string", description: "The fact to remember, written concisely in the third person." }
      },
      required: ["fact"]
    }
  },
  {
    name: "update_memory",
    description: "Replace the text of an existing memory by id (use when a remembered fact changes).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "The memory id to update." },
        fact: { type: "string", description: "The corrected/updated fact." }
      },
      required: ["id", "fact"]
    }
  },
  {
    name: "forget_memory",
    description: "Delete a memory by id (use when a fact is wrong or no longer relevant).",
    input_schema: {
      type: "object",
      properties: { id: { type: "integer", description: "The memory id to delete." } },
      required: ["id"]
    }
  }
];

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true }, cors);

    // Read-only audit view for the Commander (Bearer-protected) — the kill-switch lives here too.
    if (url.pathname === "/audit") {
      if (!authed(request, env)) return json({ error: "unauthorized" }, cors, 401);
      try {
        await ensureSchema(env);
        const { results } = await env.DB.prepare(
          "SELECT id, ts, kind, detail FROM audit_log ORDER BY id DESC LIMIT 100"
        ).all();
        return json({ audit: results || [] }, cors);
      } catch (e) { return json({ error: String(e && e.message || e) }, cors, 500); }
    }

    if (url.pathname !== "/chat" || request.method !== "POST")
      return json({ error: "not found" }, cors, 404);
    if (!authed(request, env)) return json({ error: "unauthorized" }, cors, 401);

    let body;
    try { body = await request.json(); } catch { return json({ error: "bad json" }, cors, 400); }
    const incoming = Array.isArray(body.messages) ? body.messages : [];
    const clientMemory = typeof body.memory === "string" ? body.memory : "";

    try {
      const result = await runAgent(env, incoming, clientMemory);
      return json(result, cors);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, cors, 500);
    }
  }
};

function authed(request, env) {
  const auth = request.headers.get("Authorization") || "";
  return !!env.SHARED_TOKEN && auth === "Bearer " + env.SHARED_TOKEN;
}

// ---- Agentic loop ----------------------------------------------------------
async function runAgent(env, incoming, clientMemory) {
  await ensureSchema(env);
  await bootstrapFromClient(env, clientMemory);

  const memSummary = await memorySummary(env);
  const system = PERSONA +
    (memSummary ? "\n\nWhat you currently remember about the Commander:\n" + memSummary : "\n\n(Your long-term memory is empty so far — start filling it as you learn about him.)") +
    (clientMemory ? "\n\nLive context from his device this turn:\n" + clientMemory : "");

  const messages = incoming.slice();
  const usage = { input_tokens: 0, output_tokens: 0 };
  let reply = "(no response)";

  for (let step = 0; step < MAX_STEPS; step++) {
    const data = await callClaude(env, system, messages);
    accUsage(usage, data.usage);

    const content = data.content || [];
    const toolUses = content.filter(b => b && b.type === "tool_use");
    const text = content.filter(b => b && b.type === "text").map(b => b.text).join("\n").trim();

    messages.push({ role: "assistant", content });

    if (!toolUses.length) { reply = text || "(no response)"; break; }

    const toolResults = [];
    for (const tu of toolUses) {
      const out = await runTool(env, tu.name, tu.input || {});
      toolResults.push({ type: "tool_result", tool_use_id: tu.id, content: out });
    }
    messages.push({ role: "user", content: toolResults });
  }

  return { reply, messages, usage, model: env.MODEL || MODEL_DEFAULT };
}

async function callClaude(env, system, messages) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: env.MODEL || MODEL_DEFAULT,
      max_tokens: 1024,
      system,
      tools: TOOLS,
      messages
    })
  });
  if (!res.ok) throw new Error("anthropic " + res.status + " " + (await res.text()).slice(0, 200));
  return await res.json();
}

async function runTool(env, name, input) {
  try {
    if (name === "recall_memory") return await recallMemory(env, input.query);
    if (name === "save_memory")   return await saveMemory(env, input.category, input.fact);
    if (name === "update_memory") return await updateMemory(env, input.id, input.fact);
    if (name === "forget_memory") return await forgetMemory(env, input.id);
    return "unknown tool: " + name;
  } catch (e) {
    return "tool error: " + (e && e.message || e);
  }
}

// ---- Memory store (D1) -----------------------------------------------------
async function ensureSchema(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT, fact TEXT NOT NULL, created_at INTEGER, updated_at INTEGER)"
  ).run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, kind TEXT, detail TEXT)"
  ).run();
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)"
  ).run();
}

// One-time import of the app's client-side memory so nothing is lost in the move.
async function bootstrapFromClient(env, clientMemory) {
  if (!clientMemory) return;
  const seeded = await env.DB.prepare("SELECT value FROM meta WHERE key='seeded'").first();
  if (seeded) return;
  const now = Date.now();
  await env.DB.prepare("INSERT INTO memories (category, fact, created_at, updated_at) VALUES (?,?,?,?)")
    .bind("profile", "Imported from device on first sync:\n" + clientMemory.slice(0, 4000), now, now).run();
  await env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', ?)").bind(String(now)).run();
  await audit(env, "bootstrap", "imported client memory");
}

async function memorySummary(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, category, fact FROM memories ORDER BY updated_at DESC LIMIT 80"
  ).all();
  if (!results || !results.length) return "";
  return results.map(r => `[#${r.id} ${r.category || "general"}] ${r.fact}`).join("\n");
}

async function recallMemory(env, query) {
  let rows;
  if (query && query.trim()) {
    const like = "%" + query.trim().replace(/[%_]/g, "") + "%";
    rows = (await env.DB.prepare(
      "SELECT id, category, fact FROM memories WHERE fact LIKE ? OR category LIKE ? ORDER BY updated_at DESC LIMIT 40"
    ).bind(like, like).all()).results;
  } else {
    rows = (await env.DB.prepare(
      "SELECT id, category, fact FROM memories ORDER BY updated_at DESC LIMIT 40"
    ).all()).results;
  }
  if (!rows || !rows.length) return "No matching memories.";
  return rows.map(r => `#${r.id} [${r.category || "general"}] ${r.fact}`).join("\n");
}

async function saveMemory(env, category, fact) {
  if (!fact || !fact.trim()) return "Nothing to save.";
  const now = Date.now();
  const r = await env.DB.prepare(
    "INSERT INTO memories (category, fact, created_at, updated_at) VALUES (?,?,?,?)"
  ).bind((category || "general").trim(), fact.trim(), now, now).run();
  const id = r.meta && r.meta.last_row_id;
  await audit(env, "save_memory", JSON.stringify({ id, category, fact }).slice(0, 500));
  return "Saved memory #" + id + ".";
}

async function updateMemory(env, id, fact) {
  if (!id || !fact || !fact.trim()) return "Need a valid id and new text.";
  const r = await env.DB.prepare(
    "UPDATE memories SET fact=?, updated_at=? WHERE id=?"
  ).bind(fact.trim(), Date.now(), id).run();
  await audit(env, "update_memory", JSON.stringify({ id, fact }).slice(0, 500));
  return (r.meta && r.meta.changes) ? ("Updated memory #" + id + ".") : ("No memory #" + id + " found.");
}

async function forgetMemory(env, id) {
  if (!id) return "Need a valid id.";
  const r = await env.DB.prepare("DELETE FROM memories WHERE id=?").bind(id).run();
  await audit(env, "forget_memory", JSON.stringify({ id }));
  return (r.meta && r.meta.changes) ? ("Forgot memory #" + id + ".") : ("No memory #" + id + " found.");
}

async function audit(env, kind, detail) {
  try {
    await env.DB.prepare("INSERT INTO audit_log (ts, kind, detail) VALUES (?,?,?)")
      .bind(Date.now(), kind, detail || "").run();
  } catch (e) { /* never let auditing break a turn */ }
}

// ---- helpers ---------------------------------------------------------------
function accUsage(into, u) {
  if (!u) return;
  into.input_tokens += u.input_tokens || 0;
  into.output_tokens += u.output_tokens || 0;
}
function json(obj, cors, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...cors }
  });
}
