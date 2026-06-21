# Gabby — Brain (Cloudflare Worker)

Gabby's server-side mind. This is the foundation that turns her from a chat
window into a partner that *acts*: it holds her credentials, runs an
**agentic tool-use loop**, and gives her **persistent memory** that follows
the Commander across every device.

It speaks the exact protocol the web/desktop app already expects, so once
it's deployed you just paste its URL + token into Gabby's ⚙ Settings.

## What it does (Phase 1)

- **Persistent memory** in Cloudflare **D1** (SQLite). Gabby decides, on her
  own, when to `save_memory`, `recall_memory`, `update_memory`,
  `forget_memory` — driven by Claude tool-use.
- **One-time import**: on first call it seeds D1 from whatever memory the app
  sends, so nothing is lost moving from `localStorage` to the cloud.
- **Audit log**: every memory write is recorded in an `audit_log` table.
  This is the safety floor for *full autonomy* — when destructive/outward
  tools are added later, they'll be gated and logged here, and you can read
  the trail (and pull the plug) any time.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/chat` | Main loop. Body `{ messages, memory? }`, header `Authorization: Bearer <token>`. Returns `{ reply, messages, usage, model }`. |
| `GET` | `/audit` | Last 100 audit entries (Bearer-protected). Your window into everything she's done. |
| `GET` | `/health` | Liveness check. |

## Deploy

```bash
cd brain
npm i -g wrangler          # if you don't have it
wrangler login

# 1) Create the memory database, then paste its id into wrangler.toml
wrangler d1 create gabby-memory
#   -> copy database_id into wrangler.toml ([[d1_databases]].database_id)

# 2) (optional) create the tables now; they're also auto-created on first call
wrangler d1 execute gabby-memory --remote --file=schema.sql

# 3) Set secrets (never committed)
wrangler secret put ANTHROPIC_API_KEY     # your sk-ant-... key
wrangler secret put SHARED_TOKEN          # any strong random string you choose

# 4) Ship it
wrangler deploy
```

Then in Gabby (⚙ Settings):

- **Brain URL** → the deployed `https://gabby-brain.<you>.workers.dev`
- **Token** → the same `SHARED_TOKEN` you set above

That's it — Gabby now thinks server-side and remembers permanently.

## Configuration

| Name | Where | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | secret | Claude API key (stays server-side, never in the browser) |
| `SHARED_TOKEN` | secret | Shared bearer secret the app sends |
| `MODEL` | `wrangler.toml` `[vars]` | Model id (default `claude-sonnet-4-6`) |
| `DB` | `wrangler.toml` d1 binding | The persistent-memory database |

## Why server-side?

Credentials and power must never live in a browser. The brain keeps the API
key and the action tools on the server, runs the agent loop, enforces the
audit trail, and (once deployed) runs 24/7 — so Gabby can remember and act
even when your laptop is closed. This is the seam every future capability
(calendar, mail, files, automations) plugs into: add a tool here, and she
can do it.
