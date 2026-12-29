// Stranger Talk BD v3 - anonymous random chat server (Node.js + ws).
// No database. Chats are never saved. Everything here lives in memory only.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { hasLink, hasPhone, cleanText, normalizeText, tokensOf, hasFuzzyBadWord } = require('./public/rules.js');
const db = require('./db.js');

/* ====================== settings (all can be changed with environment variables) ====================== */
const PORT = process.env.PORT || 3000;
const YT_API_KEY = (process.env.YT_API_KEY || '').trim();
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
const MEDIA_MAX_CHARS = 135000;     // ~100 KB photo file after base64
const VOICE_MAX_CHARS = Math.round(1.8 * 1024 * 1024); // ~1.35 MB raw / ~1.8 MB base64 for iOS AAC voice notes
const PHOTO_PER_DAY = 1;            // 1 photo per 24 hours (1-to-1 only)
const PHOTO_IP_CAP = 30;            // safety cap per IP (mobile data shares IPs, so this is generous)
const PHOTO_UNLOCK_MS = 30000;      // photo unlocks after 30 seconds ...
const PHOTO_UNLOCK_MSGS = 5;        // ... or after 5 messages
const SKIP_DELAY_MS = 2000;         // Next/Skip works only 2 seconds after a match
const IDLE_MS = +process.env.IDLE_MS || 5 * 60 * 1000; // disconnect after 5 minutes of no activity
const MOVIE_IDLE_MS = 25 * 60 * 1000; // Movie Room paused/empty idle cleanup (25 minutes)
const ADDA_IDLE_MS = 25 * 60 * 1000;  // Adda quiet readers idle timeout (25 minutes)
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
const GKEYS = ['td']; // Truth & Dare only (with Suggestion button)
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
    if (handleAuth(req, res, origin, url)) return;                // optional username/password accounts
    if (handleYtApi(req, res, origin, url)) return;               // YouTube Data API v3 playlists & 24h cached search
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
        const html = data.toString('utf8').split('{{ORIGIN}}').join(origin).split('{{EMAIL}}').join(CONTACT_EMAIL).split('{{ONLINE}}').join(String(Math.max(1, publicOnline())));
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
const movieRooms = new Map();     // Movie rooms: id -> { id, members:[], state:{videoId,time,playing,updatedAt}, pending:null, fromChat:false, isPrivate:false, privateCode:null, privateTimer:null, privateExp:0 }
const privateMovieRooms = new Map(); // code -> movieRoom
const PRIVATE_ROOM_MS = 10 * 60 * 1000;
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
const onlineUsers = new Map();    // userId -> Set<ws> (lightweight live presence in RAM)
const authHits = new Map();       // ip -> { n, t0 } rate limit for signup/login
const pendingInvites = new Map(); // "fromId:toId" -> { kind, expiresAt }
const lastSeenMap = new Map();    // userId -> last_seen_at ms
const lastSeenDbWrite = new Map(); // userId -> last DB write ms
const VISITOR_SALT = crypto.createHash('sha256').update(String(process.env.ADMIN_PASSWORD || 'stb_visitor_salt')).digest('hex').slice(0, 16);
const hashIp = (ip) => crypto.createHash('sha256').update(VISITOR_SALT + ':' + String(ip || '')).digest('hex').slice(0, 32);
let todayVisitorDay = bdDay();
const todayVisitors = new Set();
let deltas = { chats: 0, msgs: 0, movies: 0, voices: 0, addaMsgs: 0 };
async function flushDeltas() {
  const d = deltas;
  if (!d.chats && !d.msgs && !d.movies && !d.voices && !d.addaMsgs) return;
  deltas = { chats: 0, msgs: 0, movies: 0, voices: 0, addaMsgs: 0 };
  try { await db.flushLifetimeDeltas(d); }
  catch (e) {
    deltas.chats += d.chats; deltas.msgs += d.msgs; deltas.movies += d.movies;
    deltas.voices += d.voices; deltas.addaMsgs += d.addaMsgs;
    console.error('flushLifetimeDeltas error:', e && e.message);
  }
}
setInterval(() => {
  flushDeltas();
  const d = bdDay();
  if (d !== todayVisitorDay) {
    todayVisitorDay = d; todayVisitors.clear();
    const cut = new Date(Date.now() + 6 * 3600 * 1000 - 7 * 86400 * 1000).toISOString().slice(0, 10);
    db.pruneDailyVisitors(cut).catch(() => {});
  }
}, 60000);
const unfriendCooldowns = new Map(); // "minId:maxId" -> untilTs
const pairKeyId = (a, b) => Math.min(a, b) + ':' + Math.max(a, b);
function notifyActivePairFriendState(u1Id, u2Id, isFriend) {
  const s1 = onlineUsers.get(u1Id);
  if (!s1) return;
  for (const c of s1) {
    if (c.readyState === 1 && c.partner && c.partner.user && c.partner.user.id === u2Id) {
      send(c, { t: 'friend_chat_state', isFriend: !!isFriend });
      send(c.partner, { t: 'friend_chat_state', isFriend: !!isFriend });
    }
  }
}
const mvGrace = new Map();        // tok -> { room, timer } (25s reconnect grace for mobile app-switch)
const sessionGrace = new Map();   // tok -> { kind:'chat'|'adda', ... , timer } (25s grace on unexpected drop)
function clearGrace(tok) {
  if (!tok) return;
  if (mvGrace.has(tok)) {
    const g = mvGrace.get(tok);
    clearTimeout(g.timer);
    if (g.room && g.room.graceTok === tok) g.room.graceTok = null;
    mvGrace.delete(tok);
  }
  if (sessionGrace.has(tok)) {
    clearTimeout(sessionGrace.get(tok).timer);
    sessionGrace.delete(tok);
  }
}
function getMoviePartner(ws) {
  const r = ws && ws.movieRoom; if (!r) return null;
  const other = r.members.find(x => x && x !== ws && x.readyState === 1 && x.movieRoom === r) || null;
  if (other) { ws.partner = other; other.partner = ws; }
  else ws.partner = null;
  return other;
}

/* ====================== YouTube Data API v3 (Playlists + 24h Search Cache) ====================== */
const YT_PLAYLISTS = {
  music: { label: 'Bangla Music', id: 'PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI', fallback: [
    { v: 'dQw4w9WgXcQ', title: 'Rick Astley - Never Gonna Give You Up' },
    { v: 'kJQP7kiw5Fk', title: 'Luis Fonsi - Despacito' },
    { v: 'JGwWNGJdvx8', title: 'Ed Sheeran - Shape of You' }
  ]},
  lofi: { label: 'Lo-Fi Adda', id: 'PLOzDu-MXXLliO9fBNZOQTBDddoA3FzZUo', fallback: [
    { v: 'jfKfPfyJRdk', title: 'lofi hip hop radio - beats to relax/study to' },
    { v: '5qap5aO4i9A', title: 'lofi hip hop radio - chill beats' }
  ]},
  natok: { label: 'Comedy / Natok', id: 'PLw-VjHDlEOgtl4ld-690_5g-x_r_f_f_t', fallback: [
    { v: '9bZkp7q19f0', title: 'PSY - GANGNAM STYLE' },
    { v: 'OPf0YbXqDm0', title: 'Mark Ronson - Uptown Funk' }
  ]},
  podcast: { label: 'Podcast', id: 'PLrEnWoR732-BHrPp_Pm8_VleD68f9s14-', fallback: [
    { v: 'arj7oStGLkU', title: 'Tim Urban: Inside the mind of a master procrastinator | TED' },
    { v: '8jPQjjsBbIc', title: 'How to stay calm when you know you will be stressed | TED' }
  ]}
};
const ytPlaylistCache = new Map(); // cat -> { items, exp } (12h cache)
const ytSearchCache = new Map();   // queryLower -> { items, exp } (24h cache)
let ytQuotaExhaustedUntil = 0;

function httpsGetJson(urlStr) {
  return new Promise((res, rej) => {
    https.get(urlStr, { timeout: 6000 }, r => {
      let buf = '';
      r.on('data', d => { buf += d; if (buf.length > 200000) r.destroy(); });
      r.on('end', () => {
        try { res({ status: r.statusCode, data: JSON.parse(buf) }); } catch (e) { rej(e); }
      });
    }).on('error', rej);
  });
}

function handleYtApi(req, res, origin, url) {
  if (!url.startsWith('/api/yt/')) return false;
  if (req.method !== 'GET') { sendJson(req, res, origin, { ok: false }); return true; }
  const fullUrl = new URL(req.url, 'http://localhost');
  const now = Date.now();

  if (url === '/api/yt/playlists') {
    const cat = String(fullUrl.searchParams.get('cat') || 'music').toLowerCase();
    const cfg = YT_PLAYLISTS[cat] || YT_PLAYLISTS.music;
    const cached = ytPlaylistCache.get(cat);
    if (cached && cached.exp > now) {
      sendJson(req, res, origin, { ok: true, cat, items: cached.items });
      return true;
    }
    if (!YT_API_KEY || now < ytQuotaExhaustedUntil) {
      sendJson(req, res, origin, { ok: true, cat, items: cfg.fallback, fallback: true });
      return true;
    }
    const apiUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=10&playlistId=${encodeURIComponent(cfg.id)}&key=${encodeURIComponent(YT_API_KEY)}`;
    httpsGetJson(apiUrl).then(({ status, data }) => {
      if (status === 403) ytQuotaExhaustedUntil = Date.now() + 6 * 3600 * 1000;
      const items = (status === 200 && Array.isArray(data.items))
        ? data.items.map(it => ({
            v: it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId,
            title: it.snippet && it.snippet.title
          })).filter(x => x.v && /^[A-Za-z0-9_-]{11}$/.test(x.v) && x.title !== 'Deleted video' && x.title !== 'Private video')
        : [];
      if (items.length) {
        ytPlaylistCache.set(cat, { items, exp: Date.now() + 12 * 3600 * 1000 });
        sendJson(req, res, origin, { ok: true, cat, items });
      } else {
        sendJson(req, res, origin, { ok: true, cat, items: cfg.fallback, fallback: true });
      }
    }).catch(() => sendJson(req, res, origin, { ok: true, cat, items: cfg.fallback, fallback: true }));
    return true;
  }

  if (url === '/api/yt/search') {
    const q = String(fullUrl.searchParams.get('q') || '').trim().slice(0, 60);
    if (!q) { sendJson(req, res, origin, { ok: false, items: [] }); return true; }
    const key = q.toLowerCase();
    const cached = ytSearchCache.get(key);
    if (cached && cached.exp > now) {
      sendJson(req, res, origin, { ok: true, items: cached.items, cached: true });
      return true;
    }
    if (!YT_API_KEY || now < ytQuotaExhaustedUntil) {
      sendJson(req, res, origin, { ok: false, quota: true, msg: 'Search unavailable right now — use Ready Playlists or paste a link!' });
      return true;
    }
    const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(q)}&key=${encodeURIComponent(YT_API_KEY)}`;
    httpsGetJson(apiUrl).then(({ status, data }) => {
      if (status === 403) {
        ytQuotaExhaustedUntil = Date.now() + 6 * 3600 * 1000;
        return sendJson(req, res, origin, { ok: false, quota: true, msg: 'Daily search limit reached — use Ready Playlists or paste a link!' });
      }
      const items = (status === 200 && Array.isArray(data.items))
        ? data.items.map(it => ({
            v: it.id && it.id.videoId,
            title: it.snippet && it.snippet.title
          })).filter(x => x.v && /^[A-Za-z0-9_-]{11}$/.test(x.v))
        : [];
      if (ytSearchCache.size >= 200) ytSearchCache.delete(ytSearchCache.keys().next().value);
      ytSearchCache.set(key, { items, exp: Date.now() + 24 * 3600 * 1000 });
      sendJson(req, res, origin, { ok: true, items });
    }).catch(() => sendJson(req, res, origin, { ok: false, msg: 'Search failed — try Ready Playlists or paste a link!' }));
    return true;
  }

  sendJson(req, res, origin, { ok: false });
  return true;
}

function userStatus(userId) {
  const set = onlineUsers.get(userId);
  if (!set || !set.size) return 'offline';
  let st = 'free';
  for (const c of set) {
    if (c.readyState !== 1) continue;
    if (c.movieRoom) return 'movie';
    if (c.room) st = 'adda';
    else if ((c.partner || c.bot) && st === 'free') st = 'chat';
  }
  return st;
}
function setSocketUser(ws, user) {
  const prevId = ws.user && ws.user.id;
  if (prevId) {
    const set = onlineUsers.get(prevId);
    if (set) { set.delete(ws); if (!set.size) onlineUsers.delete(prevId); }
    if (!onlineUsers.has(prevId) && (!user || prevId !== user.id)) {
      const now = Date.now();
      lastSeenMap.set(prevId, now);
      if (now - (lastSeenDbWrite.get(prevId) || 0) >= 30000) {
        lastSeenDbWrite.set(prevId, now);
        db.updateLastSeen(prevId, now).catch(() => {});
      }
    }
  }
  ws.user = user || null;
  if (user && user.id) {
    let set = onlineUsers.get(user.id);
    if (!set) { set = new Set(); onlineUsers.set(user.id, set); }
    set.add(ws);
  }
  if (prevId && (!user || prevId !== user.id)) notifyFriendsStatus(prevId);
}
function cancelOutgoingInvites(userId) {
  if (!userId) return;
  const prefix = userId + ':';
  for (const k of [...pendingInvites.keys()]) {
    if (k.startsWith(prefix)) {
      const toId = +k.slice(prefix.length);
      pendingInvites.delete(k);
      sendToUser(toId, { t: 'friend_invite_cancelled', fromId: userId });
      sendToUser(userId, { t: 'friend_invite_clear', toUserId: toId });
    }
  }
}
function sendToUser(userId, obj) {
  const set = onlineUsers.get(userId);
  if (!set) return false;
  let sent = 0;
  for (const c of set) if (c.readyState === 1) { send(c, obj); sent++; }
  return sent > 0;
}
function areInSameRoom(u1Id, u2Id) {
  const s1 = onlineUsers.get(u1Id), s2 = onlineUsers.get(u2Id);
  if (!s1 || !s2) return false;
  for (const a of s1) {
    if (a.readyState !== 1) continue;
    for (const b of s2) {
      if (b.readyState !== 1) continue;
      if (a.partner === b || (a.movieRoom && a.movieRoom === b.movieRoom) || (a.room && a.room === b.room)) return true;
    }
  }
  return false;
}
async function pushFriendsList(userId) {
  if (!userId) return;
  try {
    const data = await db.listFriends(userId);
    const serverNow = Date.now();
    data.friends = data.friends.map(f => {
      const status = userStatus(f.id);
      const online = status !== 'offline';
      return {
        id: f.id, uname: f.uname, online, status,
        inSameRoom: areInSameRoom(userId, f.id),
        last_seen_at: online ? null : (lastSeenMap.get(f.id) || f.last_seen_at || null)
      };
    });
    sendToUser(userId, { t: 'friends_list', serverNow, friends: data.friends, incoming: data.incoming, outgoing: data.outgoing });
  } catch (e) { console.error('friends_list error:', e && e.message); }
}
function notifyFriendsStatus(userId) {
  if (!userId) return;
  db.listFriends(userId).then(data => {
    for (const f of data.friends) {
      if (onlineUsers.has(f.id)) pushFriendsList(f.id);
    }
  }).catch(() => {});
}
function validUsername(u) {
  const s = String(u || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(s)) return 'Username must be 3-20 characters (letters, numbers, _)';
  if (hasBadWord(s)) return 'Please choose a respectful username';
  return null;
}
function authRateOk(ip) {
  const now = Date.now();
  let h = authHits.get(ip); if (!h || now - h.t0 > 60000) { h = { n: 0, t0: now }; authHits.set(ip, h); }
  return ++h.n <= 20;
}
function handleAuth(req, res, origin, url) {
  if (!url.startsWith('/api/auth/')) return false;
  const jsonRes = (code, obj) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, secHeaders(origin))); res.end(JSON.stringify(obj)); };
  const readBody = (cb) => {
    let body = ''; req.on('data', d => { body += d; if (body.length > 2048) req.destroy(); });
    req.on('end', () => { try { cb(JSON.parse(body) || {}); } catch { cb({}); } });
  };
  const ip = clientIp(req);
  if (req.method === 'GET' && url === '/api/auth/me') {
    const tok = String(req.headers['x-auth'] || '');
    db.getUserByToken(tok).then(u => jsonRes(200, { ok: !!u, user: u })).catch(() => jsonRes(500, { ok: false }));
    return true;
  }
  if (req.method !== 'POST') { jsonRes(405, { ok: false }); return true; }
  if (!authRateOk(ip)) { jsonRes(429, { ok: false, error: 'Too many attempts. Please wait a minute.' }); return true; }

  if (url === '/api/auth/signup') {
    readBody(async j => {
      const err = validUsername(j.username);
      if (err) return jsonRes(400, { ok: false, error: err });
      const pw = String(j.password || '');
      if (pw.length < 4 || pw.length > 64) return jsonRes(400, { ok: false, error: 'Password must be 4-64 characters' });
      try {
        const r = await db.createUser(j.username, pw);
        if (r.error === 'taken') return jsonRes(409, { ok: false, error: 'Username is already taken' });
        jsonRes(200, { ok: true, user: r.user, token: r.token, recoveryCode: r.recoveryCode });
      } catch { jsonRes(500, { ok: false, error: 'Could not create account' }); }
    });
    return true;
  }
  if (url === '/api/auth/login') {
    readBody(async j => {
      try {
        const r = await db.loginUser(j.username, j.password);
        if (!r) return jsonRes(401, { ok: false, error: 'Wrong username or password' });
        jsonRes(200, { ok: true, user: r.user, token: r.token });
      } catch { jsonRes(500, { ok: false, error: 'Login failed' }); }
    });
    return true;
  }
  if (url === '/api/auth/reset') {
    readBody(async j => {
      const pw = String(j.password || '');
      if (pw.length < 4 || pw.length > 64) return jsonRes(400, { ok: false, error: 'Password must be 4-64 characters' });
      try {
        const r = await db.resetPassword(j.username, j.recoveryCode, pw);
        if (!r) return jsonRes(401, { ok: false, error: 'Invalid username or recovery code' });
        jsonRes(200, { ok: true, user: r.user, token: r.token });
      } catch { jsonRes(500, { ok: false, error: 'Reset failed' }); }
    });
    return true;
  }
  if (url === '/api/auth/logout') {
    readBody(async j => {
      await db.logoutToken(String(j.token || req.headers['x-auth'] || '')).catch(() => {});
      jsonRes(200, { ok: true });
    });
    return true;
  }
  if (url === '/api/auth/delete') {
    readBody(async j => {
      const authHdr = String(req.headers.authorization || '');
      const tok = String(req.headers['x-auth'] || (authHdr.startsWith('Bearer ') ? authHdr.slice(7) : '') || j.token || '');
      try {
        const user = await db.getUserByToken(tok);
        if (!user) return jsonRes(401, { ok: false, error: 'Not logged in' });
        const r = await db.deleteAccount(user.id, String(j.password || ''));
        if (!r.ok) return jsonRes(403, { ok: false, error: r.error || 'Incorrect password' });
        for (const k of pendingInvites.keys()) {
          if (k.startsWith(user.id + ':') || k.endsWith(':' + user.id)) pendingInvites.delete(k);
        }
        const live = onlineUsers.get(user.id);
        if (live) {
          for (const c of Array.from(live)) {
            c.explicitLeave = true; leaveAll(c, false); c.explicitLeave = false;
            setSocketUser(c, null);
            send(c, { t: 'auth_ok', user: null });
            send(c, { t: 'account_deleted' });
          }
        }
        for (const fid of (r.friendIds || [])) {
          if (onlineUsers.has(fid)) { pushFriendsList(fid); notifyFriendsStatus(fid); }
        }
        jsonRes(200, { ok: true });
      } catch { jsonRes(500, { ok: false, error: 'Could not delete account' }); }
    });
    return true;
  }
  jsonRes(404, { ok: false }); return true;
}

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
    const st = adminStats();
    db.getLifetimeStats(bdDay()).then(lt => {
      st.lifetime = {
        unique_visitors: (lt.unique_visitors || 0),
        today_visitors: (lt.today_visitors || 0),
        total_chats: (lt.total_chats || 0) + deltas.chats,
        total_messages: (lt.total_messages || 0) + deltas.msgs,
        total_movie_rooms: (lt.total_movie_rooms || 0) + deltas.movies,
        total_voice_notes: (lt.total_voice_notes || 0) + deltas.voices,
        total_adda_msgs: (lt.total_adda_msgs || 0) + deltas.addaMsgs,
        total_accounts: (lt.total_accounts || 0)
      };
      adminJson(res, origin, 200, st);
    }).catch(() => adminJson(res, origin, 200, st));
    return true;
  }
  if (sub === '/api/admin/accounts' && req.method === 'GET') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    const uObj = new URL(req.url || '/', 'http://localhost');
    const q = uObj.searchParams.get('q') || '';
    const page = +(uObj.searchParams.get('page') || 1);
    const limit = +(uObj.searchParams.get('limit') || 50);
    const todayStartMs = Date.now() - ((Date.now() + 6 * 3600 * 1000) % DAY_MS);
    db.listAccounts(q, page, limit, todayStartMs).then(data => {
      adminJson(res, origin, 200, Object.assign({ ok: true }, data));
    }).catch(e => {
      console.error('admin accounts error:', e && e.message);
      adminJson(res, origin, 500, { ok: false, error: 'Failed to load accounts' });
    });
    return true;
  }
  if (isPost && sub === '/api/admin/account/delete') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', async () => {
      let j = {}; try { j = JSON.parse(body) || {}; } catch {}
      try {
        const r = await db.adminDeleteAccount({ userId: j.userId, uname: j.uname });
        if (!r.ok) return adminJson(res, origin, 404, { ok: false, error: r.error || 'User not found' });
        for (const k of [...pendingInvites.keys()]) {
          if (k.startsWith(r.userId + ':') || k.endsWith(':' + r.userId)) pendingInvites.delete(k);
        }
        const live = onlineUsers.get(r.userId);
        if (live) {
          for (const c of [...live]) {
            c.explicitLeave = true; leaveAll(c, false); c.explicitLeave = false;
            setSocketUser(c, null);
            send(c, { t: 'auth_ok', user: null });
            send(c, { t: 'account_deleted' });
          }
        }
        for (const fid of (r.friendIds || [])) {
          if (onlineUsers.has(fid)) { pushFriendsList(fid); notifyFriendsStatus(fid); }
        }
        logEvent('account', 'admin deleted account', r.uname);
        adminJson(res, origin, 200, { ok: true, uname: r.uname });
      } catch (e) {
        console.error('admin delete error:', e && e.message);
        adminJson(res, origin, 500, { ok: false, error: 'Delete failed' });
      }
    });
    return true;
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
  if (isPost && sub === '/api/account/reset') {
    if (!ajax || !adminAuthed(req)) { adminJson(res, origin, 401, { ok: false }); return true; }
    let body = ''; req.on('data', d => { body += d; if (body.length > 1000) req.destroy(); });
    req.on('end', async () => {
      let j = {}; try { j = JSON.parse(body) || {}; } catch {}
      try {
        const r = await db.adminResetAccount(j.username, j.tempPassword);
        if (!r) return adminJson(res, origin, 404, { ok: false, error: 'User not found' });
        const live = onlineUsers.get(r.user.id);
        if (live) {
          for (const c of [...live]) { setSocketUser(c, null); send(c, { t: 'auth_ok', user: null }); }
        }
        logEvent('account', 'admin reset account password', r.user.uname);
        adminJson(res, origin, 200, { ok: true, uname: r.user.uname, tempPassword: r.tempPassword, recoveryCode: r.recoveryCode });
      } catch {
        adminJson(res, origin, 500, { ok: false, error: 'Reset failed' });
      }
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
  maxPayload: Math.round(2.5 * 1024 * 1024), // 2.5 MB: fits 1.8 MB base64 iOS voice notes without 1009 disconnect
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
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : GKEYS[0];
};
const currentRoomTime = (r) => {
  if (!r || !r.state.videoId) return 0;
  return Math.max(0, Math.round((r.state.time + (r.state.playing ? (Date.now() - r.state.updatedAt) / 1000 : 0)) * 10) / 10);
};
const roomHostUid = (r) => r.members.length ? Math.min(...r.members.map(m => m.id)) : 0;
function clearMoviePending(r) {
  if (r && r.pending) { clearTimeout(r.pending.timer); r.pending = null; }
}
function clearPrivateRoom(r, notifyExpired = false) {
  if (!r) return;
  if (r.privateTimer) { clearTimeout(r.privateTimer); r.privateTimer = null; }
  if (r.privateCode) { privateMovieRooms.delete(r.privateCode); r.privateCode = null; }
  const wasPriv = !!r.isPrivate;
  r.isPrivate = false; r.privateExp = 0;
  if (notifyExpired && wasPriv) {
    for (const m of r.members) if (m && m.readyState === 1) send(m, { t: 'mv_private', isPrivate: false, expired: true });
  }
}
function armPrivateTimer(r) {
  if (!r) return;
  if (r.privateTimer) { clearTimeout(r.privateTimer); r.privateTimer = null; }
  if (!r.isPrivate || r.members.length >= 2) { r.privateExp = 0; return; }
  r.privateExp = Date.now() + PRIVATE_ROOM_MS;
  r.privateTimer = setTimeout(() => {
    r.privateTimer = null;
    if (movieRooms.has(r.id) && r.isPrivate && r.members.length < 2) clearPrivateRoom(r, true);
  }, PRIVATE_ROOM_MS);
}
function pruneMovieRooms() {
  for (const [id, r] of movieRooms) {
    r.members = r.members.filter(m => m && m.readyState === 1 && m.movieRoom === r);
    if (r.members.length === 0 && !r.graceTok) { clearMoviePending(r); clearPrivateRoom(r, false); movieRooms.delete(id); }
  }
}
function leaveMovieRoom(c, notify = true) {
  const r = c.movieRoom; if (!r) return;
  c.movieRoom = null; c.partner = null; c.pair = null;
  if (r.graceTok === c.tok) r.graceTok = null;
  r.members = r.members.filter(m => m && m !== c && m.readyState === 1);
  if (r.pending && r.pending.requester === c) clearMoviePending(r);
  if (r.members.length === 0 && !r.graceTok) {
    clearMoviePending(r);
    clearPrivateRoom(r, false);
    movieRooms.delete(r.id);
    if (c.user) notifyFriendsStatus(c.user.id);
    return;
  }
  const rem = r.members[0];
  const now = Date.now();
  if (r.state.videoId) {
    r.state.time = currentRoomTime(r);
    r.state.playing = false;
    r.state.updatedAt = now;
  }
  if (rem) {
    rem.partner = null; rem.pair = null;
    rem.last = { tok: c.tok, ip: c.ip, uid: c.id, userId: c.user ? c.user.id : null, at: now, reported: false };
    c.last = { tok: rem.tok, ip: rem.ip, uid: rem.id, userId: rem.user ? rem.user.id : null, at: now, reported: false };
    c.recent.set(rem.id, now); rem.recent.set(c.id, now);
    if (notify) send(rem, { t: 'mv_partner_left', hostUid: rem.id });
    if (r.isPrivate) armPrivateTimer(r);
    if (rem.user) notifyFriendsStatus(rem.user.id);
  }
  if (c.user) notifyFriendsStatus(c.user.id);
}
function unpair(c, notify = true) {
  if (c.bot) { endBotChat(c, false); return; }
  if (c.movieRoom) { leaveMovieRoom(c, notify); return; }
  const p = c.partner;
  if (c.pair && c.pair.movie && c.pair.movie.timer) { clearTimeout(c.pair.movie.timer); c.pair.movie.timer = null; }
  c.partner = null; c.pair = null;
  if (p) {
    const now = Date.now();
    c.last = { tok: p.tok, ip: p.ip, uid: p.id, userId: p.user ? p.user.id : null, at: now, reported: false }; // lets the victim report/friend this person for 3 minutes
    p.last = { tok: c.tok, ip: c.ip, uid: c.id, userId: c.user ? c.user.id : null, at: now, reported: false };
    c.recent.set(p.id, now); p.recent.set(c.id, now);
    p.partner = null; p.pair = null;
    if (notify) send(p, { t: 'partner_left' });
    if (p.user) notifyFriendsStatus(p.user.id);
  }
  if (c.user) notifyFriendsStatus(c.user.id);
}
const compatible = (a, b) => a !== b && !a.blocked.has(b.id) && !b.blocked.has(a.id)
  && (Date.now() - (a.recent.get(b.id) || 0) > RECENT_MS);
function createMovieRoom(a, b, fromChat = false) {
  const r = {
    id: nextMovieRoom++,
    members: [a, b],
    state: { videoId: null, time: 0, playing: false, updatedAt: Date.now() },
    pending: null,
    hostOnly: false,
    queue: [],
    graceTok: null,
    fromChat,
    isPrivate: false,
    privateCode: null,
    privateTimer: null,
    privateExp: 0
  };
  movieRooms.set(r.id, r);
  a.movieRoom = r; b.movieRoom = r;
  a.partner = b; b.partner = a;
  a.pair = null; b.pair = null;
  a.last = null; b.last = null;
  rollDay(); S.chats++; S.dayChats++; S.movieToday++; S.movieBoot++; deltas.movies++;
  if (a.user) cancelOutgoingInvites(a.user.id);
  if (b.user) cancelOutgoingInvites(b.user.id);
  const hostUid = roomHostUid(r);
  if (fromChat) {
    send(a, { t: 'to_movie', hostUid, members: 2, hostOnly: false, queue: [] });
    send(b, { t: 'to_movie', hostUid, members: 2, hostOnly: false, queue: [] });
  } else {
    send(a, { t: 'matched', kind: 'movie', hostUid, members: 2, hostOnly: false, queue: [], state: null, canFriend: true });
    send(b, { t: 'matched', kind: 'movie', hostUid, members: 2, hostOnly: false, queue: [], state: null, canFriend: true });
  }
  if (a.user && b.user) {
    db.areFriends(a.user.id, b.user.id).then(ok => {
      if (ok && a.movieRoom === r && b.movieRoom === r) {
        send(a, { t: 'friend_chat_state', isFriend: true });
        send(b, { t: 'friend_chat_state', isFriend: true });
      }
    }).catch(() => {});
  }
  if (a.user) notifyFriendsStatus(a.user.id);
  if (b.user) notifyFriendsStatus(b.user.id);
}
function joinMovieRoom(r, c) {
  r.members = r.members.filter(x => x && x !== c && x.readyState === 1);
  const existing = r.members[0] || null;
  r.members.push(c);
  if (r.isPrivate && r.members.length >= 2 && r.privateTimer) { clearTimeout(r.privateTimer); r.privateTimer = null; r.privateExp = 0; }
  c.movieRoom = r; c.partner = existing; if (existing) existing.partner = c;
  c.pair = null; if (existing) existing.pair = null;
  c.last = null; if (existing) existing.last = null;
  rollDay(); S.chats++; S.dayChats++; S.movieToday++; S.movieBoot++;
  if (existing) { deltas.movies++; if (existing.user) cancelOutgoingInvites(existing.user.id); }
  if (c.user && existing) cancelOutgoingInvites(c.user.id);
  const hostUid = roomHostUid(r);
  if (r.state.videoId) {
    r.state.time = currentRoomTime(r);
    r.state.playing = false;
    r.state.updatedAt = Date.now();
  }
  const st = r.state.videoId ? { videoId: r.state.videoId, time: r.state.time, playing: false } : null;
  send(c, { t: 'matched', kind: 'movie', hostUid, members: r.members.length, hostOnly: !!r.hostOnly, queue: r.queue || [], state: st, canFriend: !!existing, isPrivate: !!r.isPrivate, privateCode: r.privateCode || null });
  if (existing) {
    send(existing, { t: 'mv_joined', hostUid, members: r.members.length, canFriend: true, isPrivate: !!r.isPrivate, privateCode: r.privateCode || null, paused: true, time: r.state.videoId ? r.state.time : 0 });
    if (c.user && existing.user) {
      db.areFriends(c.user.id, existing.user.id).then(ok => {
        if (ok && c.movieRoom === r && existing.movieRoom === r) {
          send(c, { t: 'friend_chat_state', isFriend: true });
          send(existing, { t: 'friend_chat_state', isFriend: true });
        }
      }).catch(() => {});
    }
  }
  if (c.user) notifyFriendsStatus(c.user.id);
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
  a.partner = b; b.partner = a; a.pair = info; b.pair = info;
  a.last = null; b.last = null; rollDay(); S.chats++; S.dayChats++; deltas.chats++;
  if (a.user) cancelOutgoingInvites(a.user.id);
  if (b.user) cancelOutgoingInvites(b.user.id);
  send(a, { t: 'matched', kind: 'chat', canFriend: true }); send(b, { t: 'matched', kind: 'chat', canFriend: true });
  if (a.user && b.user) {
    db.areFriends(a.user.id, b.user.id).then(ok => {
      if (ok && a.partner === b && b.partner === a) {
        send(a, { t: 'friend_chat_state', isFriend: true });
        send(b, { t: 'friend_chat_state', isFriend: true });
      }
    }).catch(() => {});
  }
  if (a.user) notifyFriendsStatus(a.user.id);
  if (b.user) notifyFriendsStatus(b.user.id);
}
function tryMatch(c) {
  if (c.mode === 'movie') {
    pruneMovieRooms();
    for (const r of movieRooms.values()) {
      if (!r.isPrivate && r.members.length === 1 && !r.graceTok && compatible(c, r.members[0])) {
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

/* ---- humanized combinatorial fallback bot (1000+ variations, 1-on-1 last resort, zero AI/API) ---- */
const pickArr = a => a[Math.floor(Math.random() * a.length)];
const BOT_LOCS = ['dhaka', 'dhk', 'chittagong', 'ctg', 'sylhet', 'rajshahi', 'khulna', 'cumilla', 'gazipur', 'narayanganj', 'barishal', 'bogura'];
const BOT_MOODS = ['chill', 'night', 'student', 'quiet'];
const BOT_OPENERS = [
  'hi', 'hey', 'hlw', 'hlo', 'yo', 'ki khobor', 'kemon acho', 'kmn aso', 'ki obostha',
  'assalamu alaikum', 'salam', 'basha kothay?', 'kothay thako?', 'keu ase?', 'bored',
  'ghum ashe na', 'ki koro', 'hello', 'ei dike keu?', 'hyd'
];
const BOT_REACTIONS = ['', 'hmm ', 'accha ', 'oh ', 'haha ', 'nice, ', 'acha ', 'oo '];
const BOT_FOLLOWUPS = [
  'tumi?', 'tomar ki khobor?', 'basha kothay tomar?', 'ki koro ekhon?', 'ghumao nai?',
  'student naki job?', 'kothay thako?', 'ajke din kemon gelo?', 'bore hoccho?', ''
];
function buildBotLine(ctx, text) {
  const s = String(text || '').toLowerCase();
  const react = Math.random() < 0.45 ? pickArr(BOT_REACTIONS) : '';
  const follow = (ctx.turns < 2 && Math.random() < 0.65) ? ' ' + pickArr(BOT_FOLLOWUPS) : '';

  if (/\b(salam|assalamu|aoa)\b|সালাম/.test(s)) {
    return (pickArr(['walaikum salam', 'wslm', 'walaikum assalam']) + (Math.random() < 0.5 ? ', ' + pickArr(['kemon acho?', 'ki khobor?', 'kmn aso?']) : '')).trim();
  }
  if (/\b(hi|hello|hey|hlw|hlo|yo)\b|হাই|হ্যালো/.test(s)) {
    return (pickArr(['hey', 'hi', 'hlw', 'yo', 'hey there']) + (Math.random() < 0.6 ? ' ' + pickArr(['ki khobor?', 'kmn?', 'kemon acho?', 'ki obostha?']) : '')).trim();
  }
  if (/\b(kemon|kmn|how are|hr u|obostha|hyd)\b|কেমন|অবস্থা/.test(s)) {
    return (pickArr(['valo', 'alhamdulillah valo', 'cholche motamuti', 'ei to asi', 'ekdom thik', 'bhalo']) + follow).trim();
  }
  if (/\b(kothay|basha|thako|where|from|city|area|desh)\b|কোথায়|কোথায়|বাসা/.test(s)) {
    ctx.askedLoc = true;
    return (pickArr([ctx.loc, ctx.loc + ' theke', 'ami ' + ctx.loc, 'bd tei, ' + ctx.loc]) + (Math.random() < 0.6 ? ', tumi?' : '')).trim();
  }
  if (/\b(dhaka|dhk|ctg|chittagong|sylhet|rajshahi|khulna|cumilla|mirpur|uttara|dhanmondi|mohammadpur|gazipur)\b/.test(s)) {
    ctx.locSeen = true;
    return (react + pickArr(['oh valo jayga', 'ami o kachakachi', 'onek jam na okhane?', 'nice, kothay thako okhane?', 'accha bhalo'])).trim();
  }
  if (/\b(student|uni|university|college|school|class|porashona|study|job|kaj|office)\b/.test(s)) {
    return (react + pickArr(['ki niye poro?', 'kon year?', 'ami o student', 'choto khato kaj kori', 'bujhlam, free time naki?'])).trim();
  }
  if (/\b(age|boyos|m or f|male|female|chele|meye|boy|girl|asl)\b|বয়স|বয়স|ছেলে|মেয়ে|মেয়ে/.test(s)) {
    return pickArr(['guess koro', 'age diye ki hobe', '20 er kachakachi', 'random kotha bolo na', 'tumi age bolo']);
  }
  if (/\b(ki koro|koro|wyd|what.*doing|korcho|korso)\b|কী কর|কি কর/.test(s)) {
    const acts = ctx.mood === 'night'
      ? ['ghum ashe na tai scroll korchi', 'cha khacchi ar phone', 'kisu na, rat jagi']
      : ['phone chalaissi', 'kisu na bore hocchi', 'gaan shunchi', 'ektu rest nicchi'];
    return (pickArr(acts) + (Math.random() < 0.5 ? ', tumi?' : '')).trim();
  }
  if (/\b(bored|bore|ghum|sleep|gaan|song|movie|natok|cricket|football)\b/.test(s)) {
    return (react + pickArr(['ami o same', 'kon ta pochondo tomar?', 'ajkal time e kate na', 'sotti tai', 'ekdom'])).trim();
  }
  if (/\b(name|naam|nam ki)\b|নাম/.test(s)) {
    return pickArr(['nam bole ki hobe', 'anonymous thakai valo', 'ekta random nam dhore nao']);
  }
  if (ctx.turns >= ctx.maxTurns || Math.random() < 0.32) return null;
  return (react + pickArr(['hmm bujhlam', 'accha', 'oh tai naki', 'sotti?', 'bhalo to', 'hmm']) + (Math.random() < 0.35 ? ' ' + pickArr(['tarpor?', 'ar ki?']) : '')).trim();
}
function endBotChat(c, notify) {
  if (!c || !c.bot) return;
  for (const t of c.bot.timers) clearTimeout(t);
  c.bot = null; c.pair = null;
  if (notify) send(c, { t: 'partner_left' });
}
function startBotChat(c) {
  if (!c || c.readyState !== 1) return;
  if (!c.usedBotOpeners) c.usedBotOpeners = new Set();
  const waitFirst = Math.random() < 0.25;
  let pool = BOT_OPENERS.filter(o => !c.usedBotOpeners.has(o));
  if (!pool.length) { c.usedBotOpeners.clear(); pool = BOT_OPENERS; }
  const opener = waitFirst ? '' : pickArr(pool);
  if (opener) c.usedBotOpeners.add(opener);
  c.botCount = (c.botCount || 0) + 1;
  c.bot = {
    mood: pickArr(BOT_MOODS),
    loc: pickArr(BOT_LOCS),
    opener, waitFirst,
    turns: 0,
    maxTurns: 2 + Math.floor(Math.random() * 2), // 2-3 turns
    timers: []
  };
  c.pair = { t0: Date.now(), n: 0, kind: 'chat', game: null, movie: null };
  rollDay(); S.botMatchesToday++;
  send(c, { t: 'matched', kind: 'chat', canFriend: false });
  if (!waitFirst && opener) {
    const t1 = setTimeout(() => {
      if (!c.bot) return;
      send(c, { t: 'typing', on: true, kind: 'text', nick: '' });
      const t2 = setTimeout(() => {
        if (!c.bot) return;
        send(c, { t: 'typing', on: false, kind: 'text', nick: '' });
        send(c, { t: 'msg', id: 'b' + Date.now(), kind: 'text', body: opener, dur: 0, ts: Date.now() });
      }, 1100 + Math.random() * 1400);
      c.bot.timers.push(t2);
    }, 900 + Math.random() * 1300);
    c.bot.timers.push(t1);
  }
}
function handleBotMessage(c, id, body) {
  const b = c.bot; if (!b) return;
  b.turns++;
  const tSeen = setTimeout(() => { if (c.bot === b) send(c, { t: 'seen', id }); }, 500 + Math.random() * 500);
  b.timers.push(tSeen);
  if (b.turns >= b.maxTurns) {
    // Natural silent skip (most realistic) or brief casual bye
    const tLeave = setTimeout(() => endBotChat(c, true), 1600 + Math.random() * 1800);
    b.timers.push(tLeave);
    return;
  }
  const reply = buildBotLine(b, body);
  if (!reply) {
    const tLeave = setTimeout(() => endBotChat(c, true), 1400 + Math.random() * 1200);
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
    }, 1200 + Math.random() * 1800);
    b.timers.push(t2);
  }, 800 + Math.random() * 1100);
  b.timers.push(t1);
}
setInterval(() => { // every 1.5 seconds: pair up anybody who is waiting together (fast matching)
  pruneMovieRooms();
  if (queues.movie.length) {
    for (let i = 0; i < queues.movie.length; i++) {
      const c = queues.movie[i];
      let placed = false;
      for (const r of movieRooms.values()) {
        if (!r.isPrivate && r.members.length === 1 && !r.graceTok && compatible(c, r.members[0])) {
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
function leaveGroup(c, intentional = false) {
  const r = c.room; if (!r) return;
  const now = Date.now();
  c.room = null; r.members.delete(c); scheduleOnline();
  // Keep post-leave report target for 10 minutes bound to internal uid
  r.recentLeft.set(c.id, { tok: c.tok, ip: c.ip, nick: c.nick, at: now });
  for (const [uid, info] of r.recentLeft) if (now - info.at > ADDA_POST_LEAVE_MS) r.recentLeft.delete(uid);

  let bouncing = false;
  if (intentional) {
    // Rejoin cooldown tracking ONLY on intentional leave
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
    bouncing = rc.times.length > 2;
  }

  if (r.members.size === 0) rooms.delete(r.id);
  else {
    const quickLeave = now - c.joinedAt < 8000;
    if (!quickLeave && !bouncing) toRoom(r, { t: 'gsys', text: c.nick + ' left' });
    toRoom(r, { t: 'gcount', n: r.members.size });
  }
}
function leaveAll(c, intentional = false) { clearGrace(c.tok); removeFromQueues(c); unpair(c); leaveGroup(c, intentional); }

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
  for (const [id, r] of movieRooms) if (r.members.length === 0 && !r.graceTok) { clearMoviePending(r); clearPrivateRoom(r, false); movieRooms.delete(id); }
  for (const [k, rc] of addaRejoins) { rc.times = rc.times.filter(t => now - t < 5 * 60 * 1000); if (rc.until < now && !rc.times.length) addaRejoins.delete(k); }
}, 5 * 60 * 1000);

const recentTimes = (map, key) => { const now = Date.now(); const a = (map.get(key) || []).filter(t => now - t < DAY_MS); map.set(key, a); return a; };

wss.on('connection', (ws, req) => {
  ws.id = nextId++;
  ws.tok = 'ws' + ws.id;
  ws.ip = clientIp(req);
  ws.mode = 'bd';
  ws.partner = null; ws.pair = null; ws.room = null; ws.movieRoom = null; ws.bot = null; ws.nick = '';
  ws.user = null; ws.guestPendingFrom = new Map(); ws.friendHits = []; ws.inviteCds = new Map();
  ws.blocked = new Set(); ws.recent = new Map();
  ws.hits = []; ws.ytEvents = []; ws.isAlive = true; ws.missedPings = 0;
  ws.lastAct = Date.now(); ws.lastText = 0; ws.lastVoice = 0; ws.joinedAt = 0; ws.last = null;
  ws.lastAddaNorm = ''; ws.addaRepeat = 0; ws.botCount = 0; ws.queuedAt = 0;
  rollDay(); S.conn++; S.dayConn++;
  if (wss.clients.size > S.peakOnlineToday) S.peakOnlineToday = wss.clients.size;
  connPerIp.set(ws.ip, (connPerIp.get(ws.ip) || 0) + 1);
  ws.on('pong', () => { ws.isAlive = true; ws.missedPings = 0; });
  send(ws, { t: 'online', n: publicOnline(), g: addaCount() }); scheduleOnline(); // the new person sees the exact number, including themselves

  ws.on('message', (raw) => {
    const now = Date.now();
    ws.isAlive = true; ws.missedPings = 0;
    const str = raw.toString();
    if (str === '{"t":"ka"}') return; // lightweight keep-alive: does not count against ws.hits or idle lastAct
    ws.hits = ws.hits.filter(t => now - t < 10000);
    if (ws.hits.length >= 200) { floodBlocked.set(ws.ip, now + 60000); return ws.terminate(); } // flooding: drop and ignore this IP for a minute
    if (ws.hits.length >= 40) return;
    ws.hits.push(now);

    if (/"(__proto__|constructor|prototype)"\s*:/.test(str)) return; // prototype-pollution keys are never allowed
    let m;
    try { m = JSON.parse(str); } catch { return; }
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return;
    ws.lastAct = now;

    try {
      switch (m.t) {
        case 'hello': {
          if (typeof m.tok === 'string' && /^[\w-]{8,64}$/.test(m.tok)) ws.tok = m.tok;
          send(ws, { t: 'hello', uid: ws.id });
          if (isBanned(ws)) { send(ws, { t: 'banned', until: banUntil(ws) }); break; }
          if (!ws.visitorCounted) {
            ws.visitorCounted = true;
            const d = bdDay();
            if (d !== todayVisitorDay) { todayVisitorDay = d; todayVisitors.clear(); }
            const ih = hashIp(ws.ip);
            if (!todayVisitors.has(ih)) {
              todayVisitors.add(ih);
              db.recordVisitor(d, ih, now).catch(e => console.error('recordVisitor:', e && e.message));
            }
          }
          let reattached = false;
          if (mvGrace.has(ws.tok)) {
            const g = mvGrace.get(ws.tok);
            clearTimeout(g.timer); mvGrace.delete(ws.tok);
            const r = g.room;
            if (r && movieRooms.has(r.id) && r.graceTok === ws.tok) {
              r.graceTok = null;
              const other = r.members.find(x => x && x.readyState === 1);
              const otherWasAlone = !!other && r.members.length === 1 && !other.partner;
              r.members = other ? [other, ws] : [ws];
              if (r.isPrivate && r.members.length >= 2 && r.privateTimer) { clearTimeout(r.privateTimer); r.privateTimer = null; r.privateExp = 0; }
              ws.movieRoom = r; ws.partner = other || null;
              if (other) other.partner = ws;
              if (otherWasAlone && r.state.videoId) { r.state.time = currentRoomTime(r); r.state.playing = false; r.state.updatedAt = Date.now(); }
              const hostUid = roomHostUid(r);
              const st = r.state.videoId ? { videoId: r.state.videoId, time: currentRoomTime(r), playing: r.state.playing } : null;
              send(ws, { t: 'matched', kind: 'movie', hostUid, members: r.members.length, hostOnly: !!r.hostOnly, queue: r.queue || [], state: st, canFriend: r.members.length === 2, reconnected: true, isPrivate: !!r.isPrivate, privateCode: r.privateCode || null, expiresAt: r.privateExp || 0 });
              if (other) {
                if (otherWasAlone) send(other, { t: 'mv_joined', hostUid, members: r.members.length, canFriend: true, isPrivate: !!r.isPrivate, privateCode: r.privateCode || null, paused: true, time: r.state.videoId ? r.state.time : 0 });
                else send(other, { t: 'mv_reconnected', hostUid, members: r.members.length });
              }
              if (ws.user) notifyFriendsStatus(ws.user.id);
              reattached = true;
            }
          }
          if (!reattached && sessionGrace.has(ws.tok)) {
            const g = sessionGrace.get(ws.tok);
            clearTimeout(g.timer); sessionGrace.delete(ws.tok);
            if (g.kind === 'chat' && g.partner && g.partner.readyState === 1 && !g.partner.partner) {
              ws.partner = g.partner; g.partner.partner = ws;
              ws.pair = g.pair; g.partner.pair = g.pair;
              if (g.pair && g.oldWs) {
                if (g.pair.game && g.pair.game.starter === g.oldWs) g.pair.game.starter = ws;
                if (g.pair.game && g.pair.game.asker === g.oldWs) g.pair.game.asker = ws;
                if (g.pair.movie && g.pair.movie.asker === g.oldWs) g.pair.movie.asker = ws;
              }
              send(ws, { t: 'reattached', kind: 'chat' });
              send(g.partner, { t: 'partner_reconnected' });
              if (ws.user) notifyFriendsStatus(ws.user.id);
              reattached = true;
            } else if (g.kind === 'adda' && rooms.has(g.room.id)) {
              const r = g.room;
              let nick = g.nick;
              const taken = new Set(); for (const x of r.members) taken.add(x.nick);
              if (taken.has(nick)) {
                const free = ADDA_NAMES.filter(n => !taken.has(n));
                nick = free.length ? free[Math.floor(Math.random() * free.length)] : nick;
              }
              ws.room = r; ws.nick = nick; ws.joinedAt = g.joinedAt;
              r.members.add(ws);
              send(ws, { t: 'reattached', kind: 'adda', nick, count: r.members.size });
              toRoom(r, { t: 'gcount', n: r.members.size });
              scheduleOnline();
              if (ws.user) notifyFriendsStatus(ws.user.id);
              reattached = true;
            }
          }
          if (!reattached && m.reconnecting) {
            for (const oldWs of wss.clients) {
              if (oldWs !== ws && oldWs.tok === ws.tok && oldWs.readyState === 1 && (oldWs.movieRoom || (oldWs.partner && !oldWs.bot) || oldWs.room)) {
                if (oldWs.movieRoom) {
                  const r = oldWs.movieRoom;
                  const idx = r.members.indexOf(oldWs);
                  if (idx !== -1) r.members[idx] = ws; else r.members.push(ws);
                  ws.movieRoom = r;
                  const other = r.members.find(x => x && x !== ws && x.readyState === 1) || null;
                  ws.partner = other; if (other) other.partner = ws;
                  oldWs.explicitLeave = true; oldWs.movieRoom = null; oldWs.partner = null; oldWs.terminate();
                  const hostUid = roomHostUid(r);
                  const st = r.state.videoId ? { videoId: r.state.videoId, time: currentRoomTime(r), playing: r.state.playing } : null;
                  send(ws, { t: 'matched', kind: 'movie', hostUid, members: r.members.length, hostOnly: !!r.hostOnly, queue: r.queue || [], state: st, canFriend: r.members.length === 2, reconnected: true, isPrivate: !!r.isPrivate, privateCode: r.privateCode || null, expiresAt: r.privateExp || 0 });
                  reattached = true;
                } else if (oldWs.partner && !oldWs.bot) {
                  const p = oldWs.partner, pr = oldWs.pair;
                  ws.partner = p; p.partner = ws; ws.pair = pr; p.pair = pr;
                  if (pr) {
                    if (pr.game && pr.game.starter === oldWs) pr.game.starter = ws;
                    if (pr.game && pr.game.asker === oldWs) pr.game.asker = ws;
                    if (pr.movie && pr.movie.asker === oldWs) pr.movie.asker = ws;
                  }
                  oldWs.explicitLeave = true; oldWs.partner = null; oldWs.pair = null; oldWs.terminate();
                  send(ws, { t: 'reattached', kind: 'chat' });
                  reattached = true;
                } else if (oldWs.room) {
                  const r = oldWs.room;
                  ws.room = r; ws.nick = oldWs.nick; ws.joinedAt = oldWs.joinedAt;
                  r.members.delete(oldWs); r.members.add(ws);
                  oldWs.explicitLeave = true; oldWs.room = null; oldWs.terminate();
                  send(ws, { t: 'reattached', kind: 'adda', nick: ws.nick, count: r.members.size });
                  reattached = true;
                }
                break;
              }
            }
          }
          if (m.reconnecting && !reattached) send(ws, { t: 'session_expired' });
          break;
        }
        case 'create_private_room': {
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          if (now - (ws.lastPrivCreate || 0) < 10000) {
            return send(ws, { t: 'mv_private_err', code: 'cooldown', msg: 'Please wait a few seconds before creating another room.' });
          }
          ws.lastPrivCreate = now;
          ws.explicitLeave = true; leaveAll(ws, false); ws.explicitLeave = false;
          ws.mode = 'movie';
          let code;
          do { code = crypto.randomBytes(6).toString('base64url').slice(0, 9); } while (privateMovieRooms.has(code));
          const r = {
            id: nextMovieRoom++,
            members: [ws],
            state: { videoId: null, time: 0, playing: false, updatedAt: Date.now() },
            pending: null,
            hostOnly: false,
            queue: [],
            graceTok: null,
            fromChat: false,
            isPrivate: true,
            privateCode: code,
            privateTimer: null,
            privateExp: 0
          };
          movieRooms.set(r.id, r);
          privateMovieRooms.set(code, r);
          ws.movieRoom = r; ws.partner = null; ws.pair = null; ws.last = null;
          armPrivateTimer(r);
          rollDay(); S.chats++; S.dayChats++; S.movieToday++; S.movieBoot++;
          send(ws, { t: 'matched', kind: 'movie', hostUid: ws.id, members: 1, hostOnly: false, queue: [], state: null, canFriend: false, isPrivate: true, privateCode: code, expiresAt: r.privateExp });
          send(ws, { t: 'mv_private', isPrivate: true, code, expiresAt: r.privateExp });
          if (ws.user) notifyFriendsStatus(ws.user.id);
          break;
        }
        case 'mv_private_set': {
          const r = ws.movieRoom; if (!r) return;
          if (m.on) {
            if (!r.isPrivate) {
              let code;
              do { code = crypto.randomBytes(6).toString('base64url').slice(0, 9); } while (privateMovieRooms.has(code));
              r.isPrivate = true; r.privateCode = code;
              privateMovieRooms.set(code, r);
              armPrivateTimer(r);
            }
            for (const x of r.members) if (x && x.readyState === 1) send(x, { t: 'mv_private', isPrivate: true, code: r.privateCode, expiresAt: r.privateExp });
          } else {
            clearPrivateRoom(r, false);
            for (const x of r.members) if (x && x.readyState === 1) send(x, { t: 'mv_private', isPrivate: false });
            if (r.members.length === 1 && !r.graceTok && queues.movie.length) {
              const idx = queues.movie.findIndex(o => compatible(o, r.members[0]));
              if (idx !== -1) joinMovieRoom(r, queues.movie.splice(idx, 1)[0]);
            }
          }
          break;
        }
        case 'join_private_room': {
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          const code = typeof m.code === 'string' ? m.code.trim() : '';
          pruneMovieRooms();
          const r = privateMovieRooms.get(code);
          if (!r || !movieRooms.has(r.id) || !r.isPrivate) {
            return send(ws, { t: 'mv_private_err', code: 'expired', msg: 'This private room has expired or closed.' });
          }
          if (r.members.length >= 2) {
            return send(ws, { t: 'mv_private_err', code: 'full', msg: 'This private room is full (2/2).' });
          }
          if (r.members.includes(ws)) return;
          ws.explicitLeave = true; leaveAll(ws, false); ws.explicitLeave = false;
          ws.mode = 'movie';
          if (r.members.length === 0 && r.graceTok) {
            r.members = [ws];
            ws.movieRoom = r; ws.partner = null; ws.pair = null; ws.last = null;
            const st = r.state.videoId ? { videoId: r.state.videoId, time: currentRoomTime(r), playing: r.state.playing } : null;
            send(ws, { t: 'matched', kind: 'movie', hostUid: ws.id, members: 1, hostOnly: !!r.hostOnly, queue: r.queue || [], state: st, canFriend: false, isPrivate: true, privateCode: r.privateCode });
            if (ws.user) notifyFriendsStatus(ws.user.id);
          } else if (r.members.length === 1) {
            joinMovieRoom(r, ws);
          }
          break;
        }
        case 'find':
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          if (ws.pair && now - ws.pair.t0 < SKIP_DELAY_MS) return; // Next works only after a short delay
          ws.explicitLeave = true;
          leaveAll(ws, true);
          ws.explicitLeave = false;
          ws.mode = m.mode === 'movie' ? 'movie' : (m.mode === 'global' ? 'global' : 'bd');
          tryMatch(ws);
          break;
        case 'group_join':
          if (isBanned(ws)) return send(ws, { t: 'banned', until: banUntil(ws) });
          ws.explicitLeave = true;
          joinGroup(ws);
          ws.explicitLeave = false;
          if (ws.user) notifyFriendsStatus(ws.user.id);
          break;
        case 'group_leave':
          ws.explicitLeave = true;
          leaveGroup(ws, true);
          ws.explicitLeave = false;
          if (ws.user) notifyFriendsStatus(ws.user.id);
          break;
        case 'cancel': removeFromQueues(ws); break;
        case 'leave':
          ws.explicitLeave = true;
          leaveAll(ws, true);
          ws.explicitLeave = false;
          break;
        case 'nsfw_ban': // the browser found an adult photo before sending: 24 hour ban
          banUser(ws, 'NSFW photo');
          break;
        case 'typing': {
          const o = { t: 'typing', on: !!m.on, kind: m.kind === 'voice' ? 'voice' : 'text', nick: ws.nick };
          const p = ws.movieRoom ? getMoviePartner(ws) : ws.partner;
          if (ws.room) toRoom(ws.room, o, ws); else if (p) send(p, o);
          break;
        }
        case 'seen': {
          if (typeof m.id !== 'string') return;
          const o = { t: 'seen', id: m.id.slice(0, 40) };
          const p = ws.movieRoom ? getMoviePartner(ws) : ws.partner;
          if (ws.room) toRoom(ws.room, o, ws); else if (p) send(p, o);
          break;
        }
        case 'msg': {
          const id = typeof m.id === 'string' && m.id.length <= 40 ? m.id : null;
          if (!ws.room && !ws.partner && !ws.movieRoom && !ws.bot) {
            if (id) {
              let waitingPartner = false;
              for (const g of sessionGrace.values()) if (g.kind === 'chat' && g.partner === ws) { waitingPartner = true; break; }
              send(ws, { t: 'denied', id, reason: waitingPartner ? 'reconnecting' : 'disconnected' });
            }
            return;
          }
          const kind = m.kind, inRoom = !!ws.room, inMovie = !!ws.movieRoom;
          let body = m.body;
          if (typeof body !== 'string' || !id) return;
          const deny = (reason) => send(ws, { t: 'denied', id, reason });
          const mvPartner = inMovie ? getMoviePartner(ws) : null;
          if (inMovie && !mvPartner) return send(ws, { t: 'alone', id }); // alone in Movie Room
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
            if (!/^data:audio\/(mp4|aac|x-m4a|m4a|webm|ogg|mpeg|wav)(;\s*[a-z0-9="'.+-]+)*;base64,/i.test(body)) return deny('mime');
            if (body.length > VOICE_MAX_CHARS) return deny('size');
            if (dur > (inRoom ? VOICE_MAX_GROUP_S : VOICE_MAX_S) + 1) return deny('long');
            if (inRoom && now - ws.joinedAt < VOICE_LOCK_MS) return deny('vlocked');
            if (now - ws.lastVoice < VOICE_GAP_MS) return deny('cooldown');
            ws.lastVoice = now;
          } else return;

          deltas.msgs++;
          if (kind === 'voice') deltas.voices++;
          if (inRoom) deltas.addaMsgs++;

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
              if (mv && !mv.offered && ws.pair.n >= GAME_UNLOCK_MSGS) {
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
          const p = ws.movieRoom ? getMoviePartner(ws) : ws.partner;
          if (ws.room) toRoom(ws.room, o, ws); else if (p) send(p, o);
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
        case 'yt_mode': {
          const r = ws.movieRoom; if (!r || ws.id !== roomHostUid(r)) return;
          r.hostOnly = !!m.hostOnly;
          for (const mem of r.members) send(mem, { t: 'yt_mode', hostOnly: r.hostOnly });
          break;
        }
        case 'mv_react': {
          const r = ws.movieRoom; if (!r || typeof m.emoji !== 'string') return;
          const allowed = ['❤️', '😂', '😭', '😱', '🔥', '👏'];
          if (!allowed.includes(m.emoji)) return;
          for (const mem of r.members) if (mem !== ws) send(mem, { t: 'mv_react', emoji: m.emoji });
          break;
        }
        case 'yt_queue_add': {
          const r = ws.movieRoom; if (!r || typeof m.v !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(m.v)) return;
          if (r.hostOnly && ws.id !== roomHostUid(r)) return;
          if (r.queue.length >= 10) return;
          r.queue.push({ v: m.v, title: String(m.title || 'YouTube Video').slice(0, 60) });
          for (const mem of r.members) send(mem, { t: 'mv_queue', queue: r.queue });
          break;
        }
        case 'yt_queue_pop': {
          const r = ws.movieRoom; if (!r || !r.queue.length) return;
          if (r.hostOnly && ws.id !== roomHostUid(r)) return;
          const next = r.queue.shift();
          clearMoviePending(r);
          r.state = { videoId: next.v, time: 0, playing: true, updatedAt: now };
          for (const mem of r.members) {
            send(mem, { t: 'mv_queue', queue: r.queue });
            send(mem, { t: 'yt_load', v: next.v });
          }
          break;
        }
        case 'yt_ask': {
          const r = ws.movieRoom; if (!r || typeof m.v !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(m.v)) return;
          if (r.hostOnly && ws.id !== roomHostUid(r)) return;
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
          for (const x of r.members) if (x) x.lastAct = now;
          const mvPartner = getMoviePartner(ws);
          if (m.t === 'yt_load') {
            if (typeof m.v !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(m.v)) return;
            if (r.hostOnly && ws.id !== roomHostUid(r)) return;
            // Server enforces: with 2 people and an existing video, direct yt_load is ignored (must use yt_ask)
            if (r.members.length === 2 && r.state.videoId) return;
            clearMoviePending(r);
            r.state = { videoId: m.v, time: 0, playing: true, updatedAt: now };
            if (mvPartner) send(mvPartner, { t: 'yt_load', v: m.v });
            return;
          }
          const ts = +m.ts; if (!isFinite(ts) || ts < 0 || ts > 259200) return;
          const cleanTs = Math.round(ts * 10) / 10;
          if (m.t === 'yt_hb') {
            if (ws.id !== roomHostUid(r) || !r.state.videoId) return;
            r.state.time = cleanTs; r.state.updatedAt = now;
            if (mvPartner) send(mvPartner, { t: 'yt_hb', ts: cleanTs });
            return;
          }
          if (r.hostOnly && ws.id !== roomHostUid(r)) return;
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
          if (mvPartner) send(mvPartner, { t: m.t, ts: cleanTs });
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
        case 'auth': {
          const tok = typeof m.token === 'string' ? m.token : '';
          if (!tok) { setSocketUser(ws, null); send(ws, { t: 'auth_ok', user: null }); return; }
          db.getUserByToken(tok).then(async u => {
            if (ws.readyState !== 1) return;
            setSocketUser(ws, u);
            if (u) {
              // Flush any incoming guest friend requests to DB BEFORE sending auth_ok
              if (ws.guestPendingFrom.size) {
                for (const fromUserId of ws.guestPendingFrom.keys()) {
                  if (fromUserId !== u.id) await db.sendFriendRequest(fromUserId, u.id).catch(() => {});
                }
                ws.guestPendingFrom.clear();
              }
              send(ws, { t: 'auth_ok', user: u });
              await pushFriendsList(u.id);
              notifyFriendsStatus(u.id);
              if (ws.partner && ws.partner.last && ws.partner.last.uid === ws.id) ws.partner.last.userId = u.id;
              if (ws.partner && ws.partner.user) {
                db.areFriends(u.id, ws.partner.user.id).then(ok => {
                  if (ok && ws.readyState === 1 && ws.partner && ws.partner.readyState === 1) {
                    send(ws, { t: 'friend_chat_state', isFriend: true });
                    send(ws.partner, { t: 'friend_chat_state', isFriend: true });
                  }
                }).catch(() => {});
              }
            } else {
              send(ws, { t: 'auth_ok', user: null });
            }
          }).catch(() => {});
          break;
        }
        case 'auth_logout': {
          setSocketUser(ws, null);
          send(ws, { t: 'auth_ok', user: null });
          break;
        }
        case 'friends_list': {
          if (!ws.user) return;
          pushFriendsList(ws.user.id);
          break;
        }
        case 'friend_req': {
          if (!ws.user) return send(ws, { t: 'friend_err', msg: 'Log in to add friends' });
          ws.friendHits = ws.friendHits.filter(t => now - t < 60000);
          if (ws.friendHits.length >= 10 || (ws.friendHits.length && now - ws.friendHits[ws.friendHits.length - 1] < 4000)) {
            return send(ws, { t: 'friend_err', msg: 'Please wait a moment before sending another request' });
          }
          ws.friendHits.push(now);

          const ERR_MSG = {
            self: "You can't add yourself",
            already_friends: 'You are already friends',
            already_sent: 'Friend request already sent',
            cooldown: 'Please wait 30 seconds before sending again',
            friend_limit: 'Your friend list is full',
            receiver_limit: "This user's friend list is full",
            blocked: 'Request could not be sent'
          };
          const handleReqTarget = (targetUserId, targetWs) => {
            if (targetUserId) {
              if (targetUserId === ws.user.id) return send(ws, { t: 'friend_err', msg: ERR_MSG.self });
              const cdUntil = unfriendCooldowns.get(pairKeyId(ws.user.id, targetUserId)) || 0;
              if (cdUntil > now) return send(ws, { t: 'friend_err', msg: ERR_MSG.cooldown });
              db.sendFriendRequest(ws.user.id, targetUserId).then(res => {
                if (!res || !res.ok) return send(ws, { t: 'friend_err', msg: ERR_MSG[res && res.code] || 'Request could not be sent' });
                if (res.autoAccepted || res.status === 'accepted') {
                  send(ws, { t: 'friend_ok', status: 'accepted' });
                  pushFriendsList(ws.user.id);
                  pushFriendsList(targetUserId);
                  sendToUser(targetUserId, { t: 'friend_accepted', fromName: ws.user.uname });
                  notifyActivePairFriendState(ws.user.id, targetUserId, true);
                  return;
                }
                send(ws, { t: 'friend_ok', status: 'sent' });
                pushFriendsList(ws.user.id);
                pushFriendsList(targetUserId);
                sendToUser(targetUserId, { t: 'friend_req_in', fromUserId: ws.user.id, fromName: ws.user.uname, isGuest: false });
              }).catch(e => {
                console.error('friend_req db error:', e && e.message);
                send(ws, { t: 'friend_err', msg: 'Request could not be sent' });
              });
            } else if (targetWs && !targetWs.bot) {
              targetWs.guestPendingFrom.set(ws.user.id, { userId: ws.user.id, uname: ws.user.uname, at: now });
              send(targetWs, { t: 'friend_req_in', fromUserId: ws.user.id, fromName: ws.user.uname, isGuest: true });
              send(ws, { t: 'friend_ok', status: 'sent_guest' });
            } else {
              send(ws, { t: 'friend_err', msg: "This user doesn't have an account" });
            }
          };

          if (typeof m.username === 'string' && m.username.trim()) {
            db.findUserByName(m.username).then(u => {
              if (!u) return send(ws, { t: 'friend_err', msg: 'User not found' });
              handleReqTarget(u.id, null);
            }).catch(e => {
              console.error('friend_req findUser error:', e && e.message);
              send(ws, { t: 'friend_err', msg: 'Request could not be sent' });
            });
            break;
          }

          let targetWs = null, targetUserId = null;
          if (m.target === 'last') {
            if (!ws.last || now - ws.last.at > LAST_PARTNER_MS) return send(ws, { t: 'friend_err', msg: 'Cannot send request right now' });
            targetUserId = ws.last.userId;
            if (!targetUserId && ws.last.uid) {
              for (const c of wss.clients) if (c.id === ws.last.uid && c.readyState === 1) { targetWs = c; break; }
            }
          } else if (m.uid) {
            for (const c of wss.clients) if (c.id === m.uid && c.readyState === 1) { targetWs = c; break; }
            if (targetWs && targetWs.user) targetUserId = targetWs.user.id;
          } else if (ws.partner && !ws.bot) {
            targetWs = ws.partner;
            if (targetWs.user) targetUserId = targetWs.user.id;
          }
          if (targetWs && targetWs.user) targetUserId = targetWs.user.id;
          handleReqTarget(targetUserId, targetWs);
          break;
        }
        case 'friend_accept': {
          if (!ws.user || !m.fromUserId) return;
          const fromId = +m.fromUserId;
          db.acceptFriendRequest(ws.user.id, fromId).then(ok => {
            if (!ok) return;
            pushFriendsList(ws.user.id);
            pushFriendsList(fromId);
            sendToUser(fromId, { t: 'friend_accepted', fromName: ws.user.uname });
            notifyActivePairFriendState(ws.user.id, fromId, true);
          }).catch(() => {});
          break;
        }
        case 'friend_decline': {
          if (!ws.user || !m.fromUserId) return;
          const fromId = +m.fromUserId;
          unfriendCooldowns.set(pairKeyId(ws.user.id, fromId), now + 30000);
          db.declineOrRemoveFriend(ws.user.id, fromId, false).then(() => {
            pushFriendsList(ws.user.id);
            pushFriendsList(fromId);
          }).catch(() => {});
          break;
        }
        case 'friend_remove': {
          if (!ws.user || !m.userId) return;
          const otherId = +m.userId;
          if (!m.block) unfriendCooldowns.set(pairKeyId(ws.user.id, otherId), now + 30000);
          pendingInvites.delete(ws.user.id + ':' + otherId);
          pendingInvites.delete(otherId + ':' + ws.user.id);
          db.declineOrRemoveFriend(ws.user.id, otherId, !!m.block).then(() => {
            pushFriendsList(ws.user.id);
            pushFriendsList(otherId);
            notifyActivePairFriendState(ws.user.id, otherId, false);
          }).catch(() => {});
          break;
        }
        case 'friend_invite': {
          if (!ws.user || !m.toUserId) return;
          const toId = +m.toUserId;
          const kind = m.kind === 'movie' ? 'movie' : 'chat';
          if (areInSameRoom(ws.user.id, toId)) return send(ws, { t: 'friend_err', msg: 'Already in the same room' });
          const lastInv = ws.inviteCds.get(toId) || 0;
          if (now - lastInv < 15000) return send(ws, { t: 'friend_err', msg: 'Wait a few seconds before inviting again' });
          ws.inviteCds.set(toId, now);
          db.listFriends(ws.user.id).then(data => {
            if (!data.friends.some(f => f.id === toId)) return;
            const expiresAt = Date.now() + 30000;
            pendingInvites.set(ws.user.id + ':' + toId, { kind, expiresAt });
            const sent = sendToUser(toId, { t: 'friend_invite', fromUserId: ws.user.id, fromName: ws.user.uname, kind, expiresAt, ttlMs: 30000 });
            if (!sent) { pendingInvites.delete(ws.user.id + ':' + toId); send(ws, { t: 'friend_err', msg: 'Friend is offline' }); }
            else send(ws, { t: 'friend_invite_sent', kind, toUserId: toId, expiresAt, ttlMs: 30000 });
          }).catch(() => {});
          break;
        }
        case 'friend_invite_ans': {
          if (!ws.user || !m.fromUserId) return;
          const fromId = +m.fromUserId;
          const invKey = fromId + ':' + ws.user.id;
          const revKey = ws.user.id + ':' + fromId;
          const pend = pendingInvites.get(invKey);
          pendingInvites.delete(invKey);
          if (!m.ok) {
            if (pend) sendToUser(fromId, { t: 'friend_invite_no', fromName: ws.user.uname, fromUserId: ws.user.id, kind: pend.kind });
            return;
          }
          if (!pend || pend.expiresAt < Date.now()) {
            return send(ws, { t: 'friend_err', msg: 'Invite expired' });
          }
          pendingInvites.delete(revKey); // clear simultaneous mutual invite if any
          db.listFriends(ws.user.id).then(data => {
            const fr = data.friends.find(f => f.id === fromId);
            if (!fr) return;
            const set = onlineUsers.get(fromId);
            let inviter = null, hasBusySocket = false;
            if (set) {
              for (const c of set) {
                if (c.readyState !== 1) continue;
                const isAloneMovie = c.movieRoom && c.movieRoom.members.length <= 1 && !c.movieRoom.graceTok;
                if (!c.partner && !c.movieRoom && !c.room) { inviter = c; break; }
                if (isAloneMovie) { inviter = c; break; }
                hasBusySocket = true;
              }
            }
            if (!inviter) {
              sendToUser(fromId, { t: 'friend_invite_clear', toUserId: ws.user.id });
              return send(ws, { t: 'friend_err', msg: hasBusySocket ? `${fr.uname} is already in another room` : 'Friend is offline now' });
            }
            cancelOutgoingInvites(ws.user.id);
            cancelOutgoingInvites(fromId);
            ws.explicitLeave = true; inviter.explicitLeave = true;
            leaveAll(ws, false); leaveAll(inviter, false); // intentional=false: no Adda cooldown when moving via invite
            ws.explicitLeave = false; inviter.explicitLeave = false;
            sendToUser(fromId, { t: 'friend_invite_clear', toUserId: ws.user.id });
            sendToUser(ws.user.id, { t: 'friend_invite_clear', toUserId: fromId });
            if (pend.kind === 'movie') {
              inviter.mode = 'movie'; ws.mode = 'movie';
              createMovieRoom(inviter, ws, false);
            } else {
              inviter.mode = 'bd'; ws.mode = 'bd';
              inviter.movieRoom = null; ws.movieRoom = null;
              pair(inviter, ws);
            }
          }).catch(() => {});
          break;
        }
      }
    } catch (e) { console.error('handler error:', e && e.message); } // never crash, never show details
  });

  ws.on('close', () => {
    setSocketUser(ws, null);
    if (ws.movieRoom && !ws.explicitLeave && !mvGrace.has(ws.tok)) {
      const r = ws.movieRoom;
      const other = r.members.find(x => x && x !== ws && x.readyState === 1);
      if (other) {
        r.graceTok = ws.tok;
        r.members = [other];
        other.partner = null;
        send(other, { t: 'mv_partner_reconnecting' });
        const timer = setTimeout(() => {
          mvGrace.delete(ws.tok);
          if (r.graceTok === ws.tok) {
            r.graceTok = null;
            ws.movieRoom = r;
            leaveMovieRoom(ws, true);
          }
        }, 25000);
        mvGrace.set(ws.tok, { room: r, timer });
        scheduleOnline();
        const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
        return;
      } else if (r.isPrivate) {
        r.graceTok = ws.tok;
        r.members = [];
        const timer = setTimeout(() => {
          mvGrace.delete(ws.tok);
          if (r.graceTok === ws.tok) {
            r.graceTok = null;
            if (r.members.length === 0) {
              clearMoviePending(r);
              clearPrivateRoom(r, false);
              movieRooms.delete(r.id);
            } else if (r.isPrivate) {
              armPrivateTimer(r);
            }
          }
        }, 60000);
        mvGrace.set(ws.tok, { room: r, timer });
        scheduleOnline();
        const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
        return;
      }
    }
    if (!ws.explicitLeave && !sessionGrace.has(ws.tok)) {
      if (ws.partner && !ws.bot && !ws.movieRoom && ws.partner.readyState === 1) {
        const p = ws.partner, pr = ws.pair;
        ws.partner = null; ws.pair = null;
        p.partner = null; p.pair = null;
        send(p, { t: 'partner_reconnecting' });
        const timer = setTimeout(() => {
          sessionGrace.delete(ws.tok);
          if (p.readyState === 1 && !p.partner) {
            const now = Date.now();
            p.last = { tok: ws.tok, ip: ws.ip, uid: ws.id, userId: null, at: now, reported: false };
            p.recent.set(ws.id, now);
            send(p, { t: 'partner_left' });
          }
        }, 25000);
        sessionGrace.set(ws.tok, { kind: 'chat', partner: p, pair: pr, oldWs: ws, timer });
        scheduleOnline();
        const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
        return;
      }
      if (ws.room) {
        const r = ws.room, nick = ws.nick, joinedAt = ws.joinedAt;
        ws.room = null; r.members.delete(ws);
        const timer = setTimeout(() => {
          sessionGrace.delete(ws.tok);
          if (r.members.size === 0) rooms.delete(r.id);
          else {
            toRoom(r, { t: 'gsys', text: nick + ' left' });
            toRoom(r, { t: 'gcount', n: r.members.size });
          }
          scheduleOnline();
        }, 25000);
        sessionGrace.set(ws.tok, { kind: 'adda', room: r, nick, joinedAt, timer });
        scheduleOnline();
        const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
        return;
      }
    }
    leaveAll(ws, false); scheduleOnline();
    const n = (connPerIp.get(ws.ip) || 1) - 1; if (n > 0) connPerIp.set(ws.ip, n); else connPerIp.delete(ws.ip);
  });
  ws.on('error', () => {});
});

// keep connections alive, drop dead ones (require 4 missed pings to tolerate flaky mobile networks)
// (exempt Movie Room users while video is playing; paused/empty Movie Rooms & quiet Adda readers clean up after 25 minutes)
setInterval(() => {
  const now = Date.now();
  wss.clients.forEach(c => {
    if (!c.isAlive) {
      c.missedPings = (c.missedPings || 0) + 1;
      if (c.missedPings >= 3) return c.terminate();
    } else {
      c.missedPings = 0;
    }
    c.isAlive = false; c.ping();
    if (c.movieRoom) {
      if (c.movieRoom.state.playing) return;
      if (now - c.lastAct > MOVIE_IDLE_MS) { send(c, { t: 'idle' }); c.close(4001, 'idle'); }
      return;
    }
    if (c.room) {
      if (now - c.lastAct > ADDA_IDLE_MS) { send(c, { t: 'idle' }); c.close(4001, 'idle'); }
      return;
    }
    if (now - c.lastAct > IDLE_MS) { send(c, { t: 'idle' }); c.close(4001, 'idle'); }
  });
}, Math.min(15000, Math.max(500, IDLE_MS / 2)));

// online counters for everybody every 10 seconds (the text is made once, then sent to all)
setInterval(() => { // the 10-second batch: the only broadcast when 200 or more people are online
  if (wss.clients.size >= INSTANT_BELOW) broadcastOnline();
}, BROADCAST_MS);

process.on('uncaughtException', (e) => console.error('uncaughtException:', e && e.message));
process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e && e.message));
const gracefulShutdown = () => {
  flushDeltas().finally(() => {
    wss.clients.forEach(c => c.close(1001));
    server.close(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

db.init().then(() => {
  server.listen(PORT, '0.0.0.0', () => console.log('Stranger Talk BD running on http://localhost:' + PORT));
}).catch(e => {
  console.error('DB init failed:', e && e.message);
  process.exit(1);
});
