// HTTP + WebSocket for the dashboard. Everything except /healthz requires a login.
// Read-only toward WhatsApp: there is deliberately no "send message" endpoint.
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const WebSocket = require('ws');
const config = require('../config');
const store = require('./store');
const bus = require('./bus');

const ts = () => new Date().toTimeString().slice(0, 8);
const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'",
  });
  next();
});

// ── Auth: signed session cookie ──────────────────────────────────────────────

const AUTH_ON = !!config.DASHBOARD_PASSWORD;
const SECRET = config.SESSION_SECRET || crypto.createHash('sha256').update('wa-agent|' + config.DASHBOARD_PASSWORD).digest('hex');
const COOKIE = 'wa_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;

const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const safeEq = (a, b) => {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};
function makeToken() {
  const exp = String(Date.now() + SESSION_MS);
  return `${exp}.${sign(exp)}`;
}
function validToken(tok) {
  if (!tok) return false;
  const [exp, sig] = String(tok).split('.');
  return !!exp && !!sig && safeEq(sig, sign(exp)) && Number(exp) > Date.now();
}
function cookieFrom(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}
function authed(req) { return !AUTH_ON || validToken(cookieFrom(req)); }

function requireAuth(req, res, next) {
  if (authed(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'unauthorized' });
  return res.redirect('/login');
}

// brute-force brake: 8 failures / 10 min / IP
const fails = new Map();
function tooMany(ip) {
  const f = (fails.get(ip) || []).filter((t) => Date.now() - t < 600000);
  fails.set(ip, f);
  return f.length >= 8;
}

// Public, no message content: connection state and counts only, for uptime checks
// and for diagnosing "no alerts" without signing in.
app.get('/healthz', (req, res) => {
  let wa = {};
  try { wa = require('./whatsapp').getStats(); } catch {}
  res.set('Cache-Control', 'no-store').json({ ok: true, ...wa });
});

// Design-system assets (CSS, wallpaper renderer, glass engine). Not sensitive, so no login needed.
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets'), { maxAge: 0, index: false }));

app.get('/login', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'login.html')));
app.post('/login', (req, res) => {
  const ip = req.ip;
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  const pw = String((req.body && req.body.password) || '');
  if (!AUTH_ON || safeEq(pw, config.DASHBOARD_PASSWORD)) {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.set('Set-Cookie', `${COOKIE}=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`);
    return res.json({ ok: true });
  }
  fails.get(ip).push(Date.now());
  res.status(401).json({ error: 'Wrong password' });
});
app.post('/logout', (req, res) => {
  res.set('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// ── Pages & API ──────────────────────────────────────────────────────────────

app.get('/', requireAuth, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (err) { console.error(`[${ts()}] [server] ${req.method} ${req.path}: ${err.message}`); res.status(500).json({ error: 'Something went wrong' }); }
};

app.get('/api/status', requireAuth, wrap(async () => {
  const wa = require('./whatsapp').getState();
  const telegram = require('./telegram');
  return {
    ...wa, qr: undefined, pairingCode: undefined,
    telegram: telegram.enabled,
    messagesToday: await store.messageCountToday(),
    digestEveryMinutes: config.DIGEST_INTERVAL_MINUTES,
    userName: config.USER_NAME,
  };
}));
app.get('/api/overview', requireAuth, wrap(async () => ({
  ...(await store.overview()),
  userName: config.USER_NAME,
  digestEveryMinutes: config.DIGEST_INTERVAL_MINUTES,
})));
app.get('/api/link', requireAuth, wrap(async () => {
  const s = require('./whatsapp').getState();
  return { connected: s.connected, qr: s.qr, pairingCode: s.pairingCode };
}));

app.get('/api/messages', requireAuth, wrap(async (req) =>
  store.recentMessages(Math.min(300, parseInt(req.query.limit, 10) || 100), { relevantOnly: req.query.relevant === '1' })));
app.get('/api/summaries', requireAuth, wrap(async () => store.getSummaries(40)));
app.get('/api/news', requireAuth, wrap(async () => store.getNews(40)));
app.get('/api/tasks', requireAuth, wrap(async (req) => store.getTasks({ onlyOpen: req.query.open === '1' })));
app.post('/api/tasks/:id/done', requireAuth, wrap(async (req) => {
  await store.setTaskCompleted(parseInt(req.params.id, 10), req.body?.done !== false);
  return { ok: true };
}));

app.get('/api/groups', requireAuth, wrap(async () => store.listGroups()));
app.post('/api/groups/:id', requireAuth, wrap(async (req) => {
  const id = decodeURIComponent(req.params.id);
  if (typeof req.body?.muted === 'boolean') await store.setGroupFlag(id, 'muted', req.body.muted);
  if (typeof req.body?.pinned === 'boolean') await store.setGroupFlag(id, 'pinned', req.body.pinned);
  return { ok: true };
}));

app.post('/api/ask', requireAuth, wrap(async (req) => {
  const q = String(req.body?.question || '').trim();
  if (!q) return { answer: 'Ask me something about your groups.' };
  const analyzer = require('./analyzer');
  return { answer: await analyzer.askQuestion(q, await store.messagesForQuestion()) };
}));
app.post('/api/digest/run', requireAuth, wrap(async () => {
  require('./digest').runDigest({ force: true });
  return { ok: true };
}));
// Digest for a chosen window. Body: { from, to } (epoch ms) or { text: "8am-12pm" },
// plus send: true to also post it to Telegram. Waits for the summary (up to ~1 min).
app.post('/api/digest/range', requireAuth, wrap(async (req) => {
  const tr = require('./timerange');
  const b = req.body || {};
  let range;
  if (b.text) range = tr.parseRange(b.text);
  else {
    const from = Number(b.from), to = Math.min(Number(b.to), Date.now());
    if (!Number.isFinite(from) || !Number.isFinite(to)) range = { error: 'Pick a start and an end.' };
    else if (from >= to) range = { error: 'The start must be before the end.' };
    else if (to - from > 7 * 86400000) range = { error: 'Pick a window of 7 days or less.' };
    else range = { from, to, label: tr.label(from, to) };
  }
  if (!range || range.error) return { error: range ? range.error : 'Pick a time window.' };
  const r = await require('./digest').runRangeDigest({ ...range, send: b.send === true });
  if (r.busy) return { error: 'A digest for another window is still being built. Try again in a minute.' };
  return r;
}));
app.post('/api/relink', requireAuth, wrap(async () => { await require('./whatsapp').relink(); return { ok: true }; }));

// ── WebSocket (cookie-authenticated at upgrade) ──────────────────────────────

server.on('upgrade', (req, socket, head) => {
  // Same-origin only: stops other sites from opening a socket with the user's cookie.
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) { socket.destroy(); return; }
  if (!authed(req)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const wa = require('./whatsapp').getState();
  ws.send(JSON.stringify({ type: 'status', data: { connected: wa.connected, hasQR: !!wa.qr, user: wa.user, groups: wa.groups } }));
});

bus.on('dashboard', (event) => {
  const payload = JSON.stringify(event);
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) { try { ws.send(payload); } catch {} }
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 30000);

// ── Lifecycle ────────────────────────────────────────────────────────────────

function start() {
  if (!AUTH_ON && !config.ALLOW_NO_AUTH) {
    return Promise.reject(new Error(
      'DASHBOARD_PASSWORD is not set. The dashboard exposes your group messages, so it will not start unprotected. ' +
      'Set DASHBOARD_PASSWORD (or ALLOW_NO_AUTH=true for local-only testing).'
    ));
  }
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.PORT, '0.0.0.0', () => resolve());
  });
}
function close() { clearInterval(heartbeat); return new Promise((r) => server.close(r)); }

module.exports = { start, close };
