// Fetch a Channel post straight from WhatsApp. A reply inside a Channel does not carry the post,
// and posts made by the phone or by other admins may never reach this linked device.
const timeout = ms => new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('Channel fetch timed out')), ms); t.unref?.(); });

// Does a message hold something that can really be sent?
function hasContent(msg) {
  const x = msg?.ephemeralMessage?.message || msg?.viewOnceMessage?.message || msg?.documentWithCaptionMessage?.message || msg;
  if (!x) return false;
  const media = x.imageMessage || x.videoMessage || x.documentMessage || x.audioMessage || x.stickerMessage;
  if (media) return !!(media.directPath || media.url);
  if (x.conversation !== undefined && x.conversation !== null && x.conversation !== '') return !!x.conversation.trim();
  if (x.extendedTextMessage) return !!x.extendedTextMessage.text?.trim();
  return Object.keys(x).some(k => x[k] && !['conversation', 'messageContextInfo'].includes(k));
}

const childrenOf = (node, tag) => (Array.isArray(node?.content) ? node.content.filter(n => n?.tag === tag) : []);

async function fetchPost(sock, jid, wantedId) {
  const { proto } = require('@whiskeysockets/baileys');
  const result = await Promise.race([sock.query({
    tag: 'iq',
    attrs: { id: sock.generateMessageTag(), type: 'get', xmlns: 'newsletter', to: '@s.whatsapp.net' },
    content: [{ tag: 'messages', attrs: { type: 'jid', jid, count: '50' } }],
  }), timeout(20000)]);
  const nodes = childrenOf(childrenOf(result, 'messages')[0], 'message');
  const ids = nodes.map(n => n.attrs?.server_id).filter(Boolean);
  const node = nodes.find(n => [n.attrs?.server_id, n.attrs?.id, n.attrs?.message_id].includes(String(wantedId)));
  const info = `channel returned ${nodes.length} posts${ids.length ? ` (${ids[0]}-${ids[ids.length - 1]})` : ''}, wanted ${wantedId}`;
  const bytes = node && childrenOf(node, 'plaintext')[0]?.content;
  if (!bytes) return { message: null, info };
  return { message: proto.Message.toObject(proto.Message.decode(bytes)), serverId: node.attrs.server_id, info };
}

module.exports = { fetchPost, hasContent };
