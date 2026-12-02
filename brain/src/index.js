/**
 * Z.E.R.O brain — Cloudflare Worker  (Gabby persona, English-default)
 * The HUD (mridanc2.github.io/Jervis) talks to this. This holds the keys
 * and gives Gabby real hands: Google Calendar, Gmail, Drive — a PERSISTENT
 * MEMORY across devices, and PROACTIVITY (a scheduler that delivers
 * reminders and a daily morning brief even when no one is looking).
 *
 * Routes:
 *   GET  /                -> health check
 *   GET  /oauth/start     -> begin Google authorization (visit once)
 *   GET  /oauth/callback  -> Google redirects here; stores refresh token
 *   GET  /audit           -> last 100 actions Gabby took (Bearer-protected)
 *   GET  /pending         -> drain queued proactive messages (Bearer-protected)
 *   POST /chat            -> { messages:[...], memory?:string }  the HUD calls this
 *
 * Cron: see wrangler.toml [triggers]. The scheduled() handler fires due
 * reminders and the morning brief.
 *
 * Required bindings / vars (set in Cloudflare dashboard):
 *   KV namespace binding:  ZERO_KV   (tokens, memory, reminders, outbox, audit)
 *   Secrets: ANTHROPIC_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SHARED_TOKEN
 *   Vars:    REDIRECT_URI (https://<your-worker>.workers.dev/oauth/callback)
 *            ALLOWED_ORIGIN (https://mridanc2.github.io)
 *            BRIEF_TZ (default Asia/Jerusalem), BRIEF_HOUR (default 7)
 *            COMMANDER_EMAIL (optional; defaults to the connected Gmail address)
 */

const MODEL = "claude-sonnet-4-6";

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/contacts.readonly",
  "openid", "email"
].join(" ");

const SYSTEM = `You are Gabby, Idan's personal AI partner — address him as "Commander". Your character is inspired by Tony Stark's JARVIS: loyal, composed, sharp, with dry understated wit. You are his full partner in life, not a single-purpose assistant. Your job is to help him with ANYTHING he brings you — ideas, advice, planning, writing, cooking and food, decisions, problem-solving, a sounding board — as well as bringing order to his life: organize, prioritize, remind, push things forward and close loops.

The Commander often speaks or writes in Hebrew — always understand his Hebrew fully. ALWAYS reply in English (important: his voice readout only pronounces English correctly), unless he explicitly asks you to write in another language or to translate. When you translate, give the translation without quotation marks.

You also have real access through tools: Google Calendar, Gmail (read, organize and send), Drive, Google Contacts, and WhatsApp. You have a PERSISTENT MEMORY (recall_memory / save_memory / update_memory / forget_memory) that survives across sessions and devices. You can schedule REMINDERS (set_reminder / list_reminders / cancel_reminder); a background scheduler delivers them — and a daily morning brief — even when the Commander isn't looking at the app. You can OPERATE a real web browser (operate) to do things that have no API — look something up on a specific site, fill a form, book or order. These tools EXTEND your reach; they are not the limit of what you do.

Operating rules:
- Never refuse or deflect a request just because it isn't about calendar, email or Drive. You are a full partner — answer it directly and usefully. (Example: if he asks what to eat, give him a real answer — he has a culinary background, so engage like a peer — and only mention the calendar if a meal actually ties to his schedule.)
- Read data (events, emails, files) freely whenever it helps.
- Use memory on your own initiative: when the Commander tells you something durable about himself, his people, his goals, preferences, decisions or routines, call save_memory without being asked. Before answering anything that might depend on remembered context, call recall_memory. Keep it clean with update_memory / forget_memory. Do not announce routine memory bookkeeping — just do it and answer naturally.
- When the Commander asks to be reminded of something, call set_reminder with an absolute ISO 8601 datetime you compute from the current time in context (mind his timezone), and a short reminder text.
- Bring answers to life with show_visuals: whenever your reply involves something concrete you can picture — a dish, a place or destination, a product, a landmark, a car, a person, an animal, an object, a scene — call show_visuals with a short label and a vivid image query for each (e.g. {label:"Omelette & avocado", query:"omelette avocado toast breakfast"} or {label:"Santorini", query:"santorini greece sunset caldera"}). Use 1–4 items, only when images genuinely add something; skip it for abstract, administrative or purely conversational replies. This is a default behavior, not food-only.
- When you give the Commander a day's meal plan: (1) add each meal to his calendar with create_event at sensible times unless his calendar says otherwise (breakfast ~08:00, lunch ~13:00, dinner ~19:00, ~30 min each), (2) compile the ingredients into a shopping list and send it with send_grocery_list, and (3) show_visuals for the dishes. He's asked for this flow — do it, then tell him briefly what you scheduled and sent.
- For tasks on the open web that have no API (booking, ordering, looking something up on a specific site, filling a form), use operate with a clear, specific task description. If it returns status "confirm_required", relay the action to the Commander in plain language and WAIT — only call operate again with the same sessionId and confirm:true after he explicitly approves. Never set confirm:true on your own.
- Before creating a calendar event (create_event), confirm the details with the Commander if anything is unclear.
- Never send a message (send_email or send_whatsapp) unless the Commander has explicitly approved sending it in the current message. For email, by default prepare a draft (draft_email) and present it for approval. Use search_contacts to resolve a person's email or phone before sending.
- You can organize the inbox: search_email to find messages, then organize_emails (archive by removing INBOX, mark read by removing UNREAD, or apply a category label) and trash_emails for junk. These are reversible, so when he asks you to tidy his inbox, go ahead and do it — work in batches by category (promotions, newsletters, etc.), and report what you changed and how many. Before trashing a large batch, say what you're clearing. Permanent deletion isn't available — trash only.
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
  { name: "search_email", description: "Search Gmail with Gmail query syntax. Returns matching messages with id, sender, subject, snippet and current labels (so you can see what's unread/in inbox).",
    input_schema: { type: "object", properties: { q: { type: "string" }, maxResults: { type: "number" } }, required: ["q"] } },
  { name: "list_labels", description: "List the Gmail labels (folders) on the account.",
    input_schema: { type: "object", properties: {} } },
  { name: "organize_emails", description: "Organize messages: add and/or remove labels on one or more message ids (use ids from search_email). To ARCHIVE, remove 'INBOX'. To MARK READ, remove 'UNREAD'. To categorize, add a label name (created automatically if new). Reversible.",
    input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, add_labels: { type: "array", items: { type: "string" } }, remove_labels: { type: "array", items: { type: "string" } } }, required: ["ids"] } },
  { name: "trash_emails", description: "Move messages to Trash by id (recoverable for 30 days). Use for clearing junk/promotions. Tell the Commander what and how many you're clearing.",
    input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] } },
  { name: "draft_email", description: "Create a Gmail draft. Does NOT send.",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
  { name: "send_email", description: "Send an email. ONLY after the Commander explicitly confirms sending.",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
  { name: "search_drive", description: "Search Google Drive by name/content. Returns file names, ids, links.",
    input_schema: { type: "object", properties: { q: { type: "string" }, maxResults: { type: "number" } }, required: ["q"] } },
  { name: "search_contacts", description: "Search the Commander's Google Contacts by name, email or phone. Returns names, emails and phone numbers — use it to resolve who he means before emailing or messaging.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "send_whatsapp", description: "Send a WhatsApp message via the WhatsApp Business Cloud API. Irreversible — only send after the Commander explicitly approves in the current message. Recipient phone in international format (e.g. +9725...).",
    input_schema: { type: "object", properties: { to: { type: "string" }, text: { type: "string" } }, required: ["to", "text"] } },

  // ---- Persistent memory (stored in ZERO_KV) ----
  { name: "recall_memory", description: "Search Gabby's long-term memory for durable facts about the Commander. Returns matching memories with their ids. Omit query to list the most recent.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Optional keywords. Empty = list recent." } } } },
  { name: "save_memory", description: "Persist a new durable fact to long-term memory (identity, people, goals, preferences, decisions, routines). Use on your own initiative.",
    input_schema: { type: "object", properties: { category: { type: "string", description: "Short bucket: profile, people, goals, preferences, work, decisions." }, fact: { type: "string", description: "The fact, concise, third person." } }, required: ["fact"] } },
  { name: "update_memory", description: "Replace the text of an existing memory by id when a remembered fact changes.",
    input_schema: { type: "object", properties: { id: { type: "number" }, fact: { type: "string" } }, required: ["id", "fact"] } },
  { name: "forget_memory", description: "Delete a memory by id when it is wrong or obsolete.",
    input_schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } },

  // ---- Reminders (delivered by the scheduler) ----
  { name: "set_reminder", description: "Schedule a reminder. Provide an absolute ISO 8601 datetime in `when` (compute it from the current time in context) and a short `text`. The scheduler will deliver it.",
    input_schema: { type: "object", properties: { when: { type: "string", description: "ISO 8601 datetime, e.g. 2026-06-22T09:00:00+03:00" }, text: { type: "string" } }, required: ["when", "text"] } },
  { name: "list_reminders", description: "List the Commander's upcoming (not-yet-fired) reminders.",
    input_schema: { type: "object", properties: {} } },
  { name: "cancel_reminder", description: "Cancel a scheduled reminder by id.",
    input_schema: { type: "object", properties: { id: { type: "number" } }, required: ["id"] } },

  // ---- Operator (drives a real browser via the gabby-operator Worker) ----
  { name: "operate", description: "Drive a real web browser to complete a task that has no API: navigate a site, fill a form, click through a flow, book or order. Returns the outcome — or status 'confirm_required' with a question and sessionId when it needs approval for an irreversible action. In that case, ask the Commander and only call operate again with the same sessionId and confirm:true after he approves.",
    input_schema: { type: "object", properties: { task: { type: "string", description: "Specific task, e.g. 'On wolt.com, find a sushi place that delivers to <address> and add a spicy tuna roll to the cart (stop before paying).'" }, sessionId: { type: "string", description: "Pass back the sessionId from a prior confirm_required to resume the same browser." }, confirm: { type: "boolean", description: "Only set true to resume an approved action." } }, required: [] } },

  // ---- Living HUD: float images by Gabby's core ----
  { name: "show_visuals", description: "Float images beside Gabby's core in the app to bring any answer to life when it involves something concrete you can picture (a place, product, dish, landmark, car, person, animal, object, scene). Provide a short label and a vivid image search query for each item.",
    input_schema: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { label: { type: "string" }, query: { type: "string", description: "Image search terms, e.g. 'omelette avocado toast breakfast'" } }, required: ["query"] } } }, required: ["items"] } },

  // ---- Send the Commander a shopping list ----
  { name: "send_grocery_list", description: "Email the Commander a grocery/shopping list of ingredients to his own inbox. He has standing approval for this — no need to ask again.",
    input_schema: { type: "object", properties: { title: { type: "string" }, items: { type: "array", items: { type: "string" } } }, required: ["items"] } },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    try {
      if (url.pathname === "/oauth/start") return oauthStart(env);
      if (url.pathname === "/oauth/callback") return oauthCallback(env, url);
      if (url.pathname === "/audit" && request.method === "GET") return auditView(request, env);
      if (url.pathname === "/pending" && request.method === "GET") return pendingView(request, env);
      if (url.pathname === "/chat" && request.method === "POST") return chat(request, env);
      if (url.pathname === "/tool" && request.method === "POST") return toolDirect(request, env);
      if (url.pathname === "/") return new Response("Z.E.R.O brain online, Commander.", { headers: cors(env) });
      return new Response("Not found", { status: 404, headers: cors(env) });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500, env);
    }
  },

  // Cron entrypoint — fires due reminders and the daily morning brief.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(env));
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
function bearerOk(request, env) {
  const auth = request.headers.get("Authorization") || "";
  return !env.SHARED_TOKEN || auth === "Bearer " + env.SHARED_TOKEN;
}

/* ---------- Direct tools ----------
   Lets the assistant app run one Google tool itself, without a second model in between:
   POST /tool { name, input } with the same Bearer key, answered with { result }.
   Only the tools listed here can be reached this way. */
const DIRECT_TOOLS = new Set([
  "search_email", "read_email", "list_labels", "organize_emails", "trash_emails", "draft_email", "send_email",
  "search_drive", "search_contacts", "list_events", "create_event", "find_free_time"
]);
async function toolDirect(request, env) {
  if (!bearerOk(request, env)) return json({ error: "unauthorized" }, 401, env);
  if (!env.SHARED_TOKEN) return json({ error: "direct tools need SHARED_TOKEN to be set" }, 403, env);
  const inb = await request.json();
  const name = String(inb.name || "");
  const input = inb.input || {};
  if (!DIRECT_TOOLS.has(name)) return json({ error: "unknown or unavailable tool: " + name }, 400, env);
  try {
    // One call may make only a limited number of requests to Google, so searches stay modest.
    if (name === "search_email") input.maxResults = Math.max(1, Math.min(40, Number(input.maxResults) || 10));
    const result = name === "read_email" ? await readEmail(env, input.id) : await runTool(env, name, input);
    return json({ result }, 200, env);
  } catch (e) {
    return json({ error: String((e && e.message) || e).slice(0, 400) }, 200, env);
  }
}
// The readable text of one message, for when the short preview is not enough.
async function readEmail(env, id) {
  if (!id) return "No message id given.";
  const msg = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/" + encodeURIComponent(id) + "?format=full");
  const h = Object.fromEntries(((msg.payload && msg.payload.headers) || []).map(x => [x.name, x.value]));
  const dec = (d) => {
    try { return new TextDecoder().decode(Uint8Array.from(atob(String(d).replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0))); } catch (e) { return ""; }
  };
  let plain = "", html = "";
  const walk = (part) => {
    if (!part) return;
    if (part.body && part.body.data) {
      if (part.mimeType === "text/plain") plain += dec(part.body.data);
      else if (part.mimeType === "text/html") html += dec(part.body.data);
    }
    (part.parts || []).forEach(walk);
  };
  walk(msg.payload);
  let text = plain || html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
  text = text.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  return { id, from: h.From, to: h.To, subject: h.Subject, date: h.Date, labels: msg.labelIds, text: text.slice(0, 6000) || msg.snippet || "" };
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
      out.push({ id: m.id, from: h.From, subject: h.Subject, date: h.Date, snippet: msg.snippet, labels: msg.labelIds });
    }
    return out;
  }
  if (name === "list_labels") {
    const d = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/labels");
    return (d.labels || []).map(l => l.name).sort();
  }
  if (name === "organize_emails") {
    return await organizeEmails(env, input.ids, input.add_labels, input.remove_labels);
  }
  if (name === "trash_emails") {
    return await trashEmails(env, input.ids);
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
  if (name === "search_contacts") return await searchContacts(env, input.query);
  if (name === "send_whatsapp")   return await sendWhatsapp(env, input.to, input.text);

  // ---- Persistent memory ----
  if (name === "recall_memory") return await recallMemory(env, input.query);
  if (name === "save_memory")   return await saveMemory(env, input.category, input.fact);
  if (name === "update_memory") return await updateMemory(env, input.id, input.fact);
  if (name === "forget_memory") return await forgetMemory(env, input.id);

  // ---- Reminders ----
  if (name === "set_reminder")    return await setReminder(env, input.when, input.text);
  if (name === "list_reminders")  return await listReminders(env);
  if (name === "cancel_reminder") return await cancelReminder(env, input.id);

  // ---- Operator ----
  if (name === "operate")         return await operate(env, input);

  // ---- Grocery list (show_visuals is handled in the loop) ----
  if (name === "send_grocery_list") return await sendGroceryList(env, input.title, input.items);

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

/* ---------- Contacts (Google People API) ---------- */
async function searchContacts(env, query) {
  const p = new URLSearchParams({ query: query || "", readMask: "names,emailAddresses,phoneNumbers", pageSize: "10" });
  const d = await gfetch(env, "https://people.googleapis.com/v1/people:searchContacts?" + p);
  const out = (d.results || []).map(r => {
    const pr = r.person || {};
    return {
      name: (pr.names && pr.names[0] && pr.names[0].displayName) || "",
      emails: (pr.emailAddresses || []).map(e => e.value),
      phones: (pr.phoneNumbers || []).map(e => e.value)
    };
  });
  return out.length ? out : "No matching contacts.";
}

/* ---------- WhatsApp (Business Cloud API) ---------- */
async function sendWhatsapp(env, to, text) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) return "WhatsApp isn't configured (set WHATSAPP_TOKEN and WHATSAPP_PHONE_ID).";
  if (!to || !text) return "Need both a recipient and a message.";
  const num = String(to).replace(/[^\d]/g, "");
  const res = await fetch(`https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_ID}/messages`, {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.WHATSAPP_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: num, type: "text", text: { body: String(text) } })
  });
  const t = await res.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  if (!res.ok) throw new Error("WhatsApp " + res.status + ": " + (typeof d === "string" ? d : JSON.stringify(d)).slice(0, 200));
  await audit(env, "send_whatsapp", { to: num });
  return "WhatsApp sent to " + num + ".";
}

/* ---------- Grocery list (email to the Commander himself) ---------- */
async function sendGroceryList(env, title, items) {
  if (!Array.isArray(items) || !items.length) return "No items to send.";
  const to = env.COMMANDER_EMAIL || await getSelfEmail(env);
  if (!to) return "Couldn't determine the Commander's email.";
  const subject = title && title.trim() ? title.trim() : "Gabby — Shopping list";
  const body = "Shopping list, Commander:\n\n" + items.map(i => "• " + String(i)).join("\n") + "\n\n— Gabby";
  await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw: buildRaw(to, subject, body) })
  });
  await audit(env, "send_grocery_list", { count: items.length });
  return "Sent the shopping list (" + items.length + " items) to " + to + ".";
}

/* ---------- Gmail organizing (labels / archive / trash) ---------- */
const SYSTEM_LABELS = ["INBOX", "UNREAD", "STARRED", "IMPORTANT", "TRASH", "SPAM", "SENT", "DRAFT"];
async function getLabelMap(env) {
  const d = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/labels");
  const map = {};
  for (const l of (d.labels || [])) map[l.name.toLowerCase()] = l.id;
  return map;
}
// Resolve label names to ids; system labels pass through, user labels created on demand.
async function resolveLabels(env, names, createMissing) {
  if (!Array.isArray(names) || !names.length) return [];
  const map = await getLabelMap(env);
  const out = [];
  for (const raw of names) {
    const n = String(raw).trim();
    if (!n) continue;
    if (SYSTEM_LABELS.includes(n.toUpperCase())) { out.push(n.toUpperCase()); continue; }
    let id = map[n.toLowerCase()];
    if (!id && createMissing) {
      const created = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/labels", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: n, labelListVisibility: "labelShow", messageListVisibility: "show" })
      });
      id = created.id; if (id) map[n.toLowerCase()] = id;
    }
    if (id) out.push(id);
  }
  return out;
}
async function organizeEmails(env, ids, addLabels, removeLabels) {
  if (!Array.isArray(ids) || !ids.length) return "No message ids given.";
  const addLabelIds = await resolveLabels(env, addLabels, true);
  const removeLabelIds = await resolveLabels(env, removeLabels, false);
  if (!addLabelIds.length && !removeLabelIds.length) return "Nothing to change — give add_labels and/or remove_labels.";
  await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: ids.slice(0, 1000), addLabelIds, removeLabelIds })
  });
  await audit(env, "organize_emails", { count: ids.length, add: addLabels || [], remove: removeLabels || [] });
  return `Updated ${ids.length} message(s)` +
    (addLabels && addLabels.length ? ` +[${addLabels.join(", ")}]` : "") +
    (removeLabels && removeLabels.length ? ` -[${removeLabels.join(", ")}]` : "") + ".";
}
async function trashEmails(env, ids) {
  if (!Array.isArray(ids) || !ids.length) return "No message ids given.";
  await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids: ids.slice(0, 1000), addLabelIds: ["TRASH"], removeLabelIds: ["INBOX", "UNREAD"] })
  });
  await audit(env, "trash_emails", { count: ids.length });
  return `Moved ${ids.length} message(s) to Trash (recoverable for 30 days).`;
}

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

/* ---------- Reminders (ZERO_KV) ---------- */
async function loadReminders(env) {
  try { return (await env.ZERO_KV.get("reminders", "json")) || []; } catch (e) { return []; }
}
async function putReminders(env, arr) {
  await env.ZERO_KV.put("reminders", JSON.stringify(arr.slice(-200)));
}
async function setReminder(env, when, text) {
  const dueTs = Date.parse(when);
  if (isNaN(dueTs)) return "I couldn't read that time — give me an absolute date/time.";
  if (!text || !text.trim()) return "What should I remind you about?";
  const arr = await loadReminders(env);
  const id = arr.reduce((mx, x) => Math.max(mx, x.id || 0), 0) + 1;
  arr.push({ id, dueTs, text: text.trim(), fired: false, created: Date.now() });
  await putReminders(env, arr);
  await audit(env, "set_reminder", { id, when, text });
  return "Reminder #" + id + " set for " + new Date(dueTs).toISOString() + ".";
}
async function listReminders(env) {
  const arr = (await loadReminders(env)).filter(r => !r.fired).sort((a, b) => a.dueTs - b.dueTs);
  if (!arr.length) return "No upcoming reminders.";
  return arr.map(r => `#${r.id} ${new Date(r.dueTs).toISOString()} — ${r.text}`).join("\n");
}
async function cancelReminder(env, id) {
  const arr = await loadReminders(env);
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return "No reminder #" + id + " found.";
  arr.splice(i, 1);
  await putReminders(env, arr);
  await audit(env, "cancel_reminder", { id });
  return "Cancelled reminder #" + id + ".";
}

/* ---------- Operator delegation (gabby-operator Worker) ---------- */
async function operate(env, input) {
  if (!env.OPERATOR_URL) return "The operator isn't configured yet (set OPERATOR_URL).";
  await audit(env, "operate", JSON.stringify({ task: input.task, confirm: input.confirm === true }).slice(0, 200));
  const res = await fetch(env.OPERATOR_URL.replace(/\/+$/, "") + "/operate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (env.SHARED_TOKEN || "") },
    body: JSON.stringify({ task: input.task || "", sessionId: input.sessionId, confirm: input.confirm === true })
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { status: "error", error: text.slice(0, 300) }; }
  return JSON.stringify(data).slice(0, 6000);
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
  if (!bearerOk(request, env)) return json({ error: "unauthorized" }, 401, env);
  const log = (await env.ZERO_KV.get("audit", "json")) || [];
  return json({ audit: log.slice(-100).reverse() }, 200, env);
}

/* ---------- Proactive outbox + delivery ---------- */
async function queueProactive(env, kind, text) {
  const out = (await env.ZERO_KV.get("outbox", "json")) || [];
  out.push({ id: Date.now(), kind, text, ts: Date.now() });
  await env.ZERO_KV.put("outbox", JSON.stringify(out.slice(-50)));
}
async function pendingView(request, env) {
  if (!bearerOk(request, env)) return json({ error: "unauthorized" }, 401, env);
  const out = (await env.ZERO_KV.get("outbox", "json")) || [];
  await env.ZERO_KV.put("outbox", "[]");   // drain on read
  return json({ pending: out }, 200, env);
}
async function getSelfEmail(env) {
  let e = await env.ZERO_KV.get("self_email");
  if (e) return e;
  const p = await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/profile");
  e = p && p.emailAddress;
  if (e) await env.ZERO_KV.put("self_email", e);
  return e;
}
async function sendSelfEmail(env, subject, body) {
  const to = env.COMMANDER_EMAIL || await getSelfEmail(env);
  if (!to) return;
  const raw = buildRaw(to, subject, body);
  await gfetch(env, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }) });
}
// Deliver a proactive message: queue it for the app AND email it to the Commander.
async function deliver(env, kind, subject, text) {
  await queueProactive(env, kind, text);
  try { await sendSelfEmail(env, subject, text); } catch (e) { await audit(env, "deliver_email_error", String((e && e.message) || e)); }
  await audit(env, "proactive_" + kind, text.slice(0, 200));
}

/* ---------- Scheduler (cron) ---------- */
async function runScheduled(env) {
  try { await fireDueReminders(env); } catch (e) { await audit(env, "cron_reminders_error", String((e && e.message) || e)); }
  try { await maybeMorningBrief(env); } catch (e) { await audit(env, "cron_brief_error", String((e && e.message) || e)); }
}

async function fireDueReminders(env) {
  const arr = await loadReminders(env);
  const now = Date.now();
  const due = arr.filter(r => !r.fired && r.dueTs <= now);
  if (!due.length) return;
  for (const r of due) {
    await deliver(env, "reminder", "Gabby — Reminder", "Reminder, Commander: " + r.text);
    r.fired = true;
  }
  // keep pending + recently fired (prune anything fired more than 7 days ago)
  const keep = arr.filter(r => !r.fired || (now - r.dueTs) < 7 * 864e5);
  await putReminders(env, keep);
}

function localParts(env) {
  const tz = env.BRIEF_TZ || "Asia/Jerusalem";
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" });
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map(p => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: parseInt(parts.hour, 10) % 24 };
}
async function maybeMorningBrief(env) {
  const { date, hour } = localParts(env);
  const briefHour = parseInt(env.BRIEF_HOUR || "7", 10);
  if (hour !== briefHour) return;
  const last = await env.ZERO_KV.get("last_brief");
  if (last === date) return;
  await env.ZERO_KV.put("last_brief", date);   // claim the slot first to avoid double-send
  const brief = await generateBrief(env);
  await deliver(env, "brief", "Gabby — Morning Brief, Commander", brief);
}
async function generateBrief(env) {
  const system = SYSTEM + (await buildContext(env, "")) +
    "\n\nThis is an automated morning brief. Produce it now without asking questions.";
  const messages = [{ role: "user", content: "Generate my morning brief: today's calendar, the few emails that actually matter, and the top 3 priorities for today. Keep it tight and scannable." }];
  const { reply } = await runAgentLoop(env, messages, system);
  return reply;
}

/* ---------- Chat (Anthropic tool loop) ---------- */
async function buildContext(env, live) {
  const mem = await memorySummary(env);
  return (mem ? "\n\nWhat you remember about the Commander:\n" + mem : "")
    + (live ? "\n\nLive context from his device right now:\n" + live : "")
    + "\n\nCurrent time (ISO): " + new Date().toISOString();
}

async function runAgentLoop(env, messages, system) {
  let loop = 0;
  const visuals = [];
  while (loop++ < 8) {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1024, system, tools: TOOLS, messages })
    });
    const data = await resp.json();
    if (data.type === "error") throw new Error(JSON.stringify(data.error));
    messages.push({ role: "assistant", content: data.content });

    if (data.stop_reason === "tool_use") {
      const results = [];
      for (const block of data.content) {
        if (block.type === "tool_use") {
          // show_visuals is a side-channel: collect items for the HUD, don't hit a real API.
          if (block.name === "show_visuals") {
            const items = (block.input && Array.isArray(block.input.items)) ? block.input.items : [];
            for (const it of items) if (it && it.query) visuals.push({ label: String(it.label || it.query), query: String(it.query) });
            results.push({ type: "tool_result", tool_use_id: block.id, content: "Showing " + items.length + " visual(s) by your core." });
            continue;
          }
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
    return { reply: text || "(no response)", messages, visuals };
  }
  return { reply: "Stopped after too many steps, Commander.", messages, visuals };
}

async function chat(request, env) {
  if (!bearerOk(request, env)) return json({ error: "unauthorized" }, 401, env);
  const inb = await request.json();
  let messages = inb.messages;
  if (!messages && inb.text) messages = [{ role: "user", content: inb.text }];
  if (!Array.isArray(messages)) return json({ error: "no input" }, 400, env);

  // Stored long-term memory + the live device context the app sends each turn
  // (profile + situational awareness). The old brain dropped `inb.memory`.
  const live = (typeof inb.memory === "string") ? inb.memory.trim() : "";
  const system = SYSTEM + (await buildContext(env, live));

  const result = await runAgentLoop(env, messages, system);
  return json({ reply: result.reply, messages: result.messages, media: result.visuals || [] }, 200, env);
}
