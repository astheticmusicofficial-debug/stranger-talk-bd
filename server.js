// Stranger Talk BD - anonymous random chat server. No database, nothing is saved.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain', '.xml': 'application/xml', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/') url = '/index.html';
  else if (!path.extname(url)) url += '.html';
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 4 * 1024 * 1024 });
const queues = { bd: [], global: [] };
let nextId = 1;

const send = (c, o) => { if (c && c.readyState === 1) c.send(JSON.stringify(o)); };
const onlineCount = () => wss.clients.size;

function removeFromQueues(c) {
  for (const k of Object.keys(queues)) queues[k] = queues[k].filter(x => x !== c);
}

function unpair(c, notify = true) {
  const p = c.partner;
  c.partner = null;
  if (p) {
    p.partner = null;
    if (notify) send(p, { t: 'partner_left' });
  }
}

function tryMatch(c) {
  const q = queues[c.mode];
  const idx = q.findIndex(o => o !== c && !c.blocked.has(o.id) && !o.blocked.has(c.id));
  if (idx === -1) {
    if (!q.includes(c)) q.push(c);
    send(c, { t: 'waiting' });
    return;
  }
  const other = q.splice(idx, 1)[0];
  c.partner = other; other.partner = c;
  send(c, { t: 'matched' });
  send(other, { t: 'matched' });
}

wss.on('connection', (ws) => {
  ws.id = nextId++;
  ws.mode = 'bd';
  ws.partner = null;
  ws.blocked = new Set();
  ws.hits = [];
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  send(ws, { t: 'online', n: onlineCount() });

  ws.on('message', (raw) => {
    // simple flood protection: max 30 events per 10 seconds
    const now = Date.now();
    ws.hits = ws.hits.filter(t => now - t < 10000);
    if (ws.hits.length >= 30) return;
    ws.hits.push(now);

    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    switch (m.t) {
      case 'find': {
        removeFromQueues(ws);
        unpair(ws);
        ws.mode = m.mode === 'global' ? 'global' : 'bd';
        tryMatch(ws);
        break;
      }
      case 'cancel': removeFromQueues(ws); break;
      case 'leave': removeFromQueues(ws); unpair(ws); break;
      case 'typing': if (ws.partner) send(ws.partner, { t: 'typing', on: !!m.on }); break;
      case 'msg': {
        if (!ws.partner) return;
        const kind = m.kind;
        let body = m.body;
        if (typeof body !== 'string' || typeof m.id !== 'string' || m.id.length > 40) return;
        if (kind === 'text') { body = body.slice(0, 2000); if (!body.trim()) return; }
        else if (kind === 'image') { if (!body.startsWith('data:image/') || body.length > 1500000) return; }
        else if (kind === 'voice') { if (!body.startsWith('data:audio/') || body.length > 3500000) return; }
        else return;
        let reply = null;
        if (m.reply && typeof m.reply.id === 'string' && typeof m.reply.preview === 'string') {
          reply = { id: m.reply.id.slice(0, 40), preview: m.reply.preview.slice(0, 100), mine: !!m.reply.mine };
        }
        const wave = Array.isArray(m.wave) ? m.wave.slice(0, 64).map(n => Math.max(0, Math.min(100, Math.round(+n) || 0))) : null;
        send(ws.partner, { t: 'msg', id: m.id, kind, body, dur: Math.min(+m.dur || 0, 600), wave, reply, ts: now });
        send(ws, { t: 'ack', id: m.id });
        break;
      }
      case 'react':
        if (ws.partner && typeof m.id === 'string') {
          send(ws.partner, { t: 'react', id: m.id.slice(0, 40), emoji: typeof m.emoji === 'string' ? m.emoji.slice(0, 8) : '' });
        }
        break;
      case 'block':
      case 'report': {
        const p = ws.partner;
        if (p) {
          ws.blocked.add(p.id);
          if (m.t === 'report') console.log(new Date().toISOString(), 'REPORT', String(m.reason || '').slice(0, 40));
          unpair(ws);
        }
        break;
      }
    }
  });

  ws.on('close', () => { removeFromQueues(ws); unpair(ws); });
  ws.on('error', () => {});
});

// keep connections alive and drop dead ones
setInterval(() => {
  wss.clients.forEach(c => {
    if (!c.isAlive) return c.terminate();
    c.isAlive = false;
    c.ping();
  });
}, 30000);

// live online count for everybody
setInterval(() => {
  const n = onlineCount();
  wss.clients.forEach(c => send(c, { t: 'online', n }));
}, 3000);

server.listen(PORT, () => console.log('Stranger Talk BD running on http://localhost:' + PORT));
