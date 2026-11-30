// Baileys auth state persisted in the database (instead of a folder on disk), so the
// WhatsApp login survives restarts and redeploys on hosts with an ephemeral filesystem.
//
// Memory first: every key is loaded once at startup and served from memory, and
// changes are written to the database in the background. Baileys decrypts and
// acknowledges messages one at a time behind a single lock; if a key read or write
// waited on a slow or stalled network call, every later message would queue behind
// it unacknowledged and WhatsApp would stop delivering. The database is only the
// durable copy, never on the message path.
const { initAuthCreds, BufferJSON, proto } = require('@whiskeysockets/baileys');
const db = require('./db');

const enc = (v) => JSON.stringify(v, BufferJSON.replacer);
const dec = (s) => JSON.parse(s, BufferJSON.reviver);
const ts = () => new Date().toTimeString().slice(0, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UPSERT = 'INSERT INTO auth (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v';

async function useDbAuthState() {
  const rows = await db.all('SELECT k, v FROM auth');
  const mem = new Map(rows.map((r) => [r.k, r.v])); // k → encoded JSON
  const creds = mem.has('creds') ? dec(mem.get('creds')) : initAuthCreds();

  // Write-behind queue: latest value per key (null = delete), flushed in batches.
  const pending = new Map();
  let timer = null;
  let flushing = null;
  let failures = 0;

  function put(k, encoded) {
    if (encoded == null) mem.delete(k); else mem.set(k, encoded);
    pending.set(k, encoded);
    if (!timer) timer = setTimeout(() => { timer = null; flush(); }, 250);
  }

  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      while (pending.size) {
        const items = [...pending.entries()].slice(0, 200);
        const stmts = items.map(([k, v]) => (v == null
          ? { sql: 'DELETE FROM auth WHERE k = ?', args: [k] }
          : { sql: UPSERT, args: [k, v] }));
        try {
          await db.batch(stmts);
          // Only drop entries that weren't changed again while this batch was in flight.
          for (const [k, v] of items) if (pending.get(k) === v) pending.delete(k);
          if (failures) console.log(`[${ts()}] [wa] key store: database writes recovered`);
          failures = 0;
        } catch (err) {
          failures++;
          if (failures <= 3 || failures % 20 === 0) console.error(`[${ts()}] [wa] key store: write failed (${err.message}), retrying; ${pending.size} pending`);
          await sleep(Math.min(30000, 1000 * 2 ** Math.min(failures, 5)));
        }
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out = {};
        for (const id of ids) {
          const raw = mem.get(`${type}-${id}`);
          if (raw == null) continue;
          let value = dec(raw);
          if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
          out[id] = value;
        }
        return out;
      },
      set: async (data) => {
        for (const type of Object.keys(data)) {
          for (const id of Object.keys(data[type])) {
            const value = data[type][id];
            put(`${type}-${id}`, value ? enc(value) : null);
          }
        }
      },
    },
  };

  return {
    state,
    saveCreds: async () => { put('creds', enc(state.creds)); },
    /** Write everything still pending (used on shutdown), giving up after `ms`. */
    flush: (ms = 8000) => Promise.race([flush(), sleep(ms)]),
    clear: async () => {
      clearTimeout(timer); timer = null;
      pending.clear(); mem.clear();
      await db.run('DELETE FROM auth');
    },
  };
}

module.exports = { useDbAuthState };
