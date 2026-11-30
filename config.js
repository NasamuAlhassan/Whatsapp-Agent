require('dotenv').config();

const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const bool = (v) => ['1', 'true', 'yes'].includes(String(v || '').toLowerCase());

const config = Object.freeze({
  // AI
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  GROQ_MODEL: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',

  // Telegram (delivery)
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || '', // optional: skips the /start step
  TELEGRAM_API_BASE: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, ''),
  TELEGRAM_POLLING: process.env.TELEGRAM_POLLING ? bool(process.env.TELEGRAM_POLLING) : true,

  // Critical-only push alerts via ntfy (optional). The topic acts like a password on public ntfy.sh.
  NTFY_TOPIC: process.env.NTFY_TOPIC || '',
  NTFY_SERVER: (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, ''),
  NTFY_TOKEN: process.env.NTFY_TOKEN || '',

  // About you (used in AI prompts)
  USER_NAME: process.env.USER_NAME || 'User',
  USER_BIO: process.env.USER_BIO || '',
  USER_PHONE: (process.env.USER_PHONE || '').replace(/\D/g, ''),
  // Your course codes (e.g. MATH220), read from COURSES or found in USER_BIO.
  // Messages that mention one of them are scored higher.
  COURSE_CODES: [...new Set(
    `${process.env.COURSES || ''} ${process.env.USER_BIO || ''}`.toUpperCase().match(/\b[A-Z]{3,5}\s?\d{3}[A-Z]?\b/g) || []
  )].map((c) => c.replace(/\s+/g, '')),

  // Scheduling
  DIGEST_INTERVAL_MINUTES: Math.max(5, int(process.env.DIGEST_INTERVAL_MINUTES, 60)),
  QUIET_START: process.env.QUIET_START || '23:00',
  QUIET_END: process.env.QUIET_END || '06:00',
  TZ_OFFSET_MINUTES: int(process.env.TZ_OFFSET_MINUTES, 0), // Ghana = UTC+0

  // Groups: comma-separated name fragments. Muted groups are stored but never alerted/summarised.
  MUTED_GROUPS: list(process.env.MUTED_GROUPS).map((s) => s.toLowerCase()),

  // Documents
  FORWARD_DOCUMENTS: process.env.FORWARD_DOCUMENTS ? bool(process.env.FORWARD_DOCUMENTS) : true,
  MAX_FILE_MB: int(process.env.MAX_FILE_MB, 20),

  // Server
  PORT: int(process.env.PORT, 3000),
  // Public address of the dashboard, used for "Open dashboard" buttons in Telegram.
  // Render provides RENDER_EXTERNAL_URL automatically.
  PUBLIC_URL: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''),
  DASHBOARD_PASSWORD: process.env.DASHBOARD_PASSWORD || '',
  ALLOW_NO_AUTH: bool(process.env.ALLOW_NO_AUTH), // local development only
  SESSION_SECRET: process.env.SESSION_SECRET || '',

  // Storage. Leave DATABASE_URL empty for a local file; use a Turso URL in the cloud.
  DATABASE_URL: process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL || '',
  DATABASE_AUTH_TOKEN: process.env.DATABASE_AUTH_TOKEN || process.env.TURSO_AUTH_TOKEN || '',

  // Keep message bodies this many days (0 = forever)
  RETENTION_DAYS: int(process.env.RETENTION_DAYS, 30),
});

module.exports = config;
