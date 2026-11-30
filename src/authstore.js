// Baileys auth state persisted in the database (instead of a folder on disk), so the
// WhatsApp login survives restarts and redeploys on hosts with an ephemeral filesystem.
const { initAuthCreds, BufferJSON, proto } = require('@whiskeysockets/baileys');
const db = require('./db');

const enc = (v) => JSON.stringify(v, BufferJSON.replacer);
const dec = (s) => JSON.parse(s, BufferJSON.reviver);

async function readKey(k) {
  const row = await db.get('SELECT v FROM auth WHERE k = ?', [k]);
  return row ? dec(row.v) : null;
}
function writeStmt(k, v) {
  return { sql: 'INSERT INTO auth (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', args: [k, enc(v)] };
}
function deleteStmt(k) {
  return { sql: 'DELETE FROM auth WHERE k = ?', args: [k] };
}

async function useDbAuthState() {
  const creds = (await readKey('creds')) || initAuthCreds();

  const state = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out = {};
        if (!ids.length) return out;
        const marks = ids.map(() => '?').join(',');
        const rows = await db.all(`SELECT k, v FROM auth WHERE k IN (${marks})`, ids.map((id) => `${type}-${id}`));
        const byKey = new Map(rows.map((r) => [r.k, r.v]));
        for (const id of ids) {
          const raw = byKey.get(`${type}-${id}`);
          if (raw == null) continue;
          let value = dec(raw);
          if (type === 'app-state-sync-key' && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
          out[id] = value;
        }
        return out;
      },
      set: async (data) => {
        const stmts = [];
        for (const type of Object.keys(data)) {
          for (const id of Object.keys(data[type])) {
            const value = data[type][id];
            stmts.push(value ? writeStmt(`${type}-${id}`, value) : deleteStmt(`${type}-${id}`));
          }
        }
        if (stmts.length) await db.batch(stmts);
      },
    },
  };

  return {
    state,
    saveCreds: async () => { await db.batch([writeStmt('creds', state.creds)]); },
    clear: async () => { await db.run('DELETE FROM auth'); },
  };
}

module.exports = { useDbAuthState };
