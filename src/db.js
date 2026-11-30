// Storage layer on libSQL: a local file by default, or a free hosted Turso database
// when DATABASE_URL is set. Hosted storage is what lets the agent survive restarts on
// hosts with a wiped disk (WhatsApp login + history live in the database).
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');
const config = require('../config');

let client = null;

const TIMEOUT_MS = 20000;

// Every request gets a deadline, so a stalled connection fails (and is retried)
// instead of hanging whatever is waiting on it.
function fetchWithTimeout(input, init = {}) {
  const t = AbortSignal.timeout(TIMEOUT_MS);
  const signal = init.signal && AbortSignal.any ? AbortSignal.any([init.signal, t]) : t;
  return fetch(input, { ...init, signal });
}

function makeClient() {
  if (config.DATABASE_URL) {
    // Turso over plain HTTPS requests rather than one long-lived WebSocket: each
    // call stands alone, so a dropped connection costs one retry, not a stuck stream.
    const url = config.DATABASE_URL.replace(/^libsql:\/\//, 'https://');
    return createClient({ url, authToken: config.DATABASE_AUTH_TOKEN || undefined, fetch: fetchWithTimeout });
  }
  const dir = path.join(__dirname, '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  return createClient({ url: 'file:' + path.join(dir, 'agent.db').replace(/\\/g, '/') });
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY,
     chat_id TEXT NOT NULL,
     chat_name TEXT,
     sender_name TEXT,
     sender_id TEXT,
     body TEXT,
     msg_type TEXT,
     file_name TEXT,
     file_size INTEGER,
     ts INTEGER NOT NULL,
     score INTEGER DEFAULT 0,
     relevant INTEGER DEFAULT 0,
     category TEXT,
     alerted INTEGER DEFAULT 0,
     digested INTEGER DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages(ts)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_digest ON messages(digested, ts)`,
  `CREATE TABLE IF NOT EXISTS groups (
     id TEXT PRIMARY KEY,
     name TEXT,
     muted INTEGER DEFAULT 0,
     pinned INTEGER DEFAULT 0,
     updated_at INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS summaries (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chat_name TEXT,
     summary TEXT,
     highlights TEXT,
     message_count INTEGER,
     period_start INTEGER,
     period_end INTEGER,
     created_at INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS tasks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     text TEXT,
     deadline_text TEXT,
     due_at INTEGER,
     source_group TEXT,
     source_sender TEXT,
     dedupe_key TEXT UNIQUE,
     completed INTEGER DEFAULT 0,
     reminder_stage INTEGER DEFAULT 0,
     created_at INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS news (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     text TEXT,
     category TEXT,
     source_group TEXT,
     dedupe_key TEXT UNIQUE,
     created_at INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS auth (k TEXT PRIMARY KEY, v TEXT)`,
];

async function init() {
  client = makeClient();
  await client.batch(SCHEMA, 'write');
}

function toObjects(rs) {
  return rs.rows.map((r) => {
    const o = {};
    rs.columns.forEach((c, i) => { o[c] = r[i]; });
    return o;
  });
}

// One retry for network failures (timeouts, resets). SQL errors are not retried.
const transient = (err) => /timeout|abort|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|network|5\d\d/i.test(`${err && err.name} ${err && err.message} ${err && err.code}`);
async function withRetry(fn) {
  try { return await fn(); } catch (err) {
    if (!transient(err)) throw err;
    await new Promise((r) => setTimeout(r, 1500));
    return fn();
  }
}

async function run(sql, args = []) {
  return withRetry(() => client.execute({ sql, args }));
}
async function all(sql, args = []) {
  return toObjects(await withRetry(() => client.execute({ sql, args })));
}
async function get(sql, args = []) {
  return (await all(sql, args))[0];
}
async function batch(statements) {
  // statements: [{ sql, args }]
  return withRetry(() => client.batch(statements, 'write'));
}

async function getKV(k) {
  const row = await get('SELECT v FROM kv WHERE k = ?', [k]);
  return row ? row.v : null;
}
async function setKV(k, v) {
  await run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', [k, String(v)]);
}

function close() {
  if (client) { client.close(); client = null; }
}

module.exports = { init, run, all, get, batch, getKV, setKV, close };
