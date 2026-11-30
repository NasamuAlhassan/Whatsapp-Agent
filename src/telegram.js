// Telegram delivery + remote control, using plain HTTPS (fetch). No bot library, so
// TELEGRAM_API_BASE can point at a relay if the host cannot reach api.telegram.org.
//
// Message design: every message has the same shape. A monospace tag (ACADEMIC, DIGEST,
// REMINDER) and a bold title on top, the key facts in short labelled lines, the original
// text in a collapsible quote, and action buttons underneath. No emojis.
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
const stripTags = (s) => String(s).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// ── Time formatting (user's local time) ──────────────────────────────────────

const TZ = config.TZ_OFFSET_MINUTES * 60000;
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const local = (ms) => new Date(ms + TZ);

function clock(ms) { const d = local(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function sameLocalDay(a, b) { return local(a).toISOString().slice(0, 10) === local(b).toISOString().slice(0, 10); }
/** "Today, 17:00" / "Tomorrow, 09:00" / "Fri 4 Dec, 10:00" */
function when(ms) {
  const now = Date.now();
  if (sameLocalDay(ms, now)) return `Today, ${clock(ms)}`;
  if (sameLocalDay(ms, now + 86400000)) return `Tomorrow, ${clock(ms)}`;
  if (sameLocalDay(ms, now - 86400000)) return `Yesterday, ${clock(ms)}`;
  const d = local(ms);
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}, ${clock(ms)}`;
}
const lowerDay = (s) => s.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase());
/** "in 3 hours" / "in 2 days" / "45 min ago" */
function relative(ms) {
  const diff = ms - Date.now();
  const mins = Math.round(Math.abs(diff) / 60000);
  let s;
  if (mins < 1) return 'now';
  if (mins < 60) s = `${mins} min`;
  else if (mins < 36 * 60) { const h = Math.round(mins / 60); s = `${h} hour${h === 1 ? '' : 's'}`; }
  else { const d = Math.round(mins / 1440); s = `${d} day${d === 1 ? '' : 's'}`; }
  return diff >= 0 ? `in ${s}` : `${s} ago`;
}

// ── Quiet hours: never dropped, just delivered without a sound ───────────────

function toMinutes(str) {
  const [h, m] = String(str).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
function isQuietHours() {
  const d = local(Date.now());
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

const dashboardButton = () =>
  /^https:\/\//.test(config.PUBLIC_URL) ? [{ text: 'Open dashboard', url: config.PUBLIC_URL }] : [];

/**
 * Send one HTML message. If Telegram rejects the formatting, resend as plain text
 * so an alert is never lost to a markup problem.
 * @param {string} text
 * @param {{silent?:boolean, buttons?:Array<Array<object>>}} [opts]
 */
async function sendHtml(text, { silent, buttons } = {}) {
  if (!enabled) return false;
  const id = await resolveChatId();
  if (!id) { console.warn(`[${ts()}] [telegram] no chat id yet. Send /start to your bot.`); return false; }
  const rows = (buttons || []).filter((r) => r && r.length);
  const base = {
    chat_id: id,
    disable_notification: silent ?? isQuietHours(),
    link_preview_options: { is_disabled: true },
    ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
  };
  try {
    await api('sendMessage', { ...base, text: text.slice(0, 4096), parse_mode: 'HTML' });
    return true;
  } catch (err) {
    if (err.code === 400 && /parse|entit|tag/i.test(err.message)) {
      try { await api('sendMessage', { ...base, text: stripTags(text).slice(0, 4096) }); return true; } catch {}
    }
    console.error(`[${ts()}] [telegram] send failed: ${err.message}`);
    return false;
  }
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

// ── Message templates ────────────────────────────────────────────────────────

const LABEL = {
  academic: 'ACADEMIC', schedule: 'SCHEDULE', opportunity: 'OPPORTUNITY',
  payment: 'PAYMENT', document: 'DOCUMENT', other: 'NOTICE', general: 'NOTICE',
};
const tag = (s) => `<code>${s}</code>`;
const quote = (html, long) => `<blockquote${long ? ' expandable' : ''}>${html}</blockquote>`;

/** Caption for a forwarded document. */
function fileCaption(msg) {
  return `${tag('DOCUMENT')}  <b>${esc(msg.chatName)}</b>\n<i>${esc(msg.senderName)}, ${when(msg.ts)}</i>` +
    (msg.body ? `\n\n${esc(msg.body.slice(0, 600))}` : '');
}

/** Instant alert for one relevant message. */
async function sendAlert(msg, assessment, { taskId = null } = {}) {
  const label = LABEL[assessment?.category] || 'NOTICE';
  const body = (msg.body || '').trim();
  const headline = (assessment?.summary || body.split('\n')[0] || msg.fileName || 'New message').trim();

  let text = `${tag(label)}  <b>${esc(msg.chatName)}</b>\n\n<b>${esc(headline)}</b>\n`;

  const facts = [];
  const task = assessment?.task;
  if (task?.text) facts.push(`<b>To do</b>  ${esc(task.text)}`);
  if (task?.dueAt) facts.push(`<b>Due</b>  ${when(task.dueAt)}  <i>(${relative(task.dueAt)})</i>`);
  else if (task?.deadlineText) facts.push(`<b>Due</b>  ${esc(task.deadlineText)}`);
  if (msg.fileName) facts.push(`<b>File</b>  ${esc(msg.fileName)}`);
  if (facts.length) text += `\n${facts.join('\n')}\n`;

  if (body && body !== headline) {
    const shown = body.length > 1500 ? body.slice(0, 1500) + '...' : body;
    text += `\n${quote(`<b>${esc(msg.senderName)}</b>  <i>${clock(msg.ts)}</i>\n${esc(shown)}`, shown.length > 300)}`;
  } else {
    text += `\n<i>From ${esc(msg.senderName)}, ${clock(msg.ts)}</i>`;
  }

  const age = Date.now() - msg.ts;
  if (age > 15 * 60000) text += `\n<i>Arrived while you were offline. Sent ${lowerDay(when(msg.ts))}.</i>`;

  const buttons = [];
  if (taskId) buttons.push([{ text: 'Mark done', callback_data: `done:${taskId}` }]);
  const row = [{ text: 'Mute this group', callback_data: `mute:${msg.chatId}` }, ...dashboardButton()];
  if (`mute:${msg.chatId}`.length <= 64) buttons.push(row); else buttons.push(dashboardButton());
  return sendHtml(text, { buttons });
}

/** Periodic digest. `groups` = [{chatName, summary, highlights, tasks, messageCount}] */
async function sendDigest(groups, { periodStart, periodEnd, title, note } = {}) {
  // title: a chosen window's label ("Yesterday 14:00 to 18:00"); otherwise the hourly digest.
  const range = title ? esc(title) : periodStart && periodEnd ? `${clock(periodStart)} to ${clock(periodEnd)}` : clock(Date.now());
  const taskCount = groups.reduce((n, g) => n + (g.tasks || []).length, 0);
  const opps = groups.reduce((n, g) => n + (g.highlights || []).filter((h) => h.category === 'opportunity').length, 0);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const glance = [plural(groups.length, 'group'), taskCount && plural(taskCount, 'new task'), opps && plural(opps, 'opportunity').replace('opportunitys', 'opportunities')]
    .filter(Boolean).join('  ·  ');

  const header = `${tag('DIGEST')}  <b>${title ? 'Recap' : 'What you missed'}</b>\n<i>${range}  ·  ${glance}</i>\n${note ? `<i>${esc(note.charAt(0).toUpperCase() + note.slice(1))}.</i>\n` : ''}`;

  // Build self-contained sections so a long digest splits cleanly between groups.
  const sections = groups.map((g) => {
    let s = `\n<b>${esc(g.chatName)}</b>  ${tag(`${g.messageCount} msg${g.messageCount === 1 ? '' : 's'}`)}\n`;
    if (g.summary) s += `${esc(g.summary)}\n`;
    const lines = [
      ...(g.highlights || []).map((h) => `<b>${(LABEL[h.category] || 'NOTICE').charAt(0) + (LABEL[h.category] || 'NOTICE').slice(1).toLowerCase()}</b>  ${esc(h.text)}${h.sender ? `  ·  <i>${esc(h.sender)}</i>` : ''}`),
      ...(g.tasks || []).map((t) => `<b>To do</b>  ${esc(t.text)}${t.dueAt ? `  ·  <i>${when(t.dueAt)}</i>` : t.deadlineText ? `  ·  <i>${esc(t.deadlineText)}</i>` : ''}`),
    ];
    if (lines.length) s += quote(lines.join('\n'), lines.length > 3);
    return s;
  });

  const parts = [];
  let cur = header;
  for (const s of sections) {
    if ((cur + s).length > 3800) { parts.push(cur); cur = s.trimStart(); } else cur += s;
  }
  parts.push(cur);

  if (!title) lastDigestAt = Date.now();
  let ok = true;
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const buttons = last ? [[{ text: 'Open tasks', callback_data: 'tasks' }, ...dashboardButton()]] : [];
    ok = (await sendHtml(parts[i], { buttons })) && ok;
  }
  return ok;
}

async function sendReminder(task, hoursLeft) {
  const due = task.due_at ? when(task.due_at) : esc(task.deadline_text || '');
  const text =
    `${tag('REMINDER')}  <b>Due ${task.due_at ? relative(task.due_at) : 'soon'}</b>\n\n` +
    `<b>${esc(task.text)}</b>\n\n` +
    `<b>Due</b>  ${due}\n` +
    (task.source_group ? `<b>From</b>  ${esc(task.source_group)}` : '');
  return sendHtml(text, { buttons: [[{ text: 'Mark done', callback_data: `done:${task.id}` }]], silent: hoursLeft <= 2 ? false : undefined });
}

// ── Command replies ──────────────────────────────────────────────────────────

async function reply(text, buttons) { return sendHtml(text, { silent: false, buttons }); }

async function tasksMessage() {
  const tasks = await store.getTasks({ onlyOpen: true });
  if (!tasks.length) return { text: `${tag('TASKS')}  <b>All clear</b>\n\nNo open tasks right now.`, buttons: [] };
  const shown = tasks.slice(0, 15);
  const lines = shown.map((t) => {
    const due = t.due_at ? `${when(t.due_at)}, ${relative(t.due_at)}` : t.deadline_text ? esc(t.deadline_text) : 'No date';
    const overdue = t.due_at && t.due_at < Date.now();
    return `${tag(`#${t.id}`)} <b>${esc(t.text)}</b>\n      <i>${overdue ? 'Overdue, ' : ''}${due}${t.source_group ? `  ·  ${esc(t.source_group)}` : ''}</i>`;
  });
  const more = tasks.length > shown.length ? `\n\n<i>And ${tasks.length - shown.length} more on the dashboard.</i>` : '';
  const buttons = [];
  const doneBtns = shown.slice(0, 8).map((t) => ({ text: `Done #${t.id}`, callback_data: `done:${t.id}` }));
  for (let i = 0; i < doneBtns.length; i += 2) buttons.push(doneBtns.slice(i, i + 2));
  return { text: `${tag('TASKS')}  <b>${tasks.length} open</b>\n\n${lines.join('\n\n')}${more}`, buttons };
}

const COMMANDS = ['/help', '/status', '/testalert', '/digest', '/tasks', '/done', '/groups', '/mute', '/unmute', '/ask'];
const SAFE_TO_CORRECT = new Set(['/help', '/status', '/digest', '/tasks', '/groups', '/ask']);

function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1); // swapped letters
    }
  }
  return d[a.length][b.length];
}
/** The one command within a small typo distance, or null if none or ambiguous. */
function closestCommand(cmd) {
  const scored = COMMANDS.map((c) => [c, editDistance(cmd, c)]).sort((x, y) => x[1] - y[1]);
  const [best, second] = scored;
  const limit = best[0].length <= 5 ? 1 : 2;
  if (best[1] > limit) return null;
  if (second && second[1] === best[1]) {
    // A tie: prefer the one command that the typo is the start of (/task → /tasks).
    const tied = scored.filter((s) => s[1] === best[1] && (s[0].startsWith(cmd) || cmd.startsWith(s[0])));
    return tied.length === 1 ? tied[0][0] : null;
  }
  return best[0];
}

async function handleCommand(msg) {
  const text = (msg.text || '').trim();
  const from = String(msg.chat.id);
  if (!text.startsWith('/')) return;
  const [cmdRaw, ...rest] = text.split(/\s+/);
  let cmd = cmdRaw.split('@')[0].toLowerCase();
  const arg = rest.join(' ').trim();

  // Typos: run the intended command when it only reads ("/diget" → /digest); for
  // ones that change something, ask instead of guessing.
  let typo = null;
  if (cmd !== '/start' && !COMMANDS.includes(cmd)) {
    const near = closestCommand(cmd);
    if (near && SAFE_TO_CORRECT.has(near)) cmd = near;
    else typo = near;
  }

  if (cmd === '/start') {
    const existing = await resolveChatId();
    if (existing && String(existing) !== from) {
      console.warn(`[${ts()}] [telegram] ignored /start from unknown chat ${from}`);
      return;
    }
    if (!existing) { await store.saveTelegramChatId(from); chatId = from; }
    await reply(
      `${tag('CONNECTED')}  <b>Group Agent is watching your groups</b>\n\n` +
      `<b>Instantly</b>  important group messages\n` +
      `<b>Every ${config.DIGEST_INTERVAL_MINUTES} min</b>  a digest of what you missed\n` +
      `<b>Before deadlines</b>  reminders at 24 hours and 2 hours\n\n` +
      `<i>Try /tasks, /status or /help.</i>`,
      [dashboardButton()]
    );
    return;
  }
  if (String(chatId) !== from) return; // ignore everyone else

  const digest = require('./digest');
  switch (cmd) {
    case '/help':
      await reply(
        `${tag('HELP')}  <b>Commands</b>\n\n` +
        `/status  connection and today's numbers\n` +
        `/tasks  open tasks with deadlines\n` +
        `/digest  run a digest now\n` +
        `/digest 8am-12pm  digest for a time window\n` +
        `<i>  also: yesterday 2-6pm, this morning, fri, 3h, since 9am</i>\n` +
        `/ask  question about your groups\n` +
        `/groups  groups being watched\n` +
        `/mute  name, to stop watching a group\n` +
        `/unmute  name\n` +
        `/done  task number\n` +
        `/testalert  test the push alert`
      );
      break;
    case '/status': {
      const o = await store.overview();
      await reply(
        `${tag('STATUS')}  <b>${waConnected ? 'All systems running' : 'WhatsApp is disconnected'}</b>\n\n` +
        `<code>WhatsApp </code> ${waConnected ? 'connected' : 'disconnected'}\n` +
        `<code>Today    </code> ${o.messagesToday} group messages, ${o.importantToday} important\n` +
        `<code>Tasks    </code> ${o.openTasks} open\n` +
        `<code>Groups   </code> ${o.groups} watched${o.mutedGroups ? `, ${o.mutedGroups} muted` : ''}\n` +
        `<code>Digest   </code> every ${config.DIGEST_INTERVAL_MINUTES} min${lastDigestAt ? `, last at ${clock(lastDigestAt)}` : ''}`,
        [dashboardButton()]
      );
      break;
    }
    case '/testalert': {
      const ntfy = require('./ntfy');
      if (!ntfy.enabled) { await reply('Push alerts are not configured. Set NTFY_TOPIC to enable them.'); break; }
      const ok = await ntfy.send({ title: 'Group Agent test', message: 'If you can read this, critical alerts will reach you.', priority: 4 });
      await reply(ok ? 'Test sent. Check the ntfy app on your phone.' : 'Could not send the test. Check the server logs.');
      break;
    }
    case '/digest': {
      if (!arg) {
        await reply(`<i>Putting your digest together...</i>`);
        await digest.runDigest({ force: true });
        break;
      }
      const range = require('./timerange').parseRange(arg);
      if (!range || range.error) {
        await reply(`${esc(range ? range.error : 'Add a time window.')}\n\n<i>Examples: /digest 8am-12pm, /digest yesterday 2-6pm, /digest this morning, /digest 3h</i>`);
        break;
      }
      await reply(`<i>Summarizing ${esc(range.label)}...</i>`);
      const r = await digest.runRangeDigest({ ...range, send: true });
      if (r.busy) await reply('Another range digest is still running. Try again in a minute.');
      else if (r.error) await reply(`Couldn’t build that digest: ${esc(r.error)}`);
      break;
    }
    case '/tasks': {
      const m = await tasksMessage();
      await reply(m.text, m.buttons);
      break;
    }
    case '/done': {
      const id = parseInt(arg.replace('#', ''), 10);
      if (!id) { await reply('Usage: /done 12'); break; }
      await store.setTaskCompleted(id, true);
      await reply(`${tag('DONE')}  Task #${id} marked done.`);
      break;
    }
    case '/groups': {
      const gs = await store.listGroups();
      if (!gs.length) { await reply('No groups seen yet.'); break; }
      const active = gs.filter((g) => !g.muted).sort((a, b) => b.recent_count - a.recent_count);
      const lines = active.slice(0, 25).map((g) => `${g.pinned ? '<b>' : ''}${esc(g.name)}${g.pinned ? '</b>' : ''}  <i>${g.recent_count} today</i>`);
      await reply(
        `${tag('GROUPS')}  <b>${active.length} watched</b>${gs.length - active.length ? `, ${gs.length - active.length} muted` : ''}\n\n` +
        `${lines.join('\n')}${active.length > 25 ? `\n<i>And ${active.length - 25} more.</i>` : ''}\n\n` +
        `<i>Mute a noisy group with /mute and part of its name.</i>`
      );
      break;
    }
    case '/mute':
    case '/unmute': {
      if (!arg) { await reply(`Usage: ${cmd} part of the group name`); break; }
      const n = await store.setGroupFlagByName(arg, 'muted', cmd === '/mute');
      await reply(n ? `${tag(cmd === '/mute' ? 'MUTED' : 'UNMUTED')}  ${n} group${n === 1 ? '' : 's'} matching "${esc(arg)}".` : `No group matches "${esc(arg)}".`);
      break;
    }
    case '/ask': {
      if (!arg) { await reply('Usage: /ask When is the DCIT201 quiz?'); break; }
      const analyzer = require('./analyzer');
      const answer = await analyzer.askQuestion(arg, await store.messagesForQuestion());
      await reply(`${tag('ANSWER')}  <i>${esc(arg)}</i>\n\n${esc(answer)}`);
      break;
    }
    default:
      await reply(typo ? `Did you mean ${typo}${arg ? ` ${esc(arg)}` : ''}?` : 'I don\'t know that one. Send /help for the list.');
      break;
  }
}

// ── Button presses ───────────────────────────────────────────────────────────

async function answer(cq, text) {
  try { await api('answerCallbackQuery', { callback_query_id: cq.id, text: text || '' }); } catch {}
}
/** Replace one pressed button with a confirmation, keeping the rest of the keyboard. */
async function markButton(cq, data, newText, newData = 'noop') {
  const rows = cq.message?.reply_markup?.inline_keyboard;
  if (!rows) return;
  const updated = rows.map((r) => r.map((b) => (b.callback_data === data ? { text: newText, callback_data: newData } : b)));
  try {
    await api('editMessageReplyMarkup', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, reply_markup: { inline_keyboard: updated } });
  } catch {}
}

async function handleCallback(cq) {
  if (!cq.message || String(cq.message.chat.id) !== String(await resolveChatId())) return answer(cq);
  const data = String(cq.data || '');
  const [action, ...restParts] = data.split(':');
  const value = restParts.join(':');

  if (action === 'done' || action === 'undo') {
    const id = parseInt(value, 10);
    const done = action === 'done';
    await store.setTaskCompleted(id, done);
    await markButton(cq, data, done ? `Done. Undo #${id}` : 'Mark done', done ? `undo:${id}` : `done:${id}`);
    require('./bus').toDashboard({ type: 'tasks_changed' });
    return answer(cq, done ? `Task #${id} marked done` : `Task #${id} reopened`);
  }
  if (action === 'mute' || action === 'unmute') {
    const muted = action === 'mute';
    await store.setGroupFlag(value, 'muted', muted);
    const g = await store.getGroup(value);
    await markButton(cq, data, muted ? 'Muted. Undo' : 'Mute this group', muted ? `unmute:${value}` : `mute:${value}`);
    require('./bus').toDashboard({ type: 'groups_changed' });
    return answer(cq, `${muted ? 'Muted' : 'Unmuted'} ${g ? g.name : 'group'}`);
  }
  if (action === 'tasks') {
    await answer(cq);
    const m = await tasksMessage();
    return reply(m.text, m.buttons);
  }
  return answer(cq);
}

// ── Polling ──────────────────────────────────────────────────────────────────

async function pollLoop() {
  let backoff = 2000;
  while (polling) {
    try {
      const updates = await api('getUpdates', { offset: pollOffset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: 40000 });
      backoff = 2000;
      for (const u of updates || []) {
        pollOffset = u.update_id + 1;
        if (u.message) handleCommand(u.message).catch((e) => console.error(`[${ts()}] [telegram] command error: ${e.message}`));
        if (u.callback_query) handleCallback(u.callback_query).catch((e) => console.error(`[${ts()}] [telegram] button error: ${e.message}`));
      }
    } catch (err) {
      if (err.code === 409) console.error(`[${ts()}] [telegram] another process is polling this bot token. Stop the other copy.`);
      else if (err.name !== 'TimeoutError') console.error(`[${ts()}] [telegram] poll error: ${err.message}`);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 60000);
    }
  }
}

async function start() {
  if (!enabled) { console.warn(`[${ts()}] [telegram] no TELEGRAM_BOT_TOKEN. Alerts are disabled.`); return; }
  await resolveChatId();
  if (!chatId) console.warn(`[${ts()}] [telegram] open your bot in Telegram and send /start to activate delivery`);
  if (config.TELEGRAM_POLLING) {
    polling = true;
    pollLoop();
    // Show the command list in Telegram's menu button.
    api('setMyCommands', { commands: [
      { command: 'tasks', description: 'Open tasks and deadlines' },
      { command: 'status', description: 'Connection and today\'s numbers' },
      { command: 'digest', description: 'Digest now, or for a window: /digest 8am-12pm' },
      { command: 'ask', description: 'Ask about your groups' },
      { command: 'groups', description: 'Groups being watched' },
      { command: 'help', description: 'All commands' },
    ] }).catch(() => {});
  }
}
function stop() { polling = false; }
function setConnected(v) { waConnected = !!v; }

module.exports = {
  start, stop, setConnected, sendHtml, sendFile, sendAlert, sendDigest, sendReminder,
  fileCaption, isQuietHours, esc, enabled,
  _test: { when, relative, tasksMessage },
};
