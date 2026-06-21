# Gabby Local Runner

The "hands" of the hybrid. Gabby's **brain** lives in the cloud (your zero-brain
Worker) so she's always reachable from your phone. This **runner** lives on your
machine, where the real power is: it runs tasks through the **Claude Agent SDK**,
which can spawn **sub-agents** and use local tools (files, shell, MCP).

```
  phone (Gabby PWA)
        │   talk / ask
        ▼
  coordinator  ── cloud relay (your zero-brain Worker) ──┐  always-on, public
        │                                                │
        │  relays the task down an OPEN socket           │
        ▼                                                │
  THIS runner  ── your machine, dials OUT to the relay ──┘  never exposed
        │
        ├─ Claude Agent SDK  (the harness: agent loop, tools, context)
        └─ sub-agents        (spawned per task, full local access)
```

**Why this shape?**
- The runner **dials out** to the coordinator over a WebSocket, so your machine
  sits behind your firewall/NAT and is never exposed to the internet.
- The Worker can't be the harness — Cloudflare Workers have no filesystem or
  child processes. So the Worker stays a dumb relay; the runner does the work.

---

## Try it locally (no cloud needed)

You can test the whole loop on your machine with the included **mock coordinator**.

```bash
cd runner
cp .env.example .env          # then put your ANTHROPIC_API_KEY in .env
npm install

# terminal 1 — the stand-in relay + a prompt to type tasks into
npm run mock

# terminal 2 — the runner
npm start
```

Now type a task in terminal 1, e.g.:

```
💬 task for Gabby > list the files in this folder and summarize what this project is
```

You'll see the agent's output stream back. Try one that uses sub-agents:

```
💬 task for Gabby > explore this repo with a sub-agent and report its structure
```

### Safety
- Default `PERMISSION_MODE=default` + the gate in `runner.mjs` block obviously
  destructive shell (`rm -rf`, `sudo`, `git push --force`, …). Read-only tools
  always run; edits/writes run inside `WORK_DIR`.
- `ALLOW_ALL=1` removes the gate. Only use it when you fully trust the sender.
- Keep `WORK_DIR` scoped to a project folder, not your home directory.

---

## Talk to your machine from your phone (tunnel path)

The fastest way to reach the runner from your phone — no cloud relay needed.

```bash
# 1. start the serve-mode server (uses your .env)
npm run serve            # listens on http://localhost:8788

# 2. in another terminal, expose it with a free Cloudflare tunnel
#    (install once: `winget install --id Cloudflare.cloudflared` on Windows)
cloudflared tunnel --url http://localhost:8788
```

`cloudflared` prints a public URL like `https://something-random.trycloudflare.com`.
Open that on your **phone** — you'll get a built-in page where you type a task and
it runs on your machine. `GET /health` is a quick reachability check.

- The page talks to `POST /task` with the `DEVICE_TOKEN` from your `.env`.
- The tunnel URL is unguessable and the endpoint is token-gated, but treat this as
  a **test** convenience: keep `ALLOW_ALL=0` and `WORK_DIR` scoped to a project folder.
- Your PC must be on with both commands running. The always-on cloud relay below
  removes that requirement later.

## A STABLE link (so the 🖥 URL survives restarts)

`cloudflared`'s quick tunnel gives a new random URL every run, so you'd have to
re-paste it into Gabby each time. Two ways to get a permanent URL:

### Option A — ngrok free static domain (recommended, no domain needed)
1. Sign up free at https://ngrok.com and install ngrok
   (`winget install ngrok` on Windows, or download it).
2. `ngrok config add-authtoken <your-token>` (token from the ngrok dashboard).
3. In the ngrok dashboard → **Domains**, reserve your **one free** static domain
   (e.g. `gabby-idan.ngrok-free.app`).
4. In `.env` set:
   ```
   TUNNEL=ngrok
   NGROK_DOMAIN=gabby-idan.ngrok-free.app
   ```
5. Start everything with one command:
   ```
   .\start.ps1
   ```
   It launches the server + the tunnel, and prints your stable URL. Paste
   `https://gabby-idan.ngrok-free.app` into Gabby's Machine URL **once** — done.

### Option B — Cloudflare named tunnel
If you own a domain on Cloudflare, create a named tunnel in the Zero Trust
dashboard and route a hostname to `http://localhost:8788`. Stable, but needs a
domain you control.

### One-command start
`start.ps1` reads `.env` and launches the server + the tunnel (cloudflared or
ngrok) together, so you don't juggle two terminals:
```
.\start.ps1
```

## Wiring the real coordinator (later, always-on)

The runner speaks a tiny JSON protocol over one WebSocket. To replace the mock
with your Worker, the Worker needs to:

1. **Accept the runner socket** at e.g. `wss://…/runner`, checking the
   `x-device-token` header against your secret. (Cloudflare: use a Durable
   Object so one DO instance holds the open socket.)
2. **On a phone message**, forward `{ type:'task', id, prompt }` down that socket.
3. **Relay back** the `chunk` / `result` / `error` messages to the phone
   (SSE or a phone-side WebSocket) so replies stream into the Gabby UI.

### Protocol

| Direction | Message |
|---|---|
| runner → coord | `{ type:'hello', token, name, cwd }` on connect |
| coord → runner | `{ type:'task', id, prompt, options? }` |
| runner → coord | `{ type:'chunk', id, text }` (streamed, 0+ times) |
| runner → coord | `{ type:'result', id, text, usage, cost }` (once, terminal) |
| runner → coord | `{ type:'error', id, message }` (terminal) |
| coord ↔ runner | `{ type:'ping' }` / `{ type:'pong' }` keepalive |

`options` may include `{ model, maxTurns, agents }`, where `agents` is an inline
sub-agent map (`{ name: { description, prompt, tools?, model? } }`).

> The Worker side lives in the **zero-brain** repo, which isn't part of this repo.
> When you're ready, give me access to it and I'll add the relay + phone streaming.
