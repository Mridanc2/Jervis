# Gabby — Brain (`zero-brain` Cloudflare Worker)

Gabby's server-side mind: it holds the keys and gives her real hands.
This is the **actual deployed `zero-brain`**, now version-controlled in the
repo (no secrets in code) and extended with **persistent memory**.

## What Gabby can already do

| Area | Tools |
|---|---|
| 📅 **Calendar** | `list_events`, `create_event`, `find_free_time` |
| 📧 **Gmail** | `search_email`, `draft_email`, `send_email`* |
| 📁 **Drive** | `search_drive` |
| 🧠 **Memory** | `recall_memory`, `save_memory`, `update_memory`, `forget_memory` |
| ⏰ **Reminders** *(new)* | `set_reminder`, `list_reminders`, `cancel_reminder` |

\* `send_email` only fires after you explicitly approve sending; by default she drafts.

## Proactivity (the scheduler)

A Cron Trigger (`*/15 * * * *`) runs the `scheduled()` handler even when no
one has the app open:

- **Reminders** — say "remind me tomorrow at 9 to call the accountant" and
  Gabby schedules it. The scheduler fires it at the due time.
- **Daily morning brief** — once a day at `BRIEF_HOUR` (local `BRIEF_TZ`),
  Gabby pulls today's calendar + the emails that matter and sends you the top
  3 priorities. She claims the day's slot before generating, so it never
  double-sends.

**Delivery** goes through two channels:

1. **Email to yourself** — sent via the connected Gmail account (defaults to
   that account's own address, or set `COMMANDER_EMAIL`). Reaches your phone
   even when the app is closed. This needs no app change.
2. **In-app outbox** — queued in KV and drained by `GET /pending`. The web/
   desktop app *can* poll this to show proactive messages in chat and pop a
   notification. That small `index.html` poller is a follow-up (kept out for
   now to avoid colliding with parallel edits) — email works today regardless.

## What's new in this version

1. **Persistent memory** in the existing `ZERO_KV` store (no new infra). Gabby
   decides on her own when to save/recall/update/forget durable facts about
   you — driven by Claude tool-use. It follows you across every device.
2. **Live device context now reaches her.** The app sends `memory` (your
   profile + the new situational-awareness signals) on every `/chat`; the old
   brain silently dropped it. Now it's injected into her context each turn.
3. **Audit log** in KV + `GET /audit` (Bearer-protected) — a transparent record
   of every action she takes (calendar writes, emails, memory edits). This is
   the safety floor for full autonomy: you can always see what she did.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/chat` | Main loop. `{ messages, memory? }`, `Authorization: Bearer <token>`. Returns `{ reply, messages }`. |
| `GET` | `/oauth/start` | Begin Google authorization (visit once). |
| `GET` | `/oauth/callback` | Google redirect target; stores the refresh token. |
| `GET` | `/audit` | Last 100 actions (Bearer-protected). |
| `GET` | `/` | Health check. |

## Bindings / configuration

| Name | Where | Purpose |
|---|---|---|
| `ZERO_KV` | KV binding | Google tokens + long-term memory + audit log |
| `ANTHROPIC_API_KEY` | secret | Claude API key |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | secrets | Google OAuth app |
| `SHARED_TOKEN` | secret | Bearer secret the app sends |
| `REDIRECT_URI` | var | `https://<worker>.workers.dev/oauth/callback` |
| `ALLOWED_ORIGIN` | var | e.g. `https://mridanc2.github.io` |

## Deploy

You currently maintain `zero-brain` by editing it in the Cloudflare dashboard.
To ship this version, **paste `src/index.js` over the existing Worker code**
(bindings/secrets are unchanged, so nothing else needs touching), or use
wrangler:

```bash
cd brain
# one-time: put your KV id into wrangler.toml ([[kv_namespaces]].id)
wrangler kv namespace list      # find the ZERO_KV id
wrangler deploy
```

No Settings change is needed in the app — same URL, same token. Memory and the
audit log start working immediately; existing calendar/mail/drive behaviour is
unchanged.
