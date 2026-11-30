// What happens to every incoming group message:
//   save → heuristic score → (AI check if promising) → instant Telegram alert + task/news
//   + forward documents. Never throws: one bad message must not stop the stream.
const config = require('../config');
const store = require('./store');
const analyzer = require('./analyzer');
const relevance = require('./relevance');
const telegram = require('./telegram');
const ntfy = require('./ntfy');
const bus = require('./bus');

const ts = () => new Date().toTimeString().slice(0, 8);
const MAX_BYTES = config.MAX_FILE_MB * 1024 * 1024;

// One attachment download/forward at a time keeps memory flat on small hosts.
let fileChain = Promise.resolve();
const withFileSlot = (fn) => {
  const run = fileChain.then(fn, fn);
  fileChain = run.catch(() => {});
  return run;
};

async function pdfText(buf) {
  try {
    const parse = require('pdf-parse/lib/pdf-parse.js');
    const out = await parse(buf, { max: 6 });
    return (out.text || '').replace(/\s+\n/g, '\n').trim().slice(0, 4000);
  } catch (err) {
    console.error(`[${ts()}] [pipeline] pdf text failed: ${err.message}`);
    return '';
  }
}

/**
 * @param {object} m  normalised message from whatsapp.js
 * @param {() => Promise<Buffer>} [download]  fetches the attachment (documents only)
 */
async function handleMessage(m, download, { historical = false } = {}) {
  try {
    const group = await store.getGroup(m.chatId);
    if ((group && group.muted) || relevance.isMutedName(m.chatName)) return;

    const { score, category } = relevance.score(m);
    m.score = score;
    const isNew = await store.saveMessage(m);
    if (!isNew) return; // already seen (history replay, reconnect)

    bus.toDashboard({ type: 'message', data: publicMessage(m, { relevant: false }) });
    // History replay: keep for the digest, but no instant alerts or forwarding.
    if (historical) return;

    const isDoc = m.msgType === 'document';
    let buf = null;
    let attachmentText = '';
    const canDownload = isDoc && download && config.FORWARD_DOCUMENTS && (m.fileSize || 0) <= MAX_BYTES;

    if (canDownload) {
      buf = await withFileSlot(async () => {
        try { return await download(); }
        catch (err) { console.error(`[${ts()}] [pipeline] download failed (${m.fileName}): ${err.message}`); return null; }
      });
      if (buf && /\.pdf$/i.test(m.fileName || '')) attachmentText = await pdfText(buf);
    }

    // Decide relevance
    let assessment = null;
    if (score >= relevance.MIN_AI_SCORE || isDoc) assessment = await analyzer.assessMessage(m, attachmentText);
    const relevant = assessment ? assessment.relevant : (isDoc || score >= relevance.DIRECT_ALERT_SCORE);
    const cat = assessment?.category && assessment.category !== 'other' ? assessment.category : category;
    await store.setAnalysis(m.id, { relevant, category: cat });

    if (relevant) {
      const ok = await telegram.sendAlert(m, assessment ? { ...assessment, category: cat } : { category: cat, summary: '' });
      if (ok) await store.markAlerted(m.id);
      // Critical items also go out on the loud second channel (ntfy), if configured.
      if (ntfy.isCritical(m, assessment)) ntfy.notifyCritical(m, assessment).catch(() => {});

      if (assessment?.task) {
        const { inserted } = await store.addTask({ ...assessment.task, sourceGroup: m.chatName, sourceSender: m.senderName });
        if (inserted) bus.toDashboard({ type: 'tasks_changed' });
      }
      if (cat === 'opportunity' && assessment?.summary) {
        await store.addNews({ text: assessment.summary, category: 'Opportunity', sourceGroup: m.chatName });
      }
    }

    // Documents are forwarded even when the AI is unsure — missing a PDF is the costly mistake.
    if (buf) {
      const caption = `<b>${telegram.esc(m.chatName)}</b>\n<i>${telegram.esc(m.senderName)}</i>${m.body ? '\n' + telegram.esc(m.body.slice(0, 300)) : ''}`;
      await telegram.sendFile(buf, m.fileName || 'document', caption);
    } else if (isDoc && !relevant) {
      // too big / download failed and no alert went out: still tell the user it exists
      await telegram.sendAlert(m, { category: 'document', summary: 'Document shared (could not forward the file)' });
    }

    bus.toDashboard({ type: 'message_update', data: publicMessage(m, { relevant, category: cat }) });
  } catch (err) {
    console.error(`[${ts()}] [pipeline] message error: ${err.message}`);
  }
}

function publicMessage(m, extra = {}) {
  return {
    id: m.id, chat_id: m.chatId, chat_name: m.chatName, sender_name: m.senderName,
    body: m.body, msg_type: m.msgType, file_name: m.fileName || null, ts: m.ts, score: m.score || 0,
    relevant: extra.relevant ? 1 : 0, category: extra.category || null,
  };
}

module.exports = { handleMessage };
