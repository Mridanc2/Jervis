// Gabby runner — direct serve mode (for the tunnel path)
// ------------------------------------------------------
// Runs a small HTTP server on your machine:
//   GET  /health  -> { ok: true }            (quick reachability check)
//   GET  /        -> a built-in phone page    (type a task, see the result)
//   POST /task    -> { text, usage, cost }    (Bearer DEVICE_TOKEN required)
//
// Expose it to your phone with a free Cloudflare tunnel (no account needed):
//   cloudflared tunnel --url http://localhost:8788
// then open the printed https://<random>.trycloudflare.com URL on your phone.

import 'dotenv/config';
import os from 'node:os';
import http from 'node:http';
import { query } from '@anthropic-ai/claude-agent-sdk';

const DEVICE_TOKEN   = process.env.DEVICE_TOKEN   || 'dev-token';
const WORK_DIR       = process.env.WORK_DIR       || process.cwd();
const MODEL          = process.env.MODEL          || 'sonnet';
const PERMISSION_MODE= process.env.PERMISSION_MODE|| 'default';
const ALLOW_ALL      = process.env.ALLOW_ALL === '1';
const SERVE_PORT     = process.env.SERVE_PORT     || 8788;

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('✖ Missing ANTHROPIC_API_KEY. Put it in .env first.');
  process.exit(1);
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- Safety gate (same policy as runner.mjs) ------------------------------
const DESTRUCTIVE = /\brm\s+-rf?\b|\bmkfs\b|\bdd\s+if=|:\(\)\s*\{|\bshutdown\b|\breboot\b|\bgit\s+push\s+--force\b|\bsudo\b|>\s*\/dev\/sd/i;
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'NotebookRead', 'TodoWrite']);

function gateTool(toolName, input) {
  if (ALLOW_ALL) return { behavior: 'allow' };
  if (READ_ONLY.has(toolName)) return { behavior: 'allow' };
  if (toolName === 'Bash') {
    const cmd = String(input?.command || '');
    if (DESTRUCTIVE.test(cmd)) return { behavior: 'deny', message: 'Blocked a potentially destructive command. Set ALLOW_ALL=1 to override.' };
    return { behavior: 'allow' };
  }
  return { behavior: 'allow' };
}

function extractText(m) {
  if (typeof m.text === 'string') return m.text;
  const blocks = m.message?.content || m.content;
  if (Array.isArray(blocks)) return blocks.filter(b => b && b.type === 'text').map(b => b.text).join('');
  return '';
}

async function runAgent(prompt) {
  const q = query({
    prompt: String(prompt || ''),
    options: {
      model: MODEL,
      cwd: WORK_DIR,
      permissionMode: PERMISSION_MODE,
      canUseTool: (toolName, input) => gateTool(toolName, input),
      maxTurns: 20,
    },
  });
  let text = '', usage = null, cost = null;
  for await (const m of q) {
    if (m.type === 'assistant') { const t = extractText(m); if (t) text = t; }
    else if (m.type === 'result') { text = (typeof m.result === 'string' && m.result) || text; usage = m.usage || null; cost = m.total_cost_usd ?? null; }
    else if (m.type === 'error') { throw new Error(m.error || 'agent error'); }
  }
  return { text, usage, cost };
}

// ---- Built-in phone page (token injected so it "just works" over the tunnel) ----
const PAGE = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
<title>Gabby · your machine</title>
<style>
  :root{--cyan:#00e5ff;}
  *{box-sizing:border-box;}
  body{margin:0;background:#02060c;color:#dffaff;font-family:system-ui,Segoe UI,Roboto,sans-serif;
    padding:20px;max-width:680px;margin:0 auto;}
  h1{font-size:16px;letter-spacing:4px;color:var(--cyan);font-weight:600;margin:6px 0 2px;}
  #status{font-size:12px;color:rgba(120,200,230,.7);margin-bottom:16px;}
  textarea{width:100%;min-height:90px;background:rgba(4,14,20,.7);color:#dffaff;
    border:1px solid rgba(0,229,255,.35);border-radius:12px;padding:12px;font-size:15px;outline:none;}
  button{margin-top:10px;width:100%;background:rgba(0,229,255,.15);color:#dffaff;
    border:1px solid rgba(0,229,255,.45);border-radius:12px;padding:12px;font-size:14px;letter-spacing:1px;cursor:pointer;}
  button:disabled{opacity:.5;}
  pre{white-space:pre-wrap;word-break:break-word;background:rgba(6,16,22,.7);
    border:1px solid rgba(0,229,255,.2);border-radius:12px;padding:14px;margin-top:16px;font-size:14px;line-height:1.5;min-height:40px;}
</style></head><body>
<h1>GABBY · YOUR MACHINE</h1>
<div id="status">checking…</div>
<textarea id="p" placeholder="Tell your machine what to do…"></textarea>
<button id="go">Run on my machine</button>
<pre id="out"></pre>
<script>
  var TOKEN=${JSON.stringify(DEVICE_TOKEN)};
  var out=document.getElementById('out');
  var status=document.getElementById('status');
  var go=document.getElementById('go');
  fetch('/health',{headers:{'ngrok-skip-browser-warning':'true'}}).then(function(r){return r.json();}).then(function(d){
    status.textContent = d.ok ? ('● connected to '+d.name) : 'no runner';
  }).catch(function(){ status.textContent='✖ cannot reach machine'; });
  go.onclick=async function(){
    var p=document.getElementById('p').value.trim(); if(!p) return;
    go.disabled=true; out.textContent='thinking…';
    try{
      var r=await fetch('/task',{method:'POST',
        headers:{'content-type':'application/json','authorization':'Bearer '+TOKEN,'ngrok-skip-browser-warning':'true'},
        body:JSON.stringify({prompt:p})});
      var d=await r.json();
      out.textContent = d.error ? ('error: '+d.error) : (d.text + (d.cost!=null ? ('\\n\\n($'+d.cost+')') : ''));
    }catch(e){ out.textContent='error: '+e.message; }
    go.disabled=false;
  };
</script></body></html>`;

// ---- HTTP server ----------------------------------------------------------
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, name: os.hostname() }));
  }

  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }

  if (req.method === 'POST' && req.url === '/task') {
    if ((req.headers['authorization'] || '') !== 'Bearer ' + DEVICE_TOKEN) {
      res.writeHead(401, { ...CORS, 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100000) req.destroy(); });
    req.on('end', async () => {
      let prompt = ''; try { prompt = JSON.parse(body).prompt || ''; } catch { /* ignore */ }
      if (!prompt) {
        res.writeHead(400, { ...CORS, 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: 'no prompt' }));
      }
      log('▶ task:', prompt.slice(0, 70));
      try {
        const out = await runAgent(prompt);
        res.writeHead(200, { ...CORS, 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
        log('✓ done', out.cost != null ? `($${out.cost})` : '');
      } catch (err) {
        log('✖ error', err?.message);
        res.writeHead(500, { ...CORS, 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: String(err?.message || err) }));
      }
    });
    return;
  }

  res.writeHead(404, CORS); res.end('not found');
});

server.listen(SERVE_PORT, () => {
  log(`Gabby serving on http://localhost:${SERVE_PORT}  (model ${MODEL}${ALLOW_ALL ? ', ALLOW_ALL ⚠' : ''})`);
  log('Expose to your phone:  cloudflared tunnel --url http://localhost:' + SERVE_PORT);
});
