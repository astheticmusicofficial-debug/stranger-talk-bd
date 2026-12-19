// Stranger Talk BD - anonymous random chat server. No database, chats are never saved.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const GROUP_MAX = 20;            // people per Adda room
const BAN_AFTER = 5;             // banned when MORE than this many different people report you
const BAN_MS = 24 * 3600 * 1000; // ban length: 24 hours
const REPORT_WINDOW = 24 * 3600 * 1000;
const RECENT_MS = 30 * 1000;     // do not re-match the same two people for 30 seconds after a skip

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.xml': 'application/xml' };
const TEXTY = new Set(['.html', '.js', '.css', '.svg', '.txt', '.json', '.xml']);
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

/* ---------- link blocking (same rule is used in the browser) ---------- */
const LINK_RE = /(?:https?:\/\/|ftp:\/\/|www\.)\S+|\b(?:t\.me|wa\.me|bit\.ly|tinyurl\.com)\/?\S*|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|xyz|online|bd|site|link|app|info|store|shop|click|top|live|chat|gg|ly|io|me|co|tv|page|dev|cc|ru|pk)\b(?:\/\S*)?|\b\w+\s*(?:\(dot\)|\[dot\]|\sdot\s)\s*(?:com|net|org|xyz|online|bd)\b/gi;
const hasLink = (t) => { LINK_RE.lastIndex = 0; return LINK_RE.test(t); };

/* ---------- web server ---------- */
function originOf(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const local = /^(localhost|127\.|192\.168\.|10\.)/.test(host);
  const proto = local ? 'http' : String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return proto + '://' + host;
}
function reply(req, res, type, body, cache, ext) {
  const h = Object.assign({ 'Content-Type': type, 'Cache-Control': cache, 'Vary': 'Accept-Encoding' }, SEC);
  const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (wantsGzip && TEXTY.has(ext) && Buffer.byteLength(body) > 1024) {
    zlib.gzip(body, (e, z) => {
      if (e) { res.writeHead(200, h); return res.end(body); }
      res.writeHead(200, Object.assign(h, { 'Content-Encoding': 'gzip' })); res.end(z);
    });
  } else { res.writeHead(200, h); res.end(body); }
}

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  const origin = originOf(req);

  if (url === '/robots.txt') {
    return reply(req, res, MIME['.txt'], `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, 'public, max-age=3600', '.txt');
  }
  if (url === '/sitemap.xml') {
    const urls = ['/', '/terms', '/privacy'].map(u => `<url><loc>${origin}${u}</loc></url>`).join('');
    return reply(req, res, MIME['.xml'], `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`, 'public, max-age=3600', '.xml');
  }

  if (url === '/') url = '/index.html';
  else if (!path.extname(url)) url += '.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  const ext = path.extname(file);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    if (ext === '.html') {
      const html = data.toString('utf8').split('{{ORIGIN}}').join(origin);
      return reply(req, res, MIME[ext], html, 'no-cache', ext);
    }
    if (TEXTY.has(ext)) return reply(req, res, MIME[ext], data.toString('utf8'), 'public, max-age=3600', ext);
    res.writeHead(200, Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' }, SEC));
    res.end(data);
  });
});

/* ---------- realtime ---------- */
const wss = new WebSocketServer({ server, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false });
const queues = { bd: [], global: [] };
const rooms = new Map();          // Adda rooms: id -> { id, members:Set }
const bans = new Map();           // device token -> ban end time
const reports = new Map();        // reported token -> Map(reporter token -> time)
let nextId = 1, nextRoom = 1;

const send = (c, o) => { if (c && c.readyState === 1) c.send(JSON.stringify(o)); };
const onlineCount = () => wss.clients.size;
const isBanned = (c) => (bans.get(c.tok) || 0) > Date.now();

function removeFromQueues(c) { for (const k of Object.keys(queues)) queues[k] = queues[k].filter(x => x !== c); }

/* 1-to-1 chat */
function unpair(c, notify = true) {
  const p = c.partner;
  c.partner = null;
  if (p) {
    const now = Date.now();
    c.recent.set(p.id, now); p.recent.set(c.id, now);
    p.partner = null;
    if (notify) send(p, { t: 'partner_left' });
  }
}
const compatible = (a, b) => a !== b && !a.blocked.has(b.id) && !b.blocked.has(a.id)
  && (Date.now() - (a.recent.get(b.id) || 0) > RECENT_MS);
function pair(a, b) {
  a.partner = b; b.partner = a;
  send(a, { t: 'matched' }); send(b, { t: 'matched' });
}
function tryMatch(c) {
  const q = queues[c.mode];
  const idx = q.findIndex(o => compatible(c, o));
  if (idx === -1) { if (!q.includes(c)) q.push(c); send(c, { t: 'waiting' }); return; }
  const other = q.splice(idx, 1)[0];
  pair(c, other);
}
// every 1.5 seconds: pair up anybody who is waiting together (fast matching)
setInterval(() => {
  for (const mode of Object.keys(queues)) {
    const q = queues[mode];
    for (let i = 0; i < q.length; i++) {
      for (let j = i + 1; j < q.length; j++) {
        if (compatible(q[i], q[j])) {
          const a = q[i], b = q[j]; q.splice(j, 1); q.splice(i, 1); pair(a, b); i--; break;
        }
      }
    }
  }
}, 1500);

/* Adda group rooms (max 20 people each; a new room opens when all are full) */
function toRoom(room, obj, except) { for (const m of room.members) if (m !== except) send(m, obj); }
function joinGroup(c) {
  leaveAll(c);
  let best = null;
  for (const r of rooms.values()) if (r.members.size < GROUP_MAX && (!best || r.members.size > best.members.size)) best = r;
  if (!best) { best = { id: nextRoom++, members: new Set() }; rooms.set(best.id, best); }
  const used = new Set([...best.members].map(m => m.nick));
  let nick; do { nick = 'Guest ' + (100 + Math.floor(Math.random() * 900)); } while (used.has(nick));
  c.room = best; c.nick = nick; best.members.add(c);
  send(c, { t: 'joined', room: best.id, nick, uid: c.id, count: best.members.size, max: GROUP_MAX });
  toRoom(best, { t: 'gsys', text: nick + ' joined' }, c);
  toRoom(best, { t: 'gcount', n: best.members.size });
}
function leaveGroup(c) {
  const r = c.room; if (!r) return;
  c.room = null; r.members.delete(c);
  if (r.members.size === 0) rooms.delete(r.id);
  else { toRoom(r, { t: 'gsys', text: c.nick + ' left' }); toRoom(r, { t: 'gcount', n: r.members.size }); }
}
function leaveAll(c) { removeFromQueues(c); unpair(c); leaveGroup(c); }

/* reports and 24 hour ban */
function addReport(targetTok, reporterTok, reason) {
  if (!targetTok || !reporterTok || targetTok === reporterTok) return;
  const now = Date.now();
  let m = reports.get(targetTok); if (!m) { m = new Map(); reports.set(targetTok, m); }
  m.set(reporterTok, now); // one person's reports count once
  for (const [k, t] of m) if (now - t > REPORT_WINDOW) m.delete(k);
  console.log(new Date().toISOString(), 'REPORT', String(reason || '').slice(0, 20), 'count=' + m.size);
  if (m.size > BAN_AFTER) {
    const until = now + BAN_MS;
    bans.set(targetTok, until); reports.delete(targetTok);
    for (const c of wss.clients) if (c.tok === targetTok) { leaveAll(c); send(c, { t: 'banned', until }); }
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of bans) if (t < now) bans.delete(k);
  for (const [k, m] of reports) { for (const [r, t] of m) if (now - t > REPORT_WINDOW) m.delete(r); if (!m.size) reports.delete(k); }
}, 10 * 60 * 1000);

wss.on('connection', (ws) => {
  ws.id = nextId++;
  ws.tok = 'ws' + ws.id;
  ws.mode = 'bd';
  ws.partner = null; ws.room = null; ws.nick = '';
  ws.blocked = new Set(); ws.recent = new Map();
  ws.hits = []; ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'online', n: onlineCount() });

  ws.on('message', (raw) => {
    const now = Date.now();
    ws.hits = ws.hits.filter(t => now - t < 10000);
    if (ws.hits.length >= 40) return; // flood protection
    ws.hits.push(now);

    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    switch (m.t) {
      case 'hello':
        if (typeof m.tok === 'string' && /^[\w-]{8,64}$/.test(m.tok)) ws.tok = m.tok;
        if (isBanned(ws)) send(ws, { t: 'banned', until: bans.get(ws.tok) });
        break;
      case 'find':
        if (isBanned(ws)) return send(ws, { t: 'banned', until: bans.get(ws.tok) });
        leaveAll(ws);
        ws.mode = m.mode === 'global' ? 'global' : 'bd';
        tryMatch(ws);
        break;
      case 'group_join':
        if (isBanned(ws)) return send(ws, { t: 'banned', until: bans.get(ws.tok) });
        joinGroup(ws);
        break;
      case 'group_leave': leaveGroup(ws); break;
      case 'cancel': removeFromQueues(ws); break;
      case 'leave': leaveAll(ws); break;
      case 'typing': {
        const o = { t: 'typing', on: !!m.on, kind: m.kind === 'voice' ? 'voice' : 'text', nick: ws.nick };
        if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
        break;
      }
      case 'msg': {
        if (!ws.room && !ws.partner) return;
        const kind = m.kind;
        let body = m.body;
        if (typeof body !== 'string' || typeof m.id !== 'string' || m.id.length > 40) return;
        if (kind === 'text') { body = body.slice(0, 2000); if (!body.trim() || hasLink(body)) return; }
        else if (kind === 'image') { if (!body.startsWith('data:image/') || body.length > 1500000) return; }
        else if (kind === 'voice') { if (!body.startsWith('data:audio/') || body.length > 3500000) return; }
        else return;
        let rep = null;
        if (m.reply && typeof m.reply.id === 'string' && typeof m.reply.preview === 'string') {
          rep = { id: m.reply.id.slice(0, 40), preview: m.reply.preview.slice(0, 100), mine: !!m.reply.mine, nick: String(m.reply.nick || '').slice(0, 24) };
        }
        const wave = Array.isArray(m.wave) ? m.wave.slice(0, 64).map(n => Math.max(0, Math.min(100, Math.round(+n) || 0))) : null;
        const out = { t: 'msg', id: m.id, kind, body, dur: Math.min(+m.dur || 0, 600), wave, reply: rep, ts: now };
        if (ws.room) { out.from = { uid: ws.id, nick: ws.nick }; toRoom(ws.room, out, ws); }
        else send(ws.partner, out);
        send(ws, { t: 'ack', id: m.id });
        break;
      }
      case 'react': {
        if (typeof m.id !== 'string') return;
        const o = { t: 'react', id: m.id.slice(0, 40), emoji: typeof m.emoji === 'string' ? m.emoji.slice(0, 8) : '', uid: ws.id };
        if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
        break;
      }
      case 'seen': {
        if (typeof m.id !== 'string') return;
        const o = { t: 'seen', id: m.id.slice(0, 40) };
        if (ws.room) toRoom(ws.room, o, ws); else if (ws.partner) send(ws.partner, o);
        break;
      }
      case 'block':
      case 'report': {
        const p = ws.partner;
        if (p) {
          ws.blocked.add(p.id);
          if (m.t === 'report') addReport(p.tok, ws.tok, m.reason);
          unpair(ws);
        }
        break;
      }
      case 'greport': { // report one person inside an Adda room
        if (!ws.room) return;
        for (const t of ws.room.members) if (t.id === m.uid) { addReport(t.tok, ws.tok, m.reason); break; }
        break;
      }
    }
  });

  ws.on('close', () => leaveAll(ws));
  ws.on('error', () => {});
});

// keep connections alive and drop dead ones
setInterval(() => {
  wss.clients.forEach(c => { if (!c.isAlive) return c.terminate(); c.isAlive = false; c.ping(); });
}, 30000);

// live online count for everybody
setInterval(() => {
  const n = onlineCount();
  wss.clients.forEach(c => send(c, { t: 'online', n }));
}, 3000);

server.listen(PORT, () => console.log('Stranger Talk BD running on http://localhost:' + PORT));
