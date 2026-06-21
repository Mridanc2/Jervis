# Gabby — Deploy Checklist

Everything built lives in the repo but only goes live when deployed. This is
the one ordered checklist. Do the **Required** steps to bring the core online;
the **Operator** section is optional (needs the Workers Paid plan).

There are three deployable parts:

| Part | Where | What it powers |
|---|---|---|
| **App** | GitHub Pages (`index.html`, `sw.js`) | The HUD, situational awareness, in-app proactive inbox |
| **Brain** | Cloudflare Worker `zero-brain` (`brain/`) | Memory, reminders, morning brief, inbox-management, persona, operator delegation |
| **Operator** | Cloudflare Worker `gabby-operator` (`operator/`) | Driving a real browser to do tasks |

---

## 1. App — GitHub Pages  *(Required, automatic)*

The app deploys from `main` via GitHub Pages — no action beyond merging.

- [ ] Confirm the site serves the latest `main`.
- [ ] Open the app and **hard-refresh once** (the service worker is
      network-first, so it self-updates after that).

That brings the situational-awareness HUD and the in-app proactive inbox live.

---

## 2. Brain — `zero-brain` Worker  *(Required)*

This is the important one: it lights up memory, reminders, the morning brief,
inbox-management, the broadened persona, and operator delegation.

- [ ] **Deploy the code.** Paste `brain/src/index.js` over the existing
      `zero-brain` Worker (dashboard), or from `brain/`:
      `wrangler deploy` (set the `ZERO_KV` id in `wrangler.toml` first).
      Bindings/secrets are unchanged: `ZERO_KV`, Google OAuth,
      `ANTHROPIC_API_KEY`, `SHARED_TOKEN`.

- [ ] **Re-authorize Google (one time).** Inbox-management and contacts need
      new scopes (`gmail.modify`, `contacts.readonly`). Visit once and approve:
      `https://zero-brain.<your-subdomain>.workers.dev/oauth/start`
      *Until you do this, archive/label/trash and contact search return a
      permission error (reading still works).*

- [ ] **(Optional) WhatsApp.** To let Gabby send WhatsApp, set up the
      WhatsApp Business Cloud API (Meta) and add secrets:
      `wrangler secret put WHATSAPP_TOKEN` and
      `wrangler secret put WHATSAPP_PHONE_ID`. Without these, the
      `send_whatsapp` tool simply reports it isn't configured.

- [ ] **Add the Cron Trigger** so reminders + the morning brief fire:
      Worker → **Triggers → Cron → `*/15 * * * *`**
      (or it's already in `wrangler.toml` if you deploy via wrangler).

- [ ] **(Optional) Vars:** `BRIEF_HOUR` (default `7`), `BRIEF_TZ`
      (default `Asia/Jerusalem`).

No app Settings change is needed — same URL, same token.

---

## 3. Operator — `gabby-operator` Worker  *(Optional, needs Workers Paid)*

Lets Gabby drive a real browser to complete tasks with no API.

- [ ] **Enable Browser Rendering** on the Cloudflare account (Workers Paid).
- [ ] From `operator/`:
  ```bash
  npm install
  wrangler kv namespace create gabby-operator   # paste id into wrangler.toml
  wrangler secret put ANTHROPIC_API_KEY
  wrangler secret put SHARED_TOKEN               # SAME token the brain uses
  wrangler deploy
  ```
- [ ] **Point the brain at it:** set the `zero-brain` var
      `OPERATOR_URL = "https://gabby-operator.<your-subdomain>.workers.dev"`
      and redeploy the brain.
- [ ] **Test on low-stakes tasks first** (look something up, check a price)
      before anything that spends money. Irreversible actions pause for your
      approval by design.

---

## 4. Verify it works

After steps 1–2:

- [ ] **Memory:** "remember: I prefer morning workouts" → in a fresh chat ask
      "when do I work out?" → she recalls it.
- [ ] **Persona:** "מה אני אוכל היום" → she answers (no "outside my
      jurisdiction").
- [ ] **Inbox:** "tidy my inbox — archive the promotions" → she sorts and
      reports what she changed.
- [ ] **Reminder:** "remind me in 5 minutes to drink water" → within ~15 min
      you get an email **and** an in-app message.
- [ ] **Audit trail:** open `…/audit` with header
      `Authorization: Bearer <SHARED_TOKEN>` → see everything she's done.

---

## Capability map (what each unlock requires)

| Capability | Needs |
|---|---|
| Persistent memory | Brain deploy |
| Reminders + morning brief | Brain deploy + Cron trigger |
| Personality fix | Brain deploy |
| Inbox-management | Brain deploy + **Google re-auth** |
| Contacts | Brain deploy + **Google re-auth** |
| WhatsApp send | Brain deploy + `WHATSAPP_TOKEN` / `WHATSAPP_PHONE_ID` |
| In-app proactive messages | App deploy + brain deploy |
| Operator (browser tasks) | Operator deploy + Browser Rendering + `OPERATOR_URL` |
| Operator vision (screenshots) | Operator deploy (on by default; `VISION=off` to disable) |
| Operator secure logins | Operator deploy + `SESSION_KEY` secret + one-time login capture (see operator/README.md) |

> Tip: the audit log (`/audit`) is your window into everything Gabby does
> autonomously — check it any time.
