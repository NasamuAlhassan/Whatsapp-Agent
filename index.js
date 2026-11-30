// Startup order: database → server → telegram → digest scheduler → WhatsApp.
// The server comes up early so /healthz answers (and the dashboard shows the QR)
// even while WhatsApp is still connecting.
const config = require('./config');

const ts = () => new Date().toTimeString().slice(0, 8);
const log = (...a) => console.log(`[${ts()}]`, ...a);

async function main() {
  const db = require('./src/db');
  await db.init();
  log(`✅ Database ready (${config.DATABASE_URL ? 'remote' : 'local file'})`);

  await require('./src/server').start();
  log(`✅ Dashboard on http://localhost:${config.PORT}`);

  await require('./src/telegram').start();
  require('./src/digest').start();

  if (!config.GROQ_API_KEY) console.warn(`[${ts()}] ⚠️  GROQ_API_KEY not set — using keyword matching only`);

  try {
    await require('./src/whatsapp').start();
  } catch (err) {
    console.error(`[${ts()}] ❌ WhatsApp failed to start: ${err.message}`);
  }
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
  console.error(`[${ts()}] ❌ Startup failed: ${err.message}`);
  process.exit(1);
});
