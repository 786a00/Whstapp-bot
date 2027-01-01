// Shared helper for Group/Channel rules formatting, channel link resolution, and publishing.
const { num } = require('./handler');

async function resolveChannelJid(sock, raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('Channel link or @newsletter JID is required');
  if (s.endsWith('@newsletter')) return s;
  const m = s.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  const code = m ? m[1] : s;
  if (!/^[A-Za-z0-9_-]{8,}$/.test(code)) throw new Error('Invalid WhatsApp channel link or JID');
  if (typeof sock.newsletterMetadata !== 'function') {
    throw new Error('Channel messaging is not supported by this Baileys build');
  }
  const meta = await sock.newsletterMetadata('invite', code);
  const jid = meta?.id || meta?.result?.id;
  if (!jid) throw new Error('Could not resolve WhatsApp Channel ID (check link/admin access)');
  return jid;
}

function composeRuleMessage(rulesText, updateText = '', includeRule = true) {
  const u = String(updateText || '').trim();
  const r = String(rulesText || '').trim();
  if (u && includeRule && r) return `${u}\n\n${r}`;
  if (u) return u;
  return r;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// WhatsApp treats posting to many groups back-to-back as spam-like behaviour, so a short pause follows
// every batch of 5 groups (its own forward-to-5-chats-at-a-time limit), on top of a small gap between each send.
const BATCH_SIZE = 5;
async function groupPacing(sentSoFar) {
  await sleep(1200 + Math.random() * 1200);
  if (sentSoFar % BATCH_SIZE === 0) await sleep(5000 + Math.random() * 5000);
}

const withTimeout = (promise, ms, label) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${label} timed out`)), ms); }),
  ]).finally(() => clearTimeout(timer));
};

// Strip disappearing / view-once / captioned-document wrappers from a message.
function unwrapMessage(msg) {
  let x = msg;
  for (let i = 0; i < 5; i++) {
    const n = x?.ephemeralMessage?.message || x?.viewOnceMessage?.message || x?.viewOnceMessageV2?.message ||
      x?.viewOnceMessageV2Extension?.message || x?.documentWithCaptionMessage?.message ||
      x?.editedMessage?.message?.protocolMessage?.editedMessage;
    if (!n) break;
    x = n;
  }
  return x;
}

const isRestrictErr = err => {
  const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason ?? '';
  const msg = String(err?.message || '');
  return ['429', '463'].includes(String(code)) || /restricted|timelock|rate.?(limit|overlimit)/i.test(msg);
};

async function publishRules({ sock, session = null, rules, target, channelInput, updateText = '', includeRule = true, currentGroupJid = null, tagAll = false, delayRange = [3000, 6000] }) {
  if (session && (session.restrictedUntil || 0) > Date.now()) {
    throw new Error('WhatsApp account is currently under a temporary restriction cooldown. Broadcast paused to protect your account.');
  }
  const text = composeRuleMessage(rules?.text || '', updateText, includeRule);
  if (!text) throw new Error('Message text is empty');

  if (target === 'channel') {
    const jid = await resolveChannelJid(sock, channelInput || rules?.channelJid);
    await sock.sendMessage(jid, { text });
    return { sentCount: 1, total: 1, aborted: false, targetJid: jid };
  }

  if (target === 'group') {
    if (!currentGroupJid) throw new Error('Group JID required');
    await sock.sendMessage(currentGroupJid, { text });
    return { sentCount: 1, total: 1, aborted: false, targetJid: currentGroupJid };
  }

  if (target === 'all_groups') {
    const own = sock.user?.id;
    const ownLid = sock.user?.lid;
    const botNums = new Set([num(own), num(ownLid)].filter(Boolean));
    const groups = await sock.groupFetchAllParticipating();
    const eligible = [];
    for (const [jid, g] of Object.entries(groups || {})) {
      if (!jid) continue;
      if (g?.isCommunity && !g?.isCommunityAnnounce) continue; // the community shell itself cannot be posted in
      const admins = (g?.participants || []).filter(p => p.admin || p.isAdmin || p.isSuperAdmin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      const botAdmin = admins.includes(num(own)) || admins.includes(num(ownLid));
      if (g?.announce && !botAdmin) continue; // only admins may write there; every other group accepts a normal post
      eligible.push([jid, g, g?.participants || []]);
    }

    let sentCount = 0, aborted = false, restricted = false;
    for (let i = 0; i < eligible.length; i++) {
      if (session && (session.stale || session.state !== 'connected' || require('./store').load(session.id).shutdown || (session.restrictedUntil || 0) > Date.now())) {
        aborted = true;
        restricted = (session.restrictedUntil || 0) > Date.now();
        break;
      }
      const [jid, g, parts] = eligible[i];
      const msgText = (eligible.length > 1 && g?.subject) ? `📌 *${g.subject}*\n\n${text}` : text;
      const mentionIds = tagAll ? parts.map(p => p.id).filter(pid => pid && !botNums.has(num(pid))) : [];
      const payload = mentionIds.length ? { text: msgText, mentions: mentionIds } : { text: msgText };
      try {
        await sock.sendMessage(jid, payload);
        sentCount++;
      } catch (err) {
        if (isRestrictErr(err)) { aborted = true; restricted = true; break; }
      }
      if (i + 1 < eligible.length) await groupPacing(i + 1);
    }
    return { sentCount, total: eligible.length, aborted, restricted };
  }

  throw new Error('Invalid target');
}

// Re-send a quoted message (any type) to every group, with the channel link appended.
async function broadcastQuoted({ sock, session, quoted, quotedKey, channelLink, channel, plain }) {
  if (session && (session.restrictedUntil || 0) > Date.now()) {
    throw new Error('WhatsApp account is currently under a temporary restriction cooldown. Broadcast paused to protect your account.');
  }
  quoted = unwrapMessage(quoted);
  // Decoded WhatsApp messages report unset fields as null, so look for real values, photos/files first.
  const mediaType = ['imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'].find(t => quoted[t]);
  const isText = !mediaType && !!(quoted.conversation || quoted.extendedTextMessage);
  const inner = mediaType || isText;
  // WhatsApp's own forward handles every other post type (cards, buttons, polls and so on).
  const native = { forward: { key: { ...quotedKey, fromMe: false }, message: quoted } };
  const bodyText = quoted.conversation || quoted.extendedTextMessage?.text || '';
  // Do not repeat a link that the post already contains.
  if (channelLink && bodyText.includes(channelLink)) channelLink = '';
  const suffix = channelLink ? `\n\n${channelLink}` : '';
  const { downloadMediaMessage } = require('@whiskeysockets/baileys');
  let base;
  if (!inner) {
    if (!Object.keys(quoted).some(k => quoted[k] && k !== 'messageContextInfo')) {
      throw new Error('This post arrived without its content, so nothing was sent.');
    }
    console.log(`[forward] native forward for: ${Object.keys(quoted).join(', ')}`);
    base = native;
  } else if (isText) {
    if (!bodyText.trim()) throw new Error('This post arrived without its content, so nothing was sent. Post it again and reply .forward to the new one.');
    base = { text: (quoted.conversation || quoted.extendedTextMessage?.text || '') + suffix };
  } else {
    const type = mediaType;
    const field = quoted[type];
    if (!field.directPath && !field.url) throw new Error('The photo/file of this post is not available to the bot, so nothing was sent. Post it again and reply .forward to the new one.');
    let buffer;
    try {
    if (!field.mediaKey?.length && field.directPath) {
      // Channel media is not encrypted, so it has no media key: fetch the file directly.
      const res = await require('axios').get(`https://mmg.whatsapp.net${field.directPath}`, { responseType: 'arraybuffer', timeout: 90000 });
      buffer = Buffer.from(res.data);
    } else {
      buffer = await withTimeout(downloadMediaMessage({ key: quotedKey, message: quoted }, 'buffer', {}, { logger: session?.logger, reuploadRequest: sock.updateMediaMessage }), 90000, 'Media download');
    }
    } catch (e) {
      if (!field.mediaKey?.length) throw new Error(`Media download failed: ${e.message}`);
      console.error('[forward] download failed, using native forward:', e.message);
    }
    if (buffer && !buffer.length) throw new Error('Media download returned an empty file, so nothing was sent.');
    const kind = type === 'imageMessage' ? 'image' : type === 'videoMessage' ? 'video' : type === 'audioMessage' ? 'audio' : type === 'stickerMessage' ? 'sticker' : 'document';
    base = buffer ? { [kind]: buffer } : native;
    if (!buffer) { /* forwarded as it is */ }
    else if (kind === 'document') { base.mimetype = field.mimetype || 'application/octet-stream'; base.fileName = field.fileName || 'file'; }
    if (buffer && (kind === 'video' || kind === 'image')) base.caption = (field.caption || '') + suffix;
    else if (buffer && suffix) base.contextInfo = { ...(base.contextInfo || {}) }; // audio/sticker cannot carry a caption; the link is sent as a follow-up below
  }

  // .push must not carry any Channel badge, even when WhatsApp's own forward is used.
  if (plain && base.forward) {
    const message = JSON.parse(JSON.stringify(base.forward.message));
    for (const part of Object.values(message)) if (part?.contextInfo) delete part.contextInfo.forwardedNewsletterMessageInfo;
    base = { forward: { ...base.forward, message } };
  }
  // Marks a Channel post as forwarded from that Channel, which gives it the "View channel" button.
  if (channel && !base.forward) {
    base.contextInfo = { ...(base.contextInfo || {}), isForwarded: true, forwardingScore: 1,
      forwardedNewsletterMessageInfo: { newsletterJid: channel.jid, newsletterName: channel.name, serverMessageId: Number(channel.serverId) || 1 } };
  }

  const own = sock.user?.id, ownLid = sock.user?.lid;
  const botNums = new Set([num(own), num(ownLid)].filter(Boolean));
  const groups = await withTimeout(sock.groupFetchAllParticipating(), 60000, 'Group list');
  const eligible = [];
  for (const [jid, g] of Object.entries(groups || {})) {
    if (g?.isCommunity && !g?.isCommunityAnnounce) continue;
    const admins = (g?.participants || []).filter(p => p.admin || p.isAdmin || p.isSuperAdmin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
    if (g?.announce && !(admins.includes(num(own)) || admins.includes(num(ownLid)))) continue;
    eligible.push(jid);
  }
  const needsFollowUp = suffix && (base.sticker || base.audio);
  let sentCount = 0, aborted = false, restricted = false;
  const failed = [];
  for (let i = 0; i < eligible.length; i++) {
    if (session && (session.stale || session.state !== 'connected' || require('./store').load(session.id).shutdown || (session.restrictedUntil || 0) > Date.now())) {
      aborted = true; restricted = (session.restrictedUntil || 0) > Date.now(); break;
    }
    try {
      await sock.sendMessage(eligible[i], base);
      if (needsFollowUp) await sock.sendMessage(eligible[i], { text: channelLink });
      sentCount++;
    } catch (err) {
      if (isRestrictErr(err)) { aborted = true; restricted = true; break; }
      failed.push(err?.message || String(err));
      console.error(`[forward] ${eligible[i]}:`, err?.message || err);
    }
    if (i + 1 < eligible.length) await groupPacing(i + 1);
  }
  return { sentCount, total: eligible.length, aborted, restricted, failed };
}

module.exports = { resolveChannelJid, composeRuleMessage, publishRules, broadcastQuoted };
