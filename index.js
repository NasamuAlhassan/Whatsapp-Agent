// Startup order: database → server → telegram → digest scheduler → WhatsApp.
// The server comes up early so /healthz answers (and the dashboard shows the QR)
// even while WhatsApp is still connecting.
const config = require('./config');

const ts = () => new Date().toTimeString().slice(0, 8);
const log = (...a) => console.log(`[${ts()}]`, ...a);

async function main() {
  const db = require('./src/db');
  await db.init();
  log(`Database ready (${config.DATABASE_URL ? 'remote' : 'local file'})`);

  await require('./src/server').start();
  log(`Dashboard on http://localhost:${config.PORT}`);
  keepAwake();

  await require('./src/telegram').start();
  require('./src/digest').start();

  if (!config.GROQ_API_KEY) console.warn(`[${ts()}] Warning: GROQ_API_KEY not set. Using keyword matching only.`);

  try {
    await require('./src/whatsapp').start();
  } catch (err) {
    console.error(`[${ts()}] WhatsApp failed to start: ${err.message}`);
  }
}

// Free hosts (Render) stop an instance after ~15 minutes without inbound HTTP traffic,
// and a stopped agent misses group messages. Request our own public URL every 10
// minutes so the platform sees traffic. KEEP_AWAKE=0 turns it off.
function keepAwake() {
  const url = config.PUBLIC_URL;
  if (!/^https:\/\//.test(url) || process.env.KEEP_AWAKE === '0') return;
  let failures = 0;
  setInterval(async () => {
    try {
      const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      failures = 0;
    } catch (err) {
      if (++failures <= 3) console.error(`[${ts()}] keep-awake ping failed: ${err.message}`);
    }
  }, 10 * 60000);
  log(`Keep-awake ping on: ${url}/healthz every 10 min`);
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`${signal} — shutting down`);
  try { require('./src/digest').stop(); } catch {}
  try { require('./src/telegram').stop(); } catch {}
  try { await require('./src/whatsapp').destroy(); } catch {}
  try { require('./src/db').close(); } catch {}
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// One bad promise must not take the whole agent down.
process.on('unhandledRejection', (err) => console.error(`[${ts()}] unhandledRejection:`, err && err.message ? err.message : err));
process.on('uncaughtException', (err) => console.error(`[${ts()}] uncaughtException:`, err && err.stack ? err.stack : err));

main().catch((err) => {
  console.error(`[${ts()}] Startup failed: ${err.message}`);
  process.exit(1);
});
