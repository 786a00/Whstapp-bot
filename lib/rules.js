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

const isRestrictErr = err => {
  const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason ?? '';
  const msg = String(err?.message || '');
  return ['403', '429', '463'].includes(String(code)) || /restricted|timelock|rate.?limit|forbidden/i.test(msg);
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
    const seenJids = new Set();
    const eligible = [];

    for (const [jid, g] of Object.entries(groups || {})) {
      if (!jid || seenJids.has(jid)) continue;
      if (g?.isCommunity && !g?.isCommunityAnnounce) continue;
      const parts = g?.participants || [];
      const admins = parts.filter(p => p.admin || p.isAdmin || p.isSuperAdmin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      const botAdmin = admins.includes(num(own)) || admins.includes(num(ownLid));
      if (!botAdmin) continue;
      seenJids.add(jid);
      eligible.push([jid, g, parts]);
    }

    const minDelay = Math.max(0, Number(delayRange?.[0] ?? 3000));
    const maxDelay = Math.max(minDelay, Number(delayRange?.[1] ?? 6000));
    let sentCount = 0;
    let aborted = false;
    let restricted = false;

    for (let i = 0; i < eligible.length; i++) {
      if (session && (session.stale || session.state !== 'connected' || (session.restrictedUntil || 0) > Date.now())) {
        aborted = true;
        restricted = (session.restrictedUntil || 0) > Date.now();
        break;
      }
      const [jid, g, parts] = eligible[i];
      const msgText = (eligible.length > 1 && g?.subject)
        ? `📌 *${g.subject}*\n\n${text}`
        : text;
      const mentionIds = tagAll
        ? parts.map(p => p.id).filter(pid => pid && !botNums.has(num(pid)))
        : [];
      const payload = mentionIds.length ? { text: msgText, mentions: mentionIds } : { text: msgText };
      try {
        await sock.sendMessage(jid, payload);
        sentCount++;
      } catch (err) {
        if (isRestrictErr(err)) {
          aborted = true;
          restricted = true;
          break;
        }
      }
      if (i + 1 < eligible.length && maxDelay > 0) {
        const stepDelay = minDelay + Math.floor(Math.random() * (maxDelay - minDelay + 1));
        await sleep(stepDelay);
        if (sentCount > 0 && sentCount % 10 === 0) {
          const breather = minDelay >= 1000 ? (10000 + Math.floor(Math.random() * 4000)) : minDelay * 3;
          await sleep(breather);
        }
      }
    }
    return { sentCount, total: eligible.length, aborted, restricted };
  }

  throw new Error('Invalid target');
}

module.exports = { resolveChannelJid, composeRuleMessage, publishRules };
