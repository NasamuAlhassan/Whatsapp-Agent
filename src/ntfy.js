// Second alert channel for CRITICAL items only (deadline within 24 hours, explicit urgency,
// or a 2-hour reminder), via ntfy push notifications. Optional: does nothing without NTFY_TOPIC.
// Priority 4-5 notifications can sound through silent mode on the ntfy phone app.
const config = require('../config');

const ts = () => new Date().toTimeString().slice(0, 8);
const enabled = !!config.NTFY_TOPIC;

const URGENT_RE = /\b(urgent(ly)?|asap|immediately|emergency|compulsory|mandatory|last call|final call|deadline (is )?today)\b/i;
const DAY = 24 * 3600000;

/** Is this relevant message critical enough for the second channel? */
function isCritical(msg, assessment) {
  if (!enabled) return false;
  if (URGENT_RE.test(msg.body || '')) return true;
  const due = assessment?.task?.dueAt;
  return !!due && due - Date.now() <= DAY && due - Date.now() > -3600000;
}

async function send({ title, message, priority = 4 }) {
  if (!enabled) return false;
  try {
    const { isQuietHours } = require('./telegram');
    // Respect your quiet hours: still delivered, just without the loud priority.
    const prio = isQuietHours() ? 3 : priority;
    const res = await fetch(config.NTFY_SERVER, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.NTFY_TOKEN ? { Authorization: `Bearer ${config.NTFY_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        topic: config.NTFY_TOPIC,
        title: String(title || 'Group Agent').slice(0, 120),
        message: String(message || '').slice(0, 1000),
        priority: prio,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (err) {
    console.error(`[${ts()}] [ntfy] send failed: ${err.message}`);
    return false;
  }
}

/** Compose the notification for a critical message. */
function notifyCritical(msg, assessment) {
  const lines = [];
  if (assessment?.summary) lines.push(assessment.summary);
  else if (msg.body) lines.push(msg.body.slice(0, 300));
  if (assessment?.task?.text) lines.push(`To do: ${assessment.task.text}${assessment.task.deadlineText ? ` (${assessment.task.deadlineText})` : ''}`);
  lines.push(`${msg.chatName}, ${msg.senderName}`);
  return send({ title: `Urgent: ${msg.chatName}`, message: lines.join('\n'), priority: 4 });
}

module.exports = { enabled, isCritical, send, notifyCritical };
