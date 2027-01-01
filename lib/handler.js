const config = require('../config');
const store = require('./store');
const D = require('./db');
const { find } = require('./commands');
const mentions = require('./mentions');
const { extractFirmwareLinksFromText } = require('./links');

const num = j => (j || '').split('@')[0].split(':')[0];
const metaCache = new Map();
const clearGroupMeta = (jid, session = null) => {
  metaCache.delete(jid);
  for (const k of metaCache.keys()) if (k.endsWith(':' + jid)) metaCache.delete(k);
  if (session?.groupMetaCache) session.groupMetaCache.delete(jid);
};
function touchCool(cool, key, ts = Date.now(), max = 1000) {
  if (!cool) return;
  if (cool.has(key)) cool.delete(key);
  cool.set(key, ts);
  while (cool.size > max) cool.delete(cool.keys().next().value);
}

function resolvePhoneAndLid(sender, senderAlt) {
  const s = String(sender || '');
  const sa = String(senderAlt || '');
  let phone = '', lid = '';
  for (const j of [s, sa]) {
    if (!j) continue;
    const d = num(j);
    if (!d) continue;
    if (j.endsWith('@lid')) {
      if (!lid) lid = d;
    } else if (!phone) {
      phone = d;
    }
  }
  return { phone: D.normPhone(phone || lid), lid: D.normPhone(lid) };
}

function unwrap(msg) {
  let x = msg;
  for (let i = 0; i < 5; i++) {
    const n = x?.ephemeralMessage?.message || x?.viewOnceMessage?.message || x?.viewOnceMessageV2?.message ||
      x?.viewOnceMessageV2Extension?.message || x?.deviceSentMessage?.message ||
      x?.documentWithCaptionMessage?.message || x?.editedMessage?.message?.protocolMessage?.editedMessage;
    if (!n) break; x = n;
  }
  return x || {};
}

function getText(x, m, B) {
  try {
    const ir = B?.getInteractiveResponse?.(m);
    if (ir?.id) return ir.id;
  } catch {}
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption ||
    x.videoMessage?.caption || x.documentMessage?.caption ||
    x.buttonsResponseMessage?.selectedButtonId ||
    x.listResponseMessage?.singleSelectReply?.selectedRowId || '';
}

function extractContextInfo(x) {
  return Object.values(x).find(v => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
}

function extractModerationText(x, text) {
  // Check only what the user actually wrote/shared (never hidden link-preview descriptions, vcards, or quoted texts).
  const parts = [
    text,
    x.extendedTextMessage?.matchedText,
    x.pollCreationMessage?.name,
    x.pollCreationMessageV3?.name,
  ];
  return parts.filter(Boolean).join(' ').trim();
}

const WA_GROUP_LINK_RE = /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/[A-Za-z0-9_-]+/i;
const WA_CHANNEL_LINK_RE = /(?:https?:\/\/)?(?:www\.)?(?:whatsapp\.com|wa\.me)\/channel\/[A-Za-z0-9_-]+/i;

function detectBlockedLink(modText, ci) {
  const hasChannel = !!ci?.forwardedNewsletterMessageInfo?.newsletterJid || (!!modText && WA_CHANNEL_LINK_RE.test(modText));
  const hasGroup = !!modText && WA_GROUP_LINK_RE.test(modText);
  if (hasGroup && hasChannel) return 'group_channel';
  if (hasChannel) return 'channel';
  if (hasGroup) return 'group';
  return null;
}

const hasBlockedLink = (modText, ci) => !!detectBlockedLink(modText, ci);

const LINK_REASON_TEXT = {
  group: 'shared a WhatsApp group link',
  channel: 'shared a WhatsApp channel link / post',
  group_channel: 'shared a WhatsApp group and channel link',
};

function guardReasonText(linkType, kwHit) {
  if (linkType) return LINK_REASON_TEXT[linkType];
  if (['imei', 'patch', 'plugin', 'plug-in'].includes(kwHit)) return 'posted IMEI / Patch / Plugin content';
  return `shared restricted content (${kwHit})`;
}

function escRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasBadWord(modText, words) {
  if (!modText || !words?.length) return null;
  for (const raw of words) {
    const w = String(raw || '').trim().toLowerCase();
    if (!w) continue;
    const re = new RegExp('(?:^|[^\\p{L}\\p{N}])' + escRegex(w) + '(?:$|[^\\p{L}\\p{N}])', 'iu');
    if (re.test(modText)) return w;
  }
  return null;
}

function findMutedEntry(muteMap, sNum, aNum) {
  if (!muteMap) return null;
  for (const [k, v] of Object.entries(muteMap)) {
    if (!v) continue;
    if (k === sNum || (aNum && k === aNum) || (v.alt && (v.alt === sNum || v.alt === aNum))) {
      return { key: k, entry: v };
    }
  }
  return null;
}

function hasBlockedKeyword(modText, keywords) {
  if (!modText || !keywords?.length) return null;
  for (const raw of keywords) {
    const kw = String(raw || '').trim().toLowerCase();
    if (!kw) continue;
    if (kw === 'imei') {
      if (/\bi\.?m\.?e\.?i(?:s)?\b/i.test(modText)) return kw;
    } else if (kw === 'patch') {
      if (/\bpatch(?:ed|ing|es)?\b/i.test(modText)) return kw;
    } else if (kw === 'plugin' || kw === 'plug-in') {
      if (/\bplug[-\s]?in(?:s)?\b/i.test(modText)) return kw;
    } else {
      const re = new RegExp('(?:^|[^\\p{L}\\p{N}])' + escRegex(kw) + '(?:$|[^\\p{L}\\p{N}])', 'iu');
      if (re.test(modText)) return kw;
    }
  }
  return null;
}

async function groupMeta(sock, jid, session = null) {
  const now = Date.now();
  const sCache = session?.groupMetaCache;
  if (sCache) {
    const c = sCache.get(jid);
    if (c && now - c.t < 300000) {
      sCache.delete(jid);
      sCache.set(jid, c);
      return c.m;
    }
    const m = await sock.groupMetadata(jid);
    if (sCache.has(jid)) sCache.delete(jid);
    sCache.set(jid, { t: now, m });
    while (sCache.size > 500) sCache.delete(sCache.keys().next().value);
    return m;
  }
  const key = `${num(sock?.user?.id)}:${jid}`;
  const c = metaCache.get(key);
  if (c && now - c.t < 300000) {
    metaCache.delete(key);
    metaCache.set(key, c);
    return c.m;
  }
  const m = await sock.groupMetadata(jid);
  if (metaCache.has(key)) metaCache.delete(key);
  metaCache.set(key, { t: now, m });
  while (metaCache.size > 500) metaCache.delete(metaCache.keys().next().value);
  return m;
}

const HEAVY_CMDS = new Set(['update', 'rules', 'post', 'forward', 'push', 'postupdate', 'postchannel', 'tagall', 'hidetag', 'kickall']);

async function handleMessage(session, m, B) {
  const { sock, id } = session;
  if (!sock || !m?.message || !m.key?.remoteJid || m.key.remoteJid === 'status@broadcast') return;
  if (m.key.id && session.sent?.has(m.key.id)) return;                 // ignore the bot's own replies
  const topKeys = Object.keys(m.message || {});
  if (topKeys.length && topKeys.every(k => ['senderKeyDistributionMessage', 'messageContextInfo', 'protocolMessage', 'reactionMessage'].includes(k))) {
    return;
  }
  // Synchronous message-ID deduplication BEFORE any await prevents duplicate Baileys upserts from firing twice.
  const seenKey = m.key.id ? `${m.key.remoteJid}:${m.key.id}` : '';
  if (seenKey) {
    session.seen ||= new Map();
    const prev = session.seen.get(seenKey);
    if (prev && Date.now() - prev < 600000) return;
    touchCool(session.seen, seenKey, Date.now(), 2000);
  }
  const x = unwrap(m.message);
  const text = getText(x, m, B).trim();
  const from = m.key.remoteJid;
  const isGroup = from.endsWith('@g.us');
  // A WhatsApp Channel's own chat (where "Write an update" lives) is neither a group nor a 1:1 chat:
  // the JID ends in @newsletter, and only the channel owner/admin can post there, so treat it like one.
  const isChannel = from.endsWith('@newsletter');
  const own = sock.user?.id;
  // A channel's messages carry no participant at all (its "author" is the channel id itself, per Baileys'
  // decoder), so sender intentionally stays as the channel id here; ownership is decided below by isOwnChannel.
  const sender = m.key.fromMe ? own : (isGroup ? (m.key.participant || m.participant) : from);
  const senderAlt = m.key.fromMe ? own : (isGroup ? (m.key.participantAlt || sender) : (m.key.remoteJidAlt || from));
  const settings = store.load(id);
  const restricted = (session.restrictedUntil || 0) > Date.now();

  // Account gate: suspended accounts (!admin.active) stay off; unsubscribed/free accounts run Security Restrictions only.
  const admin = D.adminBySession(id);
  if (!admin || !admin.active) {
    if (!restricted && text.startsWith(settings.prefix) && !m.key.fromMe && Date.now() - (session.cool.get('exp' + from) || 0) > 3600e3) {
      touchCool(session.cool, 'exp' + from);
      await sock.sendMessage(from, { text: `⚠️ This account is suspended. For activation, contact Admin: ${D.getAdminContact()}` }, { quoted: m }).catch(() => {});
    }
    return;
  }
  const isSubscribed = D.isActive(admin);

  D.recordStat({ waMsg: 1, adminId: admin.id });
  const envOwners = admin.role === 'super' ? config.OWNER_NUMBERS.map(num).filter(Boolean) : [];
  const adminPhone = String(admin.phone || '').replace(/\D/g, '');
  const ownNum = num(own), ownLid = num(sock.user?.lid);
  const sNum = num(sender), saNum = num(senderAlt);
  const isConnectedWa = !!m.key.fromMe ||
    (!!ownNum && (sNum === ownNum || saNum === ownNum)) ||
    (!!ownLid && (sNum === ownLid || saNum === ownLid));
  // In your own WhatsApp Channel, every message that lands here as a new post is necessarily written by
  // you or a co-admin — WhatsApp has no other way to put a message into a channel's own update feed, and
  // its author id is the channel's id itself, never your personal number. So being in that chat at all is
  // proof of ownership; register the channel the first time one of its posts reaches the bot.
  if (isChannel && settings.rules && !settings.rules.channelJid) {
    settings.rules.channelJid = from;
    store.save(id);
  }
  const isOwnChannel = isChannel && settings.rules?.channelJid === from;
  const isOwner = isConnectedWa || isOwnChannel ||
    (!!adminPhone && (sNum === adminPhone || saNum === adminPhone)) ||
    envOwners.includes(sNum) || envOwners.includes(saNum);
  if (settings.shutdown) {
    const wake = text.toLowerCase() === `${settings.prefix}start`;
    if (!(wake && isOwner && !isGroup && !isChannel)) return;
  }
  const reply = (t, extra = {}) => sock.sendMessage(from, { text: t, ...extra }, { quoted: m }).catch(e => {
    console.error(`[${id}] sendMessage failed:`, e?.message || e);
    return null;
  });
  const react = e => {
    const serverId = m.key.server_id || m.newsletterServerId;
    const job = isChannel && serverId && typeof sock.newsletterReactMessage === 'function'
      ? sock.newsletterReactMessage(from, String(serverId), e)
      : sock.sendMessage(from, { react: { text: e, key: m.key } });
    if (isChannel) console.log(`[${id}] channel reaction, serverId=${serverId || 'missing'}`);
    return Promise.resolve(job).catch(err => {
      console.error(`[${id}] reaction failed:`, err?.message || err);
      return null;
    });
  };
  const ci = extractContextInfo(x);
  const rawTs = Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0);
  const isStale = rawTs > 0 && (Date.now() / 1000 - rawTs) > 90;
  const { phone: customerPhone, lid: customerLid } = resolvePhoneAndLid(sender, senderAlt);
  let customerAcc = null;
  if (isSubscribed && !isGroup && !isChannel && !m.key.fromMe && (customerPhone || customerLid)) {
    const ensured = D.ensureCustomerAccount(admin.id, {
      phone: customerPhone,
      lid: customerLid,
      label: !isOwner ? (m.pushName || '') : '',
      touchMsg: !isStale && !isOwner,
    });
    customerAcc = ensured?.account || null;
  }

  // ----- People blocked with .delete: ignored in private chat, messages removed in groups -----
  if (!m.key.fromMe && !isOwner && findMutedEntry(settings.banned, sNum, saNum)) {
    if (!isGroup || isStale) return;
    try {
      const meta = await groupMeta(sock, from, session);
      const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      const botAdmin = admins.includes(ownNum) || admins.includes(ownLid);
      if (botAdmin && !admins.includes(sNum) && !admins.includes(saNum)) await sock.sendMessage(from, { delete: m.key }).catch(() => {});
    } catch {}
    return;
  }
  const isAllowed = !!findMutedEntry(settings.allowed, sNum, saNum);

  // ----- Group status: only the owner may put a status on the group -----
  const isGroupStatus = ['groupStatusMessage', 'groupStatusMessageV2', 'groupStatusMentionMessage', 'statusMentionMessage'].some(k => m.message[k] || x[k]) || !!ci.isGroupStatus;
  if (isGroup && isGroupStatus && !m.key.fromMe && !isOwner && !isStale && settings.blockStatus !== false) {
    await sock.sendMessage(from, { delete: m.key }).catch(e => console.error(`[${id}] status delete failed:`, e?.message || e));
    return;
  }

  // ----- Global Group Moderation: 1) Muted users, 2) Delete restricted post & mention violator + owner (NO auto-remove!), 3) Bad words mute -----
  if (isGroup && !m.key.fromMe && !isOwner && !isStale && !isAllowed) {
    const sNum = num(sender), aNum = num(senderAlt);
    const muteMap = settings.muted?.[from];
    const mutedHit = findMutedEntry(muteMap, sNum, aNum);
    if (mutedHit) {
      if (mutedHit.entry.until === 0 || mutedHit.entry.until > Date.now()) {
        try {
          const meta = await groupMeta(sock, from, session);
          const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
          const botAdmin = admins.includes(num(own)) || admins.includes(num(sock.user?.lid));
          const senderAdmin = admins.includes(sNum) || admins.includes(aNum);
          if (botAdmin && !senderAdmin) {
            await sock.sendMessage(from, { delete: m.key }).catch(() => {});
            return;
          }
        } catch {}
      } else {
        delete muteMap[mutedHit.key];
        store.save(id);
      }
    }

    const guard = settings.guard || {};
    const exempt = !!guard.exempt?.[from] || settings.antilink?.[from] === false;
    const blockLinks = (guard.enabled !== false && !exempt && guard.links !== false) || settings.antilink?.[from] === true;
    const blockKeywords = guard.enabled !== false && !exempt && Array.isArray(guard.keywords) && guard.keywords.length > 0;
    const bw = settings.badWords || {};
    const blockBadWords = guard.enabled !== false && !exempt && bw.enabled !== false && Array.isArray(bw.words) && bw.words.length > 0;

    if (blockLinks || blockKeywords || blockBadWords) {
      const modText = extractModerationText(x, text);
      const linkType = blockLinks ? detectBlockedLink(modText, ci) : null;
      const kwHit = !linkType && blockKeywords ? hasBlockedKeyword(modText, guard.keywords) : null;
      const badHit = (!linkType && !kwHit && blockBadWords) ? hasBadWord(modText, bw.words) : null;

      if (linkType || kwHit || badHit) {
        try {
          const meta = await groupMeta(sock, from, session);
          const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
          const botAdmin = admins.includes(num(own)) || admins.includes(num(sock.user?.lid));
          const senderAdmin = admins.includes(sNum) || admins.includes(aNum);
          if (botAdmin && !senderAdmin) {
            await sock.sendMessage(from, { delete: m.key }).catch(() => {});
            const who = num(senderAlt || sender);
            const warnKey = aNum || sNum;
            const mn = settings.mention || {};
            const envOwner = admin.role === 'super' ? (config.OWNER_NUMBERS?.[0] || '').replace(/\D/g, '') : '';
            const ownerNum = String(mn.number || '').replace(/\D/g, '') || adminPhone || envOwner || num(own);
            const ownerJid = ownerNum ? ownerNum + '@s.whatsapp.net' : null;
            const mentions = ownerJid && ownerNum !== sNum && ownerNum !== aNum ? [sender, ownerJid] : [sender];
            D.recordStat({ waGuard: 1, adminId: admin.id });

            if (linkType || kwHit) {
              const reason = guardReasonText(linkType, kwHit);
              D.logActivity({
                adminId: admin.id, sessionId: id, type: 'guard',
                title: `Deleted post (${reason})`,
                detail: `+${who} · ${meta?.subject || from}`,
                actor: `+${who}`,
              });
              const gKey = `g_${from}:${sNum}`;
              if (!restricted && settings.rules?.notifyOnGuard !== false && Date.now() - (session.cool.get(gKey) || 0) > 5000) {
                touchCool(session.cool, gKey);
                const adminTag = ownerNum ? `\n👮 Admin: @${ownerNum}` : '';
                await sock.sendMessage(from, {
                  text: `🚫 @${who}'s post was deleted — *${reason}*.${adminTag}`,
                  mentions,
                }).catch(() => {});
              }
            } else if (badHit) {
              D.logActivity({
                adminId: admin.id, sessionId: id, type: 'guard',
                title: 'Muted for abusive word',
                detail: `+${who} · ${meta?.subject || from}`,
                actor: `+${who}`,
              });
              const mins = Math.max(0, Math.floor(Number(bw.muteMinutes) || 0));
              settings.muted ||= {};
              settings.muted[from] ||= {};
              settings.muted[from][warnKey] = {
                jid: sender, alt: sNum !== warnKey ? sNum : '',
                until: mins > 0 ? Date.now() + mins * 60000 : 0,
                reason: 'bad_word', at: Date.now(),
              };
              store.save(id);
              if (!restricted) {
                const adminTag = ownerNum ? `\n👮 Admin: @${ownerNum}` : '';
                await sock.sendMessage(from, {
                  text: `🔇 @${who} has been *muted* in this group for using abusive language${mins > 0 ? ` (${mins} min)` : ''}. You can no longer send messages here.${adminTag}`,
                  mentions,
                }).catch(() => {});
              }
            }
            return;
          }
        } catch {}
      }
    }
  }

  // ----- Tool mentions (Mention tab): delayed reaction / text on posts that name a tool -----
  if (isSubscribed && !isStale && !restricted) {
    const body = extractModerationText(x, text);
    const isMenu = body.startsWith(settings.prefix);
    if (!isMenu) mentions.onPost(session, m, admin.id, body);
  }

  // ----- Group Auto-Mention Owner (ONLY on configured keywords, never on every normal post!) -----
  if (isGroup && !m.key.fromMe && !isOwner && !isStale && !restricted && settings.mention?.enabled && settings.mention.mode === 'keywords' && !text.startsWith(settings.prefix)) {
    const mn = settings.mention;
    const modText = extractModerationText(x, text);
    if (mn.keywords?.length && hasBlockedKeyword(modText, mn.keywords)) {
      const cdMs = Math.max(30, Number(mn.cooldownSec) || 60) * 1000;
      const last = session.cool.get('mn_' + from) || 0;
      if (Date.now() - last >= cdMs) {
        touchCool(session.cool, 'mn_' + from);
        const targetNum = String(mn.number || '').replace(/\D/g, '') || num(own);
        if (targetNum) {
          const targetJid = targetNum + '@s.whatsapp.net';
          await sock.sendMessage(from, {
            text: `${mn.text || '📢 Alert —'} @${targetNum}`,
            mentions: [targetJid],
          }, { quoted: m }).catch(() => {});
        }
      }
    }
  }

  // ----- Passive Firmware & Cloud Link Harvesting (MediaFire, Google Drive, MEGA, etc. + passwords from chats) -----
  if (!isStale && isSubscribed && text && /https?:\/\//i.test(text) && !text.startsWith(settings.prefix)) {
    try {
      const capText = x.extendedTextMessage?.matchedText && !text.includes(x.extendedTextMessage.matchedText)
        ? `${text}\n${x.extendedTextMessage.matchedText}`
        : text;
      const extracted = extractFirmwareLinksFromText(capText, {
        includeAllUrls: false,
        defaultSenderPhone: customerPhone || num(senderAlt || sender),
        defaultSenderName: m.pushName || '',
        sourceChat: isGroup ? `Group:${num(from)}` : `DM:+${customerPhone || num(from)}`,
        isGroup,
      });
      if (extracted.length) {
        const saved = D.bulkUpsertFirmwareLinks(admin.id, extracted);
        if (saved.inserted > 0) {
          D.logActivity({
            adminId: admin.id, sessionId: id, type: 'links',
            title: `Captured ${saved.inserted} firmware link${saved.inserted > 1 ? 's' : ''}`,
            detail: extracted.slice(0, 2).map(l => `${l.provider}: ${l.title}${l.password ? ' (Pass)' : ''}`).join(' · '),
            actor: customerPhone ? `+${customerPhone}` : (m.pushName || 'Chat'),
          });
        }
      }
    } catch {}
  }

  // ----- auto reply (private chats, keyword match) -----
  if (!isGroup && !m.key.fromMe && !isStale && !restricted && settings.autoreply.on && text && !text.startsWith(settings.prefix)) {
    const low = text.toLowerCase();
    const rule = settings.autoreply.rules.find(r => low.includes(r.k));
    if (rule) {
      const key = from + rule.k, last = session.cool.get(key) || 0;
      if (Date.now() - last > 30000) { touchCool(session.cool, key); return reply(rule.v); }
    }
  }

  // ----- command parsing (including trailing .tagall/.hidetag stealth trigger & .menu quick digit reply 0-6) -----
  if (isStale) return;                                   // ignore queued old commands replayed on reconnect
  const prefix = settings.prefix;
  const escP = escRegex(prefix);
  const trailTag = isGroup ? text.match(new RegExp(`^([\\s\\S]*?)\\n+\\s*${escP}(tagall|everyone|hidetag)\\s*$`, 'i')) : null;
  let name = '', args = [], rawBody = null, fromBuyCtx = false;
  if (text.startsWith(prefix)) {
    const afterPrefix = text.slice(prefix.length).trim();
    const sp = afterPrefix.search(/\s/);
    name = sp < 0 ? afterPrefix : afterPrefix.slice(0, sp);
    rawBody = sp < 0 ? '' : afterPrefix.slice(sp).trim();
    args = rawBody ? rawBody.split(/\s+/) : [];
  } else if (trailTag) {
    name = trailTag[2];
    rawBody = trailTag[1].trim();
    args = rawBody ? rawBody.split(/\s+/) : [];
  } else if (text && text.length <= 40 && session.buyCtx) {
    const bKey = from + ':' + num(sender);
    const bctx = session.buyCtx.get(bKey);
    if (bctx && Date.now() - bctx.ts < 180000) {
      if (text === '0' || /^cancel$/i.test(text)) {
        session.buyCtx.delete(bKey);
        session.cmdCool?.delete(`${from}:${sNum || saNum}:buy:`);
        return reply('❌ Tool selection cancelled.');
      }
      if (/^\d{1,2}$/.test(text) && Array.isArray(bctx.choices) && bctx.choices[+text - 1]) {
        session.buyCtx.delete(bKey);
        session.cmdCool?.delete(`${from}:${sNum || saNum}:buy:`);
        name = 'buy';
        rawBody = '#id:' + bctx.choices[+text - 1].id;
        args = [rawBody];
        fromBuyCtx = true;
      }
    }
  } else if (text && text.length <= 80 && session.learnCtx) {
    const lKey = from + ':' + num(sender);
    const lctx = session.learnCtx.get(lKey);
    if (lctx && Date.now() - lctx.ts < 180000) {
      if (text === '0' && lctx.step === 'models') {
        session.learnCtx.delete(lKey);
        name = 'learn';
        rawBody = '';
        args = [];
      } else if (/^\d{1,2}$/.test(text) && lctx.step === 'brands' && lctx.brands?.[+text - 1]) {
        session.learnCtx.delete(lKey);
        name = 'learn';
        rawBody = '#brand:' + lctx.brands[+text - 1];
        args = [rawBody];
      } else if (/^\d{1,2}$/.test(text) && Array.isArray(lctx.choices) && lctx.choices[+text - 1]) {
        session.learnCtx.delete(lKey);
        name = 'learn';
        rawBody = '#id:' + lctx.choices[+text - 1].id;
        args = [rawBody];
      } else if (lctx.awaitingQuery) {
        session.learnCtx.delete(lKey);
        name = 'learn';
        rawBody = text;
        args = text.split(/\s+/);
      }
    }
  }
  // A plain reply that continues an open .service flow
  if (!isGroup && !isChannel && !text.startsWith(prefix) && text && text.length <= 40) {
    const sn = session.snCtx?.get(`${from}:${num(sender)}`);
    if (sn && Date.now() - sn.ts < 180000) {
      name = 'service';
      rawBody = text;
      args = text.split(/\s+/);
    }
  }
  if (!name && /^[0-6]$/.test(text)) {
    const menuKey = from + ':' + num(sender);
    const ts = session.menuCtx?.get(menuKey);
    if (ts && Date.now() - ts < 120000) {
      name = 'menu';
      args = [text];
    }
  }
  if (!name) {
    return;
  }

  const c = find((name || '').toLowerCase());
  if (!c) return;
  // Starting any other command closes an open .service question.
  if (!['service', 'servicestatus'].includes(c.name)) session.snCtx?.delete(`${from}:${num(sender)}`);
  const isFreeAllowedCmd = c.category === 'general' || (c.category === 'group' && !['post', 'forward', 'push', 'postupdate', 'postchannel'].includes(c.name));
  const sharedService = ['service', 'servicestatus'].includes(c.name) && !!require('./credits').access(admin.id).shared;
  if (!isSubscribed && !isFreeAllowedCmd && !sharedService) {
    if (!restricted) {
      const contact = D.getAdminContact();
      const msg = isOwner
        ? `🔒 *Free Account — Activation Required*\n\nYour bot is running in *Security Restriction Mode* only.\nYou cannot add files, manage tools/wallets, or change bot/panel settings on a free account.\n\n📲 *Contact Admin for Activation (1 Month / 3 Months / Custom Plan):*\n👉 *${contact}*`
        : `🔒 *Store & Files Unavailable*\n\nThis bot does not have an active subscription yet, so buying tools and accessing files is locked.\n\n📲 *Admin Activation Contact:* ${contact}`;
      await reply(msg);
    }
    return;
  }
  if (settings.mode === 'private' && !isOwner) return;
  if (Array.isArray(settings.disabled) && settings.disabled.includes(c.name)) {
    if (isOwner) return reply(`⛔ *${prefix}${c.name}* is currently disabled. Enable it with: ${prefix}cmd on ${c.name}`);
    return;
  }

  // Cooldown by command fingerprint prevents multi-device/duplicate sends with different IDs from running twice.
  if (!c.noCooldown && !fromBuyCtx) {
    const dedupWindowMs = HEAVY_CMDS.has(c.name) ? 15000 : (c.cooldownMs !== undefined ? Number(c.cooldownMs) : 4000);
    if (dedupWindowMs > 0) {
      const cmdFp = `${from}:${sNum || saNum}:${c.name}:${(rawBody || '').trim().toLowerCase().slice(0, 120)}:${ci.stanzaId || ''}`;
      session.cmdCool ||= new Map();
      const lastRun = session.cmdCool.get(cmdFp) || 0;
      if (Date.now() - lastRun < dedupWindowMs) return;
      touchCool(session.cmdCool, cmdFp, Date.now(), 500);
    }
  }

  let _gm;
  const ctx = {
    sock, B, m, from, sender, senderAlt, admin, isGroup, isOwner, text, args, q: args.join(' '), rawBody: rawBody ?? args.join(' '), prefix, settings, session,
    customerPhone, customerLid, customerAcc,
    reply, save: () => store.save(id), num, react,
    quotedText() {
      if (!ci.quotedMessage) return '';
      const qm = unwrap(ci.quotedMessage);
      return getText(qm, { message: qm }, B).trim();
    },
    clearGroupMeta: () => clearGroupMeta(from, session),
    markMenuOpen: () => {
      if (!session.menuCtx) session.menuCtx = new Map();
      const mk = from + ':' + num(sender);
      session.buyCtx?.delete(mk);
      if (session.menuCtx.has(mk)) session.menuCtx.delete(mk);
      session.menuCtx.set(mk, Date.now());
      while (session.menuCtx.size > 500) session.menuCtx.delete(session.menuCtx.keys().next().value);
    },
    markLearnOpen: (data = {}) => {
      if (!session.learnCtx) session.learnCtx = new Map();
      const lk = from + ':' + num(sender);
      session.buyCtx?.delete(lk);
      if (session.learnCtx.has(lk)) session.learnCtx.delete(lk);
      session.learnCtx.set(lk, { ...data, ts: Date.now() });
      while (session.learnCtx.size > 500) session.learnCtx.delete(session.learnCtx.keys().next().value);
    },
    clearLearnOpen: () => {
      session.learnCtx?.delete(from + ':' + num(sender));
    },
    markBuyOpen: (data = {}) => {
      if (!session.buyCtx) session.buyCtx = new Map();
      const bk = from + ':' + num(sender);
      session.learnCtx?.delete(bk);
      session.menuCtx?.delete(bk);
      if (session.buyCtx.has(bk)) session.buyCtx.delete(bk);
      session.buyCtx.set(bk, { ...data, ts: Date.now() });
      while (session.buyCtx.size > 500) session.buyCtx.delete(session.buyCtx.keys().next().value);
    },
    clearBuyOpen: () => {
      session.buyCtx?.delete(from + ':' + num(sender));
    },
    mentioned: ci.mentionedJid || [],
    quotedSender: ci.participant,
    // target user: @mention > replied message > number in args
    target() {
      if (ci.mentionedJid?.length) return ci.mentionedJid[0];
      if (ci.participant) return ci.participant;
      const n = (args[0] || '').replace(/\D/g, '');
      return n.length > 6 ? n + '@s.whatsapp.net' : null;
    },
    async meta() { return _gm ||= await groupMeta(sock, from, session); },
    async media(types = ['imageMessage', 'videoMessage', 'stickerMessage']) {
      let msg = null, key = m.key;
      for (const t of types) if (x[t]) { msg = m.message; break; }
      if (!msg && ci.quotedMessage) {
        const qm = unwrap(ci.quotedMessage);
        if (types.some(t => qm[t])) { msg = ci.quotedMessage; key = { remoteJid: from, id: ci.stanzaId, participant: ci.participant }; }
      }
      if (!msg) return null;
      const inner = unwrap(msg);
      const type = types.find(t => inner[t]);
      const buffer = await B.downloadMediaMessage({ key, message: msg }, 'buffer', {},
        { logger: session.logger, reuploadRequest: sock.updateMediaMessage });
      return { buffer, type, mime: inner[type].mimetype, caption: inner[type].caption || '', fileName: inner[type].fileName || '' };
    },
  };

  try {
    if ((c.owner || c.admin) && !isOwner) {
      if (restricted) return;
      if (isGroup) {
        const uk = `unauth:${from}:${sNum || saNum}`;
        if (Date.now() - (session.cool.get(uk) || 0) < 60000) return;
        touchCool(session.cool, uk);
      }
      return reply('⛔ Only the connected bot admin can use this command.');
    }
    if (c.group && !isGroup) return reply('👥 This command can only be used in a group.');
    if (c.botAdmin) {
      const meta = await ctx.meta();
      const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      if (!admins.includes(num(own)) && !admins.includes(num(sock.user?.lid)))
        return reply('🤖 Please make me a group admin first.');
    }
    const reactEmoji = settings.react === undefined ? '✅' : settings.react;
    if (reactEmoji && reactEmoji !== 'off' && !c.noReact) await react(reactEmoji);
    D.recordStat({ waCmd: 1, adminId: admin.id });
    const grpSubject = isGroup ? (_gm?.subject || session?.groupMetaCache?.get(from)?.m?.subject || metaCache.get(`${num(own)}:${from}`)?.m?.subject || 'Group') : 'Private chat';
    D.logActivity({
      adminId: admin.id, sessionId: id, type: 'command',
      title: `${prefix}${c.name}${args.length ? ' ' + args.join(' ').slice(0, 40) : ''}`,
      detail: `${grpSubject} · +${num(senderAlt || sender)}`,
      actor: `+${num(senderAlt || sender)}`,
    });
    // In a Channel, remove the command itself after a few seconds so only real posts stay visible.
    if (isChannel && isOwner) {
      const t = setTimeout(() => {
        sock.sendMessage(from, { delete: { ...m.key, fromMe: true } })
          .then(() => console.log(`[${id}] channel command delete sent`))
          .catch(err => console.error(`[${id}] channel command delete failed:`, err?.message || err));
      }, 9000);
      t.unref?.();
    }
    await c.run(ctx);
  } catch (e) {
    console.error(`[${id}] ${name}:`, e);
    await react('❌');
    await reply('❌ Error: ' + (e.message || e)).catch(() => {});
  }
}

async function handleGroupUpdate(session, ev) {
  const { sock, id } = session;
  if (!sock || !ev?.id || !Array.isArray(ev.participants) || !ev.participants.length) return;
  if ((session.restrictedUntil || 0) > Date.now()) return;
  const settings = store.load(id);
  if (settings.shutdown || !settings.welcome[ev.id]) return;
  if (!['add', 'remove'].includes(ev.action)) return;
  if (ev.action === 'remove' && session.locks?.has('kickall:' + ev.id)) return;
  const meta = await groupMeta(sock, ev.id, session).catch(() => null);
  const jids = ev.participants.map(p => (typeof p === 'string' ? p : (p?.id || p?.phoneNumber || ''))).filter(Boolean);
  if (!jids.length) return;
  const tags = jids.map(j => '@' + num(j)).join(' ');
  const t = ev.action === 'add'
    ? `👋 Welcome ${tags} to *${meta?.subject || 'the group'}*!`
    : `😢 ${tags} left the group.`;
  await sock.sendMessage(ev.id, { text: t, mentions: jids }).catch(() => {});
}

module.exports = {
  handleMessage, handleGroupUpdate, num, clearGroupMeta,
  hasBlockedLink, hasBlockedKeyword, hasBadWord, extractModerationText,
};
