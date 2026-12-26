// Stranger Talk BD v3 - anonymous random chat server (Node.js + ws).
// No database. Chats are never saved. Everything here lives in memory only.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { hasLink, hasPhone, cleanText, normalizeText, tokensOf, hasFuzzyBadWord } = require('./public/rules.js');

/* ====================== settings (all can be changed with environment variables) ====================== */
const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MAX_ACTIVE_USERS = +process.env.MAX_ACTIVE_USERS || 350;        // Render Free ~350, Oracle Cloud Free can use 10000
const MEM_LIMIT_MB = +process.env.MEM_LIMIT_MB || 512;                 // RAM of your server; new people wait when 80% is used
const MAX_CONN_PER_IP = +process.env.MAX_CONN_PER_IP || 30;            // many phones share one IP on mobile data, so this is not 2 or 3
const MAX_HANDSHAKES_PER_MIN = +process.env.MAX_HANDSHAKES_PER_MIN || 60;
const BAN_BY_IP = process.env.BAN_BY_IP === '1';                       // off by default, see README
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || 'abuse@strangertalkbd.online';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://strangertalkbd.online,https://www.strangertalkbd.online')
  .split(',').map(s => s.trim()).filter(Boolean);

const GROUP_MAX = 20;               // people per Adda room
const HISTORY_MAX = 10;             // last messages shown to a new person in Adda
const TEXT_MAX = 400;               // characters per message
const TEXT_GAP_MS = +process.env.TEXT_GAP_MS || 800; // 1 text message per 0.8 second
const ADDA_TEXT_GAP_MS = 1400;      // minimum 1.4s gap between text messages in Adda
const VOICE_GAP_MS = 5000;          // 5 second wait between voice notes
const VOICE_MAX_S = 30;             // 1-to-1 voice note
const VOICE_MAX_GROUP_S = 20;       // Adda voice note
const MEDIA_MAX_CHARS = 135000;     // ~100 KB file after base64
const PHOTO_PER_DAY = 1;            // 1 photo per 24 hours (1-to-1 only)
const PHOTO_IP_CAP = 30;            // safety cap per IP (mobile data shares IPs, so this is generous)
const PHOTO_UNLOCK_MS = 30000;      // photo unlocks after 30 seconds ...
const PHOTO_UNLOCK_MSGS = 5;        // ... or after 5 messages
const SKIP_DELAY_MS = 2000;         // Next/Skip works only 2 seconds after a match
const IDLE_MS = +process.env.IDLE_MS || 5 * 60 * 1000; // disconnect after 5 minutes of no activity
const MOVIE_IDLE_MS = 25 * 60 * 1000; // Movie Room paused/empty idle cleanup (25 minutes)
const MOVIE_OFFER_MS = 60 * 1000;   // Watch Together invite unlocks after 60s and >=4 messages
const BAN_MS = 24 * 3600 * 1000;    // EVERY ban is exactly 24 hours, never permanent
const BAN_AFTER = 5;                // banned when MORE than 5 different people report you
const REPORT_WINDOW = 24 * 3600 * 1000;
const RECENT_MS = 30 * 1000;        // do not re-match the same two people for 30 seconds after a skip
const BROADCAST_MS = 10 * 1000;     // online counters every 10 seconds
const DAY_MS = 24 * 3600 * 1000;
const MEME_CD_MS = 15000;           // Adda meme sound: one for the whole room every 15 seconds
const MEME_IDS = new Set([
  'faaah', 'awkward-moment', 'what-a-good-boy', 'boom-shaka-kr-na',
  'nahi-nahi-saluke-yaha-kuchh-to-gadbad-hai', 'le-ho-are-you',
  'hindi-guy-said-sorry', 'masti-dekho-bc-cid-dubbing'
]);
const ADDA_NAMES = [
  '🐼 Panda', '🐰 Bunny', '🦊 Fox', '🐱 Cat', '🐯 Tiger',
  '🦁 Lion', '🦉 Owl', '🐸 Frog', '🦆 Duck', '🐧 Penguin',
  '🐨 Koala', '🐒 Monkey', '🐬 Dolphin', '🐺 Wolf', '🐻 Bear',
  '🐹 Hamster', '🦦 Otter', '🐶 Puppy', '🐢 Turtle', '🦅 Eagle'
];
const ADDA_POST_LEAVE_MS = 10 * 60 * 1000; // keep post-leave report active 10 minutes
const ADDA_REJOIN_CD_MS = 30 * 1000;       // 30s cooldown after leaving Adda
const ADDA_BOUNCE_CD_MS = 5 * 60 * 1000;   // 5m cooldown if >3 joins/leaves in 5 minutes
const GKEYS = ['td', 'wyr', 'tot', 'nhie'];
const VOICE_LOCK_MS = 30000;        // Adda voice button is locked for the first 30 seconds after joining
const VOICE_REPORTS_TO_REMOVE = 3;  // 3 different people report a voice note: it is removed and the sender is banned 24h
const STRIKES_TO_BAN = 3;           // 3 blocked bad words = 24 hour ban
const LAST_PARTNER_MS = 3 * 60 * 1000; // you can still report the person who just left, for 3 minutes
const GAME_UNLOCK_MSGS = 10;        // Truth & Dare appears after 10 messages
const ADMIN_PATH = (process.env.ADMIN_PATH || '').trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_ON = /^\/[A-Za-z0-9_\-\/]{7,60}$/.test(ADMIN_PATH) && ADMIN_PASSWORD.length >= 8;
if ((ADMIN_PATH || ADMIN_PASSWORD) && !ADMIN_ON) console.warn('Admin panel is OFF: ADMIN_PATH must look like /my-secret-panel (8+ characters) and ADMIN_PASSWORD needs 8+ characters');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.xml': 'application/xml', '.bin': 'application/octet-stream', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };
const TEXTY = new Set(['.html', '.js', '.css', '.svg', '.txt', '.json', '.xml']);

/* ====================== text rules & bad-word filter (shared via public/rules.js) ====================== */
let BAD = { words: new Set(), stems: [], phrases: [] }, badMtime = 0;
const BADFILE = path.join(__dirname, 'badwords.json');
function loadBadwords() {
  try {
    const st = fs.statSync(BADFILE); if (st.mtimeMs === badMtime) return; badMtime = st.mtimeMs;
    const j = JSON.parse(fs.readFileSync(BADFILE, 'utf8'));
    const words = new Set(), phrases = [], stems = [];
    for (const k of ['bangla', 'banglish', 'hindi_hinglish', 'english']) for (const w of (j[k] || [])) {
      const n = tokensOf(normalizeText(w)).join(' ');
      if (!n) continue; if (n.includes(' ')) phrases.push(n); else if (n.length >= 3 || /[^\x00-\x7f]/.test(n)) words.add(n);
    }
    for (const w of (j.phrases || [])) { const n = tokensOf(normalizeText(w)).join(' '); if (n) phrases.push(n); }
    for (const w of (j.stems || [])) {
      const n = tokensOf(normalizeText(w)).join('');
      if (n.length >= 4 || (n.length >= 3 && /[^\x00-\x7f]/.test(n))) stems.push(n);
    }
    BAD = { words, stems, phrases };
    console.log('badwords.json loaded:', words.size, 'words,', stems.length, 'stems,', phrases.length, 'phrases');
  } catch (e) { console.error('badwords.json problem:', e && e.message); }
}
loadBadwords(); setInterval(loadBadwords, 60000); // edits are picked up within a minute
function hasBadWord(text) {
  if (hasFuzzyBadWord(text)) return true;
  const norm = normalizeText(text), toks = tokensOf(norm);
  for (const tk of toks) { if (BAD.words.has(tk)) return true; for (const st of BAD.stems) if (tk.startsWith(st)) return true; }
  const joined = ' ' + toks.join(' ') + ' ';
  for (const ph of BAD.phrases) if (joined.includes(' ' + ph + ' ')) return true;
  return false;
}

/* ====================== helpers ====================== */
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(cf).trim();
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || (req.socket && req.socket.remoteAddress) || 'unknown';
}
function originOf(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim().slice(0, 100);
  const local = /^(localhost|127\.|192\.168\.|10\.)/.test(host);
  const proto = local ? 'http' : String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return (proto === 'http' ? 'http' : 'https') + '://' + host.replace(/[^\w.:\-]/g, '');
}
function originAllowed(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin); // for testing on your own computer
}
const memOk = () => process.memoryUsage().rss < MEM_LIMIT_MB * 0.8 * 1048576;

/* ====================== web server ====================== */
function secHeaders(origin) {
  const wsOrigin = origin.replace(/^http/, 'ws');
  const h = {
    'Content-Security-Policy': "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://i.ytimg.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; media-src 'self' blob: data:; font-src 'self'; connect-src 'self' " + wsOrigin + "; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin', // YouTube players refuse to play when no referrer is sent
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };
  if (origin.startsWith('https://')) h['Strict-Transport-Security'] = 'max-age=31536000';
  return h;
}
function send200(req, res, origin, type, body, cache, ext) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const etag = 'W/"' + crypto.createHash('md5').update(buf).digest('hex') + '"';
  const h = Object.assign({ 'Content-Type': type, 'Cache-Control': cache, 'ETag': etag, 'Vary': 'Accept-Encoding' }, secHeaders(origin));
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, h); return res.end(); }
  const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (wantsGzip && TEXTY.has(ext) && buf.length > 1024) {
    return zlib.gzip(buf, (e, z) => {
      if (e) { res.writeHead(200, h); return res.end(buf); }
      res.writeHead(200, Object.assign(h, { 'Content-Encoding': 'gzip' })); res.end(z);
    });
  }
  res.writeHead(200, h); res.end(buf);
}
function sendJson(req, res, origin, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, secHeaders(origin)));
  res.end(body);
}
function simple(res, origin, code, text) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, secHeaders(origin))); res.end(text);
}

let statsCache = { at: 0, body: { online: 0, adda: 0 } };
function addaCount() { let adda = 0; for (const r of rooms.values()) adda += r.members.size; return adda; }
function stats() {
  const now = Date.now();
  if (now - statsCache.at > 1000) statsCache = { at: now, body: { online: publicOnline(), adda: addaCount() } };
  return statsCache.body;
}

const server = http.createServer((req, res) => {
  const origin = originOf(req);
  try {
    let url;
    try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { return simple(res, origin, 400, 'Bad request'); }
    if (handleAdmin(req, res, origin, url)) return;               // the hidden owner panel (only if ADMIN_PATH and ADMIN_PASSWORD are set)
    if (req.method !== 'GET' && req.method !== 'HEAD') return simple(res, origin, 405, 'Method not allowed');

    if (url === '/healthz') return simple(res, origin, 200, 'ok');
    if (url === '/stats') return sendJson(req, res, origin, stats());
    if (url === '/slot') return sendJson(req, res, origin, { ok: wss.clients.size < MAX_ACTIVE_USERS && memOk() }); // tiny check, no socket needed
    if (url === '/robots.txt') {
      return send200(req, res, origin, MIME['.txt'], `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, 'public, max-age=3600', '.txt');
    }
    if (url === '/sitemap.xml') {
      const urls = ['/', '/terms', '/privacy'].map(u => `<url><loc>${origin}${u}</loc></url>`).join('');
      return send200(req, res, origin, MIME['.xml'], `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, 'public, max-age=3600', '.xml');
    }

    if (url === '/') url = '/index.html';
    else if (!path.extname(url)) url += '.html';
    const file = path.normalize(path.join(PUBLIC, url));
    if (!file.startsWith(PUBLIC + path.sep)) return simple(res, origin, 403, 'Forbidden');
    const ext = path.extname(file).toLowerCase();
    fs.readFile(file, (err, data) => {
      if (err) return simple(res, origin, 404, 'Not found');
      const type = MIME[ext] || 'application/octet-stream';
      if (ext === '.html') {
        const html = data.toString('utf8').split('{{ORIGIN}}').join(origin).split('{{EMAIL}}').join(CONTACT_EMAIL);
        return send200(req, res, origin, type, html, 'no-cache', ext);
      }
      const longCache = url.startsWith('/vendor/') || url.startsWith('/sounds/');
      send200(req, res, origin, type, data, longCache ? 'public, max-age=604800' : 'no-cache', ext);
    });
  } catch { simple(res, origin, 500, 'Server error'); } // never show details to visitors
});

/* ====================== realtime ====================== */
const queues = { bd: [], global: [], movie: [] };
const rooms = new Map();          // Adda rooms: id -> { id, members:Set, history:[], voices:Map, memeUntil:0, recentLeft:Map }
const movieRooms = new Map();     // Movie rooms: id -> { id, members:[], state:{videoId,time,playing,updatedAt}, pending:null, fromChat:false }
const addaRejoins = new Map();    // token -> { times:[], until, msg }
let addaSoundsPaused = false;
const bans = new Map();           // device token -> ban end time
const ipBans = new Map();         // ip -> ban end time (only used when BAN_BY_IP=1)
const reports = new Map();        // reported token -> Map(reporter token -> time)
const photoLog = new Map();       // token -> [times of photos sent]
const ipPhotoLog = new Map();     // ip -> [times of photos sent]
const connPerIp = new Map();      // ip -> number of open connections
const handshakes = new Map();     // ip -> { n, t0 }
const floodBlocked = new Map();   // ip -> time until we ignore it
let nextId = 1, nextRoom = 1, nextMovieRoom = 1;
const S = {
  boot: Date.now(), conn: 0, chats: 0, day: '', dayConn: 0, dayChats: 0, dayReports: 0,
  peakOnlineToday: 0, movieToday: 0, movieBoot: 0, botMatchesToday: 0,
  blockedProfanity: 0, blockedBlank: 0, blockedLink: 0, blockedPhone: 0
};
const reportedMeta = new Map();   // token -> { ip, lastReason, at }
const counterCfg = { on: false, min: 1, max: 30 };
let fakeOnline = 15;
const botCfg = { on: false, waitMs: 10000, autoOffAt: 10, maxPerSession: 2 };
function publicOnline() {
  const real = wss ? wss.clients.size : 0;
  if (!counterCfg.on || real >= counterCfg.max) return real;
  return Math.max(real, Math.min(counterCfg.max, Math.max(counterCfg.min, fakeOnline)));
}
const banLog = [];                // newest at the end: { at, kind, reason, id }
const banReasonByKey = new Map(); // token (or ip) -> why it was banned
const strikes = new Map();        // token -> { n, t } bad-word strikes
const shortId = (k) => crypto.createHash('sha1').update(String(k)).digest('hex').slice(0, 8);
const bdDay = () => new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10); // Bangladesh date
function rollDay() {
  const d = bdDay();
  if (S.day !== d) {
    S.day = d; S.dayConn = 0; S.dayChats = 0; S.dayReports = 0;
    S.peakOnlineToday = wss ? wss.clients.size : 0; S.movieToday = 0; S.botMatchesToday = 0;
    S.blockedProfanity = 0; S.blockedBlank = 0; S.blockedLink = 0; S.blockedPhone = 0;
  }
}
function logEvent(kind, reason, id) { banLog.push({ at: Date.now(), kind, reason, id: id || '' }); if (banLog.length > 200) banLog.shift(); }

/* ====================== hidden admin panel (owner only) ====================== */
const adminSessions = new Map();  // cookie token -> expiry
const loginFails = new Map();     // ip -> { n, until }
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const passwordOk = (p) => crypto.timingSafeEqual(sha(p), sha(ADMIN_PASSWORD));
function adminHead(origin, type, extra) {
  return Object.assign({ 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' }, secHeaders(origin), extra || {});
}
function adminJson(res, origin, code, obj, extra) { res.writeHead(code, adminHead(origin, 'application/json', extra)); res.end(JSON.stringify(obj)); }
function adminAuthed(req) {
  const m = /(?:^|; )adm=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (!m) return false;
  const exp = adminSessions.get(m[1]); if (!exp || exp < Date.now()) { adminSessions.delete(m[1]); return false; }
  return true;
}
function adminStats() {
  rollDay(); const now = Date.now(); let adda = 0, paired = 0, inMovie = 0, activeCds = 0;
  for (const r of rooms.values()) adda += r.members.size;
  for (const r of movieRooms.values()) inMovie += r.members.length;
  for (const c of wss.clients) if (c.partner && !c.movieRoom) paired++;
  for (const rc of addaRejoins.values()) if (rc.until > now) activeCds++;
  const list = [];
  for (const [k, until] of bans) if (until > now) list.push({ id: shortId(k), until, reason: banReasonByKey.get(k) || 'ban' });
  for (const [k, until] of ipBans) if (until > now) list.push({ id: 'ip-' + shortId(k), until, reason: banReasonByKey.get('ip:' + k) || 'ban' });
  list.sort((a, b) => b.until - a.until);
  const repList = [];
  for (const [k, m] of reports) {
    if (!m.size) continue;
    const meta = reportedMeta.get(k) || {};
    repList.push({ id: shortId(k), count: m.size, max: BAN_AFTER + 1, reason: meta.lastReason || 'report', at: meta.at || 0 });
  }
  repList.sort((a, b) => b.count - a.count || b.at - a.at);
  return {
    realOnline: wss.clients.size, displayOnline: publicOnline(),
    adda, chats1on1: Math.floor(paired / 2),
    activeMovieRooms: movieRooms.size, inMovieRooms: inMovie,
    movieSessions: { today: S.movieToday, boot: S.movieBoot },
    botMatchesToday: S.botMatchesToday,
    counterCfg: Object.assign({}, counterCfg),
    botCfg: Object.assign({}, botCfg),
    reportedUsers: repList.slice(0, 50),
    peakOnlineToday: Math.max(S.peakOnlineToday, wss.clients.size),
    queues: { bd: queues.bd.length, global: queues.global.length, movie: queues.movie.length },
    blockedToday: { profanity: S.blockedProfanity, blank: S.blockedBlank, link: S.blockedLink, phone: S.blockedPhone },
    activeRejoinCooldowns: activeCds,
    addaSoundsPaused,
    connections: { today: S.dayConn, boot: S.conn }, chatsStarted: { today: S.dayChats, boot: S.chats },
    activeBans: list.length, bans: list.slice(0, 100), log: banLog.slice(-60).reverse(), reportsToday: S.dayReports, uptimeMin: (now - S.boot) / 60000
  };
}
function handleAdmin(req, res, origin, url) {
  if (!ADMIN_ON) return false;
  const base = ADMIN_PATH.replace(/\/+$/, '');
  if (url !== base && !url.startsWith(base + '/')) return false;
  if (url === base && (req.method === 'GET' || req.method === 'HEAD')) { res.writeHead(302, adminHead(origin, 'text/plain', { Location: base + '/' })); res.end(); return true; } // so a.js and login work with or without the last slash
  const sub = url.slice(base.length) || '/';
  const ip = clientIp(req), secure = origin.startsWith('https://');
  const isPost = req.method === 'POST', ajax = req.headers['x-admin'] === '1';

  if (req.method === 'GET' && (sub === '/' )) { fs.readFile(path.join(__dirname, 'admin', 'admin.html'), (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, adminHead(origin, 'text/html; charset=utf-8')); res.end(d); }); return true; }
  if (req.method === 'GET' && sub === '/a.js') { fs.readFile(path.join(__dirname, 'admin', 'admin.js'), (e, d) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, adminHead(origin, 'text/javascript; charset=utf-8')); res.end(d); }); return true; }

  if (isPost && sub === '/login') {
    if (!ajax) { adminJson(res, origin, 403, { ok: false }); return true; }
    const f = loginFails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) { adminJson(res, origin, 429, { ok: false }); return true; }       // brute-force lock: 15 minutes
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      let pw = ''; try { pw = String(JSON.parse(body).password || ''); } catch {}
      if (pw && passwordOk(pw)) {
        loginFails.delete(ip);
        const token = crypto.randomBytes(32).toString('hex'); adminSessions.set(token, Date.now() + 12 * 3600 * 1000);
        return adminJson(res, origin, 200, { ok: true }, { 'Set-Cookie': `adm=${token}; HttpOnly; SameSite=Strict; Path=${base}; Max-Age=43200${secure ? '; Secure' : ''}` });
      }
      f.n++; if (f.n >= 5) { f.until = Date.now() + 15 * 60 * 1000; f.n = 0; } loginFails.set(ip, f);
      adminJson(res, origin, f.until > Date.now() ? 429 : 401, { ok: false });
    });
    return true;
  }
  if (isPost && sub === '/logout') {
    const m = /(?:^|; )adm=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (m) adminSessions.delete(m[1]);
    adminJson(res, origin, 200, { ok: true }, { 'Set-Cookie': `adm=; HttpOnly; SameSite=Strict; Path=${base}; Max-Age=0` }); return true;
  }
  if (sub === '/api/stats' && req.method === 'GET') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    adminJson(res, origin, 200, adminStats()); return true;
  }
  if (isPost && sub === '/api/unban') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      let id = ''; try { id = String(JSON.parse(body).id || ''); } catch {}
      let done = 0;
      for (const k of [...bans.keys()]) if (shortId(k) === id) { bans.delete(k); reports.delete(k); strikes.delete(k); done++; }
      for (const k of [...ipBans.keys()]) if ('ip-' + shortId(k) === id) { ipBans.delete(k); done++; }
      if (done) logEvent('unban', 'admin removed ban', id);
      adminJson(res, origin, 200, { ok: true, removed: done });
    });
    return true;
  }
  if (isPost && sub === '/api/adda/clear') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    resetAdda();
    logEvent('adda', 'admin cleared Adda history');
    adminJson(res, origin, 200, { ok: true });
    return true;
  }
  if (isPost && sub === '/api/adda/sounds') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    addaSoundsPaused = !addaSoundsPaused;
    for (const r of rooms.values()) toRoom(r, { t: 'adda_sounds', paused: addaSoundsPaused });
    logEvent('adda', addaSoundsPaused ? 'admin paused Adda sounds' : 'admin resumed Adda sounds');
    adminJson(res, origin, 200, { ok: true, paused: addaSoundsPaused });
    return true;
  }
  if (isPost && sub === '/api/ban') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', () => {
      let id = ''; try { id = String(JSON.parse(body).id || ''); } catch {}
      let banned = 0;
      for (const k of [...reports.keys()]) {
        if (shortId(k) === id) {
          const meta = reportedMeta.get(k) || {};
          banUser({ tok: k, ip: meta.ip || '' }, 'admin 24h ban');
          banned++;
        }
      }
      adminJson(res, origin, 200, { ok: true, banned });
    });
    return true;
  }
  if (isPost && sub === '/api/config') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    let body = ''; req.on('data', d => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let j = {}; try { j = JSON.parse(body) || {}; } catch {}
      if (j.counterCfg && typeof j.counterCfg === 'object') {
        const min = Math.max(1, Math.min(1000, Math.round(+j.counterCfg.min || 1)));
        const max = Math.max(min, Math.min(1000, Math.round(+j.counterCfg.max || 30)));
        counterCfg.on = !!j.counterCfg.on;
        counterCfg.min = min;
        counterCfg.max = max;
        if (fakeOnline < min || fakeOnline > max) fakeOnline = Math.round((min + max) / 2);
        scheduleOnline();
      }
      if (j.botCfg && typeof j.botCfg === 'object') {
        botCfg.on = !!j.botCfg.on;
        botCfg.autoOffAt = Math.max(1, Math.min(1000, Math.round(+j.botCfg.autoOffAt || 10)));
        botCfg.waitMs = Math.max(3000, Math.min(60000, Math.round(+j.botCfg.waitMs || 10000)));
      }
      adminJson(res, origin, 200, { ok: true, counterCfg, botCfg });
    });
    return true;
  }
  adminJson(res, origin, 404, { ok: false }); return true; // anything else under the secret path
}

const wss = new WebSocketServer({
  server,
  maxPayload: 150 * 1024,         // 150 KB: photos (<=100 KB) and voice notes fit, nothing bigger gets in
  perMessageDeflate: false,
  verifyClient: (info, cb) => {
    const req = info.req, now = Date.now(), ip = clientIp(req);
    if (!originAllowed(String(req.headers.origin || ''))) return cb(false, 403, 'Forbidden');
    if ((floodBlocked.get(ip) || 0) > now) return cb(false, 429, 'Too many requests');
    let h = handshakes.get(ip); if (!h || now - h.t0 > 60000) { h = { n: 0, t0: now }; handshakes.set(ip, h); }
    if (++h.n > MAX_HANDSHAKES_PER_MIN) { floodBlocked.set(ip, now + 60000); return cb(false, 429, 'Too many requests'); }
    if ((connPerIp.get(ip) || 0) >= MAX_CONN_PER_IP) return cb(false, 429, 'Too many connections');
    if (wss.clients.size >= MAX_ACTIVE_USERS || !memOk()) return cb(false, 503, 'Busy'); // client waits quietly and retries
    cb(true);
  }
});

const INSTANT_BELOW = 200;   // under 200 people: counters update right away. From 200: only the 10-second batch (stays light for thousands).
let bcTimer = null;
function broadcastOnline() { const body = JSON.stringify({ t: 'online', n: publicOnline(), g: addaCount() }); wss.clients.forEach(c => { if (c.readyState === 1) c.send(body); }); }
function scheduleOnline() { // joins and leaves are combined into one message every 0.4-0.8 seconds
  if (wss.clients.size >= INSTANT_BELOW || bcTimer) return;
  bcTimer = setTimeout(() => { bcTimer = null; broadcastOnline(); }, 400 + Math.random() * 400);
}
const send = (c, o) => { if (c && c.readyState === 1) c.send(JSON.stringify(o)); };
const isBanned = (c) => { const n = Date.now(); return (bans.get(c.tok) || 0) > n || (BAN_BY_IP && (ipBans.get(c.ip) || 0) > n); };
const banUntil = (c) => Math.max(bans.get(c.tok) || 0, BAN_BY_IP ? (ipBans.get(c.ip) || 0) : 0);

function removeFromQueues(c) { for (const k of Object.keys(queues)) queues[k] = queues[k].filter(x => x !== c); }

/* ---- 1-to-1 chat & Movie Rooms ---- */
const pickRandomGame = (exclude) => {
  const pool = GKEYS.filter(k => k !== exclude);
  return pool[Math.floor(Math.random() * pool.length)];
};
const currentRoomTime = (r) => {
  if (!r || !r.state.videoId) return 0;
  return Math.max(0, Math.round((r.state.time + (r.state.playing ? (Date.now() - r.state.updatedAt) / 1000 : 0)) * 10) / 10);
};
const roomHostUid = (r) => r.members.length ? Math.min(...r.members.map(m => m.id)) : 0;
function clearMoviePending(r) {
  if (r && r.pending) { clearTimeout(r.pending.timer); r.pending = null; }
}
function leaveMovieRoom(c, notify = true) {
  const r = c.movieRoom; if (!r) return;
  c.movieRoom = null; c.partner = null; c.pair = null;
  const idx = r.members.indexOf(c);
  if (idx !== -1) r.members.splice(idx, 1);
  if (r.pending && r.pending.requester === c) clearMoviePending(r);
  if (r.members.length === 0) {
    clearMoviePending(r);
    movieRooms.delete(r.id);
    return;
  }
  const rem = r.members[0];
  const now = Date.now();
  if (r.state.videoId) {
    r.state.time = currentRoomTime(r);
    r.state.updatedAt = now;
  }
  rem.partner = null; rem.pair = null;
  rem.last = { tok: c.tok, ip: c.ip, at: now, reported: false };
  c.last = { tok: rem.tok, ip: rem.ip, at: now, reported: false };
  c.recent.set(rem.id, now); rem.recent.set(c.id, now);
  if (notify) send(rem, { t: 'mv_partner_left', hostUid: rem.id });
}
function unpair(c, notify = true) {
  if (c.bot) { endBotChat(c, false); return; }
  if (c.movieRoom) { leaveMovieRoom(c, notify); return; }
  const p = c.partner;
  if (c.pair && c.pair.movie && c.pair.movie.timer) { clearTimeout(c.pair.movie.timer); c.pair.movie.timer = null; }
  c.partner = null; c.pair = null;
  if (p) {
    const now = Date.now();
    c.last = { tok: p.tok, ip: p.ip, at: now, reported: false }; // lets the victim report this person for 3 minutes
    p.last = { tok: c.tok, ip: c.ip, at: now, reported: false };
    c.recent.set(p.id, now); p.recent.set(c.id, now);
    p.partner = null; p.pair = null;
    if (notify) send(p, { t: 'partner_left' });
  }
}
const compatible = (a, b) => a !== b && !a.blocked.has(b.id) && !b.blocked.has(a.id)
  && (Date.now() - (a.recent.get(b.id) || 0) > RECENT_MS);
function createMovieRoom(a, b, fromChat = false) {
  const r = {
    id: nextMovieRoom++,
    members: [a, b],
    state: { videoId: null, time: 0, playing: false, updatedAt: Date.now() },
    pending: null,
    fromChat
  };
  movieRooms.set(r.id, r);
  a.movieRoom = r; b.movieRoom = r;
  a.partner = b; b.partner = a;
  a.pair = null; b.pair = null;
  a.last = null; b.last = null;
  rollDay(); S.chats++; S.dayChats++; S.movieToday++; S.movieBoot++;
  const hostUid = roomHostUid(r);
  if (fromChat) {
    send(a, { t: 'to_movie', hostUid, members: 2 });
    send(b, { t: 'to_movie', hostUid, members: 2 });
  } else {
    send(a, { t: 'matched', kind: 'movie', hostUid, members: 2, state: null });
    send(b, { t: 'matched', kind: 'movie', hostUid, members: 2, state: null });
  }
}
function joinMovieRoom(r, c) {
  const existing = r.members[0];
  r.members.push(c);
  c.movieRoom = r; c.partner = existing; existing.partner = c;
  c.pair = null; existing.pair = null;
  c.last = null; existing.last = null;
  rollDay(); S.chats++; S.dayChats++; S.movieToday++; S.movieBoot++;
  const hostUid = roomHostUid(r);
  const st = r.state.videoId ? { videoId: r.state.videoId, time: currentRoomTime(r), playing: r.state.playing } : null;
  send(c, { t: 'matched', kind: 'movie', hostUid, members: 2, state: st });
  send(existing, { t: 'mv_joined', hostUid, members: 2 });
}
function convertPairToMovieRoom(a, b) {
  if (!a || !b || a.partner !== b || !a.pair) return;
  if (a.pair.movie && a.pair.movie.timer) { clearTimeout(a.pair.movie.timer); a.pair.movie.timer = null; }
  createMovieRoom(a, b, true);
}
function pair(a, b) {
  if (a.mode === 'movie' || b.mode === 'movie') return createMovieRoom(a, b, false);
  const info = {
    t0: Date.now(), n: 0, kind: 'chat',
    game: { offered: false, offerAt: GAME_UNLOCK_MSGS, g: null, lastG: null, phase: 'idle', asker: null, starter: null },
    movie: { offered: false, declined: false, asker: null, timer: null }
  };
  info.movie.timer = setTimeout(() => {
    info.movie.timer = null;
    if (a.partner === b && a.pair === info && info.kind === 'chat' && !info.movie.offered && info.n >= 4) {
      info.movie.offered = true;
      send(a, { t: 'movie_offer' }); send(b, { t: 'movie_offer' });
    }
  }, MOVIE_OFFER_MS);
  a.partner = b; b.partner = a; a.pair = info; b.pair = info;
  a.last = null; b.last = null; rollDay(); S.chats++; S.dayChats++;
  send(a, { t: 'matched', kind: 'chat' }); send(b, { t: 'matched', kind: 'chat' });
}
function tryMatch(c) {
  if (c.mode === 'movie') {
    for (const r of movieRooms.values()) {
      if (r.members.length === 1 && compatible(c, r.members[0])) {
        joinMovieRoom(r, c);
        return;
      }
    }
  }
  const q = queues[c.mode];
  const idx = q.findIndex(o => compatible(c, o));
  if (idx === -1) { if (!q.includes(c)) { c.queuedAt = Date.now(); q.push(c); } send(c, { t: 'waiting' }); return; }
  pair(c, q.splice(idx, 1)[0]);
}

/* ---- smart fallback bot (1-on-1 last resort, lightweight rule-based) ---- */
const BOT_PERSONAS = [
  { id: 0, opener: 'hi', waitFirst: false, loc: 'dhaka' },
  { id: 1, opener: 'assalamu alaikum', waitFirst: false, loc: 'chittagong' },
  { id: 2, opener: 'basha kothay?', waitFirst: false, loc: 'sylhet' },
  { id: 3, opener: 'ki obostha?', waitFirst: false, loc: 'rajshahi' },
  { id: 4, opener: 'ei mode e keu ase?', waitFirst: false, loc: 'dhaka' },
  { id: 5, opener: '', waitFirst: true, loc: 'khulna' }
];
const pickArr = a => a[Math.floor(Math.random() * a.length)];
function botReplyFor(text, persona, turn) {
  const s = String(text || '').toLowerCase();
  if (/\b(salam|assalamu|aoa)\b|সালাম/.test(s)) return pickArr(['walaikum salam', 'walaikum salam, kemon acho?']);
  if (/\b(hi|hello|hey|hlw|hlo)\b|হাই|হ্যালো/.test(s)) return pickArr(['hey', 'hi', 'ki khobor?', 'hi, kemon acho?']);
  if (/\b(kemon|kmn|how are|hr u|obostha)\b|কেমন|অবস্থা/.test(s)) return pickArr(['valo, tumi?', 'alhamdulillah valo', 'cholche, tomar ki khobor?']);
  if (/\b(kothay|basha|thako|where|from|city|area)\b|কোথায়|কোথায়|বাসা/.test(s)) return pickArr([persona.loc + ', tumi?', persona.loc + ' theke', 'bd thekei, tumi?']);
  if (/\b(age|boyos|m or f|male|female|chele|meye|asl)\b|বয়স|বয়স|ছেলে|মেয়ে|মেয়ে/.test(s)) return pickArr(['student, tumi?', 'age diye ki hobe', 'guess koro']);
  if (/\b(ki koro|wyd|what.*doing|korcho|korso)\b|কী কর|কি কর/.test(s)) return pickArr(['kisu na, time pass', 'phone chalaissi', 'bored hoye aschi']);
  if (/\b(name|naam|nam ki)\b|নাম/.test(s)) return pickArr(['anonymous thakai valo na?', 'random ekjon']);
  if (turn >= 2 || Math.random() < 0.35) return null;
  return pickArr(['hmm', 'accha', 'bujhlam', 'oh accha']);
}
function endBotChat(c, notify) {
  if (!c || !c.bot) return;
  for (const t of c.bot.timers) clearTimeout(t);
  c.bot = null; c.pair = null;
  if (notify) send(c, { t: 'partner_left' });
}
function startBotChat(c) {
  if (!c || c.readyState !== 1) return;
  if (!c.usedBotPersonas) c.usedBotPersonas = new Set();
  let pool = BOT_PERSONAS.filter(p => !c.usedBotPersonas.has(p.id));
  if (!pool.length) { c.usedBotPersonas.clear(); pool = BOT_PERSONAS; }
  const persona = pickArr(pool);
  c.usedBotPersonas.add(persona.id);
  c.botCount = (c.botCount || 0) + 1;
  c.bot = { persona, turns: 0, maxTurns: 2 + Math.floor(Math.random() * 2), timers: [] };
  c.pair = { t0: Date.now(), n: 0, kind: 'chat', game: null, movie: null };
  rollDay(); S.botMatchesToday++;
  send(c, { t: 'matched', kind: 'chat' });
  if (!persona.waitFirst && persona.opener) {
    const t1 = setTimeout(() => {
      if (!c.bot) return;
      send(c, { t: 'typing', on: true, kind: 'text', nick: '' });
      const t2 = setTimeout(() => {
        if (!c.bot) return;
        send(c, { t: 'typing', on: false, kind: 'text', nick: '' });
        send(c, { t: 'msg', id: 'b' + Date.now(), kind: 'text', body: persona.opener, dur: 0, ts: Date.now() });
      }, 1300 + Math.random() * 1200);
      c.bot.timers.push(t2);
    }, 1000 + Math.random() * 1000);
    c.bot.timers.push(t1);
  }
}
function handleBotMessage(c, id, body) {
  const b = c.bot; if (!b) return;
  b.turns++;
  const tSeen = setTimeout(() => { if (c.bot === b) send(c, { t: 'seen', id }); }, 600);
  b.timers.push(tSeen);
  if (b.turns >= b.maxTurns) {
    const sayBye = Math.random() < 0.5;
    if (sayBye) {
      const t1 = setTimeout(() => {
        if (c.bot !== b) return;
        send(c, { t: 'typing', on: true, kind: 'text', nick: '' });
        const t2 = setTimeout(() => {
          if (c.bot !== b) return;
          send(c, { t: 'typing', on: false, kind: 'text', nick: '' });
          send(c, { t: 'msg', id: 'b' + Date.now(), kind: 'text', body: pickArr(['ektu kaj ase pore kotha hobe', 'brb']), dur: 0, ts: Date.now() });
          const t3 = setTimeout(() => endBotChat(c, true), 1200);
          b.timers.push(t3);
        }, 1200);
        b.timers.push(t2);
      }, 900);
      b.timers.push(t1);
    } else {
      const tLeave = setTimeout(() => endBotChat(c, true), 1500 + Math.random() * 1200);
      b.timers.push(tLeave);
    }
    return;
  }
  const reply = botReplyFor(body, b.persona, b.turns);
  if (!reply) {
    const tLeave = setTimeout(() => endBotChat(c, true), 1400 + Math.random() * 1000);
    b.timers.push(tLeave);
    return;
  }
  const t1 = setTimeout(() => {
    if (c.bot !== b) return;
    send(c, { t: 'typing', on: true, kind: 'text', nick: '' });
    const t2 = setTimeout(() => {
      if (c.bot !== b) return;
      send(c, { t: 'typing', on: false, kind: 'text', nick: '' });
      send(c, { t: 'msg', id: 'b' + Date.now(), kind: 'text', body: reply, dur: 0, ts: Date.now() });
    }, 1200 + Math.random() * 1500);
    b.timers.push(t2);
  }, 900 + Math.random() * 800);
  b.timers.push(t1);
}
setInterval(() => { // every 1.5 seconds: pair up anybody who is waiting together (fast matching)
  // First try putting waiting movie seekers into any 1-seat movie rooms
  if (queues.movie.length) {
    for (let i = 0; i < queues.movie.length; i++) {
      const c = queues.movie[i];
      let placed = false;
      for (const r of movieRooms.values()) {
        if (r.members.length === 1 && compatible(c, r.members[0])) {
          queues.movie.splice(i, 1); i--;
          joinMovieRoom(r, c);
          placed = true; break;
        }
      }
      if (placed) continue;
    }
  }
  for (const mode of Object.keys(queues)) {
    const q = queues[mode];
    for (let i = 0; i < q.length; i++) {
      for (let j = i + 1; j < q.length; j++) {
        if (compatible(q[i], q[j])) { const a = q[i], b = q[j]; q.splice(j, 1); q.splice(i, 1); pair(a, b); i--; break; }
      }
    }
  }
  // Smart fallback bot: only if enabled, real online < autoOffAt, and single human waited >= waitMs
  if (botCfg.on && wss.clients.size < botCfg.autoOffAt) {
    const now = Date.now();
    for (const mode of ['bd', 'global']) {
      const q = queues[mode];
      if (q.length === 1) {
        const c = q[0];
        if (now - (c.queuedAt || now) >= botCfg.waitMs && (c.botCount || 0) < botCfg.maxPerSession) {
          q.splice(0, 1);
          startBotChat(c);
        }
      }
    }
  }
}, 1500);

// Smooth display online counter drift (behaves identically to real users joining/leaving)
setInterval(() => {
  if (!counterCfg.on || wss.clients.size >= counterCfg.max) return;
  const step = (counterCfg.max - counterCfg.min) > 40 ? (Math.floor(Math.random() * 5) - 2) : (Math.floor(Math.random() * 3) - 1);
  const next = Math.max(wss.clients.size, Math.max(counterCfg.min, Math.min(counterCfg.max, fakeOnline + step)));
  if (next !== fakeOnline) {
    fakeOnline = next;
    scheduleOnline();
  }
}, 5500);

/* ---- Adda group rooms ---- */
function toRoom(room, obj, except) { const s = JSON.stringify(obj); for (const m of room.members) if (m !== except && m.readyState === 1) m.send(s); }
function joinGroup(c) {
  const now = Date.now();
  const rc = addaRejoins.get(c.tok);
  if (rc && rc.until > now) {
    return send(c, { t: 'adda_cd', until: rc.until, msg: rc.msg });
  }
  leaveAll(c);
  let best = null;
  for (const r of rooms.values()) if (r.members.size < GROUP_MAX && (!best || r.members.size > best.members.size)) best = r;
  if (!best) { best = { id: nextRoom++, members: new Set(), history: [], voices: new Map(), memeUntil: 0, recentLeft: new Map() }; rooms.set(best.id, best); }
  const used = new Set([...best.members].map(m => m.nick));
  const avail = ADDA_NAMES.filter(n => !used.has(n));
  const nick = avail.length ? avail[Math.floor(Math.random() * avail.length)] : ('User ' + (100 + Math.floor(Math.random() * 900)));
  c.room = best; c.nick = nick; c.joinedAt = now; c.lastAddaNorm = ''; c.addaRepeat = 0; best.members.add(c);
  send(c, { t: 'joined', room: best.id, nick, uid: c.id, count: best.members.size, max: GROUP_MAX, memeCd: Math.max(0, best.memeUntil - now), soundsPaused: addaSoundsPaused });
  if (best.history.length) send(c, { t: 'history', msgs: best.history }); // last 10 messages so the newcomer understands the chat
  const bouncing = rc && rc.times.length > 0 && (now - rc.times[rc.times.length - 1] < 60000);
  if (!bouncing) toRoom(best, { t: 'gsys', text: nick + ' joined' }, c);
  toRoom(best, { t: 'gcount', n: best.members.size }); scheduleOnline();
}
function leaveGroup(c) {
  const r = c.room; if (!r) return;
  const now = Date.now();
  c.room = null; r.members.delete(c); scheduleOnline();
  // Keep post-leave report target for 10 minutes bound to internal uid
  r.recentLeft.set(c.id, { tok: c.tok, ip: c.ip, nick: c.nick, at: now });
  for (const [uid, info] of r.recentLeft) if (now - info.at > ADDA_POST_LEAVE_MS) r.recentLeft.delete(uid);
  // Rejoin cooldown tracking
  const rc = addaRejoins.get(c.tok) || { times: [], until: 0, msg: '' };
  rc.times = rc.times.filter(t => now - t < 5 * 60 * 1000);
  rc.times.push(now);
  if (rc.times.length > 3) {
    rc.until = now + ADDA_BOUNCE_CD_MS;
    rc.msg = 'Too many rejoins. Please wait a few minutes.';
  } else {
    rc.until = now + ADDA_REJOIN_CD_MS;
    rc.msg = 'Please wait 30 seconds before rejoining আড্ডাবাজি.';
  }
  addaRejoins.set(c.tok, rc);

  if (r.members.size === 0) rooms.delete(r.id);
  else {
    const quickLeave = now - c.joinedAt < 8000;
    if (!quickLeave && rc.times.length <= 2) toRoom(r, { t: 'gsys', text: c.nick + ' left' });
    toRoom(r, { t: 'gcount', n: r.members.size });
  }
}
function leaveAll(c) { removeFromQueues(c); unpair(c); leaveGroup(c); }

// every day at 12:00 PM Bangladesh time (06:00 UTC) all Adda history is wiped
function resetAdda() {
  for (const r of rooms.values()) { r.history = []; r.voices.clear(); toRoom(r, { t: 'greset' }); }
  console.log(new Date().toISOString(), 'Adda daily reset done');
}
function scheduleDailyReset() {
  const n = new Date();
  let at = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), 6, 0, 0);
  if (at <= Date.now() + 1000) at += DAY_MS;
  setTimeout(() => { resetAdda(); scheduleDailyReset(); }, at - Date.now());
}
scheduleDailyReset();
if (process.env.TEST_RESET_IN_MS) setTimeout(resetAdda, +process.env.TEST_RESET_IN_MS); // only for testing

/* ---- reports and bans (always 24 hours) ---- */
function banUser(target, why) {
  const until = Date.now() + BAN_MS;
  bans.set(target.tok, until); banReasonByKey.set(target.tok, why);
  if (BAN_BY_IP && target.ip) { ipBans.set(target.ip, until); banReasonByKey.set('ip:' + target.ip, why); }
  reports.delete(target.tok); reportedMeta.delete(target.tok); strikes.delete(target.tok);
  logEvent('ban', why, shortId(target.tok));
  console.log(new Date().toISOString(), 'BAN 24h', why);
  for (const c of wss.clients) {
    if (c.tok === target.tok || (BAN_BY_IP && target.ip && c.ip === target.ip)) { leaveAll(c); send(c, { t: 'banned', until }); }
  }
}
function addReport(target, reporterTok, reason) {
  if (!target || !reporterTok || target.tok === reporterTok) return;
  const now = Date.now();
  let m = reports.get(target.tok); if (!m) { m = new Map(); reports.set(target.tok, m); }
  m.set(reporterTok, now); // one person's reports count once
  for (const [k, t] of m) if (now - t > REPORT_WINDOW) m.delete(k);
  reportedMeta.set(target.tok, { ip: target.ip || '', lastReason: String(reason || 'report').slice(0, 20), at: now });
  rollDay(); S.dayReports++; logEvent('report', String(reason || 'report').slice(0, 20) + ' (' + m.size + '/6)', shortId(target.tok));
  console.log(new Date().toISOString(), 'REPORT', String(reason || '').slice(0, 20), 'count=' + m.size);
  if (m.size > BAN_AFTER) banUser(target, '5-report ban');
}

/* ---- cleaning: no memory leaks ---- */
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of bans) if (t < now) bans.delete(k);
  for (const [k, t] of ipBans) if (t < now) ipBans.delete(k);
  for (const [k, t] of floodBlocked) if (t < now) floodBlocked.delete(k);
  for (const [k, h] of handshakes) if (now - h.t0 > 60000) handshakes.delete(k);
  for (const [k, m] of reports) { for (const [r, t] of m) if (now - t > REPORT_WINDOW) m.delete(r); if (!m.size) reports.delete(k); }
  for (const map of [photoLog, ipPhotoLog]) for (const [k, a] of map) { const f = a.filter(t => now - t < DAY_MS); if (f.length) map.set(k, f); else map.delete(k); }
  for (const [id, r] of rooms) {
    for (const [uid, info] of r.recentLeft) if (now - info.at > ADDA_POST_LEAVE_MS) r.recentLeft.delete(uid);
    if (r.members.size === 0) rooms.delete(id);
  }
  for (const [id, r] of movieRooms) if (r.members.length === 0) { clearMoviePending(r); movieRooms.delete(id); }
  for (const [k, rc] of addaRejoins) { rc.times = rc.times.filter(t => now - t < 5 * 60 * 1000); if (rc.until < now && !rc.times.length) addaRejoins.delete(k); }
}, 5 * 60 * 1000);

const recentTimes = (map, key) => { const now = Date.now(); const a = (map.get(key) || []).filter(t => now - t < DAY_MS); map.set(key, a); return a; };

wss.on('connection', (ws, req) => {
  ws.id = nextId++;
  ws.tok = 'ws' + ws.id;
  ws.ip = clientIp(req);
  ws.mode = 'bd';
  ws.partner = null; ws.pair = null; ws.room = null; ws.movieRoom = null; ws.bot = null; ws.nick = '';
  ws.blocked = new Set(); ws.recent = new Map();
  ws.hits = []; ws.ytEvents = []; ws.isAlive = true;
  ws.lastAct = Date.now(); ws.lastText = 0; ws.lastVoice = 0; ws.joinedAt = 0; ws.last = null;
  ws.lastAddaNorm = ''; ws.addaRepeat = 0; ws.botCount = 0; ws.queuedAt = 0;
  rollDay(); S.conn++; S.dayConn++;
  if (wss.clients.size > S.peakOnlineToday) S.peakOnlineToday = wss.clients.size;
  connPerIp.set(ws.ip, (connPerIp.get(ws.ip) || 0) + 1);
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'online', n: publicOnline(), g: addaCount() }); scheduleOnline(); // the new person sees the exact number, including themselves

  ws.on('message', (raw) => {
    const now = Date.now();
    ws.hits = ws.hits.filter(t => now - t < 10000);
    if (ws.hits.length >= 200) { floodBlocked.set(ws.ip, now + 60000); return ws.terminate(); } // flooding: drop and ignore this IP for a minute
    if (ws.hits.length >= 40) return;
    ws.hits.push(now);

    const str = raw.toString();
    if (/"(__proto__|constructor|prototype)"\s*:/.test(str)) return; // prototype-pollution keys are never allowed
    let m;
    try { m = JSON.parse(str); } catch { return; }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
    ws.lastAct = now;

    try {
      switch (m.t) {
        case 'hello':
          if (typeof m.tok === 'string' && /^[\w-]{8,64}$/.test(m.tok)) ws.tok = m.tok;
          send(ws, { t: 'hello', uid: ws.id });
          if (isBanned(ws)) send(ws, { t: 'banned', until: banUntil(ws) });
          break;
        case 'find':
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          if (ws.pair && now - ws.pair.t0 < SKIP_DELAY_MS) return; // Next works only after a short delay
          if (ws.movieRoom && m.mode !== 'movie') {
            // If someone in a Movie Room entered from a chat presses Skip, they go to normal chat queue
          }
          leaveAll(ws);
          ws.mode = m.mode === 'movie' ? 'movie' : (m.mode === 'global' ? 'global' : 'bd');
          tryMatch(ws);
          break;
        case 'group_join':
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          joinGroup(ws);
          break;
        case 'group_leave': leaveGroup(ws); break;
        case 'cancel': removeFromQueues(ws); break;
        case 'leave': leaveAll(ws); break;
        case 'nsfw_ban': // the browser found an adult photo before sending: 24 hour ban
          banUser(ws, 'NSFW photo');
          break;
        case 'typing': {
          const o = { t: 'typing', on: !!m.on, kind: m.kind === 'voice' ? 'voice' : 'text', nick: ws.nick };
          if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
          break;
        }
        case 'seen': {
          if (typeof m.id !== 'string') return;
          const o = { t: 'seen', id: m.id.slice(0, 40) };
          if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
          break;
        }
        case 'msg': {
          if (!ws.room && !ws.partner && !ws.movieRoom && !ws.bot) return;
          const kind = m.kind, id = m.id, inRoom = !!ws.room, inMovie = !!ws.movieRoom;
          let body = m.body;
          if (typeof body !== 'string' || typeof id !== 'string' || id.length > 40) return;
          const deny = (reason) => send(ws, { t: 'denied', id, reason });
          if (inMovie && !ws.partner) return send(ws, { t: 'alone', id }); // alone in Movie Room
          if (inMovie && kind !== 'text') return deny('movie'); // Movie Room is text only
          let dur = 0;
          if (kind === 'text') {
            if (body.length > TEXT_MAX) return deny('long');
            body = cleanText(body);
            if (!body) {
              if (m.body.length > 0) { rollDay(); S.blockedBlank++; return deny('blank'); }
              return;
            }
            const gap = inRoom ? ADDA_TEXT_GAP_MS : TEXT_GAP_MS;
            if (now - ws.lastText < gap) return deny('slow');
            ws.lastText = now;
            if (inRoom) {
              const norm = normalizeText(body);
              if (ws.lastAddaNorm === norm) ws.addaRepeat++;
              else { ws.lastAddaNorm = norm; ws.addaRepeat = 0; }
              if (ws.addaRepeat >= 1) { rollDay(); S.blockedBlank++; return deny('duplicate'); }
            }
            if (hasLink(body)) { rollDay(); S.blockedLink++; return deny('link'); }
            if (hasPhone(body)) { rollDay(); S.blockedPhone++; return deny('phone'); }
            if (hasBadWord(body)) { // never delivered. 3 strikes = 24 hour ban
              rollDay(); S.blockedProfanity++;
              const sr = strikes.get(ws.tok) || { n: 0, t: now }; if (now - sr.t > 3600000) { sr.n = 0; } sr.n++; sr.t = now; strikes.set(ws.tok, sr);
              if (sr.n >= STRIKES_TO_BAN) { banUser(ws, '3-strike profanity'); return; }
              send(ws, { t: 'denied', id, reason: 'profanity', strikes: sr.n }); return;
            }
          } else if (kind === 'image') {
            if (inRoom || inMovie) return deny('group');                               // no photos in Adda or Movie Room
            if (!/^data:image\/(webp|jpeg|png);base64,/.test(body) || body.length > MEDIA_MAX_CHARS) return deny('size');
            if (!ws.pair || (now - ws.pair.t0 < PHOTO_UNLOCK_MS && ws.pair.n < PHOTO_UNLOCK_MSGS)) return deny('locked');
            if (recentTimes(photoLog, ws.tok).length >= PHOTO_PER_DAY || recentTimes(ipPhotoLog, ws.ip).length >= PHOTO_IP_CAP) return deny('limit');
            photoLog.get(ws.tok).push(now); ipPhotoLog.get(ws.ip).push(now);
          } else if (kind === 'voice') {
            dur = Math.max(0, +m.dur || 0);
            if (!/^data:audio\/[a-z0-9.+-]+(;[a-z0-9=.+-]+)*;base64,/i.test(body) || body.length > MEDIA_MAX_CHARS) return deny('size');
            if (dur > (inRoom ? VOICE_MAX_GROUP_S : VOICE_MAX_S) + 1) return deny('long');
            if (inRoom && now - ws.joinedAt < VOICE_LOCK_MS) return deny('vlocked');
            if (now - ws.lastVoice < VOICE_GAP_MS) return deny('cooldown');
            ws.lastVoice = now;
          } else return;

          let rep = null;
          if (m.reply && typeof m.reply === 'object' && typeof m.reply.id === 'string' && typeof m.reply.preview === 'string') {
            rep = { id: m.reply.id.slice(0, 40), preview: m.reply.preview.slice(0, 100), mine: !!m.reply.mine, nick: String(m.reply.nick || '').slice(0, 24) };
          }
          const wave = Array.isArray(m.wave) ? m.wave.slice(0, 64).map(n => Math.max(0, Math.min(100, Math.round(+n) || 0))) : null;
          const out = { t: 'msg', id, kind, body, dur: Math.min(dur, 600), wave, reply: rep, ts: now };
          if (inRoom) {
            out.from = { uid: ws.id, nick: ws.nick }; toRoom(ws.room, out, ws);
            if (kind === 'voice') { // remember who sent this voice note so 3 people can report it
              ws.room.voices.set(id, { tok: ws.tok, ip: ws.ip, reporters: new Set() });
              if (ws.room.voices.size > 60) ws.room.voices.delete(ws.room.voices.keys().next().value);
            }
            if (kind === 'text') { // keep only the last 10 text messages of this room (memory only)
              ws.room.history.push({ id, kind: 'text', body, from: out.from, ts: now });
              if (ws.room.history.length > HISTORY_MAX) ws.room.history.shift();
            }
          } else if (ws.bot) {
            if (kind === 'text') handleBotMessage(ws, id, body);
          } else {
            send(ws.partner, out);
            if (ws.pair) {
              ws.pair.n++;
              const gs = ws.pair.game;
              if (gs && !gs.offered && ws.pair.n >= gs.offerAt) {
                gs.offered = true;
                gs.g = pickRandomGame(gs.lastG);
                send(ws, { t: 'game_offer', g: gs.g });
                send(ws.partner, { t: 'game_offer', g: gs.g });
              }
              const mv = ws.pair.movie;
              if (mv && !mv.offered && ws.pair.n >= 4 && now - ws.pair.t0 >= MOVIE_OFFER_MS) {
                mv.offered = true;
                send(ws, { t: 'movie_offer' });
                send(ws.partner, { t: 'movie_offer' });
              }
            }
          }
          send(ws, { t: 'ack', id });
          break;
        }
        case 'react': {
          if (typeof m.id !== 'string') return;
          const o = { t: 'react', id: m.id.slice(0, 40), emoji: typeof m.emoji === 'string' ? m.emoji.slice(0, 8) : '', uid: ws.id };
          if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
          break;
        }
        case 'block':
        case 'report': {
          const p = ws.partner;
          if (p) {
            ws.blocked.add(p.id);
            if (m.t === 'report') addReport(p, ws.tok, m.reason);
            unpair(ws);
          }
          break;
        }
        case 'report_last': { // report the person who just left (up to 3 minutes)
          const l = ws.last;
          if (!l || l.reported || now - l.at > LAST_PARTNER_MS) return;
          l.reported = true; addReport({ tok: l.tok, ip: l.ip }, ws.tok, m.reason);
          break;
        }
        case 'game': { // 4 mini-games: server decides offer & authoritative starter state
          if (!ws.partner || !ws.pair || ws.pair.kind !== 'chat') return;
          const gs = ws.pair.game, a = m.a;
          const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v | 0));
          if (a === 'ask') {
            if (!gs.offered || !gs.g) return;
            if (gs.phase === 'idle') {
              gs.phase = 'asking'; gs.asker = ws;
              send(ws.partner, { t: 'game', a: 'ask', g: gs.g });
            } else if (gs.phase === 'asking' && gs.asker !== ws) {
              gs.phase = 'play'; gs.starter = gs.asker;
              send(gs.starter, { t: 'game', a: 'go', g: gs.g, s: 1 });
              send(ws, { t: 'game', a: 'go', g: gs.g, s: 0 });
            }
          } else if (a === 'accept') {
            if (gs.phase !== 'asking' || gs.asker === ws) return;
            gs.phase = 'play'; gs.starter = gs.asker;
            send(gs.starter, { t: 'game', a: 'go', g: gs.g, s: 1 });
            send(ws, { t: 'game', a: 'go', g: gs.g, s: 0 });
          } else if (a === 'decline' || a === 'close') {
            if (gs.phase === 'idle') return;
            gs.lastG = gs.g; gs.g = null; gs.phase = 'idle'; gs.offered = false;
            gs.asker = null; gs.starter = null;
            gs.offerAt = ws.pair.n + 8 + Math.floor(Math.random() * 3);
            send(ws, { t: 'game', a: 'end', reason: a });
            send(ws.partner, { t: 'game', a: 'end', reason: a });
          } else if (a === 'st') {
            if (gs.phase !== 'play' || gs.starter !== ws) return;
            const q = Array.isArray(m.q) ? m.q.slice(0, 5).map(n => cl(n, 0, 199)) : (m.q == null ? null : cl(m.q, 0, 199));
            const out = {
              t: 'game', a: 'st', g: gs.g,
              r: cl(m.r, 0, 4),
              turn: m.turn === 1 ? 1 : 0,
              q,
              sp: m.sp === 0 || m.sp === 1 ? m.sp : null,
              op: m.op === 0 || m.op === 1 ? m.op : null,
              rev: !!m.rev,
              done: !!m.done,
              mat: cl(m.mat, 0, 5),
              spin: cl(m.spin, 0, 9999),
              tdr: m.tdr === 'T' || m.tdr === 'D' ? m.tdr : null,
              tdq: m.tdq == null ? null : cl(m.tdq, 0, 99),
              tdw: m.tdw === 0 || m.tdw === 1 ? m.tdw : null,
              d: cl(m.d == null ? 250 : m.d, 0, 400)
            };
            send(ws.partner, out);
          } else if (a === 'int') {
            if (gs.phase !== 'play' || gs.starter === ws) return;
            if (!['pick', 'spin', 'next', 'sync'].includes(m.k)) return;
            const out = { t: 'game', a: 'int', k: m.k };
            if (m.k === 'pick') {
              out.v = m.v === 1 ? 1 : 0;
              out.r = cl(m.r, 0, 4);
              if (m.qid != null) out.qid = cl(m.qid, 0, 199);
            }
            send(gs.starter, out);
          }
          break;
        }
        case 'movie_ask': {
          if (!ws.partner || !ws.pair || ws.pair.kind !== 'chat') return;
          const mv = ws.pair.movie;
          if (!mv.offered || mv.declined || ws.pair.game.phase !== 'idle') return;
          if (!mv.asker) {
            mv.asker = ws;
            send(ws.partner, { t: 'movie_ask' });
          } else if (mv.asker !== ws) {
            convertPairToMovieRoom(mv.asker, ws);
          }
          break;
        }
        case 'movie_answer': {
          if (!ws.partner || !ws.pair || ws.pair.kind !== 'chat') return;
          const mv = ws.pair.movie;
          if (!mv.asker || mv.asker === ws) return;
          if (m.ok) {
            convertPairToMovieRoom(mv.asker, ws);
          } else {
            mv.declined = true;
            const asker = mv.asker;
            mv.asker = null;
            send(asker, { t: 'movie_no' });
          }
          break;
        }
        case 'yt_ask': {
          const r = ws.movieRoom; if (!r || typeof m.v !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(m.v)) return;
          if (r.members.length === 1 || !r.state.videoId) {
            clearMoviePending(r);
            r.state = { videoId: m.v, time: 0, playing: true, updatedAt: now };
            if (ws.partner) send(ws.partner, { t: 'yt_load', v: m.v });
            send(ws, { t: 'yt_load', v: m.v });
            return;
          }
          clearMoviePending(r);
          r.pending = {
            v: m.v,
            requester: ws,
            timer: setTimeout(() => { r.pending = null; }, 30000)
          };
          if (ws.partner) send(ws.partner, { t: 'yt_ask', v: m.v });
          break;
        }
        case 'yt_allow': {
          const r = ws.movieRoom; if (!r || !r.pending || r.pending.requester === ws) return;
          const v = r.pending.v;
          clearMoviePending(r);
          r.state = { videoId: v, time: 0, playing: true, updatedAt: now };
          for (const mem of r.members) send(mem, { t: 'yt_load', v });
          break;
        }
        case 'yt_deny': {
          const r = ws.movieRoom; if (!r || !r.pending || r.pending.requester === ws) return;
          const req = r.pending.requester;
          clearMoviePending(r);
          send(req, { t: 'yt_deny' });
          break;
        }
        case 'yt_load':
        case 'yt_play':
        case 'yt_pause':
        case 'yt_seek':
        case 'yt_hb': { // Movie Room: persistent state + rate guard + host heartbeat
          const r = ws.movieRoom; if (!r) return;
          if (m.t === 'yt_load') {
            if (typeof m.v !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(m.v)) return;
            // Server enforces: with 2 people and an existing video, direct yt_load is ignored (must use yt_ask)
            if (r.members.length === 2 && r.state.videoId) return;
            clearMoviePending(r);
            r.state = { videoId: m.v, time: 0, playing: true, updatedAt: now };
            if (ws.partner) send(ws.partner, { t: 'yt_load', v: m.v });
            return;
          }
          const ts = +m.ts; if (!isFinite(ts) || ts < 0 || ts > 259200) return;
          const cleanTs = Math.round(ts * 10) / 10;
          if (m.t === 'yt_hb') {
            if (ws.id !== roomHostUid(r) || !r.state.videoId) return;
            r.state.time = cleanTs; r.state.updatedAt = now;
            if (ws.partner) send(ws.partner, { t: 'yt_hb', ts: cleanTs });
            return;
          }
          // Rate guard: >5 control events in 5s from one phone -> ignore & send authoritative state
          ws.ytEvents = ws.ytEvents.filter(t => now - t < 5000);
          if (ws.ytEvents.length >= 5) {
            return send(ws, { t: 'yt_state', slow: 1, videoId: r.state.videoId, time: currentRoomTime(r), playing: r.state.playing });
          }
          ws.ytEvents.push(now);
          if (now - (ws.lastYt || 0) < 120) return;
          ws.lastYt = now;
          if (m.t === 'yt_play') { r.state.playing = true; r.state.time = cleanTs; r.state.updatedAt = now; }
          else if (m.t === 'yt_pause') { r.state.playing = false; r.state.time = cleanTs; r.state.updatedAt = now; }
          else if (m.t === 'yt_seek') { r.state.time = cleanTs; r.state.updatedAt = now; }
          if (ws.partner) send(ws.partner, { t: m.t, ts: cleanTs });
          break;
        }
        case 'meme_sfx': { // Adda meme sound: only an id travels, the room has one shared 15 second cooldown
          const r = ws.room; if (!r || typeof m.id !== 'string' || !MEME_IDS.has(m.id)) return;
          if (addaSoundsPaused) return send(ws, { t: 'meme_paused' });
          if (now < r.memeUntil) return send(ws, { t: 'meme_cd', ms: r.memeUntil - now });
          r.memeUntil = now + MEME_CD_MS;
          const o = JSON.stringify({ t: 'meme_sfx', id: m.id, nick: ws.nick, cd: MEME_CD_MS });
          for (const x of r.members) if (x.readyState === 1) x.send(o);
          break;
        }
        case 'greport_voice': { // 3 different people report a voice note in Adda: it disappears for everyone, sender is banned 24h
          const r = ws.room; if (!r || typeof m.id !== 'string') return;
          const v = r.voices.get(m.id); if (!v || v.tok === ws.tok || v.reporters.has(ws.tok)) return;
          v.reporters.add(ws.tok); rollDay(); S.dayReports++; logEvent('report', 'voice report (' + v.reporters.size + '/3)', shortId(v.tok));
          if (v.reporters.size >= VOICE_REPORTS_TO_REMOVE) {
            r.voices.delete(m.id); toRoom(r, { t: 'voice_removed', id: m.id });
            banUser({ tok: v.tok, ip: v.ip }, 'group voice 3-report');
          }
          break;
        }
        case 'greport': { // report one person inside an Adda room (including recently left, bound to uid)
          if (!ws.room) return;
          for (const t of ws.room.members) if (t.id === m.uid) { addReport(t, ws.tok, m.reason); return; }
          const left = ws.room.recentLeft && ws.room.recentLeft.get(m.uid);
          if (left && now - left.at <= ADDA_POST_LEAVE_MS) addReport({ tok: left.tok, ip: left.ip }, ws.tok, m.reason);
          break;
        }
      }
    } catch (e) { console.error('handler error:', e && e.message); } // never crash, never show details
  });

  ws.on('close', () => {
    leaveAll(ws); scheduleOnline();
    const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
  });
  ws.on('error', () => {});
});

// keep connections alive, drop dead ones, and disconnect people who are idle for 5 minutes
// (exempt Movie Room users while video is playing; paused/empty Movie Rooms clean up after 25 minutes)
setInterval(() => {
  const now = Date.now();
  wss.clients.forEach(c => {
    if (!c.isAlive) return c.terminate();
    c.isAlive = false; c.ping();
    if (c.movieRoom) {
      if (c.movieRoom.state.playing) return;
      if (now - c.lastAct > MOVIE_IDLE_MS) { send(c, { t: 'idle' }); c.close(4001, 'idle'); }
      return;
    }
    if (now - c.lastAct > IDLE_MS) { send(c, { t: 'idle' }); c.close(4001, 'idle'); }
  });
}, Math.min(30000, Math.max(500, IDLE_MS / 2)));

// online counters for everybody every 10 seconds (the text is made once, then sent to all)
setInterval(() => { // the 10-second batch: the only broadcast when 200 or more people are online
  if (wss.clients.size >= INSTANT_BELOW) broadcastOnline();
}, BROADCAST_MS);

process.on('uncaughtException', (e) => console.error('uncaughtException:', e && e.message));
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e && e.message));
process.on('SIGTERM', () => { wss.clients.forEach(c => c.close(1001)); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });

server.listen(PORT, '0.0.0.0', () => console.log('Stranger Talk BD running on http://localhost:' + PORT));
