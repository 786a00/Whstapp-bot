const { cmd } = require('../lib/commands');
const post = require('../lib/post');

cmd({ name: 'post', category: 'group', owner: true, noReact: true, desc: 'Send a post to all your groups with a silent mention of everyone', run: async c => {
  const md = await c.media(['imageMessage', 'videoMessage', 'documentMessage']).catch(() => null);
  const body = (c.rawBody || '').trim() || (md ? String(md.caption || '').replace(/^\S+post\s*/i, '') : c.quotedText());
  if (!md && !body) return c.reply(`Write the post after the command, or reply to a message.\nExample: ${c.prefix}post Unlock Tool is available now`);
  let content = { text: body };
  if (md) {
    const caption = body ? { caption: body } : {};
    if (md.type === 'imageMessage') content = { image: md.buffer, ...caption };
    else if (md.type === 'videoMessage') content = { video: md.buffer, ...caption };
    else content = { document: md.buffer, mimetype: md.mime || 'application/octet-stream', fileName: md.fileName || 'file', ...caption };
  }
  // Hide the command itself from the group it was typed in.
  if (c.isGroup) await c.sock.sendMessage(c.from, { delete: c.m.key }).catch(() => {});
  const self = c.sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net';
  const tell = text => c.session.sock?.sendMessage(self, { text }).catch(() => {});
  try {
    const s = await post.start(c.session, content, r => tell(`✅ Post finished: ${r.sent}/${r.total} groups sent, ${r.failed} failed, ${r.skipped} skipped (admins only).${r.stopped ? ' Stopped by you.' : ''} ${r.note}`));
    await tell(`📤 Sending to ${s.total} groups, one every 10+ seconds. Stop with ${c.prefix}stoppost`);
  } catch (e) {
    await tell(`❌ ${e.message}`);
  }
}});

cmd({ name: 'stoppost', category: 'group', owner: true, desc: 'Stop the post that is being sent', run: c =>
  c.reply(post.stop(c.session.id) ? '🛑 Stopping the post.' : 'No post is being sent.') });
