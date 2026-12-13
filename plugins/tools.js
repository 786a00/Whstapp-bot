const { cmd } = require('../lib/commands');
const config = require('../config');
const axios = require('axios');
const QRCode = require('qrcode');
const crypto = require('crypto');
const sharp = require('sharp');
let StickerLib = null;
try { StickerLib = require('wa-sticker-formatter').Sticker; } catch {}
const tts = require('google-tts-api');
const T = 'tools';

cmd({ name: 'sticker', alias: ['s'], category: T, owner: true, desc: 'Create a sticker from a photo/video (reply or caption)', run: async c => {
  const md = await c.media(['imageMessage', 'videoMessage']);
  if (!md) return c.reply(`📸 Send or reply to a photo/video: ${c.prefix}sticker`);
  const [pack, author] = c.q.split('|').map(s => s.trim());
  if (StickerLib) {
    const brand = String(c.settings?.brandName || '').trim() || config.BOT_NAME;
    const st = new StickerLib(md.buffer, { pack: pack || brand, author: author || 'Bot', type: 'full', quality: 60 });
    return c.sock.sendMessage(c.from, { sticker: await st.toBuffer() }, { quoted: c.m });
  }
  if (md.type === 'videoMessage') return c.reply('⚠️ Video stickers require wa-sticker-formatter / a sharp build on the server. Please send a photo.');
  const webp = await sharp(md.buffer).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 65 }).toBuffer();
  await c.sock.sendMessage(c.from, { sticker: webp }, { quoted: c.m });
}});
cmd({ name: 'toimg', alias: ['photo'], category: T, owner: true, desc: 'Convert a sticker to a photo', run: async c => {
  const md = await c.media(['stickerMessage']);
  if (!md) return c.reply('Reply to a sticker.');
  const png = await sharp(md.buffer).png().toBuffer();
  await c.sock.sendMessage(c.from, { image: png }, { quoted: c.m });
}});
cmd({ name: 'tts', category: T, owner: true, desc: 'Text to speech (e.g. .tts en Hello world)', run: async c => {
  let [l, ...r] = c.args, lang = 'en', text = c.q;
  if (/^[a-z]{2}(-[A-Z]{2})?$/.test(l || '') && r.length) { lang = l; text = r.join(' '); }
  if (!text) return c.reply(`Example: ${c.prefix}tts en Hello world\nLanguages: en, es, fr, de, ar, ur ...`);
  const url = tts.getAudioUrl(text.slice(0, 200), { lang, slow: false, host: 'https://translate.google.com' });
  const { data } = await axios.get(url, { responseType: 'arraybuffer' });
  await c.sock.sendMessage(c.from, { audio: Buffer.from(data), mimetype: 'audio/mpeg', ptt: true }, { quoted: c.m });
}});
cmd({ name: 'qr', category: T, owner: true, desc: 'QR code from text', run: async c => {
  if (!c.q) return c.reply(`Example: ${c.prefix}qr https://example.com`);
  await c.sock.sendMessage(c.from, { image: await QRCode.toBuffer(c.q, { width: 500 }), caption: '✅ QR ready' }, { quoted: c.m });
}});
cmd({ name: 'calc', category: T, owner: true, desc: 'Calculator (e.g. .calc 12*(3+4))', run: c => {
  const e = c.q.replace(/\^/g, '**').replace(/x/gi, '*');
  if (!e || !/^[0-9+\-*/().%\s]+$/.test(e)) return c.reply('Only numbers and + - * / ( ) % are allowed.');
  const v = Function(`"use strict";return (${e})`)();
  c.reply(`🧮 ${c.q} = *${v}*`);
}});
cmd({ name: 'b64', category: T, owner: true, desc: 'Base64: .b64 enc|dec text', run: c => {
  const [mode, ...r] = c.args, t = r.join(' ');
  if (!t) return c.reply(`${c.prefix}b64 enc hello\n${c.prefix}b64 dec aGVsbG8=`);
  c.reply(mode === 'dec' ? Buffer.from(t, 'base64').toString() : Buffer.from(t).toString('base64'));
}});
cmd({ name: 'reverse', category: T, owner: true, desc: 'Reverse text', run: c => c.q ? c.reply([...c.q].reverse().join('')) : c.reply('Enter some text.') });
cmd({ name: 'password', alias: ['pass'], category: T, owner: true, desc: 'Strong password (length)', run: c => {
  const n = Math.min(Math.max(+c.args[0] || 14, 6), 64), ch = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*?';
  c.reply('🔑 ' + Array.from(crypto.randomBytes(n), b => ch[b % ch.length]).join(''));
}});
cmd({ name: 'dice', category: T, owner: true, desc: 'Roll a die', run: c => c.reply('🎲 ' + (1 + crypto.randomInt(6))) });
cmd({ name: 'flip', alias: ['toss'], category: T, owner: true, desc: 'Flip a coin', run: c => c.reply(crypto.randomInt(2) ? '🪙 Heads' : '🪙 Tails') });
cmd({ name: '8ball', category: T, owner: true, desc: 'Ask a question', run: c => {
  const a = ['Yes ✅', 'No ❌', 'Maybe 🤔', 'Absolutely!', 'Hard to say', 'Ask again', 'Not sure', 'Definitely'];
  c.reply('🎱 ' + a[crypto.randomInt(a.length)]);
}});
cmd({ name: 'pp', category: T, owner: true, desc: 'Profile photo of a user (mention/reply)', run: async c => {
  const jid = c.target() || c.sender;
  const url = await c.sock.profilePictureUrl(jid, 'image').catch(() => null);
  if (!url) return c.reply('Profile photo not found (it may be private).');
  await c.sock.sendMessage(c.from, { image: { url } }, { quoted: c.m });
}});
cmd({ name: 'jid', category: T, owner: true, desc: 'Chat ID', run: c => c.reply(c.from) });
