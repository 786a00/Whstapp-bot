// Tool-rental store: customers buy a tool account on WhatsApp, pay (JazzCash link or manual TID), get username/password.
const { cmd } = require('../lib/commands');
const D = require('../lib/db'); const { db } = D;
const pay = require('../lib/pay');
const config = require('../config');
const ST = 'store';
const STATUS = { pending: '⏳ Payment ka intezar', review: '🔎 Verify ho rahi hai', paid: '💰 Paid (stock ka intezar)', delivered: '✅ Delivered', failed: '❌ Failed', rejected: '🚫 Rejected' };
const methods = a => { const g = D.gateway(a), m = []; if (g.jazzcash?.enabled && g.jazzcash.merchantId && config.PUBLIC_URL) m.push('jazzcash'); if (g.manual) m.push('manual'); return m; };

cmd({ name: 'store', alias: ['tools', 'rent'], category: ST, desc: 'Available tools aur rates', run: c => {
  const list = db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id').all(c.admin.id);
  if (!list.length) return c.reply('Abhi koi tool available nahi.');
  c.reply('🛒 *Tools*\n\n' + list.map(p => `*${p.id}.* ${p.name}\n   💵 Rs ${p.price}${p.days ? ' / ' + p.days + ' din' : ''} — ${D.stockCount(p.id) ? '✅ available' : '❌ stock khatam'}${p.description ? '\n   ' + p.description : ''}`).join('\n\n') + `\n\nKharidne ke liye: *${c.prefix}buy <number>*`);
}});
cmd({ name: 'buy', category: ST, desc: 'Tool kharido: .buy 1', run: async c => {
  if (c.isGroup) return c.reply('🔒 Kharidari sirf private chat mein karein (taake account safe rahe).');
  const p = D.product(+c.args[0]);
  if (!p || p.admin_id !== c.admin.id || !p.active) return c.reply(`Tool nahi mila. List dekhne ke liye ${c.prefix}store`);
  if (!D.stockCount(p.id)) return c.reply('😔 Is tool ka stock abhi khatam hai.');
  const m = methods(c.admin);
  if (!m.length) return c.reply('Payment method abhi set nahi. Owner se rabta karein.');
  if (db.prepare("SELECT COUNT(*) n FROM orders WHERE admin_id=? AND chat_jid=? AND status IN ('pending','review') AND created>?").get(c.admin.id, c.from, Date.now() - 86400000).n >= 3)
    return c.reply('Aap ke 3 orders pehle se pending hain. Pehle unhe mukammal karein (.myorders).');
  const provider = (c.args[1] || '').toLowerCase() === 'manual' && m.includes('manual') ? 'manual' : m[0];
  const o = D.createOrder({ admin_id: c.admin.id, product_id: p.id, chat_jid: c.from, amount: p.price, provider });
  if (provider === 'jazzcash')
    return c.reply(`🧾 *Order ${o.id}*\n${p.name} — Rs ${p.price}\n\n💳 JazzCash se pay karein:\n${config.PUBLIC_URL}/pay/${o.id}\n\nPayment hote hi account yahin mil jayega.` + (m.includes('manual') ? `\n\nYa manual: ${c.prefix}buy ${p.id} manual` : ''));
  c.reply(`🧾 *Order ${o.id}*\n${p.name} — Rs ${p.price}\n\n${D.gateway(c.admin).manual}\n\nPayment ke baad likhein:\n*${c.prefix}paid ${o.id} <Transaction ID>*`);
}});
cmd({ name: 'paid', category: ST, desc: 'Manual payment: .paid ORDER TID', run: async c => {
  const [id, tid] = [(c.args[0] || '').toUpperCase(), c.args[1] || ''];
  const o = D.order(id);
  if (!o || o.admin_id !== c.admin.id || o.chat_jid !== c.from) return c.reply(`Order nahi mila. Misal: ${c.prefix}paid O1A2B3C4 12345678`);
  if (o.provider !== 'manual') return c.reply('Is order ki payment payment-link se hoti hai; link kholein.');
  if (o.status !== 'pending') return c.reply('Is order ki halat: ' + STATUS[o.status]);
  if (!/^[A-Za-z0-9-]{6,30}$/.test(tid)) return c.reply('Transaction ID (TID) sahi likhein.');
  if (db.prepare("SELECT 1 FROM orders WHERE admin_id=? AND UPPER(txn)=UPPER(?) AND id!=?").get(c.admin.id, tid, o.id)) return c.reply('❌ Yeh TID pehle use ho chuki hai.');
  db.prepare("UPDATE orders SET txn=?, status='review' WHERE id=?").run(tid, o.id);
  await c.reply('🔎 Shukriya! Aap ki payment verify ho rahi hai, jaldi account mil jayega.');
  const me = c.sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net';
  await c.sock.sendMessage(me, { text: `💰 *Naya payment claim*\nOrder: ${o.id}\nTool: ${D.product(o.product_id).name}\nRs ${o.amount}\nTID: ${tid}\nCustomer: +${c.num(c.from)}\n\nApna account check karke:\n${c.prefix}approve ${o.id}\nYa: ${c.prefix}reject ${o.id}` });
}});
cmd({ name: 'myorders', category: ST, desc: 'Meray orders', run: c => {
  const r = db.prepare('SELECT o.*, p.name pn FROM orders o JOIN products p ON p.id=o.product_id WHERE o.admin_id=? AND o.chat_jid=? ORDER BY o.created DESC LIMIT 5').all(c.admin.id, c.from);
  c.reply(r.length ? r.map(o => `*${o.id}* ${o.pn} — Rs ${o.amount}\n${STATUS[o.status] || o.status}${o.expires_at ? '\n⏳ Khatam: ' + new Date(o.expires_at).toLocaleDateString('en-GB') : ''}`).join('\n\n') + `\n\nAccount dobara chahiye: ${c.prefix}resend <order>` : 'Koi order nahi.');
}});
cmd({ name: 'resend', category: ST, desc: 'Account details dobara', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id || o.chat_jid !== c.from || o.status !== 'delivered') return c.reply('Delivered order nahi mila.');
  await c.reply(pay.credText(o, D.product(o.product_id), db.prepare('SELECT * FROM stock WHERE id=?').get(o.stock_id)));
}});
cmd({ name: 'approve', category: ST, owner: true, desc: 'Manual payment confirm + account bhejo', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id) return c.reply('Order nahi mila.');
  const r = await pay.deliver(o.id);
  c.reply(r.err ? '❌ ' + r.err : r.already ? 'Pehle hi delivered hai.' : r.nostock ? '⚠️ Stock khatam, pehle stock add karein.' : '✅ Customer ko account bhej diya.');
}});
cmd({ name: 'reject', category: ST, owner: true, desc: 'Payment reject', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id || o.status === 'delivered') return c.reply('Order nahi mila / reject nahi ho sakta.');
  db.prepare("UPDATE orders SET status='rejected' WHERE id=?").run(o.id);
  await c.sock.sendMessage(o.chat_jid, { text: `❌ Order ${o.id} ki payment verify nahi ho saki. Masla ho to rabta karein.` });
  c.reply('🚫 Rejected.');
}});
cmd({ name: 'addstock', category: ST, owner: true, desc: '.addstock <toolNo> user:pass', run: c => {
  const p = D.product(+c.args[0]), line = c.args.slice(1).join(' '), i = line.indexOf(':');
  if (!p || p.admin_id !== c.admin.id || i < 1) return c.reply(`${c.prefix}addstock 1 username:password`);
  db.prepare('INSERT INTO stock(product_id,username,password,created) VALUES(?,?,?,?)').run(p.id, line.slice(0, i).trim(), line.slice(i + 1).trim(), Date.now());
  c.reply(`✅ ${p.name} stock: ${D.stockCount(p.id)}`);
}});
