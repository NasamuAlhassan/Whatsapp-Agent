---
title: WA Agent
emoji: 📱
colorFrom: green
colorTo: blue
sdk: docker
app_port: 3000
pinned: false
---

# WhatsApp Group Agent

Watches your WhatsApp **groups** (never DMs) so you stop missing assignments, meetings,
documents and opportunities. It is **read-only**: it never sends anything to WhatsApp.

- **Instant Telegram alerts** for important group messages (deadlines, schedule changes, results, fees, opportunities).
- **Documents forwarded** (PDF/slides/Word/Excel) to Telegram; PDFs are also read so the alert says what's inside.
- **Hourly digest** of only the relevant parts of each group, with chit-chat dropped.
- **Tasks with deadlines**, reminders 24 h and 2 h before, `/done` to tick off.
- **Catch-up**: messages delivered after being offline are alerted as "missed while offline".
- **Dashboard** (password-protected): feed, digests, tasks, group mute/pin, Ask AI.
- Keyword matching works with no AI key; Groq (free) adds judgement, task and deadline extraction.

## Setup

1. **Telegram bot** — message [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token.
2. **Groq key** — free at <https://console.groq.com>.
3. **Database (cloud only)** — free [Turso](https://turso.tech) DB. `turso db create wa-agent`, then
   `turso db show wa-agent --url` and `turso db tokens create wa-agent`. This keeps your WhatsApp login across restarts.
4. Copy `.env.example` → `.env` and fill it in.

### Run locally
```bash
npm install
npm start          # open http://localhost:3000, sign in, link WhatsApp
```
Then open your bot in Telegram and send `/start`.

### Link WhatsApp
Dashboard shows a QR code. On your phone: WhatsApp → Settings → Linked devices → Link a device.
If you're on the same phone, set `USER_PHONE` and choose "Link with phone number instead" to use the 8-letter code.

### Deploy (free)
The app needs one always-running process, ~150 MB RAM, and outbound internet. No browser is required.

**Render (free web service)** — connect the repo, it picks up `render.yaml`; fill the secret env vars.
Free services sleep after 15 min without web traffic, so add a free
[UptimeRobot](https://uptimerobot.com) HTTP monitor on `https://<your-app>.onrender.com/healthz` every 5 min.
Because state lives in Turso, restarts lose nothing.

Any other host that runs a Docker image or `node index.js` works the same way.

## Telegram commands
`/status` `/digest` `/tasks` `/done <id>` `/groups` `/mute <name>` `/unmute <name>` `/ask <question>` `/help`

## Security notes
- Dashboard requires `DASHBOARD_PASSWORD` (the app refuses to start without it). Login uses a signed cookie; the WebSocket is authenticated and same-origin only.
- `/start` only registers the first chat; later `/start` from anyone else is ignored.
- WhatsApp access through unofficial libraries is against WhatsApp's terms. Read-only use keeps the risk low but not zero — use your own account knowingly.
- Message text from your groups is sent to Groq for analysis. Mute sensitive groups with `/mute`.
