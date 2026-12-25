// Firmware & file-link extractor for WhatsApp chats and bulk text imports (MediaFire, Google Drive, MEGA, etc.).

const URL_RE = /https?:\/\/[^\s<>"'`{}|\\^\[\]]+/gi;
const IGNORED_HOST_RE = /(?:^|\.)(?:chat\.whatsapp\.com|wa\.me|pay\.binance\.com)$/i;
const IGNORED_PATH_RE = /(?:whatsapp\.com\/channel\/|\/pay\/(?:O[A-Z0-9]+|return|ipn|webhook))/i;
const FILE_EXT_RE = /\.(?:zip|rar|7z|tar|gz|tgz|bz2|xz|md5|bin|img|pac|xml|ops|ofp|ozip|ipsw|apk|exe|msi|bat|iso|fw|scatter|img\.lz4|tar\.md5)(?:$|\?)/i;
const FIRMWARE_HINT_RE = /\b(?:firmware|flash|dump|rom|scatter|frp|imei|modem|nvram|qcn|cert|loader|da|auth|pass(?:word)?|pwd|pw|rar|zip|7z|md5|bin|pac|ofp|ops|unlock|file|link|download|tool)\b|پاسورڈ|فائل/i;

const NO_PASS_RE = /^(?:no\s*pass(?:word)?|none|nil|null|n\/?a|free|without\s*pass(?:word)?|open|-+|_+)$/i;

const WA_EXPORT_RE = /^\[?(\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\]?(?:\s*[-–]\s*|\s+)([^:\n]{1,60}):\s*([\s\S]*)$/i;

function cleanUrl(raw) {
  let u = String(raw || '').trim();
  while (u && /[.,;!?)'"\]]$/.test(u)) {
    if (u.endsWith(')') && (u.match(/\(/g) || []).length >= (u.match(/\)/g) || []).length) break;
    u = u.slice(0, -1);
  }
  return u;
}

function detectProvider(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (h.includes('mediafire.com')) return 'MediaFire';
    if (h === 'drive.google.com' || h === 'docs.google.com' || h === 'drive.usercontent.google.com') return 'Google Drive';
    if (h === 'mega.nz' || h.endsWith('.mega.nz') || h.includes('mega.co.nz')) return 'MEGA';
    if (h.includes('androidfilehost.com')) return 'AndroidFileHost';
    if (h === '1drv.ms' || h.includes('onedrive.live.com') || h.includes('sharepoint.com')) return 'OneDrive';
    if (h.includes('dropbox.com') || h.includes('dropboxusercontent.com')) return 'Dropbox';
    if (h.includes('terabox')) return 'TeraBox';
    if (h.includes('gofile.io')) return 'GoFile';
    if (h.includes('pixeldrain.com')) return 'PixelDrain';
    if (h.includes('github.com') || h.includes('githubusercontent.com')) return 'GitHub';
    if (FILE_EXT_RE.test(u.pathname)) return 'Direct File';
    return 'Other';
  } catch {
    return 'Other';
  }
}

function isIgnoredChatUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (IGNORED_HOST_RE.test(u.hostname)) return true;
    if (IGNORED_PATH_RE.test(rawUrl)) return true;
    return false;
  } catch {
    return true;
  }
}

function cleanPasswordValue(raw) {
  let v = String(raw || '').trim();
  v = v.replace(/\s+(?:https?:\/\/\S+).*$/i, '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) || (v.startsWith('`') && v.endsWith('`'))) {
    v = v.slice(1, -1).trim();
  }
  v = v.replace(/[)\]]+$/, '').trim();
  if (!v || v.length > 100 || NO_PASS_RE.test(v)) return '';
  return v;
}

function extractPasswordFromLine(line) {
  const s = String(line || '').trim();
  if (!s) return '';
  // Match bracketed or labeled passwords such as: Pass: 1234, Password = @gsm, PW - abc, RAR Pass: xyz, پاسورڈ: 123
  const re = /(?:(?:archive|extract|unzip|unrar|rar|zip|7z|file)\s+)?(?:pass(?:word)?|pwd|pw|پاسورڈ)\s*(?:is\s*)?[:=\-–—]\s*([^\r\n|]+)/i;
  const m = s.match(re);
  if (m && m[1]) {
    const val = cleanPasswordValue(m[1]);
    if (val) return val;
  }
  const keyRe = /\b(?:extract|rar|zip)\s+key\s*[:=\-–—]\s*([^\r\n|]+)/i;
  const km = s.match(keyRe);
  if (km && km[1]) {
    const val = cleanPasswordValue(km[1]);
    if (val) return val;
  }
  return '';
}

function isPurePasswordLine(line) {
  const s = String(line || '').trim();
  if (!s || URL_RE.test(s)) { URL_RE.lastIndex = 0; return false; }
  URL_RE.lastIndex = 0;
  return /^(?:(?:archive|extract|unzip|unrar|rar|zip|7z|file)\s+)?(?:pass(?:word)?|pwd|pw|key|پاسورڈ)\s*(?:is\s*)?[:=\-–—]/i.test(s);
}

function stripPasswordFragment(s) {
  return String(s || '')
    .replace(/[\[(]?(?:(?:archive|extract|unzip|unrar|rar|zip|7z|file)\s+)?(?:pass(?:word)?|pwd|pw|پاسورڈ)\s*(?:is\s*)?[:=\-–—][^\]\r\n|]+[\])]?/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|]+|[\s\-–—:|]+$/g, '')
    .trim();
}

function filenameFromUrl(rawUrl, provider) {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    if (provider === 'MediaFire') {
      const fi = parts.findIndex(p => p === 'file' || p === 'folder');
      if (fi >= 0 && parts[fi + 2] && parts[fi + 2].toLowerCase() !== 'file') {
        return decodeURIComponent(parts[fi + 2]).replace(/\+/g, ' ');
      }
      if (fi >= 0 && parts[fi + 1] && parts[fi + 1].length > 8 && parts[fi + 2]?.toLowerCase() === 'file') {
        return `MediaFire File (${parts[fi + 1]})`;
      }
    }
    const last = parts[parts.length - 1] || '';
    const cleaned = decodeURIComponent(last).replace(/\+/g, ' ');
    if (cleaned && !/^(?:file|view|open|uc|edit|download|folders?|drive)$/i.test(cleaned) && cleaned.length >= 3) {
      return cleaned.slice(0, 140);
    }
    return `${provider} File`;
  } catch {
    return `${provider || 'Firmware'} File`;
  }
}

function unwrapChatLine(rawLine) {
  const m = String(rawLine || '').match(WA_EXPORT_RE);
  if (!m) return { text: String(rawLine || ''), senderName: '', senderPhone: '' };
  const senderRaw = m[2].trim();
  const digits = senderRaw.replace(/\D/g, '');
  const senderPhone = (senderRaw.startsWith('+') || /^\d[\d\s-]{6,}$/.test(senderRaw)) && digits.length >= 7 ? digits : '';
  return {
    text: m[3] || '',
    senderName: senderPhone ? '' : senderRaw.slice(0, 60),
    senderPhone,
  };
}

function extractFirmwareLinksFromText(rawText, {
  includeAllUrls = false,
  defaultSenderPhone = '',
  defaultSenderName = '',
  sourceChat = '',
  isGroup = false,
} = {}) {
  const input = String(rawText || '');
  if (!input.trim()) return [];

  const rawLines = input.split(/\r?\n/);
  const parsedLines = rawLines.map(unwrapChatLine);
  const byUrl = new Map();

  for (let i = 0; i < parsedLines.length; i++) {
    const lineObj = parsedLines[i];
    const line = lineObj.text.trim();
    if (!line) continue;

    // Structured pipe format support: URL | Title | Password  OR  Title | URL | Password
    if (line.includes('|') && /https?:\/\//i.test(line)) {
      const segs = line.split('|').map(x => x.trim()).filter(Boolean);
      const urlSegIdx = segs.findIndex(x => /^https?:\/\//i.test(x) || /https?:\/\//i.test(x));
      if (urlSegIdx >= 0) {
        const um = segs[urlSegIdx].match(URL_RE);
        URL_RE.lastIndex = 0;
        const url = cleanUrl(um?.[0] || '');
        if (url && !isIgnoredChatUrl(url)) {
          const provider = detectProvider(url);
          const otherSegs = segs.filter((_, idx) => idx !== urlSegIdx);
          let title = '';
          let password = '';
          for (const seg of otherSegs) {
            const p = extractPasswordFromLine(seg);
            if (p) { password = p; continue; }
            if (!title) title = stripPasswordFragment(seg) || seg;
            else if (!password && seg.length <= 64 && !/\s{2,}/.test(seg)) password = cleanPasswordValue(seg);
          }
          if (!title) title = filenameFromUrl(url, provider);
          const senderPhone = lineObj.senderPhone || defaultSenderPhone;
          const senderName = lineObj.senderName || defaultSenderName;
          const prev = byUrl.get(url);
          byUrl.set(url, {
            url,
            provider,
            title: (title || prev?.title || filenameFromUrl(url, provider)).slice(0, 160),
            password: (password || prev?.password || '').slice(0, 100),
            notes: line.slice(0, 260),
            source_chat: sourceChat,
            sender_phone: senderPhone,
            sender_name: senderName,
            is_group: isGroup ? 1 : 0,
          });
          continue;
        }
      }
    }

    const urls = [...line.matchAll(URL_RE)].map(m => cleanUrl(m[0])).filter(Boolean);
    URL_RE.lastIndex = 0;
    if (!urls.length) continue;

    // Context window around current line (used for password + hint matching)
    const contextLines = [];
    for (let k = Math.max(0, i - 2); k <= Math.min(parsedLines.length - 1, i + 3); k++) {
      contextLines.push(parsedLines[k].text);
    }
    const contextText = contextLines.join('\n');

    // Look for password: first same line, then tight block below (supporting mirror links sharing 1 password), then line above
    let foundPass = extractPasswordFromLine(line);
    if (!foundPass) {
      for (let k = i + 1; k <= Math.min(parsedLines.length - 1, i + 4); k++) {
        const nt = parsedLines[k].text.trim();
        if (!nt) break;
        const p = extractPasswordFromLine(nt);
        if (p) { foundPass = p; break; }
        const hasNextUrl = /https?:\/\//i.test(nt);
        if (!hasNextUrl && !isPurePasswordLine(nt) && k > i + 1) break;
      }
    }
    if (!foundPass && i > 0) {
      foundPass = extractPasswordFromLine(parsedLines[i - 1].text);
    }

    // Look for title on same line (without URL/pass) or preceding lines
    const sameLineWithoutUrls = stripPasswordFragment(line.replace(URL_RE, ' '));
    URL_RE.lastIndex = 0;
    let inferredTitle = sameLineWithoutUrls.length >= 2 ? sameLineWithoutUrls : '';
    if (!inferredTitle) {
      for (let k = i - 1; k >= Math.max(0, i - 2); k--) {
        const pt = parsedLines[k].text.trim();
        if (!pt) break;
        if (/https?:\/\//i.test(pt) || isPurePasswordLine(pt)) continue;
        const cleaned = stripPasswordFragment(pt);
        if (cleaned.length >= 2) { inferredTitle = cleaned; break; }
      }
    }

    const senderPhone = lineObj.senderPhone || defaultSenderPhone;
    const senderName = lineObj.senderName || defaultSenderName;

    for (const url of urls) {
      if (isIgnoredChatUrl(url)) continue;
      const provider = detectProvider(url);
      if (!includeAllUrls) {
        const isKnownFileHost = provider !== 'Other';
        if (!isKnownFileHost && !FIRMWARE_HINT_RE.test(contextText)) continue;
      }
      const title = (inferredTitle || filenameFromUrl(url, provider)).slice(0, 160);
      const prev = byUrl.get(url);
      byUrl.set(url, {
        url,
        provider,
        title: (title && title !== `${provider} File`) ? title : (prev?.title || title || filenameFromUrl(url, provider)),
        password: (foundPass || prev?.password || '').slice(0, 100),
        notes: contextText.replace(/\s+/g, ' ').trim().slice(0, 260),
        source_chat: sourceChat,
        sender_phone: senderPhone || prev?.sender_phone || '',
        sender_name: senderName || prev?.sender_name || '',
        is_group: isGroup ? 1 : 0,
      });
    }
  }

  return [...byUrl.values()];
}

module.exports = {
  detectProvider,
  isIgnoredChatUrl,
  extractPasswordFromLine,
  extractFirmwareLinksFromText,
};
