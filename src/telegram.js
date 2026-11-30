// Telegram delivery + remote control, using plain HTTPS (fetch). No bot library, so
// TELEGRAM_API_BASE can point at a relay if the host cannot reach api.telegram.org.
const config = require('../config');
const store = require('./store');

const ts = () => new Date().toTimeString().slice(0, 8);
const TOKEN = config.TELEGRAM_BOT_TOKEN;
const enabled = !!TOKEN;

let chatId = null;
let waConnected = false;
let lastDigestAt = null;
let polling = false;
let pollOffset = 0;

// ── Low-level API ────────────────────────────────────────────────────────────

async function api(method, body, { form = false, timeoutMs = 35000 } = {}) {
  if (!enabled) return null;
  const url = `${config.TELEGRAM_API_BASE}/bot${TOKEN}/${method}`;
  const init = form
    ? { method: 'POST', body }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) {
    const err = new Error(`${method}: ${json.description || res.status}`);
    err.code = json.error_code || res.status;
    throw err;
  }
  return json.result;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── Quiet hours: never dropped, just delivered without a sound ───────────────

function toMinutes(str) {
  const [h, m] = String(str).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
function isQuietHours() {
  const d = new Date(Date.now() + config.TZ_OFFSET_MINUTES * 60000);
  const now = d.getUTCHours() * 60 + d.getUTCMinutes();
  const a = toMinutes(config.QUIET_START);
  const b = toMinutes(config.QUIET_END);
  if (a === b) return false;
  return a < b ? now >= a && now < b : now >= a || now < b;
}

// ── Sending ──────────────────────────────────────────────────────────────────

async function resolveChatId() {
  if (!chatId) chatId = await store.getTelegramChatId();
  return chatId;
}

function chunk(text, max = 3900) {
  if (text.length <= max) return [text];
  const parts = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if ((cur + '\n' + line).length > max) { parts.push(cur); cur = line.slice(0, max); }
    else cur = cur ? cur + '\n' + line : line;
  }
  if (cur) parts.push(cur);
  return parts;
}

async function sendHtml(text, { silent } = {}) {
  if (!enabled) return false;
  const id = await resolveChatId();
  if (!id) { console.warn(`[${ts()}] [telegram] no chat id yet — send /start to your bot`); return false; }
  const disable_notification = silent ?? isQuietHours();
  let ok = true;
  for (const part of chunk(text)) {
    try {
      await api('sendMessage', { chat_id: id, text: part, parse_mode: 'HTML', disable_web_page_preview: true, disable_notification });
    } catch (err) {
      ok = false;
      console.error(`[${ts()}] [telegram] send failed: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return ok;
}

async function sendFile(buffer, fileName, captionHtml, { silent } = {}) {
  if (!enabled) return false;
  const id = await resolveChatId();
  if (!id) return false;
  try {
    const form = new FormData();
    form.append('chat_id', String(id));
    form.append('document', new Blob([buffer]), fileName || 'file');
    if (captionHtml) { form.append('caption', captionHtml.slice(0, 1000)); form.append('parse_mode', 'HTML'); }
    form.append('disable_notification', String(silent ?? isQuietHours()));
    await api('sendDocument', form, { form: true, timeoutMs: 120000 });
    return true;
  } catch (err) {
    console.error(`[${ts()}] [telegram] sendDocument failed: ${err.message}`);
    return false;
  }
}

const CATEGORY_LABEL = {
  academic: 'Academic', schedule: 'Schedule', opportunity: 'Opportunity',
  payment: 'Payment', document: 'Document', other: 'Notice', general: 'Notice',
};

function fmtWhen(msTs) {
  return new Date(msTs + config.TZ_OFFSET_MINUTES * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

/** Instant alert for one relevant message. */
async function sendAlert(msg, assessment) {
  const label = CATEGORY_LABEL[assessment?.category] || 'Notice';
  const ageMin = Math.round((Date.now() - msg.ts) / 60000);
  const late = ageMin > 15 ? `\n<i>Received while offline, ${ageMin >= 120 ? Math.round(ageMin / 60) + ' hours' : ageMin + ' minutes'} ago</i>` : '';
  let text = `<b>${label}</b> | ${esc(msg.chatName)}\n<i>${esc(msg.senderName)}, ${fmtWhen(msg.ts)}</i>${late}\n`;
  if (assessment?.summary) text += `\n<b>${esc(assessment.summary)}</b>\n`;
  const body = (msg.body || '').trim();
  if (body) text += `\n${esc(body.length > 1500 ? body.slice(0, 1500) + '...' : body)}`;
  if (msg.fileName) text += `\nAttachment: ${esc(msg.fileName)}`;
  if (assessment?.task?.text) {
    text += `\n\n<b>To do:</b> ${esc(assessment.task.text)}`;
    if (assessment.task.deadlineText) text += ` (${esc(assessment.task.deadlineText)})`;
  }
  return sendHtml(text);
}

/** Hourly digest. `groups` = [{chatName, summary, highlights, tasks, messageCount}] */
async function sendDigest(groups, { periodStart, periodEnd } = {}) {
  const hhmm = (t) => new Date(t + config.TZ_OFFSET_MINUTES * 60000).toISOString().slice(11, 16);
  const range = periodStart && periodEnd ? `${hhmm(periodStart)} to ${hhmm(periodEnd)}` : hhmm(Date.now());
  let text = `<b>Group digest</b> (${range})\n`;
  for (const g of groups) {
    text += `\n<b>${esc(g.chatName)}</b> <i>(${g.messageCount} messages)</i>\n`;
    if (g.summary) text += `${esc(g.summary)}\n`;
    for (const h of g.highlights || []) {
      text += `- ${CATEGORY_LABEL[h.category] || 'Notice'}: ${esc(h.text)}${h.sender ? ` <i>(${esc(h.sender)})</i>` : ''}\n`;
    }
    for (const t of g.tasks || []) {
      text += `- To do: ${esc(t.text)}${t.deadlineText ? ` <i>(${esc(t.deadlineText)})</i>` : ''}\n`;
    }
  }
  lastDigestAt = Date.now();
  return sendHtml(text);
}

async function sendReminder(task, hoursLeft) {
  const left = hoursLeft >= 3 ? `${Math.round(hoursLeft)} hours` : `${Math.max(1, Math.round(hoursLeft * 60))} minutes`;
  return sendHtml(
    `<b>Reminder: due in about ${left}</b>\n${esc(task.text)}\n<i>${esc(task.source_group || '')}${task.deadline_text ? ', ' + esc(task.deadline_text) : ''}</i>\n\nMark done: /done ${task.id}`
  );
}

// ── Commands (only from the registered chat) ─────────────────────────────────

async function reply(text) { return sendHtml(text, { silent: false }); }

async function handleCommand(msg) {
  const text = (msg.text || '').trim();
  const from = String(msg.chat.id);
  if (!text.startsWith('/')) return;
  const [cmdRaw, ...rest] = text.split(/\s+/);
  const cmd = cmdRaw.split('@')[0].toLowerCase();
  const arg = rest.join(' ').trim();

  if (cmd === '/start') {
    const existing = await resolveChatId();
    if (existing && String(existing) !== from) {
      console.warn(`[${ts()}] [telegram] ignored /start from unknown chat ${from}`);
      return;
    }
    if (!existing) { await store.saveTelegramChatId(from); chatId = from; }
    await reply(`Connected. Important group messages will arrive instantly, with a digest every ${config.DIGEST_INTERVAL_MINUTES} minutes.\n\nSend /help for commands.`);
    return;
  }
  if (String(chatId) !== from) return; // ignore everyone else

  const digest = require('./digest');
  switch (cmd) {
    case '/help':
      await reply(
        '<b>Commands</b>\n/status: connection and counts\n/digest: run a digest now\n/testalert: send a test push alert\n/tasks: open tasks\n/done &lt;id&gt;: mark a task done\n' +
        '/groups: list groups\n/mute &lt;name&gt;: stop watching a group\n/unmute &lt;name&gt;\n/ask &lt;question&gt;: ask about recent group messages'
      );
      break;
    case '/status': {
      const n = await store.messageCountToday();
      await reply(`<b>Status</b>\nWhatsApp: ${waConnected ? 'connected' : 'disconnected'}\nGroup messages today: ${n}\nLast digest: ${lastDigestAt ? fmtWhen(lastDigestAt) : 'none yet'}`);
      break;
    }
    case '/testalert': {
      const ntfy = require('./ntfy');
      if (!ntfy.enabled) { await reply('Push alerts are not configured. Set NTFY_TOPIC to enable them.'); break; }
      const ok = await ntfy.send({ title: 'Group Agent test', message: 'If you can read this, critical alerts will reach you.', priority: 4 });
      await reply(ok ? 'Test sent. Check the ntfy app on your phone.' : 'Could not send the test. Check the server logs.');
      break;
    }
    case '/digest':
      await reply('Running a digest.');
      await digest.runDigest({ force: true });
      break;
    case '/tasks': {
      const tasks = await store.getTasks({ onlyOpen: true });
      if (!tasks.length) { await reply('No open tasks.'); break; }
      await reply('<b>Open tasks</b>\n' + tasks.slice(0, 30).map((t) =>
        `${t.id}. ${esc(t.text)}${t.due_at ? ` <i>(due ${fmtWhen(t.due_at)})</i>` : t.deadline_text ? ` <i>(${esc(t.deadline_text)})</i>` : ''}`
      ).join('\n') + '\n\n/done &lt;id&gt; to tick one off');
      break;
    }
    case '/done': {
      const id = parseInt(arg, 10);
      if (!id) { await reply('Usage: /done &lt;task id&gt;'); break; }
      await store.setTaskCompleted(id, true);
      await reply(`Task ${id} marked done.`);
      break;
    }
    case '/groups': {
      const gs = await store.listGroups();
      await reply(gs.length ? '<b>Groups</b>\n' + gs.map((g) => `- ${esc(g.name)}${g.muted ? ' (muted)' : g.pinned ? ' (pinned)' : ''}`).join('\n') : 'No groups seen yet.');
      break;
    }
    case '/mute':
    case '/unmute': {
      if (!arg) { await reply(`Usage: ${cmd} &lt;part of group name&gt;`); break; }
      const n = await store.setGroupFlagByName(arg, 'muted', cmd === '/mute');
      await reply(n ? `${cmd === '/mute' ? 'Muted' : 'Unmuted'} ${n} group(s) matching "${esc(arg)}".` : `No group matches "${esc(arg)}".`);
      break;
    }
    case '/ask': {
      if (!arg) { await reply('Usage: /ask &lt;question&gt;'); break; }
      const analyzer = require('./analyzer');
      const answer = await analyzer.askQuestion(arg, await store.messagesForQuestion());
      await reply(esc(answer));
      break;
    }
    default:
      break;
  }
}

async function pollLoop() {
  let backoff = 2000;
  while (polling) {
    try {
      const updates = await api('getUpdates', { offset: pollOffset, timeout: 25, allowed_updates: ['message'] }, { timeoutMs: 40000 });
      backoff = 2000;
      for (const u of updates || []) {
        pollOffset = u.update_id + 1;
        if (u.message) handleCommand(u.message).catch((e) => console.error(`[${ts()}] [telegram] command error: ${e.message}`));
      }
    } catch (err) {
      if (err.code === 409) console.error(`[${ts()}] [telegram] another process is polling this bot token — stop the old deployment`);
      else if (err.name !== 'TimeoutError') console.error(`[${ts()}] [telegram] poll error: ${err.message}`);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60000);
    }
  }
}

async function start() {
  if (!enabled) { console.warn(`[${ts()}] [telegram] no TELEGRAM_BOT_TOKEN — alerts are disabled`); return; }
  await resolveChatId();
  if (!chatId) console.warn(`[${ts()}] [telegram] open your bot in Telegram and send /start to activate delivery`);
  if (config.TELEGRAM_POLLING) { polling = true; pollLoop(); }
}
function stop() { polling = false; }
function setConnected(v) { waConnected = !!v; }

module.exports = { start, stop, setConnected, sendHtml, sendFile, sendAlert, sendDigest, sendReminder, isQuietHours, esc, enabled };
