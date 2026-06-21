// Gabby local runner
// ------------------
// A long-running process on YOUR machine. It dials OUT to the coordinator over a
// WebSocket (so your machine is never exposed to the internet), waits for tasks,
// and runs each one through the Claude Agent SDK — which can spawn sub-agents and
// use local tools (files, shell, MCP). Results stream back over the same socket.
//
//   phone (Gabby PWA)  ->  coordinator (cloud relay)  ->  THIS runner  ->  sub-agents
//
// Run locally:  npm run mock   (terminal 1)   then   npm start   (terminal 2)

import 'dotenv/config';
import os from 'node:os';
import WebSocket from 'ws';
import { query } from '@anthropic-ai/claude-agent-sdk';

const COORDINATOR_URL = process.env.COORDINATOR_URL || 'ws://localhost:8787';
const DEVICE_TOKEN    = process.env.DEVICE_TOKEN    || 'dev-token';
const WORK_DIR        = process.env.WORK_DIR        || process.cwd();
const MODEL           = process.env.MODEL           || 'sonnet';
const PERMISSION_MODE = process.env.PERMISSION_MODE || 'default';
const ALLOW_ALL       = process.env.ALLOW_ALL === '1';

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('✖ Missing ANTHROPIC_API_KEY. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- Safety gate ----------------------------------------------------------
// In 'default' permission mode the SDK only asks about tools that can change
// things (Bash/Write/Edit). canUseTool answers those asks programmatically so
// the headless runner never hangs — and blocks obviously destructive shell.
const DESTRUCTIVE = /\brm\s+-rf?\b|\bmkfs\b|\bdd\s+if=|:\(\)\s*\{|\bshutdown\b|\breboot\b|\bgit\s+push\s+--force\b|\bsudo\b|>\s*\/dev\/sd/i;
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'NotebookRead', 'TodoWrite']);

function gateTool(toolName, input) {
  if (ALLOW_ALL) return { behavior: 'allow' };
  if (READ_ONLY.has(toolName)) return { behavior: 'allow' };
  if (toolName === 'Bash') {
    const cmd = String(input?.command || '');
    if (DESTRUCTIVE.test(cmd)) {
      return { behavior: 'deny', message: 'Blocked a potentially destructive command. Set ALLOW_ALL=1 to override.' };
    }
    return { behavior: 'allow' };
  }
  // Write/Edit and the rest: allowed, but the agent's cwd is pinned to WORK_DIR.
  return { behavior: 'allow' };
}

// ---- Message helpers ------------------------------------------------------
// The SDK's message shapes vary by version; pull text out defensively.
function extractText(m) {
  if (typeof m.text === 'string') return m.text;
  const blocks = m.message?.content || m.content;
  if (Array.isArray(blocks)) return blocks.filter(b => b && b.type === 'text').map(b => b.text).join('');
  return '';
}

// ---- Task execution -------------------------------------------------------
async function runTask(ws, { id, prompt, options }) {
  log('▶ task', id, '—', JSON.stringify(prompt).slice(0, 70));
  try {
    const q = query({
      prompt: String(prompt || ''),
      options: {
        model: options?.model || MODEL,
        cwd: WORK_DIR,
        permissionMode: PERMISSION_MODE,
        canUseTool: (toolName, input) => gateTool(toolName, input),
        maxTurns: options?.maxTurns || 20,
        ...(options?.agents ? { agents: options.agents } : {}),
      },
    });

    let finalText = '';
    for await (const m of q) {
      if (m.type === 'assistant') {
        const t = extractText(m);
        if (t) { finalText = t; sendJson(ws, { type: 'chunk', id, text: t }); }
      } else if (m.type === 'result') {
        const text = (typeof m.result === 'string' && m.result) || finalText;
        sendJson(ws, { type: 'result', id, text, usage: m.usage || null, cost: m.total_cost_usd ?? null });
        log('✓ done', id, m.total_cost_usd != null ? `($${m.total_cost_usd})` : '');
        return;
      } else if (m.type === 'error') {
        sendJson(ws, { type: 'error', id, message: m.error || 'agent error' });
        return;
      }
    }
    sendJson(ws, { type: 'result', id, text: finalText }); // loop ended without a result message
  } catch (err) {
    log('✖ task error', id, err?.message);
    sendJson(ws, { type: 'error', id, message: String(err?.message || err) });
  }
}

// ---- Connection (with auto-reconnect) -------------------------------------
function sendJson(ws, obj) {
  try { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); } catch { /* ignore */ }
}

let reconnectDelay = 1000;

function connect() {
  const ws = new WebSocket(COORDINATOR_URL, { headers: { 'x-device-token': DEVICE_TOKEN } });

  ws.on('open', () => {
    reconnectDelay = 1000;
    sendJson(ws, { type: 'hello', token: DEVICE_TOKEN, name: os.hostname(), cwd: WORK_DIR });
    log('● connected to', COORDINATOR_URL, '(cwd', WORK_DIR + ')');
  });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'ping') return sendJson(ws, { type: 'pong' });
    if (msg.type === 'task') return runTask(ws, msg);
  });

  ws.on('close', () => {
    log('○ disconnected; retrying in', reconnectDelay + 'ms');
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  });

  ws.on('error', (e) => log('ws error:', e.message));
}

log('Gabby runner starting — model', MODEL, ALLOW_ALL ? '(ALLOW_ALL ON ⚠)' : '(safety gate on)');
connect();
