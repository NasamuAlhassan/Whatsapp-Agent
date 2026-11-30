// WhatsApp connection via Baileys (WebSocket protocol — no browser, ~100 MB RAM).
// READ-ONLY by design: the agent never sends anything to WhatsApp, and DMs are ignored
// entirely. Only group messages enter the pipeline.
const baileys = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const config = require('../config');
const { useDbAuthState } = require('./authstore');
const pipeline = require('./pipeline');
const store = require('./store');
const bus = require('./bus');
const telegram = require('./telegram');

const makeWASocket = baileys.default;
const {
  DisconnectReason, fetchLatestBaileysVersion, makeCacheableSignalKeyStore,
  downloadMediaMessage, getContentType, extractMessageContent, isJidGroup, Browsers,
} = baileys;

// Library warnings (decrypt failures, stuck acks, socket errors) go to the log; set
// BAILEYS_LOG_LEVEL=silent to hide them.
const logger = pino({ level: process.env.BAILEYS_LOG_LEVEL || 'warn' });
const ts = () => new Date().toTimeString().slice(0, 8);

let sock = null;
let authCtl = null;
let stopping = false;
let reconnectTimer = null;
let attempts = 0;

const state = { connected: false, qr: null, pairingCode: null, user: null, groups: 0 };
const groupNames = new Map(); // jid → subject

// What WhatsApp hands us and why anything is dropped: counted since boot and per
// window, logged every 15 minutes and shown on /healthz, so "no alerts" can be told
// apart from "no messages", "messages from you" and "messages we couldn't decrypt".
const newCounts = () => ({ received: 0, passed: 0, fromMe: 0, undecryptable: 0, noContent: 0, ignoredType: 0, old: 0, notGroup: 0 });
const stats = { bootAt: Date.now(), connectedAt: null, lastMessageAt: null, total: newCounts(), window: newCounts(), decryptReasons: {} };
function count(key) { stats.total[key]++; stats.window[key]++; }
setInterval(() => {
  const w = stats.window;
  const parts = Object.entries(w).filter(([k, v]) => v && k !== 'received').map(([k, v]) => `${v} ${k}`);
  console.log(`[${ts()}] [wa] last 15 min: ${w.received} received${parts.length ? ` (${parts.join(', ')})` : ''}${state.connected ? '' : ' [disconnected]'}`);
  if (w.undecryptable) console.log(`[${ts()}] [wa] decrypt failures so far: ${JSON.stringify(stats.decryptReasons)}`);
  stats.window = newCounts();
}, 15 * 60000).unref();

const emitStatus = () => bus.toDashboard({ type: 'status', data: publicState() });
function publicState() {
  return { connected: state.connected, hasQR: !!state.qr, user: state.user, groups: state.groups };
}
function getState() { return { ...publicState(), qr: state.qr, pairingCode: state.pairingCode }; }
function getStats() {
  const min = (t) => (t ? Math.round((Date.now() - t) / 60000) : null);
  return {
    whatsapp: state.connected ? 'connected' : state.qr ? 'waiting for link' : 'disconnected',
    upMinutes: min(stats.bootAt), connectedMinutes: state.connected ? min(stats.connectedAt) : null,
    lastGroupMessageMinutesAgo: min(stats.lastMessageAt),
    sinceBoot: stats.total, decryptFailures: stats.decryptReasons,
  };
}

// ── Message normalisation ────────────────────────────────────────────────────

function toMs(t) {
  const n = Number(t && t.toString ? t.toString() : t);
  return Number.isFinite(n) && n > 0 ? n * 1000 : Date.now();
}

function parse(raw, myIds) {
  const jid = raw.key.remoteJid;
  if (!jid || !isJidGroup(jid) || raw.key.fromMe || !raw.message) return null;

  const content = extractMessageContent(raw.message);
  if (!content) return null;
  const type = getContentType(content);
  const c = content[type] || {};

  let body = '';
  let msgType = 'chat';
  let fileName = null;
  let fileSize = null;

  switch (type) {
    case 'conversation': body = content.conversation; break;
    case 'extendedTextMessage': body = c.text || ''; break;
    case 'imageMessage': body = c.caption || ''; msgType = 'image'; break;
    case 'videoMessage': body = c.caption || ''; msgType = 'video'; break;
    case 'documentMessage':
      body = c.caption || ''; msgType = 'document';
      fileName = c.fileName || c.title || 'document';
      fileSize = Number(c.fileLength?.toString?.() ?? c.fileLength) || null;
      break;
    case 'pollCreationMessage': case 'pollCreationMessageV3':
      body = `Poll: ${c.name || ''} ${(c.options || []).map((o) => o.optionName).join(' / ')}`; msgType = 'poll'; break;
    case 'audioMessage': case 'stickerMessage': case 'reactionMessage':
    case 'protocolMessage': case 'senderKeyDistributionMessage':
    default:
      return null;
  }
  body = (body || '').trim();
  if (!body && msgType !== 'document') return null; // captionless photos/videos: nothing to read

  const mentioned = c.contextInfo?.mentionedJid || [];
  const mentionsMe =
    mentioned.some((j) => myIds.has(baileys.jidNormalizedUser(j))) ||
    (config.USER_PHONE && body.replace(/\D/g, '').includes(config.USER_PHONE)) ||
    (config.USER_NAME !== 'User' && body.toLowerCase().includes(config.USER_NAME.toLowerCase()));

  const senderJid = raw.key.participantAlt || raw.key.participant || '';
  const senderName = raw.pushName || senderJid.split('@')[0] || 'Unknown';

  return {
    id: `${jid}:${raw.key.id}`,
    chatId: jid,
    chatName: groupNames.get(jid) || jid.split('@')[0],
    senderName,
    senderId: senderJid,
    body, msgType, fileName, fileSize,
    ts: toMs(raw.messageTimestamp),
    mentionsMe: !!mentionsMe,
  };
}

async function ensureGroupName(jid) {
  if (groupNames.has(jid)) return;
  try {
    const meta = await sock.groupMetadata(jid);
    groupNames.set(jid, meta.subject || jid);
    await store.upsertGroup(jid, meta.subject);
  } catch {
    groupNames.set(jid, jid.split('@')[0]);
  }
}

async function onMessages({ messages, type }) {
  const myIds = new Set([sock?.user?.id, sock?.user?.lid].filter(Boolean).map((j) => baileys.jidNormalizedUser(j)));
  // 'notify' = live. 'append' = delivered after we were offline (restart, sleep) or old
  // history. Anything from the last 12 hours still gets the full treatment (AI check
  // and alert, marked as delayed) so downtime never swallows a deadline; older history
  // is stored for the digest only, which avoids a flood right after linking.
  const fresh = Date.now() - 12 * 3600000;
  const cutoff = Date.now() - 48 * 3600000;

  for (const raw of messages) {
    try {
      count('received');
      if (!raw.key?.remoteJid || !isJidGroup(raw.key.remoteJid)) { count('notGroup'); continue; }
      stats.lastMessageAt = Date.now();
      if (raw.key.fromMe) { count('fromMe'); continue; }
      if (!raw.message) {
        // A ciphertext stub means WhatsApp delivered it but we couldn't decrypt it.
        if (raw.messageStubType === baileys.WAMessageStubType?.CIPHERTEXT || raw.messageStubType === 2) {
          count('undecryptable');
          const why = String(raw.messageStubParameters?.[0] || 'unknown').slice(0, 40);
          stats.decryptReasons[why] = (stats.decryptReasons[why] || 0) + 1;
        } else count('noContent');
        continue;
      }
      await ensureGroupName(raw.key.remoteJid);
      const m = parse(raw, myIds);
      if (!m) { count('ignoredType'); continue; }
      if (m.ts < cutoff) { count('old'); continue; }
      count('passed');
      const download = m.msgType === 'document'
        ? () => downloadMediaMessage(raw, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })
        : null;
      const historical = type !== 'notify' && m.ts < fresh;
      pipeline.handleMessage(m, download, { historical }).catch((e) => console.error(`[${ts()}] [wa] pipeline: ${e.message}`));
    } catch (err) {
      console.error(`[${ts()}] [wa] message error: ${err.message}`);
    }
  }
}

async function refreshGroups() {
  try {
    const all = await sock.groupFetchAllParticipating();
    const list = Object.values(all);
    for (const g of list) {
      groupNames.set(g.id, g.subject);
      await store.upsertGroup(g.id, g.subject);
    }
    state.groups = list.length;
    console.log(`[${ts()}] [wa] watching ${list.length} groups`);
    emitStatus();
    bus.toDashboard({ type: 'groups_changed' });
  } catch (err) {
    console.error(`[${ts()}] [wa] group list failed: ${err.message}`);
  }
}

// ── Connection lifecycle ─────────────────────────────────────────────────────

async function connect() {
  if (stopping) return;
  authCtl = authCtl || (await useDbAuthState());
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* use bundled default */ }

  sock = makeWASocket({
    version,
    logger,
    auth: { creds: authCtl.state.creds, keys: makeCacheableSignalKeyStore(authCtl.state.keys, logger) },
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false, // don't suppress phone notifications
    generateHighQualityLinkPreview: false,
  });
  const mine = sock;
  let pairingRequested = false;

  // Offline backlog. WhatsApp hands over messages queued while we were away in
  // batches, one batch per <offline_batch> request, and only starts live delivery
  // once the backlog is done (<ib><offline/>). Baileys asks for one batch of 100
  // and never again, so any backlog over ~100 items (e.g. after the host slept)
  // left the connection "open" but silent. Keep asking until WhatsApp says done.
  let caughtUp = false;
  let lastOfflineItemAt = Date.now();
  let batchRequests = 0;
  let offlineTimer = null;
  const stopOfflinePump = () => { clearInterval(offlineTimer); offlineTimer = null; };
  mine.ev.on('messages.upsert', ({ type }) => { if (type !== 'notify') lastOfflineItemAt = Date.now(); });
  function startOfflinePump() {
    stopOfflinePump();
    offlineTimer = setInterval(async () => {
      if (caughtUp || mine !== sock || stopping) return stopOfflinePump();
      if (Date.now() - lastOfflineItemAt < 2500) return; // current batch still arriving
      if (++batchRequests > 400) { console.error(`[${ts()}] [wa] offline backlog did not finish after 400 batches`); return stopOfflinePump(); }
      try {
        await mine.sendNode({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_batch', attrs: { count: '100' } }] });
        if (batchRequests === 1 || batchRequests % 10 === 0) console.log(`[${ts()}] [wa] fetching messages received while offline (batch ${batchRequests + 1})`);
      } catch (err) {
        console.error(`[${ts()}] [wa] offline batch request failed: ${err.message}`);
      }
    }, 3000);
  }

  mine.ev.on('creds.update', () => authCtl.saveCreds().catch((e) => console.error(`[${ts()}] [wa] saveCreds: ${e.message}`)));
  mine.ev.on('messages.upsert', (u) => { if (mine === sock) onMessages(u); });
  mine.ev.on('groups.upsert', (gs) => gs.forEach((g) => { groupNames.set(g.id, g.subject); store.upsertGroup(g.id, g.subject).catch(() => {}); }));
  mine.ev.on('groups.update', (us) => us.forEach((g) => { if (g.id && g.subject) { groupNames.set(g.id, g.subject); store.upsertGroup(g.id, g.subject).catch(() => {}); } }));

  mine.ev.on('connection.update', async (u) => {
    if (mine !== sock) return;
    const { connection, lastDisconnect, qr } = u;
    if (u.receivedPendingNotifications) {
      if (!caughtUp) console.log(`[${ts()}] [wa] caught up on messages received while offline${batchRequests ? ` (${batchRequests + 1} batches)` : ''}; live delivery on`);
      caughtUp = true;
      stopOfflinePump();
    }

    if (qr) {
      try { state.qr = await QRCode.toDataURL(qr, { width: 512, margin: 2 }); } catch {}
      emitStatus();
      bus.toDashboard({ type: 'qr' });
      console.log(`[${ts()}] [wa] waiting for you to link WhatsApp — open the dashboard`);
      if (config.USER_PHONE && !pairingRequested && !authCtl.state.creds.registered) {
        pairingRequested = true;
        try {
          const code = await mine.requestPairingCode(config.USER_PHONE);
          state.pairingCode = code;
          console.log(`[${ts()}] [wa] pairing code: ${code}`);
          bus.toDashboard({ type: 'qr' });
        } catch (err) { console.error(`[${ts()}] [wa] pairing code failed: ${err.message}`); }
      }
    }

    if (connection === 'open') {
      attempts = 0;
      stats.connectedAt = Date.now();
      state.connected = true; state.qr = null; state.pairingCode = null;
      state.user = (mine.user?.id || '').split(':')[0].split('@')[0] || null;
      console.log(`[${ts()}] [wa] connected`);
      telegram.setConnected(true);
      emitStatus();
      refreshGroups();
      if (!caughtUp) startOfflinePump();
    }

    if (connection === 'close') {
      stopOfflinePump();
      state.connected = false;
      telegram.setConnected(false);
      emitStatus();
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log(`[${ts()}] [wa] closed (${code ?? 'unknown'})`);
      mine.ev.removeAllListeners();
      if (stopping) return;

      if (code === DisconnectReason.loggedOut) {
        console.log(`[${ts()}] [wa] logged out from the phone — clearing session, new QR coming`);
        await authCtl.clear().catch(() => {});
        authCtl = null;
        state.user = null;
        return scheduleReconnect(1000);
      }
      if (code === DisconnectReason.connectionReplaced) {
        console.error(`[${ts()}] [wa] session opened somewhere else (another copy of this app running?). Not reconnecting; restart when ready.`);
        telegram.sendHtml('Warning: the WhatsApp session was replaced by another login. Another copy of the agent may be running.', { silent: false }).catch(() => {});
        return;
      }
      scheduleReconnect(code === DisconnectReason.restartRequired ? 500 : Math.min(60000, 2000 * 2 ** attempts++));
    }
  });
}

function scheduleReconnect(ms) {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => connect().catch((e) => {
    console.error(`[${ts()}] [wa] connect failed: ${e.message}`);
    scheduleReconnect(Math.min(60000, 3000 * 2 ** attempts++));
  }), ms);
}

async function start() {
  stopping = false;
  // A transient failure at boot (e.g. one failed database call) must not leave the
  // agent permanently offline: retry with backoff instead of giving up.
  try {
    await connect();
  } catch (err) {
    console.error(`[${ts()}] [wa] start failed: ${err.message} — retrying`);
    scheduleReconnect(Math.min(60000, 3000 * 2 ** attempts++));
  }
}

async function destroy() {
  stopping = true;
  clearTimeout(reconnectTimer);
  try { sock?.end?.(undefined); } catch {}
  try { await authCtl?.flush(); } catch {}
}

/** Unlink this device and show a fresh QR (dashboard "Re-link" button). */
async function relink() {
  try { await sock?.logout(); } catch {}
}

module.exports = { start, destroy, relink, getState, getStats };
