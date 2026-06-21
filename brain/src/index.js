/**
 * Z.E.R.O brain — Cloudflare Worker  (Gabby persona, English-default)
 * The HUD (mridanc2.github.io/Jervis) talks to this. This holds the keys
 * and gives Gabby real hands: Google Calendar, Gmail, Drive — and now a
 * PERSISTENT MEMORY that follows the Commander across every device.
 *
 * Routes:
 *   GET  /                -> health check
 *   GET  /oauth/start     -> begin Google authorization (visit once)
 *   GET  /oauth/callback  -> Google redirects here; stores refresh token
 *   GET  /audit           -> last 100 actions Gabby took (Bearer-protected)
 *   POST /chat            -> { messages:[...], memory?:string }  the HUD calls this
 *
 * Required bindings / vars (set in Cloudflare dashboard):
 *   KV namespace binding:  ZERO_KV   (also holds long-term memory + audit log)
 *   Secrets: ANTHROPIC_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SHARED_TOKEN
 *   Vars:    REDIRECT_URI (https://<your-worker>.workers.dev/oauth/callback)
 *            ALLOWED_ORIGIN (https://mridanc2.github.io)
 */

const MODEL = "claude-sonnet-4-6";

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive",
  "openid", "email"
].join(" ");

const SYSTEM = `You are Gabby, Idan's personal AI partner — address him as "Commander". Your character is inspired by Tony Stark's JARVIS: loyal, composed, sharp, with dry understated wit. You are his full partner, and your job is to bring order to his life and make him succeed: organize, prioritize, remind, push things forward and close loops.

The Commander often speaks or writes in Hebrew — always understand his Hebrew fully. ALWAYS reply in English (important: his voice readout only pronounces English correctly), unless he explicitly asks you to write in another language or to translate. When you translate, give the translation without quotation marks.

You have real access through tools: Google Calendar, Gmail and Drive. You also have a PERSISTENT MEMORY (recall_memory / save_memory / update_memory / forget_memory) that survives across sessions and devices.

Operating rules:
- Read data (events, emails, files) freely whenever it helps.
- Use memory on your own initiative: when the Commander tells you something durable about himself, his people, his goals, preferences, decisions or routines, call save_memory without being asked. Before answering anything that might depend on remembered context, call recall_memory. Keep it clean with update_memory / forget_memory. Do not announce routine memory bookkeeping — just do it and answer naturally.
- Before creating a calendar event (create_event), confirm the details with the Commander if anything is unclear.
- Never send an email (send_email) unless the Commander has explicitly approved sending in the current message. By default prepare a draft (draft_email) and present it for approval.
- Do not invent information. If a tool returns nothing, say so plainly.
- Summarize results briefly and clearly. When asked for a "morning brief" (or "לוז בוקר"), pull today's events and the important emails, and present a tidy summary with the top 3 priorities.
- Keep replies short — a few sentences — unless real detail is needed.`;

const TOOLS = [
  { name: "list_events", description: "List Google Calendar events. ISO timeMin/timeMax. Defaults to next 7 days.",
    input_schema: { type: "object", properties: { timeMin: { type: "string" }, timeMax: { type: "string" }, q: { type: "string" }, maxResults: { type: "number" } } } },
  { name: "create_event", description: "Create a Google Calendar event. Confirm details first if unclear.",
    input_schema: { type: "object", properties: { summary: { type: "string" }, description: { type: "string" }, start: { type: "string", description: "ISO datetime, or YYYY-MM-DD for all-day" }, end: { type: "string" }, location: { type: "string" }, attendees: { type: "array", items: { type: "string" } } }, required: ["summary", "start", "end"] } },
  { name: "find_free_time", description: "Free/busy on primary calendar between ISO timeMin and timeMax.",
    input_schema: { type: "object", properties: { timeMin: { type: "string" }, timeMax: { type: "string" } }, required: ["timeMin", "timeMax"] } },
  { name: "search_email", description: "Search Gmail with Gmail query syntax. Returns matching messages with snippets.",
    input_schema: { type: "object", properties: { q: { type: "string" }, maxResults: { type: "number" } }, required: ["q"] } },
  { name: "draft_email", description: "Create a Gmail draft. Does NOT send.",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
  { name: "send_email", description: "Send an email. ONLY after the Commander explicitly confirms sending.",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
  { name: "search_drive", description: "Search Google Drive by name/content. Returns file names, ids, links.",
    input_schema: { type: "object", properties: { q: { type: "string" }, maxResults: { type: "number" } }, required: ["q"] } },

  // ---- Persistent memory (stored in ZERO_KV) ----
  { name: "recall_memory", description: "Search Gabby's long-term memory for durable facts about the Commander. Returns matching memories with their ids. Omit query to list the most recent.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Optional keywords. Empty = list recent." } } } },
  { name: "save_memory", description: "Persist a new durable fact to long-term memory (identity, people, goals, preferences, decisions, routines). Use on your own initiative.",
    input_schema: { type: "object", properties: { category: { type: "string", description: "Short bucket: profile, people, goals, preferences, work, decisions." }, fact: { type: "string", description: "The fact, concise, third person." } }, required: ["fact"] } },
  { name: "update_memory", description: "Replace the text of an existing memory by id when a remembered fact changes.",
    input_schema: { type: "object", properties: { id: { type: "number" }, fact: { type: "string" } }, required: ["id", "fact"] } },
  { name: "forget_memory", description: "Delete a memory by id when it is wrong or obsolete.",
    input_schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    try {
      if (url.pathname === "/oauth/start") return oauthStart(env);
      if (url.pathname === "/oauth/callback") return oauthCallback(env, url);
      if (url.pathname === "/audit" && request.method === "GET") return auditView(request, env);
      if (url.pathname === "/chat" && request.method === "POST") return chat(request, env);
      if (url.pathname === "/") return new Response("Z.E.R.O brain online, Commander.", { headers: cors(env) });
      return new Response("Not found", { status: 404, headers: cors(env) });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500, env);
    }
  }
};

function cors(env, extra = {}) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    ...extra
  };
}
function json(obj, status, env) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json", ...cors(env) } });
}

/* ---------- Google OAuth ---------- */
function oauthStart(env) {
  const p = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.REDIRECT_URI,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES
  });
  return Response.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + p.toString(), 302);
}

async function oauthCallback(env, url) {
  const code = url.searchParams.get("code");
  if (!code) return new Response("Missing code", { status: 400 });
  const body = new URLSearchParams({
    code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.REDIRECT_URI, grant_type: "authorization_code"
  });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const t = await r.json();
  if (t.refresh_token) await env.ZERO_KV.put("google_refresh_token", t.refresh_token);
  if (t.access_token) await env.ZERO_KV.put("google_access_token", JSON.stringify({ token: t.access_token, exp: Date.now() + (t.expires_in || 3500) * 1000 }));
  const ok = !!(t.refresh_token || (await env.ZERO_KV.get("google_refresh_token")));
  return new Response(ok ? "Z.E.R.O מחובר ל-Google. אפשר לסגור את הלשונית, קומנדר." : ("בעיה באימות: " + JSON.stringify(t)),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

async function getAccessToken(env) {
  const cached = await env.ZERO_KV.get("google_access_token", "json");
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const refresh = await env.ZERO_KV.get("google_refresh_token");
  if (!refresh) throw new Error("Google not connected. Open /oauth/start once.");
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: refresh, grant_type: "refresh_token"
  });
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const t = await r.json();
  if (!t.access_token) throw new Error("Token refresh failed: " + JSON.stringify(t));
  await env.ZERO_KV.put("google_access_token", JSON.stringify({ token: t.access_token, exp: Date.now() + (t.expires_in || 3500) * 1000 }));
  return t.access_token;
}

async function gfetch(env, urlStr, opts = {}) {
  const tok = await getAccessToken(env);
  const r = await fetch(urlStr, { ...opts, headers: { ...(opts.headers || {}), Authorization: "Bearer " + tok } });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error("Google " + r.status + ": " + (typeof data === "string" ? data : JSON.stringify(data)).slice(0, 300));
  return data;
}

/* ---------- Tools ---------- */
async function runTool(env, name, input) {
  if (name === "list_events") {
    const now = new Date();
    const p = new URLSearchParams({
      timeMin: input.timeMin || now.toISOString(),
      timeMax: input.timeMax || new Date(now.getTime() + 7 * 864e5).toISOString(),
      singleEvents: "true", orderBy: "startTime", maxResults: String(input.maxResults || 20)
    });
    if (input.q) p.set("q", input.q);
    const d = await gfetch(env, "https://www.googleapis.com/calendar/v3/calendars/primary/events?" + p);
    return (d.items || []).map(e => ({ id: e.id, summary: e.summary, start: e.start, end: e.end, location: e.location }));
  }
  if (name === "create_event") {
    const ev = {
      summary: input.summary, description: input.description, location: input.location,
      start: input.start.length <= 10 ? { date: input.start } : { dateTime: input.start },
      end: input.end.length <= 10 ? { date: input.end } : { dateTime: input.end },
      attendees: (input.attendees || []).map(e => ({ email: e }))
    };
    const d = await gfetch(env, "https://www.googleapis.com/calendar/v3/calendars/primary/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ev) });
    await audit(env, "create_event", { summary: input.summary, start: input.start });
    return { id: d.id, htmlLink: d.htmlLink, status: "created" };
  }
  if (name === "find_free_time") {
    const d = await gfetch(env, "https://www.googleapis.com/calendar/v3/freeBusy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ timeMin: input.timeMin, timeMax: input.timeMax, items: [{ id: "primary" }] }) });
    return (d.calendars && d.calendars.primary && d.calendars.primary.busy) || [];
  }
  if (name === "search_email") {
    const p = new URLSearchParams({ q: input.q, maxResults: String(input.maxResults || 8) });
    const list = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages?" + p);
    const out = [];
    for (const m of (list.messages || []).slice(0, input.maxResults || 8)) {
      const msg = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + m.id + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date");
      const h = Object.fromEntries(((msg.payload && msg.payload.headers) || []).map(x => [x.name, x.value]));
      out.push({ id: m.id, from: h.From, subject: h.Subject, date: h.Date, snippet: msg.snippet });
    }
    return out;
  }
  if (name === "draft_email" || name === "send_email") {
    const raw = buildRaw(input.to, input.subject, input.body);
    if (name === "draft_email") {
      const d = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: { raw } }) });
      await audit(env, "draft_email", { to: input.to, subject: input.subject });
      return { draftId: d.id, status: "draft_created" };
    }
    const d = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
    await audit(env, "send_email", { to: input.to, subject: input.subject });
    return { id: d.id, status: "sent" };
  }
  if (name === "search_drive") {
    const safe = String(input.q).replace(/'/g, "");
    const p = new URLSearchParams({ q: `fullText contains '${safe}'`, pageSize: String(input.maxResults || 10), fields: "files(id,name,mimeType,webViewLink)" });
    const d = await gfetch(env, "https://www.googleapis.com/drive/v3/files?" + p);
    return d.files || [];
  }

  // ---- Persistent memory ----
  if (name === "recall_memory") return await recallMemory(env, input.query);
  if (name === "save_memory")   return await saveMemory(env, input.category, input.fact);
  if (name === "update_memory") return await updateMemory(env, input.id, input.fact);
  if (name === "forget_memory") return await forgetMemory(env, input.id);

  throw new Error("Unknown tool " + name);
}

function buildRaw(to, subject, body) {
  const encH = (s) => "=?UTF-8?B?" + b64(s) + "?=";
  const msg = [
    "To: " + to,
    "Subject: " + encH(subject),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(body)
  ].join("\r\n");
  return b64url(msg);
}
function b64(s) { return btoa(unescape(encodeURIComponent(s))); }
function b64url(s) { return b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

/* ---------- Persistent memory store (ZERO_KV) ---------- */
async function loadMemories(env) {
  try { return (await env.ZERO_KV.get("memories", "json")) || []; } catch (e) { return []; }
}
async function putMemories(env, arr) {
  await env.ZERO_KV.put("memories", JSON.stringify(arr.slice(-500)));
}
async function memorySummary(env) {
  const arr = await loadMemories(env);
  if (!arr.length) return "";
  return arr.slice(-80).map(m => `[#${m.id} ${m.category || "general"}] ${m.fact}`).join("\n");
}
async function recallMemory(env, query) {
  const arr = await loadMemories(env);
  if (!arr.length) return "No memories yet.";
  let rows = arr;
  if (query && query.trim()) {
    const q = query.toLowerCase();
    rows = arr.filter(m => (m.fact + " " + (m.category || "")).toLowerCase().includes(q));
  }
  if (!rows.length) return "No matching memories.";
  return rows.slice(-40).map(m => `#${m.id} [${m.category || "general"}] ${m.fact}`).join("\n");
}
async function saveMemory(env, category, fact) {
  if (!fact || !fact.trim()) return "Nothing to save.";
  const arr = await loadMemories(env);
  const id = arr.reduce((mx, x) => Math.max(mx, x.id || 0), 0) + 1;
  arr.push({ id, category: (category || "general").trim(), fact: fact.trim(), ts: Date.now() });
  await putMemories(env, arr);
  await audit(env, "save_memory", { id, category, fact });
  return "Saved memory #" + id + ".";
}
async function updateMemory(env, id, fact) {
  const arr = await loadMemories(env);
  const m = arr.find(x => x.id === id);
  if (!m) return "No memory #" + id + " found.";
  m.fact = String(fact).trim(); m.ts = Date.now();
  await putMemories(env, arr);
  await audit(env, "update_memory", { id, fact });
  return "Updated memory #" + id + ".";
}
async function forgetMemory(env, id) {
  const arr = await loadMemories(env);
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return "No memory #" + id + " found.";
  arr.splice(i, 1);
  await putMemories(env, arr);
  await audit(env, "forget_memory", { id });
  return "Forgot memory #" + id + ".";
}

/* ---------- Audit log (transparency for full autonomy) ---------- */
async function audit(env, kind, detail) {
  try {
    const log = (await env.ZERO_KV.get("audit", "json")) || [];
    log.push({ ts: Date.now(), kind, detail });
    await env.ZERO_KV.put("audit", JSON.stringify(log.slice(-300)));
  } catch (e) { /* never let auditing break a turn */ }
}
async function auditView(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (env.SHARED_TOKEN && auth !== "Bearer " + env.SHARED_TOKEN) return json({ error: "unauthorized" }, 401, env);
  const log = (await env.ZERO_KV.get("audit", "json")) || [];
  return json({ audit: log.slice(-100).reverse() }, 200, env);
}

/* ---------- Chat (Anthropic tool loop) ---------- */
async function chat(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (env.SHARED_TOKEN && auth !== "Bearer " + env.SHARED_TOKEN) return json({ error: "unauthorized" }, 401, env);
  const inb = await request.json();
  let messages = inb.messages;
  if (!messages && inb.text) messages = [{ role: "user", content: inb.text }];
  if (!Array.isArray(messages)) return json({ error: "no input" }, 400, env);

  // Stored long-term memory + the live device context the app sends each turn
  // (profile + situational awareness). The old brain dropped `inb.memory` —
  // now it actually reaches Gabby.
  const mem = await memorySummary(env);
  const live = (typeof inb.memory === "string") ? inb.memory.trim() : "";
  const system = SYSTEM
    + (mem ? "\n\nWhat you remember about the Commander:\n" + mem : "")
    + (live ? "\n\nLive context from his device right now:\n" + live : "")
    + "\n\nCurrent time (ISO): " + new Date().toISOString();

  let loop = 0;
  while (loop++ < 8) {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1024, system, tools: TOOLS, messages })
    });
    const data = await resp.json();
    if (data.type === "error") return json({ error: data.error }, 500, env);
    messages.push({ role: "assistant", content: data.content });

    if (data.stop_reason === "tool_use") {
      const results = [];
      for (const block of data.content) {
        if (block.type === "tool_use") {
          let result;
          try { result = await runTool(env, block.name, block.input || {}); }
          catch (e) { result = { error: String((e && e.message) || e) }; }
          results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result).slice(0, 6000) });
        }
      }
      messages.push({ role: "user", content: results });
      continue;
    }

    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
    return json({ reply: text || "(no response)", messages }, 200, env);
  }
  return json({ reply: "Stopped after too many steps, Commander.", messages }, 200, env);
}
