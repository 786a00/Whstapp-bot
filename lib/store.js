// Per-user settings, saved as JSON next to that user's WhatsApp login.
const fs = require('fs'), path = require('path');
const config = require('../config');
const D = require('./db');
const cache = new Map();

const DEFAULT_GUARD_KEYWORDS = ['imei', 'patch', 'plugin', 'plug-in'];
const DEFAULT_BAD_WORDS = [
  'fuck', 'fucking', 'fucker', 'motherfucker', 'bitch', 'bitches', 'bastard', 'asshole', 'whore', 'slut', 'cunt',
  'bhenchod', 'behenchod', 'madarchod', 'harami', 'haramzada', 'haramzade', 'bhadwa', 'bhadwe',
  'chutiya', 'chutiye', 'chutya', 'bhosdi', 'bhosdike', 'bsdk', 'gandu', 'randi', 'kanjar', 'kanjri',
  'kamina', 'kamine', 'kutte', 'kutti', 'kuttiya', 'lund', 'lauda', 'laude',
  'بھین چود', 'مادر چود', 'حرامی', 'حرامزادہ', 'چوتیا', 'بھوسڑی', 'گاندو', 'رنڈی', 'کنجر', 'کمینہ', 'کمینے', 'کتے',
  'मादरचोद', 'भेनचोद', 'हरामी', 'चूतिया', 'भोसड़ी', 'गांडू', 'रंडी', 'कमीना',
];
const DEFAULT_RULES_TEXT =
  '⚠️ *IMPORTANT RULES NOTICE*\n' +
  'Any kind of *illegal activity*, external *WhatsApp Group or WhatsApp Channel links*, or *IMEI / Patch / Plugin* posts are strictly prohibited in this group / channel.\n\n' +
  '🚫 Posting such content will result in *immediate message deletion* and an automatic report to the Admin for removal. Using *abusive or offensive language* will result in being *muted* in the group.';

const defaults = () => ({
  brandName: '',
  prefix: config.PREFIX,
  mode: config.MODE,
  react: '✅',
  menuStyle: 'app',
  disabled: [],
  guard: {
    enabled: true,
    links: true,
    keywords: [...DEFAULT_GUARD_KEYWORDS],
    exempt: {},
  },
  warnings: {},
  badWords: {
    enabled: true,
    muteMinutes: 0, // 0 = muted until admin unmutes
    words: [...DEFAULT_BAD_WORDS],
  },
  muted: {},
  mention: {
    enabled: false,
    number: '',
    mode: 'warnings', // 'warnings' | 'keywords' (never spam every normal post)
    keywords: [],
    cooldownSec: 60,
    text: '📢 Alert —',
  },
  rules: {
    text: DEFAULT_RULES_TEXT,
    channelJid: '',
    channelLink: '',
    notifyOnGuard: true,
  },
  soldGroupJid: '',
  soldNotify: true,
  blockStatus: true,
  chatSave: false,
  antilink: {},
  welcome: {},
  autoreply: { on: false, rules: [] },
  prices: '',
  shop: '',
  repairs: [],
});

const dir = id => path.join(config.DATA_DIR, 'sessions', id);
const file = id => path.join(dir(id), 'settings.json');

function load(id) {
  if (cache.has(id)) return cache.get(id);
  const base = defaults();
  let parsed = {};
  try { parsed = JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch {}
  const rawMention = parsed.mention && typeof parsed.mention === 'object' ? parsed.mention : {};
  // Migrate unsafe 'all' mention mode so normal group chats never get mention-spammed.
  const safeMentionMode = ['warnings', 'keywords'].includes(rawMention.mode) ? rawMention.mode : 'warnings';
  const d = {
    ...base,
    ...parsed,
    brandName: typeof parsed.brandName === 'string' ? parsed.brandName.trim().slice(0, 40) : '',
    soldGroupJid: typeof parsed.soldGroupJid === 'string' ? parsed.soldGroupJid.trim().slice(0, 80) : '',
    soldNotify: parsed.soldNotify === undefined ? true : !!parsed.soldNotify,
    disabled: Array.isArray(parsed.disabled) ? parsed.disabled : base.disabled,
    guard: {
      ...base.guard,
      ...(parsed.guard && typeof parsed.guard === 'object' ? parsed.guard : {}),
      keywords: Array.isArray(parsed.guard?.keywords) ? parsed.guard.keywords : base.guard.keywords,
      exempt: (parsed.guard?.exempt && typeof parsed.guard.exempt === 'object') ? parsed.guard.exempt : {},
    },
    warnings: (parsed.warnings && typeof parsed.warnings === 'object') ? parsed.warnings : {},
    badWords: {
      ...base.badWords,
      ...(parsed.badWords && typeof parsed.badWords === 'object' ? parsed.badWords : {}),
      words: Array.isArray(parsed.badWords?.words) ? parsed.badWords.words : base.badWords.words,
    },
    muted: (parsed.muted && typeof parsed.muted === 'object') ? parsed.muted : {},
    mention: {
      ...base.mention,
      ...rawMention,
      mode: safeMentionMode,
      enabled: rawMention.mode === 'all' ? false : !!rawMention.enabled,
      keywords: Array.isArray(rawMention.keywords) ? rawMention.keywords : [],
    },
    rules: {
      ...base.rules,
      ...(parsed.rules && typeof parsed.rules === 'object' ? parsed.rules : {}),
    },
    autoreply: {
      ...base.autoreply,
      ...(parsed.autoreply && typeof parsed.autoreply === 'object' ? parsed.autoreply : {}),
      rules: Array.isArray(parsed.autoreply?.rules) ? parsed.autoreply.rules : [],
    },
  };
  cache.set(id, d);
  return d;
}

function save(id) {
  const d = cache.get(id); if (!d) return;
  fs.mkdirSync(dir(id), { recursive: true });
  fs.writeFileSync(file(id), JSON.stringify(d, null, 2));
}

function removeAuth(id) {
  D.clearAuth(id);
  fs.rmSync(path.join(dir(id), 'auth'), { recursive: true, force: true });
}

function remove(id) {
  D.clearAuth(id);
  cache.delete(id);
  fs.rmSync(dir(id), { recursive: true, force: true });
  fs.rmSync(path.join(config.DATA_DIR, 'chatlogs', String(id)), { recursive: true, force: true });
}

function brandOf(idOrSettings) {
  const s = typeof idOrSettings === 'string' ? load(idOrSettings) : idOrSettings;
  return String(s?.brandName || '').trim() || config.BOT_NAME;
}

module.exports = { load, save, removeAuth, remove, dir, brandOf, DEFAULT_GUARD_KEYWORDS, DEFAULT_BAD_WORDS, DEFAULT_RULES_TEXT };
