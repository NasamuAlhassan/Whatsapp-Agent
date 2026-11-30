// Periodic digest, deadline reminders, and housekeeping.
// The digest reads from the database (not memory), so a restart or an AI outage
// never loses a period's messages.
const config = require('../config');
const store = require('./store');
const analyzer = require('./analyzer');
const relevance = require('./relevance');
const telegram = require('./telegram');
const ntfy = require('./ntfy');
const bus = require('./bus');

const ts = () => new Date().toTimeString().slice(0, 8);
let running = false;
let timers = [];

async function runDigest({ force = false } = {}) {
  if (running) return { skipped: true };
  running = true;
  try {
    const rows = await store.getUndigested();
    if (!rows.length) {
      if (force) await telegram.sendHtml('Nothing new since the last digest.', { silent: false });
      return { groups: 0 };
    }
    const periodStart = rows[0].ts;
    const periodEnd = Date.now();

    const byChat = new Map();
    for (const r of rows) {
      if (!byChat.has(r.chat_id)) byChat.set(r.chat_id, []);
      byChat.get(r.chat_id).push(r);
    }

    const results = [];
    for (const [chatId, msgs] of byChat) {
      const chatName = msgs[msgs.length - 1].chat_name || chatId;
      const group = await store.getGroup(chatId);
      const muted = (group && group.muted) || relevance.isMutedName(chatName);
      const interesting = msgs.some((m) => m.relevant || m.score >= 1);

      // Pure chatter in a quiet window: nothing to summarise, don't spend AI quota.
      if (muted || (!interesting && msgs.length < 8)) { await store.markDigested(msgs.map((m) => m.id)); continue; }

      let ai = await analyzer.summarizeGroup(chatName, msgs);
      if (!ai) {
        // AI unavailable: fall back to the messages our heuristics flagged.
        const flagged = msgs.filter((m) => m.relevant || m.score >= 3).slice(-6);
        ai = {
          summary: analyzer.aiEnabled() ? 'AI summary unavailable — showing flagged messages.' : '',
          highlights: flagged.map((m) => ({
            text: (m.body || (m.file_name ? `[file] ${m.file_name}` : '')).slice(0, 220),
            category: m.category || 'other',
            sender: m.sender_name || '',
          })).filter((h) => h.text),
          tasks: [], news: [],
        };
      }

      const newTasks = [];
      for (const t of ai.tasks) {
        const { inserted } = await store.addTask({ ...t, sourceGroup: chatName });
        if (inserted) newTasks.push(t);
      }
      for (const n of ai.news) await store.addNews({ ...n, sourceGroup: chatName });

      const hasContent = ai.summary || ai.highlights.length || newTasks.length;
      if (hasContent) {
        const entry = { chatName, summary: ai.summary, highlights: ai.highlights, tasks: newTasks, messageCount: msgs.length };
        results.push(entry);
        await store.saveSummary({ ...entry, periodStart, periodEnd });
      }
      await store.markDigested(msgs.map((m) => m.id));
    }

    if (results.length) {
      await telegram.sendDigest(results, { periodStart, periodEnd });
      bus.toDashboard({ type: 'digest', data: results });
      bus.toDashboard({ type: 'tasks_changed' });
    } else if (force) {
      await telegram.sendHtml('Nothing important since the last digest.', { silent: false });
    }
    return { groups: results.length };
  } catch (err) {
    console.error(`[${ts()}] [digest] failed: ${err.message}`);
    return { error: err.message };
  } finally {
    running = false;
  }
}

// ── Digest for a chosen time window ─────────────────────────────────────────
// Summarises everything stored between `from` and `to`, whether or not it was in an
// earlier digest. Independent of the hourly digest: nothing is marked digested and
// no summary is saved to the history list. Tasks it finds are still added (deduped).
const MAX_RANGE_GROUPS = 15;
let rangeRunning = false;

async function runRangeDigest({ from, to, label, send = true }) {
  if (rangeRunning) return { busy: true };
  rangeRunning = true;
  try {
    const rows = await store.messagesBetween(from, to);
    const oldest = await store.oldestMessageTs();
    const before = oldest && from < oldest ? oldest : null; // window starts before our records

    const byChat = new Map();
    for (const r of rows) {
      if (!byChat.has(r.chat_id)) byChat.set(r.chat_id, []);
      byChat.get(r.chat_id).push(r);
    }

    // Most important groups first; skip muted groups and pure chatter.
    const candidates = [];
    for (const [chatId, msgs] of byChat) {
      const chatName = msgs[msgs.length - 1].chat_name || chatId;
      const group = await store.getGroup(chatId);
      if ((group && group.muted) || relevance.isMutedName(chatName)) continue;
      const important = msgs.filter((m) => m.relevant).length;
      const signal = msgs.filter((m) => m.relevant || m.score >= 1).length;
      if (!signal && msgs.length < 8) continue;
      candidates.push({ chatName, msgs, rank: important * 100 + signal * 10 + Math.min(msgs.length, 9) + (group && group.pinned ? 10000 : 0) });
    }
    candidates.sort((a, b) => b.rank - a.rank);
    const picked = candidates.slice(0, MAX_RANGE_GROUPS);

    const results = [];
    for (const { chatName, msgs } of picked) {
      let ai = await analyzer.summarizeGroup(chatName, msgs);
      if (!ai) {
        const flagged = msgs.filter((m) => m.relevant || m.score >= 3).slice(-6);
        ai = {
          summary: '',
          highlights: flagged.map((m) => ({ text: (m.body || (m.file_name ? `[file] ${m.file_name}` : '')).slice(0, 220), category: m.category || 'other', sender: m.sender_name || '' })).filter((h) => h.text),
          tasks: [], news: [],
        };
      }
      for (const t of ai.tasks) await store.addTask({ ...t, sourceGroup: chatName });
      if (ai.summary || ai.highlights.length || ai.tasks.length) {
        results.push({ chatName, summary: ai.summary, highlights: ai.highlights, tasks: ai.tasks, messageCount: msgs.length });
      }
    }

    const out = {
      from, to, label, messageCount: rows.length, groups: results,
      moreGroups: Math.max(0, candidates.length - picked.length), recordsStart: before,
    };

    if (send) {
      if (results.length) {
        await telegram.sendDigest(results, { periodStart: from, periodEnd: to, title: label, note: rangeNote(out) });
      } else {
        const why = rows.length ? 'Nothing important' : 'No group messages';
        await telegram.sendHtml(`${why} for <b>${telegram.esc(label)}</b>.${before ? '\n<i>The agent has no messages from before it started recording.</i>' : ''}`, { silent: false });
      }
    }
    if (results.length) bus.toDashboard({ type: 'tasks_changed' });
    return out;
  } catch (err) {
    console.error(`[${ts()}] [digest] range digest failed: ${err.message}`);
    return { error: err.message };
  } finally {
    rangeRunning = false;
  }
}

function rangeNote(r) {
  const bits = [];
  if (r.moreGroups) bits.push(`${r.moreGroups} quieter group${r.moreGroups === 1 ? '' : 's'} left out`);
  if (r.recordsStart) bits.push('the agent has no messages from before it started recording');
  return bits.join('; ');
}

async function runReminders() {
  try {
    const now = Date.now();
    for (const t of await store.tasksNeedingReminder(now)) {
      const hours = (t.due_at - now) / 3600000;
      await telegram.sendReminder(t, hours);
      // The 2-hour warning is the one you can least afford to miss: send it loudly too.
      if (hours <= 2) {
        ntfy.send({ title: 'Due soon', message: `${t.text}\n${t.source_group || ''}`.trim(), priority: 5 }).catch(() => {});
      }
      await store.setReminderStage(t.id, hours <= 2 ? 2 : 1);
    }
  } catch (err) {
    console.error(`[${ts()}] [digest] reminders failed: ${err.message}`);
  }
}

function start() {
  const every = config.DIGEST_INTERVAL_MINUTES * 60000;
  timers.push(setInterval(runDigest, every));
  timers.push(setInterval(runReminders, 5 * 60000));
  timers.push(setInterval(() => store.purgeOld().catch(() => {}), 6 * 3600000));
  // Catch up on anything stored before this (re)start.
  timers.push(setTimeout(runDigest, 2 * 60000));
  console.log(`[${ts()}] [digest] scheduler on — every ${config.DIGEST_INTERVAL_MINUTES} min`);
}
function stop() { timers.forEach((t) => { clearInterval(t); clearTimeout(t); }); timers = []; }

module.exports = { start, stop, runDigest, runRangeDigest, runReminders };
