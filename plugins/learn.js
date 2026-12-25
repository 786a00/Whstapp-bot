// User-managed Brand -> Model / Short-Code -> Guide Learning Hub (.learn).
const { cmd } = require('../lib/commands');
const D = require('../lib/db');
const L = 'learn';

function formatGuide(g) {
  const meta = [
    g.code ? `🔢 Code: \`${g.code}\`` : '',
    g.brand ? `🏷️ Brand: *${g.brand}*` : '',
    g.cpu ? `⚙️ CPU: *${g.cpu}*` : '',
    g.repair_mode ? `🔧 Mode: *${g.repair_mode}*` : '',
    g.tool_support ? `🧰 Tools: ${g.tool_support}` : '',
  ].filter(Boolean).join('  •  ');
  return (
    `📱 *${g.title}*\n` +
    (meta ? `${meta}\n` : '') +
    `━━━━━━━━━━━━━━━━━━\n\n` +
    (g.body || '_No method/notes added yet._')
  );
}

async function showBrands(c) {
  const brands = D.listLearnBrands(c.admin.id);
  if (!brands.length) {
    c.clearLearnOpen();
    return c.reply(
      `📚 *Model Learning Center*\n` +
      `No models have been added yet.\n\n` +
      `Add models from the Web Panel (*Learning Hub*) or via:\n` +
      `*${c.prefix}addlearn Brand | Model Title | Short Code | Method*`
    );
  }
  const shown = brands.slice(0, 35);
  const lines = shown.map((b, i) => `*${i + 1}.* *${b.brand}* (${b.count} model${b.count === 1 ? '' : 's'})`).join('\n');
  c.markLearnOpen({ step: 'brands', brands: shown.map(b => b.brand), awaitingQuery: true });
  return c.reply(
    `📚 *Model Learning Center — Brands*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `${lines}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `👉 Reply with a *Brand number (1-${shown.length})* or *Brand name* to view its models.\n` +
    `🔍 Search any *model name, model code, CPU/chipset* with *${c.prefix}find <query>*.\n` +
    `➕ Add a model from bot: *${c.prefix}addmodel Brand | Model | Code | CPU*`
  );
}

async function showBrandModels(c, brandName) {
  const list = D.listLearn(c.admin.id, { brand: brandName });
  if (!list.length) {
    c.markLearnOpen({ awaitingQuery: true });
    return c.reply(`ℹ️ No models found under *${brandName}*.\nType *${c.prefix}learn* to view all brands.`);
  }
  const shown = list.slice(0, 35);
  const lines = shown.map((g, i) =>
    `*${i + 1}.* *${g.title}*${g.code ? ` · \`${g.code}\`` : ''}${g.cpu ? ` _(${g.cpu})_` : ''}`
  ).join('\n');
  c.markLearnOpen({ step: 'models', brand: brandName, choices: shown.map(g => ({ id: g.id, title: g.title })), awaitingQuery: true });
  return c.reply(
    `📱 *${brandName}* (${list.length} model${list.length === 1 ? '' : 's'})\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `${lines}` +
    (list.length > shown.length ? `\n\n_Showing first ${shown.length} — type a model name or code to narrow results._` : '') +
    `\n━━━━━━━━━━━━━━━━━━\n` +
    `👉 Reply with a *Model number (1-${shown.length})* to open the record, or *0* for Brands.`
  );
}

cmd({
  name: 'learn',
  alias: ['guide', 'model', 'models', 'find'],
  category: L,
  noCooldown: true,
  desc: 'Find models by name, code, CPU/chipset; browse guides',
  run: async c => {
    const raw = String(c.rawBody || '').trim();

    if (raw.startsWith('#id:')) {
      const id = +raw.slice(4);
      const g = D.getLearn(id);
      c.clearLearnOpen();
      if (!g || (g.admin_id !== c.admin.id && !g.is_global)) {
        return c.reply(`❌ Guide not found. Type *${c.prefix}learn* to browse.`);
      }
      return c.reply(formatGuide(g));
    }

    if (raw.startsWith('#brand:')) {
      const brandName = raw.slice(7).trim();
      return showBrandModels(c, brandName);
    }

    if (!raw || raw.toLowerCase() === 'brands') {
      return showBrands(c);
    }

    if (/^list(?:\s|$)/i.test(raw)) {
      const bf = raw.replace(/^list\s*/i, '').trim();
      if (bf) return showBrandModels(c, bf);
      const all = D.listLearn(c.admin.id);
      if (!all.length) return showBrands(c);
      const shown = all.slice(0, 35);
      const lines = shown.map((g, i) =>
        `*${i + 1}.* *${g.title}*${g.code ? ` · \`${g.code}\`` : ''}${g.brand ? ` _(${g.brand})_` : ''}`
      ).join('\n');
      c.markLearnOpen({ step: 'models', choices: shown.map(g => ({ id: g.id, title: g.title })), awaitingQuery: true });
      return c.reply(
        `📚 *All Saved Models (${all.length})*\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${lines}\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `Reply with *1-${shown.length}* to open a guide, or *0* for Brands.`
      );
    }

    // Check if query directly matches an existing Brand name
    const brands = D.listLearnBrands(c.admin.id);
    const brandHit = brands.find(b => b.brand.toLowerCase() === raw.toLowerCase());
    if (brandHit) {
      return showBrandModels(c, brandHit.brand);
    }

    // Search model name, code, brand, CPU/chipset, or recorded support metadata.
    const matches = D.searchLearn(c.admin.id, raw);
    if (!matches.length) {
      c.markLearnOpen({ awaitingQuery: true });
      return c.reply(
        `❌ No model or brand found for *${raw}*.\n` +
        `Type *${c.prefix}learn* to browse all brands, or reply with another model/code.`
      );
    }
    if (matches.length === 1) {
      c.clearLearnOpen();
      return c.reply(formatGuide(matches[0]));
    }

    const top = matches.slice(0, 20);
    const lines = top.map((g, i) =>
      `*${i + 1}.* *${g.title}*${g.code ? ` · \`${g.code}\`` : ''}${g.brand ? ` _(${g.brand}${g.cpu ? ' · ' + g.cpu : ''})_` : ''}`
    ).join('\n');
    c.markLearnOpen({ step: 'models', choices: top.map(g => ({ id: g.id, title: g.title })), awaitingQuery: true });
    return c.reply(
      `🔎 *Matches for "${raw}" (${top.length})*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `${lines}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `Reply with *1-${top.length}* to open the full guide, or *0* for Brands.`
    );
  },
});

cmd({
  name: 'addmodel',
  alias: ['newmodel'],
  category: L,
  owner: true,
  desc: 'Add searchable model: Brand | Model | Code | CPU/Chipset',
  run: c => {
    const parts = String(c.rawBody || '').split('|').map(s => s.trim());
    const [brand, title, code = '', cpu = '', ...notes] = parts;
    if (!brand || !title) {
      return c.reply(
        `Usage: *${c.prefix}addmodel Brand | Model Name | Model Code | CPU/Chipset*\n` +
        `Example: *${c.prefix}addmodel Infinix | Hot 9 | X680 | MediaTek MT6762*\n` +
        `Method/notes are optional; add them later from the panel or with ${c.prefix}addlearn.`
      );
    }
    const body = notes.join(' | ');
    const r = D.upsertLearn({ admin_id: c.admin.id, brand, title, code, cpu, body, is_global: 0 });
    return c.reply(
      `${r.updated ? '♻️ Updated' : '✅ Added'} searchable model *${r.row.title}*` +
      (r.row.code ? ` · Code: \`${r.row.code}\`` : '') +
      (r.row.cpu ? ` · CPU: *${r.row.cpu}*` : '') +
      `.\nFind by name, code, or CPU with *${c.prefix}find <query>*.`
    );
  },
});

cmd({
  name: 'addlearn',
  category: L,
  owner: true,
  desc: 'Add model guide: .addlearn Brand | Model | Code | Method',
  run: c => {
    const raw = String(c.rawBody || '').trim();
    const parts = raw.split('|').map(s => s.trim());
    let brand = '', title = '', code = '', body = '';
    if (parts.length >= 4) {
      [brand, title, code] = parts;
      body = parts.slice(3).join(' | ').trim();
    } else if (parts.length === 3) {
      [brand, title] = parts;
      body = parts[2];
    } else if (parts.length === 2) {
      [title, body] = parts;
    }
    if (!title || !body) {
      return c.reply(
        `Usage:\n` +
        `• *${c.prefix}addlearn Brand | Model Title | Short Code | Method*\n` +
        `• *${c.prefix}addlearn Model Title | Method*\n\n` +
        `Example:\n` +
        `${c.prefix}addlearn Infinix | Infinix Hot 9 | X655 | Boot Mode & Steps here...`
      );
    }
    const r = D.upsertLearn({ admin_id: c.admin.id, brand, title, code, body, is_global: 0 });
    return c.reply(
      `${r.updated ? '♻️ Updated' : '✅ Saved'} model guide *${r.row.title}*` +
      (r.row.code ? ` (\`${r.row.code}\`)` : '') +
      (r.row.brand ? ` under *${r.row.brand}*` : '') +
      `.\nStudents can now find it using *${c.prefix}learn*.`
    );
  },
});

cmd({
  name: 'dellearn',
  category: L,
  owner: true,
  desc: 'Delete a model guide by ID or exact title',
  run: c => {
    const q = String(c.rawBody || '').trim();
    if (!q) return c.reply(`Usage: ${c.prefix}dellearn <Model Title or ID>`);
    if (/^\d+$/.test(q)) {
      const ok = D.deleteLearn(+q, c.admin.id);
      return c.reply(ok ? `🗑 Deleted guide #${q}.` : '❌ Guide not found (or owned by Super Admin).');
    }
    const ownRows = D.listLearn(c.admin.id, { includeGlobal: false });
    const hit = ownRows.find(r => r.title.toLowerCase() === q.toLowerCase() || (r.code && r.code.toLowerCase() === q.toLowerCase()));
    if (!hit) return c.reply(`❌ No own guide named *${q}* found.`);
    D.deleteLearn(hit.id, c.admin.id);
    return c.reply(`🗑 Deleted guide *${hit.title}*.`);
  },
});

cmd({
  name: 'links',
  alias: ['fwlinks', 'firmware', 'files'],
  category: L,
  owner: true,
  desc: 'Search captured MediaFire / Google Drive firmware links & passwords (.links samsung)',
  run: c => {
    const q = String(c.rawBody || '').trim();
    const res = D.listFirmwareLinks(c.admin.id, { q, limit: 500 });
    if (!res.links.length) {
      return c.reply(q
        ? `🔍 No saved firmware links matching *${q}*.`
        : '📂 No firmware links captured yet.\nAny MediaFire, Google Drive, or firmware links shared in chats appear automatically in the Panel *Links* tab.');
    }
    const shown = res.links.slice(0, 15);
    c.reply(
      `🔗 *Saved Firmware Links (${res.links.length})*${q ? ` · Filter: _${q}_` : ''}\n\n` +
      shown.map((x, i) =>
        `*${i + 1}. [${x.provider}]* ${x.title}\n` +
        `🔗 ${x.url}\n` +
        (x.password ? `🔑 Pass: \`${x.password}\`` : '🔓 _No password_')
      ).join('\n\n') +
      (res.links.length > 15 ? `\n\n_Showing top 15 of ${res.links.length}. View all in the Panel -> Links tab._` : '')
    );
  },
});
