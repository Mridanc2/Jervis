/**
 * Gabby — Cloud Operator (Cloudflare Worker + Browser Rendering)
 *
 * Drives a real Chromium to complete tasks a chat assistant can't: navigate
 * sites, read pages, fill forms, click through flows. Runs its own Claude
 * tool-use loop with browser actions.
 *
 * SAFETY: it must call request_confirmation BEFORE any irreversible action
 * (purchase, payment, delete, send, place order, irreversible submit). When it
 * does, the browser session is kept alive (disconnect, not close) and the call
 * returns { status: "confirm_required", sessionId, question }. A follow-up call
 * with { sessionId, confirm: true } reconnects to the SAME browser and finishes.
 *
 * Protocol:
 *   POST /operate  (Bearer SHARED_TOKEN)
 *     { task: string, sessionId?: string, confirm?: boolean }
 *     -> { status: "done", result, sessionId }
 *     -> { status: "confirm_required", question, pending, sessionId }
 *     -> { status: "error", error }
 *   GET  /audit    (Bearer) -> recent operator actions
 *   GET  /          -> health
 *
 * Bindings: BROWSER (Browser Rendering), OP_KV (audit). Secrets:
 * ANTHROPIC_API_KEY, SHARED_TOKEN. Var: MODEL.
 */

import puppeteer from "@cloudflare/puppeteer";

const MODEL_DEFAULT = "claude-sonnet-4-6";
const MAX_STEPS = 14;
const KEEP_ALIVE_MS = 600000; // 10 min — max; lets a confirmation round-trip reuse the session

const SYSTEM = `You are Gabby's Operator — the part of Gabby that physically drives a web browser to get things done for the Commander. You are precise, methodical and careful.

You complete the given task by calling browser tools one step at a time. After most actions you receive the page state as text (title, URL, visible text, a numbered list of interactive elements) AND a screenshot — use both. Prefer clicking elements by their number; when something is only visible in the screenshot and has no number (a canvas, a custom widget, an icon), use click_at with the pixel coordinates you see. Work from what you actually observe — never assume an element exists.

CRITICAL SAFETY RULE: before ANY irreversible or consequential action — completing a purchase, entering payment, placing an order, sending a message/email, deleting something, submitting a form that commits the Commander to something, or anything costing money — you MUST call request_confirmation first and then STOP. Do not click the final button yourself until you are re-invoked with confirmation. Navigating, searching, reading, and filling fields up to (but not including) the committing click are fine to do autonomously.

For sites the Commander has saved a login for, you start already logged in (cookies are restored automatically on navigate). If you complete a fresh login on a site, call save_session once so future tasks start authenticated. If a site shows a login wall and you have no session and no credentials, don't guess passwords — call finish and tell him the site needs a one-time login.

When the task is complete (or you've gathered what was asked), call finish with a clear, concise result. If you get stuck or a site blocks you, call finish and explain plainly.`;

const TOOLS = [
  { name: "navigate", description: "Go to a URL.", input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
  { name: "read_page", description: "Read the current page: title, URL, visible text, and a numbered list of interactive elements (links, buttons, inputs) you can click or type into.", input_schema: { type: "object", properties: {} } },
  { name: "click", description: "Click an interactive element by its number from read_page (preferred), or by visible text.", input_schema: { type: "object", properties: { index: { type: "number" }, text: { type: "string" } } } },
  { name: "click_at", description: "Click at pixel coordinates (x from left, y from top) — for things visible only in the screenshot with no element number.", input_schema: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] } },
  { name: "type_text", description: "Type into an input element by its number from read_page. Set submit=true to press Enter after.", input_schema: { type: "object", properties: { index: { type: "number" }, text: { type: "string" }, submit: { type: "boolean" } }, required: ["index", "text"] } },
  { name: "press", description: "Press a keyboard key (e.g. Enter, Tab, Escape).", input_schema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] } },
  { name: "scroll", description: "Scroll the page 'down' or 'up'.", input_schema: { type: "object", properties: { direction: { type: "string" } } } },
  { name: "request_confirmation", description: "Pause and ask the Commander to approve an irreversible/consequential action before doing it. Always call this before buying, paying, sending, deleting, or committing.", input_schema: { type: "object", properties: { action: { type: "string", description: "Short label, e.g. 'Place order for $42'" }, details: { type: "string", description: "What exactly will happen if approved." } }, required: ["action", "details"] } },
  { name: "save_session", description: "Persist the current site's login session (cookies, encrypted) so future tasks on this site start already logged in. Call this once you are logged in to a site.", input_schema: { type: "object", properties: {} } },
  { name: "finish", description: "End the task and report the outcome to the Commander.", input_schema: { type: "object", properties: { result: { type: "string" } }, required: ["result"] } },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors() });
    if (url.pathname === "/") return new Response("Gabby operator online.", { headers: cors() });

    if (!bearerOk(request, env)) return json({ error: "unauthorized" }, 401);

    if (url.pathname === "/audit" && request.method === "GET") {
      const log = (await env.OP_KV.get("audit", "json")) || [];
      return json({ audit: log.slice(-100).reverse() });
    }
    // ---- Session vault management ----
    if (url.pathname === "/session/list" && request.method === "GET") {
      return json({ hosts: (await env.OP_KV.get("session_hosts", "json")) || [] });
    }
    if (url.pathname === "/session/import" && request.method === "POST") {
      if (!env.SESSION_KEY) return json({ error: "SESSION_KEY not set — refusing to store a session unencrypted." }, 400);
      let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      if (!b.host || !Array.isArray(b.cookies)) return json({ error: "need { host, cookies:[...] }" }, 400);
      await saveSession(env, normHost(b.host), b.cookies);
      return json({ ok: true, host: normHost(b.host), cookies: b.cookies.length });
    }
    if (url.pathname === "/session" && request.method === "DELETE") {
      const host = normHost(url.searchParams.get("host") || "");
      if (!host) return json({ error: "need ?host=" }, 400);
      await env.OP_KV.delete("session:" + host);
      const hosts = ((await env.OP_KV.get("session_hosts", "json")) || []).filter(h => h !== host);
      await env.OP_KV.put("session_hosts", JSON.stringify(hosts));
      return json({ ok: true, removed: host });
    }
    if (url.pathname === "/operate" && request.method === "POST") {
      let body; try { body = await request.json(); } catch { return json({ error: "bad json" }, 400); }
      try { return json(await operate(env, body)); }
      catch (e) { return json({ status: "error", error: String((e && e.message) || e) }, 500); }
    }
    return json({ error: "not found" }, 404);
  }
};

function cors() {
  return { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization" };
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...cors() } });
}
function bearerOk(request, env) {
  const a = request.headers.get("Authorization") || "";
  return !env.SHARED_TOKEN || a === "Bearer " + env.SHARED_TOKEN;
}
async function audit(env, kind, detail) {
  try {
    const log = (await env.OP_KV.get("audit", "json")) || [];
    log.push({ ts: Date.now(), kind, detail });
    await env.OP_KV.put("audit", JSON.stringify(log.slice(-300)));
  } catch (e) { /* non-fatal */ }
}

/* ---------- Browser session (new or reused for a confirmation resume) ---------- */
async function getBrowser(env, sessionId) {
  if (sessionId) {
    try { return await puppeteer.connect(env.BROWSER, sessionId); } catch (e) { /* expired — fall through to new */ }
  }
  return await puppeteer.launch(env.BROWSER, { keep_alive: KEEP_ALIVE_MS });
}

/* ---------- The operator loop ---------- */
async function operate(env, body) {
  const task = String(body.task || "").trim();
  const resumeId = body.sessionId;
  const confirmed = body.confirm === true;
  if (!task && !resumeId) return { status: "error", error: "no task" };

  const browser = await getBrowser(env, resumeId);
  const sessionId = browser.sessionId ? browser.sessionId() : resumeId;

  const pages = await browser.pages();
  const page = pages[0] || await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  await audit(env, confirmed ? "operate_resume" : "operate_start", task.slice(0, 200));

  const messages = [{
    role: "user",
    content: confirmed
      ? `The Commander APPROVED the pending action. Resume and complete the task, performing the action you were about to confirm. Original task: ${task}`
      : `Task: ${task}`
  }];

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const data = await callClaude(env, messages);
      messages.push({ role: "assistant", content: data.content });

      const toolUses = (data.content || []).filter(b => b && b.type === "tool_use");
      if (!toolUses.length) {
        const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n").trim();
        await browser.close();
        return { status: "done", result: text || "(done)", sessionId };
      }

      const results = [];
      for (const tu of toolUses) {
        // finish
        if (tu.name === "finish") {
          await audit(env, "operate_done", String(tu.input.result || "").slice(0, 200));
          await browser.close();
          return { status: "done", result: tu.input.result || "(done)", sessionId };
        }
        // confirmation gate — pause unless this invocation is the approved resume
        if (tu.name === "request_confirmation" && !confirmed) {
          await audit(env, "confirm_required", JSON.stringify(tu.input).slice(0, 200));
          await browser.disconnect(); // keep the session alive for the resume
          return {
            status: "confirm_required",
            question: `Approve this? ${tu.input.action} — ${tu.input.details}`,
            pending: tu.input,
            sessionId
          };
        }
        if (tu.name === "request_confirmation" && confirmed) {
          results.push(tr(tu, "Already approved by the Commander — proceed."));
          continue;
        }
        // browser actions
        const out = await runBrowserTool(env, page, tu.name, tu.input || {});
        results.push(tr(tu, out));
      }
      messages.push({ role: "user", content: results });
    }
    await browser.close();
    return { status: "done", result: "Stopped after the step limit, Commander — partial progress only.", sessionId };
  } catch (e) {
    try { await browser.close(); } catch (_) {}
    await audit(env, "operate_error", String((e && e.message) || e).slice(0, 200));
    return { status: "error", error: String((e && e.message) || e), sessionId };
  }
}

function tr(tu, out) {
  // out can be a string, or { text, image } where image is base64 JPEG (vision).
  if (out && typeof out === "object" && out.text !== undefined) {
    const content = [{ type: "text", text: String(out.text) }];
    if (out.image) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: out.image } });
    return { type: "tool_result", tool_use_id: tu.id, content };
  }
  return { type: "tool_result", tool_use_id: tu.id, content: typeof out === "string" ? out : JSON.stringify(out).slice(0, 6000) };
}

function toBase64(buf) {
  const a = new Uint8Array(buf); let s = ""; const chunk = 0x8000;
  for (let i = 0; i < a.length; i += chunk) s += String.fromCharCode.apply(null, a.subarray(i, i + chunk));
  return btoa(s);
}
function fromBase64(b64) {
  const bin = atob(b64); const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a;
}
function normHost(h) { return String(h || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""); }

/* ---------- Encrypted session vault (AES-GCM; SESSION_KEY required) ---------- */
async function vaultKey(env) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.SESSION_KEY));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function encJSON(env, obj) {
  const key = await vaultKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({ iv: toBase64(iv), ct: toBase64(ct) });
}
async function decJSON(env, str) {
  const key = await vaultKey(env);
  const o = JSON.parse(str);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(o.iv) }, key, fromBase64(o.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function saveSession(env, host, cookies) {
  if (!env.SESSION_KEY) throw new Error("SESSION_KEY not set");
  await env.OP_KV.put("session:" + host, await encJSON(env, { cookies, savedAt: Date.now() }));
  const hosts = new Set((await env.OP_KV.get("session_hosts", "json")) || []);
  hosts.add(host);
  await env.OP_KV.put("session_hosts", JSON.stringify([...hosts]));
  await audit(env, "save_session", host);
}
async function loadSession(env, host) {
  if (!env.SESSION_KEY) return null;
  const blob = await env.OP_KV.get("session:" + host);
  if (!blob) return null;
  try { return await decJSON(env, blob); } catch (e) { return null; }
}
// Inject any saved cookies for a URL's host before navigation, so the page loads logged in.
async function restoreCookies(env, page, url) {
  try {
    const host = normHost(new URL(url).hostname);
    const s = await loadSession(env, host);
    if (s && Array.isArray(s.cookies) && s.cookies.length) {
      await page.setCookie(...s.cookies);
      await audit(env, "restore_session", host);
      return true;
    }
  } catch (e) {}
  return false;
}
// Page state for the model: text snapshot + a screenshot (vision), unless VISION=off.
async function stateResult(env, page) {
  const text = await readPage(page);
  let image = null;
  if (env.VISION !== "off") {
    try { image = toBase64(await page.screenshot({ type: "jpeg", quality: 55 })); } catch (e) {}
  }
  return { text, image };
}

async function callClaude(env, messages) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: env.MODEL || MODEL_DEFAULT, max_tokens: 1024, system: SYSTEM, tools: TOOLS, messages })
  });
  if (!res.ok) throw new Error("anthropic " + res.status + " " + (await res.text()).slice(0, 200));
  return await res.json();
}

/* ---------- Browser tools ---------- */
async function runBrowserTool(env, page, name, input) {
  try {
    if (name === "navigate") {
      await restoreCookies(env, page, input.url); // start logged in if we have a saved session
      await page.goto(input.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await audit(env, "navigate", input.url);
      return await stateResult(env, page);
    }
    if (name === "save_session") {
      const host = normHost(page.url());
      if (!env.SESSION_KEY) return "Can't save — SESSION_KEY isn't set on the operator.";
      const cookies = await page.cookies();
      await saveSession(env, host, cookies);
      return "Saved the login session for " + host + " (encrypted). Future tasks here start logged in.";
    }
    if (name === "read_page") return await stateResult(env, page);
    if (name === "click") {
      if (typeof input.index === "number") {
        const ok = await clickByIndex(page, input.index);
        if (!ok) return "No element #" + input.index + " found. Call read_page again.";
      } else if (input.text) {
        const ok = await clickByText(page, input.text);
        if (!ok) return "Couldn't find a clickable element with text: " + input.text;
      } else return "Provide index or text.";
      await settle(page);
      await audit(env, "click", JSON.stringify(input).slice(0, 120));
      return await stateResult(env, page);
    }
    if (name === "click_at") {
      await page.mouse.click(Number(input.x) || 0, Number(input.y) || 0);
      await settle(page);
      await audit(env, "click_at", input.x + "," + input.y);
      return await stateResult(env, page);
    }
    if (name === "type_text") {
      const ok = await typeByIndex(page, input.index, input.text, input.submit === true);
      if (!ok) return "No input #" + input.index + " found. Call read_page again.";
      await settle(page);
      await audit(env, "type", "#" + input.index);
      return await stateResult(env, page);
    }
    if (name === "press") {
      await page.keyboard.press(input.key || "Enter");
      await settle(page);
      return await stateResult(env, page);
    }
    if (name === "scroll") {
      const dy = (input.direction === "up") ? -800 : 800;
      await page.evaluate(y => window.scrollBy(0, y), dy);
      await settle(page, 400);
      return await stateResult(env, page);
    }
    return "Unknown tool " + name;
  } catch (e) {
    return "Action error: " + String((e && e.message) || e);
  }
}

async function settle(page, ms = 800) {
  try { await page.waitForNetworkIdle({ idleTime: 500, timeout: 6000 }); }
  catch (e) { await new Promise(r => setTimeout(r, ms)); }
}

// Tag interactive elements with data-op-index and return a compact snapshot.
async function readPage(page) {
  const data = await page.evaluate(() => {
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
    };
    const sel = 'a, button, input, textarea, select, [role="button"], [role="link"], [onclick]';
    const els = Array.from(document.querySelectorAll(sel)).filter(vis).slice(0, 120);
    const items = [];
    els.forEach((el, i) => {
      el.setAttribute("data-op-index", String(i));
      const tag = el.tagName.toLowerCase();
      let label = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.value || el.innerText || el.getAttribute("name") || el.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 80);
      const type = el.getAttribute("type") || "";
      items.push(`#${i} <${tag}${type ? " " + type : ""}> ${label}`);
    });
    const text = (document.body ? document.body.innerText : "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 3500);
    return { title: document.title, url: location.href, text, items };
  });
  return `URL: ${data.url}\nTITLE: ${data.title}\n\nINTERACTIVE ELEMENTS:\n${data.items.join("\n") || "(none found)"}\n\nVISIBLE TEXT:\n${data.text}`;
}

async function clickByIndex(page, index) {
  const handle = await page.$(`[data-op-index="${index}"]`);
  if (!handle) return false;
  try { await handle.click({ delay: 20 }); }
  catch (e) { await page.evaluate(el => el.click(), handle); }
  return true;
}
async function clickByText(page, text) {
  const handle = await page.evaluateHandle((t) => {
    const els = Array.from(document.querySelectorAll('a, button, [role="button"], [role="link"], input[type="submit"]'));
    const lc = t.toLowerCase();
    return els.find(e => (e.innerText || e.value || "").trim().toLowerCase().includes(lc)) || null;
  }, text);
  const el = handle.asElement();
  if (!el) return false;
  try { await el.click({ delay: 20 }); } catch (e) { await page.evaluate(x => x.click(), el); }
  return true;
}
async function typeByIndex(page, index, text, submit) {
  const handle = await page.$(`[data-op-index="${index}"]`);
  if (!handle) return false;
  await handle.click({ clickCount: 3 }); // select existing content
  await handle.type(String(text), { delay: 15 });
  if (submit) await page.keyboard.press("Enter");
  return true;
}
