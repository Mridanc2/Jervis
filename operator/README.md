# Gabby — Cloud Operator

The part of Gabby that **physically drives a web browser** to get things done
that have no API: navigate sites, read pages, fill forms, click through flows,
book and order. It runs a Claude tool-use loop against a real Chromium via
**Cloudflare Browser Rendering**.

The brain delegates to it through its `operate` tool, so from chat (or your
phone) you can say *"order my usual from the pizza place"* and Gabby actually
does it — stopping for your approval before anything irreversible.

## The safety gate (confirm before irreversible)

The operator is told, as a hard rule, to call `request_confirmation` **before**
any consequential action — purchase, payment, placing an order, sending,
deleting, or any committing submit. When it does:

1. It **keeps the browser session alive** (disconnect, not close) and returns
   `{ status: "confirm_required", question, sessionId }`.
2. The brain relays the question to you in plain language and waits.
3. Only after you approve does the brain call `operate` again with the same
   `sessionId` and `confirm: true`; the operator **reconnects to the same
   browser** and completes the action.

Navigating, searching, reading and filling fields (up to the committing click)
happen autonomously. Every step is written to an audit log (`GET /audit`).

## Setup

Requires the **Workers Paid** plan with **Browser Rendering** enabled.

```bash
cd operator
npm install

# 1) Create a KV namespace for the audit log; paste its id into wrangler.toml
wrangler kv namespace create gabby-operator

# 2) Secrets
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put SHARED_TOKEN          # SAME token the brain uses

# 3) Ship it
wrangler deploy
```

Then point the brain at it — set the brain Worker var:

```
OPERATOR_URL = "https://gabby-operator.<your-subdomain>.workers.dev"
```

and redeploy the brain. That's it — the `operate` tool is now live.

## Protocol

`POST /operate` (Bearer `SHARED_TOKEN`)

```jsonc
// start a task
{ "task": "On example.com, find X and add it to the cart (stop before paying)" }
// -> { "status": "done", "result": "...", "sessionId": "..." }
// -> { "status": "confirm_required", "question": "...", "pending": {...}, "sessionId": "..." }

// resume after approval
{ "sessionId": "...", "confirm": true, "task": "<original task>" }
```

`GET /audit` (Bearer) → recent operator actions.

## Status & limits

- **v1, text-driven.** The operator reasons from the page's text + a numbered
  list of interactive elements (no vision yet). Works well on structured sites;
  a screenshot/vision mode is the natural v2 for canvas-heavy or visual UIs.
- **Sessions** are kept alive up to 10 minutes — long enough for a confirmation
  round-trip, not for multi-hour pauses.
- **Needs live testing.** Browser Rendering can't run in a dev sandbox, so this
  wants a round of real-world tuning after deploy. Start it on low-stakes,
  read-only tasks (look something up, check a price) before anything that buys.

## Secure logins (encrypted session vault)

So the operator can act on sites you're signed into — without ever storing a
password.

**Security model**
- Sessions (cookies) are stored in `OP_KV` **AES-GCM encrypted** with a key
  derived from the `SESSION_KEY` secret. Set it first:
  `wrangler secret put SESSION_KEY` (any long random string).
- The vault **refuses to store anything if `SESSION_KEY` is unset** — no
  plaintext fallback.
- **No passwords are stored**, ever — only the resulting session cookies.
- On `navigate`, if a saved session exists for that host, its cookies are
  injected so the page loads already logged in.

**One-time login (capture a session)** — pick one:

1. **Live login + save_session (recommended).** Open a live Browser Rendering
   session, log in by hand, then have the operator persist it:
   ```bash
   wrangler browser create --keepAlive 300   # opens a session you can view/drive
   wrangler browser view                     # log in to the site in the live browser
   ```
   Then run an operate task on that site ending with the operator calling
   `save_session` — the cookies are captured and encrypted.

2. **Import cookies directly.** Export the site's cookies from a browser where
   you're logged in (DevTools → Application → Cookies; include httpOnly ones)
   and POST them:
   ```bash
   curl -X POST "$OPERATOR_URL/session/import" \
     -H "Authorization: Bearer $SHARED_TOKEN" -H "Content-Type: application/json" \
     -d '{ "host": "example.com", "cookies": [ { "name": "...", "value": "...", "domain": ".example.com", "path": "/" } ] }'
   ```

**Manage sessions**
- `GET /session/list` → hosts with a saved session.
- `DELETE /session?host=example.com` → forget a session.

**Caveats**
- Sessions expire as the site decides; re-capture when a task reports it's
  logged out.
- Sites with bot-detection or step-up 2FA on new IPs may still challenge the
  cloud browser. Start with friendlier sites.
- Treat `SESSION_KEY` like a master password — anyone with it + KV access can
  decrypt sessions.
