// All reads/writes for app data. Keeps SQL out of the rest of the code.
const crypto = require('crypto');
const db = require('./db');
const config = require('../config');

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const normKey = (text, group) =>
  sha(`${(group || '').toLowerCase()}|${(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 90)}`);

// ── Groups ───────────────────────────────────────────────────────────────────

async function upsertGroup(id, name) {
  const now = Date.now();
  await db.run(
    `INSERT INTO groups (id, name, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    [id, name || id, now]
  );
}
async function getGroup(id) { return db.get('SELECT * FROM groups WHERE id = ?', [id]); }
async function listGroups() {
  return db.all(
    `SELECT g.id, g.name, g.muted, g.pinned,
            (SELECT COUNT(*) FROM messages m WHERE m.chat_id = g.id AND m.ts >= ?) AS recent_count,
            (SELECT COUNT(*) FROM messages m WHERE m.chat_id = g.id AND m.relevant = 1 AND m.ts >= ?) AS recent_relevant
       FROM groups g ORDER BY g.pinned DESC, g.name COLLATE NOCASE`,
    [Date.now() - 86400000, Date.now() - 86400000]
  );
}
async function setGroupFlag(id, flag, value) {
  if (!['muted', 'pinned'].includes(flag)) throw new Error('bad flag');
  await db.run(`UPDATE groups SET ${flag} = ? WHERE id = ?`, [value ? 1 : 0, id]);
}
async function setGroupFlagByName(fragment, flag, value) {
  if (!['muted', 'pinned'].includes(flag)) throw new Error('bad flag');
  const r = await db.run(`UPDATE groups SET ${flag} = ? WHERE lower(name) LIKE ?`, [value ? 1 : 0, `%${fragment.toLowerCase()}%`]);
  return r.rowsAffected;
}

// ── Messages ─────────────────────────────────────────────────────────────────

/** @returns {Promise<boolean>} true if the message was new */
async function saveMessage(m) {
  const r = await db.run(
    `INSERT OR IGNORE INTO messages
       (id, chat_id, chat_name, sender_name, sender_id, body, msg_type, file_name, file_size, ts, score)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.id, m.chatId, m.chatName, m.senderName, m.senderId, m.body, m.msgType,
     m.fileName || null, m.fileSize || null, m.ts, m.score || 0]
  );
  return r.rowsAffected > 0;
}
async function setAnalysis(id, { relevant, category }) {
  await db.run('UPDATE messages SET relevant = ?, category = ? WHERE id = ?', [relevant ? 1 : 0, category || null, id]);
}
async function markAlerted(id) { await db.run('UPDATE messages SET alerted = 1 WHERE id = ?', [id]); }

async function getUndigested(limit = 2000) {
  return db.all('SELECT * FROM messages WHERE digested = 0 ORDER BY ts ASC LIMIT ?', [limit]);
}
async function markDigested(ids) {
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    await db.run(`UPDATE messages SET digested = 1 WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk);
  }
}
async function recentMessages(limit = 100, { relevantOnly = false } = {}) {
  return db.all(
    `SELECT id, chat_id, chat_name, sender_name, body, msg_type, file_name, ts, score, relevant, category, alerted
       FROM messages ${relevantOnly ? 'WHERE relevant = 1' : ''} ORDER BY ts DESC LIMIT ?`,
    [limit]
  );
}
async function messagesForQuestion(limit = 250) {
  return db.all(
    `SELECT chat_name, sender_name, body, ts, relevant FROM messages
      WHERE ts >= ? AND body != '' ORDER BY ts DESC LIMIT ?`,
    [Date.now() - 7 * 86400000, limit]
  );
}
async function messageCountToday() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const row = await db.get('SELECT COUNT(*) AS c FROM messages WHERE ts >= ?', [d.getTime()]);
  return row ? Number(row.c) : 0;
}
/** Every stored message in [from, to), digested or not, oldest first. */
async function messagesBetween(from, to, limit = 6000) {
  return db.all('SELECT * FROM messages WHERE ts >= ? AND ts < ? ORDER BY ts ASC LIMIT ?', [from, to, limit]);
}
async function oldestMessageTs() {
  const r = await db.get('SELECT MIN(ts) t FROM messages');
  return r && r.t ? Number(r.t) : null;
}

async function purgeOld() {
  if (!config.RETENTION_DAYS) return;
  await db.run('DELETE FROM messages WHERE ts < ? AND digested = 1', [Date.now() - config.RETENTION_DAYS * 86400000]);
}

// ── Summaries ────────────────────────────────────────────────────────────────

async function saveSummary(s) {
  await db.run(
    `INSERT INTO summaries (chat_name, summary, highlights, message_count, period_start, period_end, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [s.chatName, s.summary || '', JSON.stringify(s.highlights || []), s.messageCount || 0,
     s.periodStart || null, s.periodEnd || null, Date.now()]
  );
}
async function getSummaries(limit = 30) {
  const rows = await db.all('SELECT * FROM summaries ORDER BY created_at DESC LIMIT ?', [limit]);
  return rows.map((r) => ({ ...r, highlights: safeJson(r.highlights, []) }));
}

// ── Tasks ────────────────────────────────────────────────────────────────────

/** @returns {Promise<{inserted:boolean, id:number|null}>} */
async function addTask(t) {
  const r = await db.run(
    `INSERT OR IGNORE INTO tasks (text, deadline_text, due_at, source_group, source_sender, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [t.text, t.deadlineText || null, t.dueAt || null, t.sourceGroup || null, t.sourceSender || null,
     normKey(t.text, t.sourceGroup), Date.now()]
  );
  const inserted = r.rowsAffected > 0;
  return { inserted, id: inserted && r.lastInsertRowid != null ? Number(r.lastInsertRowid) : null };
}
async function getTask(id) { return db.get('SELECT * FROM tasks WHERE id = ?', [id]); }

// ── Overview (dashboard home + /status) ──────────────────────────────────────

async function overview() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const since = d.getTime();
  const now = Date.now();
  const [today, important, open, groups, muted, last, upcoming] = await Promise.all([
    db.get('SELECT COUNT(*) AS c FROM messages WHERE ts >= ?', [since]),
    db.get('SELECT COUNT(*) AS c FROM messages WHERE ts >= ? AND relevant = 1', [since]),
    db.get('SELECT COUNT(*) AS c FROM tasks WHERE completed = 0'),
    db.get('SELECT COUNT(*) AS c FROM groups'),
    db.get('SELECT COUNT(*) AS c FROM groups WHERE muted = 1'),
    db.get('SELECT MAX(created_at) AS t FROM summaries'),
    db.all(`SELECT * FROM tasks WHERE completed = 0 AND due_at IS NOT NULL AND due_at > ?
             ORDER BY due_at ASC LIMIT 6`, [now - 3600000]),
  ]);
  const n = (row, k = 'c') => (row && row[k] != null ? Number(row[k]) : 0);
  return {
    messagesToday: n(today), importantToday: n(important), openTasks: n(open),
    groups: n(groups), mutedGroups: n(muted), lastDigestAt: last && last.t ? Number(last.t) : null,
    upcoming,
  };
}
async function getTasks({ onlyOpen = false } = {}) {
  return db.all(
    `SELECT * FROM tasks ${onlyOpen ? 'WHERE completed = 0' : ''}
      ORDER BY completed ASC, (due_at IS NULL) ASC, due_at ASC, created_at DESC LIMIT 200`
  );
}
async function setTaskCompleted(id, done = true) {
  await db.run('UPDATE tasks SET completed = ? WHERE id = ?', [done ? 1 : 0, id]);
}
async function tasksNeedingReminder(now = Date.now()) {
  // stage 0 → remind when due within 24h; stage 1 → remind when due within 2h
  return db.all(
    `SELECT * FROM tasks
      WHERE completed = 0 AND due_at IS NOT NULL AND due_at > ?
        AND ((reminder_stage = 0 AND due_at <= ?) OR (reminder_stage = 1 AND due_at <= ?))`,
    [now, now + 24 * 3600000, now + 2 * 3600000]
  );
}
async function setReminderStage(id, stage) { await db.run('UPDATE tasks SET reminder_stage = ? WHERE id = ?', [stage, id]); }

// ── News / opportunities ─────────────────────────────────────────────────────

async function addNews(n) {
  const r = await db.run(
    `INSERT OR IGNORE INTO news (text, category, source_group, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?)`,
    [n.text, n.category || 'General', n.sourceGroup || null, normKey(n.text, n.sourceGroup), Date.now()]
  );
  return { inserted: r.rowsAffected > 0 };
}
async function getNews(limit = 40) { return db.all('SELECT * FROM news ORDER BY created_at DESC LIMIT ?', [limit]); }

// ── Telegram chat id ─────────────────────────────────────────────────────────

async function getTelegramChatId() { return config.TELEGRAM_CHAT_ID || (await db.getKV('telegram_chat_id')); }
async function saveTelegramChatId(id) { await db.setKV('telegram_chat_id', id); }

function safeJson(s, fallback) { try { return JSON.parse(s); } catch { return fallback; } }

module.exports = {
  upsertGroup, getGroup, listGroups, setGroupFlag, setGroupFlagByName,
  saveMessage, setAnalysis, markAlerted, getUndigested, markDigested, recentMessages,
  messagesForQuestion, messageCountToday, purgeOld, messagesBetween, oldestMessageTs,
  saveSummary, getSummaries,
  addTask, getTask, getTasks, setTaskCompleted, tasksNeedingReminder, setReminderStage, overview,
  addNews, getNews,
  getTelegramChatId, saveTelegramChatId,
};
