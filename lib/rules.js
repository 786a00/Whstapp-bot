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

async function publishRules({ sock, rules, target, channelInput, updateText = '', includeRule = true, currentGroupJid = null, tagAll = false }) {
  const text = composeRuleMessage(rules?.text || '', updateText, includeRule);
  if (!text) throw new Error('Message text is empty');

  if (target === 'channel') {
    const jid = await resolveChannelJid(sock, channelInput || rules?.channelJid);
    await sock.sendMessage(jid, { text });
    return { sentCount: 1, targetJid: jid };
  }

  if (target === 'group') {
    if (!currentGroupJid) throw new Error('Group JID required');
    await sock.sendMessage(currentGroupJid, { text });
    return { sentCount: 1, targetJid: currentGroupJid };
  }

  if (target === 'all_groups') {
    const own = sock.user?.id;
    const ownLid = sock.user?.lid;
    const groups = await sock.groupFetchAllParticipating();
    const list = Object.entries(groups || {});
    let sentCount = 0;
    for (let i = 0; i < list.length; i++) {
      const [jid, g] = list[i];
      const parts = g.participants || [];
      const admins = parts.filter(p => p.admin || p.isAdmin || p.isSuperAdmin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      const botAdmin = admins.includes(num(own)) || admins.includes(num(ownLid));
      if (!botAdmin) continue;
      const payload = tagAll && parts.length ? { text, mentions: parts.map(p => p.id) } : { text };
      try {
        await sock.sendMessage(jid, payload);
        sentCount++;
      } catch {}
      if (i + 1 < list.length) await new Promise(r => setTimeout(r, 600));
    }
    return { sentCount };
  }

  throw new Error('Invalid target');
}

module.exports = { resolveChannelJid, composeRuleMessage, publishRules };
