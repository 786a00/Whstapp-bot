// .delete = block a person everywhere the bot works.  .allow = let a person post anything.
const { cmd } = require('../lib/commands');

async function identify(c) {
  const t = c.target();
  if (!t) return null;
  const nums = new Set([c.num(t)]);
  if (c.isGroup) {
    const meta = await c.meta();
    const p = meta.participants.find(x => [x.id, x.phoneNumber, x.lid].filter(Boolean).map(c.num).includes(c.num(t)));
    if (p) [p.id, p.phoneNumber, p.lid].filter(Boolean).forEach(j => nums.add(c.num(j)));
  }
  const [key, alt = ''] = [...nums];
  return { jid: t, key, alt, nums };
}

function drop(map, c, nums) {
  let found = false;
  for (const [k, v] of Object.entries(map || {})) {
    if (nums.has(k) || nums.has(c.num(v?.jid)) || (v?.alt && nums.has(v.alt))) { delete map[k]; found = true; }
  }
  return found;
}

const protectedNums = c => new Set([c.num(c.sock.user?.id), c.num(c.sock.user?.lid), String(c.admin.phone || '').replace(/\D/g, '')].filter(Boolean));
const usage = (c, name) => c.reply(`Mention or reply to a person, or type the number.\nExample: ${c.prefix}${name} 923001234567`);
const say = (c, text, jid) => c.reply(text, { mentions: [jid] });
const def = (name, desc, run) => cmd({ name, category: 'group', owner: true, desc, run });

def('delete', 'Block a person: their messages are deleted in all your groups', async c => {
  const u = await identify(c);
  if (!u) return usage(c, 'delete');
  const mine = protectedNums(c);
  if ([...u.nums].some(n => mine.has(n))) return c.reply('⛔ You cannot block yourself.');
  drop(c.settings.allowed, c, u.nums);
  drop(c.settings.banned, c, u.nums);
  (c.settings.banned ||= {})[u.key] = { jid: u.jid, alt: u.alt, at: Date.now() };
  c.save();
  // If .delete was sent as a reply, remove that message as well.
  const ci = c.m.message?.extendedTextMessage?.contextInfo;
  if (c.isGroup && ci?.stanzaId) {
    await c.sock.sendMessage(c.from, { delete: { remoteJid: c.from, id: ci.stanzaId, participant: ci.participant, fromMe: false } }).catch(() => {});
  }
  await say(c, `🚫 @${u.key} is blocked. Their messages will be deleted in every group where the bot is admin.\nUndo: ${c.prefix}undelete`, u.jid);
});

def('undelete', 'Remove a person from the block list', async c => {
  const u = await identify(c);
  if (!u) return usage(c, 'undelete');
  if (!drop(c.settings.banned, c, u.nums)) return say(c, `ℹ️ @${u.key} is not blocked.`, u.jid);
  c.save();
  await say(c, `✅ @${u.key} is unblocked.`, u.jid);
});

def('allow', 'Let a person share links and posts without restrictions', async c => {
  const u = await identify(c);
  if (!u) return usage(c, 'allow');
  drop(c.settings.banned, c, u.nums);
  for (const map of Object.values(c.settings.muted || {})) drop(map, c, u.nums);
  drop(c.settings.allowed, c, u.nums);
  (c.settings.allowed ||= {})[u.key] = { jid: u.jid, alt: u.alt, at: Date.now() };
  c.save();
  await say(c, `✅ @${u.key} is allowed. Links and posts from this number will not be deleted.\nUndo: ${c.prefix}disallow`, u.jid);
});

def('disallow', 'Put a person back under the normal group rules', async c => {
  const u = await identify(c);
  if (!u) return usage(c, 'disallow');
  if (!drop(c.settings.allowed, c, u.nums)) return say(c, `ℹ️ @${u.key} is not on the allowed list.`, u.jid);
  c.save();
  await say(c, `✅ Normal rules apply to @${u.key} again.`, u.jid);
});
