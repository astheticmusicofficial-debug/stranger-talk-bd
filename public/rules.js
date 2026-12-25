// Shared text rules for Stranger Talk BD v3.5 (used by both server.js and public/app.js)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.STBRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TLDS = 'com|net|org|xyz|online|bd|site|link|app|info|store|shop|click|top|live|chat|gg|ly|io|me|co|tv|page|dev|cc|ru|pk';
  const LINK_RE = new RegExp(
    '(?:https?:\\/\\/|ftp:\\/\\/|www\\.|w\\s+w\\s+w\\s*[.\\s])\\S*' +
    '|\\b(?:t\\.me|wa\\.me|bit\\.ly|tinyurl\\.com|youtu\\.be)\\/?\\S*' +
    '|\\b[\\w-]+(?:\\.[\\w-]+)*\\s*\\.\\s*(?:' + TLDS + ')\\b(?:\\/\\S*)?' +
    '|\\b\\w+\\s*(?:\\(dot\\)|\\[dot\\]|\\sdot\\s)\\s*(?:' + TLDS + ')\\b' +
    '|\\b(?:dot|d0t)\\s*(?:c[o0]m|n[e3]t|[o0]rg|bd|xyz|[o0]nline|site|link|app|info|io|me|tv)\\b' +
    '|\\bd\\s+o\\s+t\\s+(?:c\\s+o\\s+m|n\\s+e\\s+t|o\\s+r\\s+g|b\\s+d|x\\s+y\\s+z)\\b' +
    '|\\b(?:dotcom|d0tcom|dotnet|dotorg|dotbd|dotxyz|dotonline|d0tc0m|dotc0m)\\b' +
    '|ডট\\s*(?:কম|নেট|ওআরজি|বিডি|অনলাইন|এক্সওয়াইজেড)',
    'giu'
  );

  function hasLink(t) {
    LINK_RE.lastIndex = 0;
    return LINK_RE.test(String(t || ''));
  }

  function stripLinks(t) {
    LINK_RE.lastIndex = 0;
    return String(t || '').replace(LINK_RE, '');
  }

  function toAsciiDigits(t) {
    return String(t || '').normalize('NFKC')
      .replace(/[\u09E6-\u09EF]/g, d => String(d.charCodeAt(0) - 0x09E6))
      .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
  }

  const PHONE_RE = /[+(]?\d(?:[\s\-.()\/_]*\d){6,}/;

  // Spelled-out number words (English, Banglish/Hinglish, Bangla) + multipliers
  const NUM_WORDS = new Set([
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
    'shunno', 'shunyo', 'ek', 'dui', 'tin', 'teen', 'char', 'panch', 'paanch',
    'choy', 'chhoy', 'chhe', 'shat', 'saat', 'aat', 'aath', 'noy', 'nau',
    'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'ছয়', 'সাত', 'আট', 'নয়', 'নয়'
  ]);
  const MULT_WORDS = { double: 2, dabal: 2, dabol: 2, dabble: 2, triple: 3, tripl: 3 };
  const NUM_PARTS_RE = new RegExp(
    '\\d+|' + [...NUM_WORDS, ...Object.keys(MULT_WORDS)].sort((a, b) => b.length - a.length).join('|'),
    'gu'
  );

  function countMixedToken(tk) {
    if (/^\d+$/.test(tk)) return { kind: 'num', n: tk.length };
    if (MULT_WORDS[tk]) return { kind: 'mult', m: MULT_WORDS[tk] };
    if (NUM_WORDS.has(tk)) return { kind: 'num', n: 1 };
    // Check if an unbroken alphanumeric token is purely digits + number words (e.g. "zero1712three45")
    if (/\d/.test(tk)) {
      let idx = 0, total = 0, mult = 1;
      NUM_PARTS_RE.lastIndex = 0;
      let match;
      while ((match = NUM_PARTS_RE.exec(tk)) !== null) {
        if (match.index !== idx) return { kind: 'other', n: 0 };
        const p = match[0];
        if (/^\d+$/.test(p)) { total += p.length * mult; mult = 1; }
        else if (MULT_WORDS[p]) { mult = MULT_WORDS[p]; }
        else { total += mult; mult = 1; }
        idx = match.index + p.length;
      }
      if (idx === tk.length && total > 0) return { kind: 'num', n: total };
    }
    return { kind: 'other', n: 0 };
  }

  function hasPhone(t) {
    const ascii = toAsciiDigits(t);
    if (PHONE_RE.test(ascii)) return true;

    const lower = ascii.toLowerCase();
    const toks = lower.match(/[\p{L}\p{M}\p{N}]+/gu);
    if (!toks || !toks.length) return false;

    let run = 0, mult = 1;
    for (const tk of toks) {
      const info = countMixedToken(tk);
      if (info.kind === 'mult') {
        mult = info.m;
      } else if (info.kind === 'num') {
        run += info.n * mult;
        mult = 1;
        if (run >= 7) return true;
      } else {
        run = 0;
        mult = 1;
      }
    }
    return false;
  }

  // Strip invisible/filler Unicode & cap line breaks (anti-spam)
  const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u2800\u3164\uFFA0\u115F\u1160\u00AD\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

  function cleanText(input) {
    let s = String(input || '').replace(INVISIBLE_RE, '');
    s = s.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
    // Collapse multiple consecutive blank lines to max 1
    s = s.replace(/\n{3,}/g, '\n\n');
    // Cap total line breaks at max 3 per message
    let nl = 0;
    s = s.replace(/\n/g, () => (++nl <= 3 ? '\n' : ' '));
    return s.trim();
  }

  // Profanity text normalizer
  const SUBS = { '@': 'a', '$': 's', '!': 'i', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };
  function normalizeText(input) {
    let s = String(input || '').normalize('NFKC').toLowerCase();
    // f u c k / f.u.c.k / f-u-c-k / b.e.n.c.0.d -> fuck / bencod
    s = s.replace(/(?<![\p{L}\p{M}\p{N}])((?:[\p{L}@$013457!][\s.\-_*]+){2,}[\p{L}@$013457!])(?![\p{L}\p{M}\p{N}])/gu, m => m.replace(/[\s.\-_*]+/g, ''));
    // fu.ck / fu-ck / fu_ck (dots, dashes or stars inside one word)
    s = s.replace(/(?<=[\p{L}\p{M}])[.\-_*]+(?=[\p{L}\p{M}])/gu, '');
    // symbols and numbers used instead of letters: f@ck, sh!t, b1tch, $hit, a55, s3x, k1ll
    for (let i = 0; i < 3; i++) {
      s = s.replace(/(?<=\p{L})!(?=\p{L})/gu, 'i')
        .replace(/(?<=\p{L})[@$013457]|[@$013457](?=\p{L})/gu, c => SUBS[c]);
    }
    return s.replace(/(.)\1+/gu, '$1');
  }

  function tokensOf(s) {
    return String(s || '').match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  }

  // Fuzzy/misspelling matcher for Banglish abuse (vowel drops, c vs ch, spaces/dots/leetspeak)
  const FUZZY_BAD_RES = [
    /b[aeiuo]*h?[aeiuo]*n+c+h*[aoiu]*d/,
    /m[aeiuo]*d+[aeiuo]*r+c+h*[aoiu]*d/,
    /b[aoe]*k[aoe]*c+h*[aoiu]*d/,
    /k+h?[aoe]*c+h*[aoiu]*d/
  ];

  function hasFuzzyBadWord(input) {
    const toks = tokensOf(normalizeText(input));
    for (const tk of toks) {
      if (tk.length < 4) continue; // allows short abbreviations like bc, mc
      for (const re of FUZZY_BAD_RES) {
        if (re.test(tk)) return true;
      }
    }
    return false;
  }

  return { hasLink, stripLinks, toAsciiDigits, hasPhone, cleanText, normalizeText, tokensOf, hasFuzzyBadWord };
});
