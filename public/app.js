(() => {
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const EMOJIS = ['👍','❤️','😂','😮','😢','🙏'];
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
                set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('demo'); // demo works only on your own computer
let ws, mode = store.get('mode', 'bd'), inChat = false, wantMatch = false;
let online = 0, shown = 0, replyTo = null, uid = 0;
let inGroup = false, wantGroup = false, myNick = '', myUid = 0, gcount = 0, lastKind = 'chat', reportTarget = null;
const GROUP_MAX = 20;
let groupJoinedAt = 0, lastTextAt = 0, lastVoiceAt = 0, matchAt = 0, exchanged = 0, autoReconnect = true, slotT = null, addaN = 0;
let tok = store.get('tok', null);
if (typeof tok !== 'string' || tok.length < 8) { tok = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('tok', tok); }

/* ---------- links are not allowed ---------- */
const LINK_RE = /(?:https?:\/\/|ftp:\/\/|www\.)\S+|\b(?:t\.me|wa\.me|bit\.ly|tinyurl\.com)\/?\S*|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|xyz|online|bd|site|link|app|info|store|shop|click|top|live|chat|gg|ly|io|me|co|tv|page|dev|cc|ru|pk)\b(?:\/\S*)?|\b\w+\s*(?:\(dot\)|\[dot\]|\sdot\s)\s*(?:com|net|org|xyz|online|bd)\b/gi;
const hasLink = t => { LINK_RE.lastIndex = 0; return LINK_RE.test(t); };
const stripLinks = t => t.replace(LINK_RE, '');
let linkToastAt = 0;
function linkWarn() { const n = Date.now(); if (n - linkToastAt > 2500) { linkToastAt = n; toast('Links are not allowed here'); } }
/* ---------- phone numbers are not allowed (English, Bengali and mixed digits, with any separators) ---------- */
const LIM = { text: 400, textGap: 800, voice1: 30, voiceGroup: 20, voiceGap: 5000, photoPerDay: 1, unlockMs: 30000, unlockMsgs: 5, skipDelay: 2500, domMax: 100, mediaMax: 135000 };
const toAscii = t => t.normalize('NFKC').replace(/[\u09E6-\u09EF]/g, d => String(d.charCodeAt(0) - 0x09E6)).replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
const PHONE_RE = /[+(]?\d(?:[\s\-.()\/_]*\d){6,}/;
const hasPhone = t => PHONE_RE.test(toAscii(t));
let phoneToastAt = 0;
function phoneWarn() { const n = Date.now(); if (n - phoneToastAt > 2500) { phoneToastAt = n; toast('Phone numbers are not allowed here'); } }
const msgs = new Map(); // id -> {el, kind, preview, mine, reacts:{me,them}}

/* ---------- helpers ---------- */
function setStatus(t) { const st = $('#status'); st.textContent = t; st.style.display = t ? 'block' : 'none'; $('#onl').style.display = t ? 'none' : 'flex'; }
const ICON_MIC = '<svg viewBox="0 0 24 24"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z"/></svg>', ICON_SEND = '<svg viewBox="0 0 24 24"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>', PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
function show(id) { $$('.screen').forEach(s => s.classList.toggle('on', s.id === id)); }
function toast(t, ms = 2600) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => e.style.display = 'none', ms); }
function tm(ts) { return new Date(ts || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
function mid() { return Date.now().toString(36) + (++uid) + Math.random().toString(36).slice(2, 6); }
function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
function sheet(id, on) { $('#' + id).classList.toggle('on', on); }
function fmt(s) { s = Math.round(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }


/* ---------- sounds (made in code, no files) ---------- */
let sndOn = store.get('sound', true) !== false, sctx = null, master = null, lastRecvAt = 0;
function audio() {
  if (!sctx) {
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
    sctx = new C(); master = sctx.createGain(); master.gain.value = .9;
    const comp = sctx.createDynamicsCompressor(); master.connect(comp); comp.connect(sctx.destination);
  }
  if (sctx.state === 'suspended') sctx.resume();
  return sctx;
}
function tone(f, at, dur, o = {}) {
  const c = audio(); if (!c) return;
  const t0 = c.currentTime + at, osc = c.createOscillator(), g = c.createGain();
  osc.type = o.type || 'sine'; osc.frequency.setValueAtTime(f, t0);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur * .7);
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(o.gain || .2, t0 + (o.atk || .006)); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  osc.connect(g); g.connect(master); osc.start(t0); osc.stop(t0 + dur + .03);
}
const jit = () => 1 + (Math.random() - .5) * .03; // tiny pitch change so it never sounds robotic
function sndSend() { // soft "bubble pop" with a little sparkle
  if (!sndOn) return; const j = jit();
  tone(480 * j, 0, .13, { to: 980 * j, gain: .22 });
  tone(1568 * j, .045, .16, { type: 'triangle', gain: .05 });
}
function sndRecv() { // warm two-note marimba "ding-dong"
  const n = Date.now(); if (!sndOn || n - lastRecvAt < 200) return; lastRecvAt = n; const j = jit();
  tone(880 * j, 0, .42, { gain: .15 }); tone(1760 * j, 0, .25, { gain: .03 });
  tone(1318.5 * j, .1, .55, { gain: .15 }); tone(2637 * j, .1, .3, { gain: .03 });
}
function sndMatch() { // rising chime when a stranger is found
  if (!sndOn) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * .075, .5, { gain: .12 }));
}
function sndLeft() { // soft falling notes when the stranger leaves
  if (!sndOn) return; tone(659.25, 0, .3, { gain: .1 }); tone(493.88, .12, .45, { gain: .1 });
}
// browsers only allow sound after a tap, so wake the audio on the first tap
document.addEventListener('pointerdown', () => { if (sndOn) audio(); });
function paintSoundSw() { $('#soundSw').setAttribute('aria-checked', String(sndOn)); }
$('#soundSw').onclick = () => { sndOn = !sndOn; store.set('sound', sndOn); paintSoundSw(); if (sndOn) { audio(); sndRecv(); } };
$$('#themeSeg button').forEach(b => b.onclick = () => setTheme(b.dataset.th));
function openOptions() {
  const safety = inChat && !inGroup;
  $('#safetyOpts').style.display = safety ? '' : 'none';
  $('#groupHint').style.display = inGroup ? '' : 'none';
  paintSoundSw(); sheet('dotsSheet', true);
}

/* ---------- online counter (smooth floating number) ---------- */
function paintOnline() {
  if (shown !== online) { shown += Math.sign(online - shown) * Math.max(1, Math.floor(Math.abs(online - shown) / 6)); if (Math.abs(online - shown) < 1) shown = online; }
  $$('.oc').forEach(e => e.textContent = shown.toLocaleString());
  const ot = $('#onlTxt'); if (ot) ot.textContent = inGroup ? `${gcount}/${GROUP_MAX} in this room` : `${shown.toLocaleString()} online`;
}
setInterval(paintOnline, 120);

/* ---------- socket ---------- */
function connect() {
  if (ws && ws.readyState <= 1) return;
  const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws = sock; let opened = false;
  sock.onopen = () => { opened = true; clearTimeout(slotT); send({ t: 'hello', tok }); if (wantMatch && !DEMO) send({ t: 'find', mode }); if (wantGroup) send({ t: 'group_join' }); };
  sock.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  sock.onclose = () => {
    if (sock !== ws) return;
    if (!opened) { if (wantMatch || wantGroup) waitForSlot(); return; } // server busy: keep the normal searching screen and retry quietly
    if (inChat) partnerGone(inGroup ? 'Connection lost.' : 'Connection lost. Please find a new stranger.');
    else if ((wantMatch || wantGroup) && autoReconnect) setTimeout(connect, 1500);
  };
}
// When the server is full we never show an error. The visitor stays on "Looking for a stranger…" and a tiny
// /slot check (no open connection) runs every 3-5 seconds. When a seat is free, the connection opens.
function waitForSlot() {
  clearTimeout(slotT);
  slotT = setTimeout(async () => {
    if (!(wantMatch || wantGroup)) return;
    try { const r = await fetch('/slot', { cache: 'no-store' }); const j = await r.json(); if (j && j.ok) return connect(); } catch {}
    waitForSlot();
  }, 3000 + Math.random() * 2000);
}
function ensureSocket() { autoReconnect = true; if (!ws || ws.readyState > 1) connect(); }
function handle(m) {
  switch (m.t) {
    case 'online': if (!DEMO) { online = m.n; addaN = m.g || 0; if (!shown) shown = m.n; paintAdda(); } break;
    case 'waiting': show('search'); break;
    case 'matched': if (!DEMO) startChat(); break;
    case 'banned': showBan(m.until); break;
    case 'joined': startGroup(m); break;
    case 'gcount': gcount = m.n; break;
    case 'gsys': sysChip(m.text); break;
    case 'history': showHistory(m.msgs); break;
    case 'meme_sfx': onMeme(m); break;
    case 'meme_cd': memeUntil = Date.now() + m.ms; paintMemeCd(); toast('Someone just played a sound. Wait a moment.'); break;
    case 'voice_removed': removeMsg(m.id); sysChip('A voice note was removed after reports'); break;
    case 'game': onGame(m); break;
    case 'greset': resetGroupView(); break;
    case 'denied': handleDenied(m); break;
    case 'idle': autoReconnect = false; wantMatch = false; wantGroup = false; if (inChat) partnerGone('You were disconnected after 5 minutes of inactivity.'); else { show('home'); toast('Disconnected after 5 minutes of inactivity'); } break;
    case 'msg': incoming(m); break;
    case 'seen': { const r = msgs.get(m.id); if (r && r.mine) { const t = r.el.querySelector('.tick'); if (t) { t.textContent = '✓✓'; t.classList.add('seen'); } } break; }
    case 'ack': { const r = msgs.get(m.id); if (r) { const t = r.el.querySelector('.tick'); if (t) t.textContent = '✓✓'; if (r.kind === 'image' && r.mine) { const u = photosUsed(); u.push(Date.now()); store.set('photos', u); updatePhotoBadge(); } } break; }
    case 'typing': typingUI(m.on, m.kind, m.nick); break;
    case 'react': setReact(m.id, inGroup ? String(m.uid) : 'them', m.emoji); break;
    case 'partner_left': if (!DEMO) { sndLeft(); partnerGone('Stranger left the chat.', true); } break;
  }
}

/* ---------- flow ---------- */
function lockSkip() { const b = $('#skipBtn'); b.disabled = true; setTimeout(() => { b.disabled = false; }, LIM.skipDelay); } // Skip works 2-3 seconds after a match
function clearMsgs() { msgs.forEach(r => (r.urls || []).forEach(u => { try { URL.revokeObjectURL(u); } catch {} })); msgs.clear(); }
function removeMsg(id) { const r = msgs.get(id); if (!r) return; (r.urls || []).forEach(u => { try { URL.revokeObjectURL(u); } catch {} }); r.el.remove(); msgs.delete(id); }
function trimDom() { const rows = $('#msgs').querySelectorAll('.row'); for (let i = 0; i < rows.length - LIM.domMax; i++) removeMsg(rows[i].dataset.id); } // keep 100 messages at most
function showHistory(list) {
  if (!inGroup || !Array.isArray(list) || !list.length) return;
  sysChip('💬 Last ' + list.length + ' messages');
  list.forEach(h => addMsg({ id: 'h' + h.id, kind: 'text', body: String(h.body), ts: h.ts, from: h.from, reply: null }, false));
}
function resetGroupView() { $$('#msgs .row').forEach(e => removeMsg(e.dataset.id)); sysChip('🌅 Daily reset at 12:00 PM (Bangladesh time). Adda is fresh!'); }
const DENY_TXT = { phone: 'Phone numbers are not allowed', link: 'Links are not allowed', slow: 'Please slow down a little', long: 'That is too long', size: 'That file is too big', locked: 'Photos unlock after 30 seconds or 5 messages', limit: 'You can send 1 photo per day', group: 'Photos are not allowed in আড্ডাবাজি', cooldown: 'Wait a few seconds before the next voice note', vlocked: 'Voice unlocks 30 seconds after you join আড্ডাবাজি', profanity: 'Please keep it respectful' };
function handleDenied(m) {
  removeMsg(m.id);
  if (m.reason === 'profanity') return toast('Please keep it respectful. Warning ' + (m.strikes || 1) + ' of 3. At 3 you are banned for 24 hours.', 4500);
  toast(DENY_TXT[m.reason] || 'Message not sent');
}
function exitGroupUI() { inGroup = false; $('#chat').classList.remove('group'); $('#whoName').textContent = 'Stranger'; $('#memeBtn').hidden = true; $('#muteBtn').hidden = true; closeTray(); }
function findNew() {
  wantMatch = true; wantGroup = false; inChat = false; demoN = 0; lastKind = 'chat'; exitGroupUI();
  $('#searchTitle').textContent = 'Looking for a stranger…';
  if (!DEMO) { ensureSocket(); send({ t: 'find', mode }); }
  show('search');
  if (DEMO) setTimeout(() => { if (wantMatch && !inChat) startChat(); }, 1500 + Math.random() * 1000);
}
function startChat() {
  unseen.clear(); matchAt = Date.now(); exchanged = 0; gameReset();
  inChat = true; disarmSkip(); exitGroupUI(); lastKind = 'chat';
  $('#warnChip').textContent = '🔒 You are chatting with a real stranger. Chats are temporary and deleted when you leave. Never share money, OTPs or passwords.';
  $$('#msgs .row, #msgs .chip:not(:nth-child(-n+2))').forEach(e => e.remove());
  clearMsgs(); setReply(null); typingUI(false);
  $('#gone').classList.remove('on'); $('#inputWrap').style.display = '';
  setStatus(''); $('#inp').value = ''; grow(); toggleSend();
  updatePhotoBadge();
  show('chat'); sndMatch(); lockSkip();
  if (navigator.vibrate) navigator.vibrate(60);
  setTimeout(() => $('#inp').focus(), 150);
}
function partnerGone(text, canReport) {
  inChat = false; disarmSkip(); typingUI(false);
  $('#newBtn').textContent = lastKind === 'group' ? 'Rejoin আড্ডাবাজি' : 'Find a new stranger';
  gameReset(); closeTray();
  const rb = $('#reportLastBtn'); rb.hidden = !(canReport && lastKind === 'chat'); rb.disabled = false; rb.textContent = '🚩 Report';
  paintAdda();
  setStatus('left the chat');
  $('#goneTxt').textContent = text;
  $('#gone').classList.add('on'); $('#inputWrap').style.display = 'none';
  stopRec(true); closeMenu();
}
function leaveToHome() { wantMatch = false; wantGroup = false; inChat = false; send({ t: 'leave' }); exitGroupUI(); show('home'); pollStats(); }

/* ---------- Adda (group chat) ---------- */
function joinGroup() {
  wantGroup = true; wantMatch = false; inChat = false; lastKind = 'group';
  $('#searchTitle').textContent = 'Joining আড্ডাবাজি…';
  ensureSocket(); send({ t: 'group_join' }); show('search');
}
function startGroup(m) {
  inGroup = true; wantGroup = false; inChat = true; lastKind = 'group'; myNick = m.nick; myUid = m.uid; gcount = m.count; disarmSkip();
  groupJoinedAt = Date.now(); memeUntil = Date.now() + (m.memeCd || 0); gameReset(); $('#memeBtn').hidden = false; $('#muteBtn').hidden = false; paintMute(); paintMemeCd();
  $$('#msgs .row, #msgs .chip:not(:nth-child(-n+2))').forEach(e => e.remove());
  clearMsgs(); setReply(null); typingUI(false);
  $('#gone').classList.remove('on'); $('#inputWrap').style.display = '';
  $('#chat').classList.add('group'); $('#whoName').textContent = 'আড্ডাবাজি'; setStatus('');
  $('#warnChip').textContent = `👥 You are ${m.nick}. Up to ${m.max || GROUP_MAX} people chat here. Be kind. No links, no spam. Never share money, OTPs or passwords.`;
  $('#inp').value = ''; grow(); toggleSend(); updatePhotoBadge(); show('chat'); sndMatch();
  if (navigator.vibrate) navigator.vibrate(60);
}
function sysChip(text) {
  const c = document.createElement('div'); c.className = 'chip sys'; c.textContent = text;
  const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  box.insertBefore(c, $('#typing')); if (near) box.scrollTop = box.scrollHeight;
}
let banT;
function showBan(until) {
  wantMatch = false; wantGroup = false; inChat = false; stopRec(true); exitGroupUI(); show('banned');
  clearInterval(banT);
  const tick = () => {
    const s = Math.max(0, Math.round((until - Date.now()) / 1000));
    $('#banLeft').textContent = [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(x => String(x).padStart(2, '0')).join(':');
    if (s <= 0) { clearInterval(banT); show('home'); }
  };
  tick(); banT = setInterval(tick, 1000);
}

const chk = $('#ageChk');
chk.checked = !!store.get('age18', false);
const paintStart = () => $('#startBtn').classList.toggle('off', !chk.checked);
chk.onchange = () => { store.set('age18', chk.checked); paintStart(); };
paintStart();
function ageOK() {
  if (chk.checked) return true;
  const a = $('#agree'); a.classList.remove('shake'); void a.offsetWidth; a.classList.add('shake');
  toast('Please tick the box to confirm you are 18 or older'); return false;
}
$('#startBtn').onclick = () => { if (ageOK()) findNew(); };
$('#groupBtn').onclick = () => { if (ageOK()) joinGroup(); };
$('#newBtn').onclick = () => lastKind === 'group' ? joinGroup() : findNew();
$('#cancelBtn').onclick = () => { wantMatch = false; wantGroup = false; send({ t: 'cancel' }); send({ t: 'group_leave' }); show('home'); };
let skipArmed = false, skipT;
function disarmSkip() { skipArmed = false; clearTimeout(skipT); const b = $('#skipBtn'); b.textContent = 'Skip'; b.classList.remove('sure'); }
$('#skipBtn').onclick = () => {
  if (!inChat) return findNew();
  if (!skipArmed) { // first tap: the button itself asks "Sure?"
    skipArmed = true; const b = $('#skipBtn'); b.textContent = 'Sure?'; b.classList.add('sure');
    skipT = setTimeout(disarmSkip, 3000);
  } else { disarmSkip(); findNew(); } // second tap: skip to the next person
};
$('#backBtn').onclick = () => inGroup ? leaveToHome() : inChat ? sheet('leaveSheet', true) : leaveToHome();
$('#leaveYes').onclick = () => { sheet('leaveSheet', false); leaveToHome(); };
$('#dotsBtn').onclick = openOptions;
$('#optBlock').onclick = () => { sheet('dotsSheet', false); send({ t: 'block' }); toast('Stranger blocked'); findNew(); };
$('#optReport').onclick = () => { reportTarget = null; sheet('dotsSheet', false); sheet('reportSheet', true); };
$$('#reportSheet [data-r]').forEach(b => b.onclick = () => {
  sheet('reportSheet', false);
  if (reportTarget === 'last') { send({ t: 'report_last', reason: b.dataset.r }); reportTarget = null; const rb2 = $('#reportLastBtn'); rb2.disabled = true; rb2.textContent = '✓ Reported'; return toast('Thank you. We will review your report.'); }
  if (reportTarget) { send({ t: 'greport', uid: reportTarget, reason: b.dataset.r }); reportTarget = null; return toast('Thank you. We will review your report.'); }
  send({ t: 'report', reason: b.dataset.r }); toast('Thank you. We will review your report.'); findNew();
});
$$('[data-close]').forEach(b => b.onclick = () => { reportTarget = null; $$('.sheet').forEach(s => s.classList.remove('on')); });
$$('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.classList.remove('on'); }));

function paintMode() { $$('#modeSeg button').forEach(b => b.classList.toggle('sel', b.dataset.m === mode)); }
$$('#modeSeg button').forEach(b => b.onclick = () => { mode = b.dataset.m; store.set('mode', mode); paintMode(); });
paintMode();

/* ---------- rendering messages ---------- */
function previewOf(kind, body) { return kind === 'image' ? '📷 Photo' : kind === 'voice' ? '🎤 Voice message' : body.slice(0, 80); }

function addMsg({ id, kind, body, dur, wave, reply, ts, from }, mine) {
  const row = document.createElement('div');
  row.className = 'row ' + (mine ? 'mine' : 'theirs');
  row.dataset.id = id;
  const b = document.createElement('div'); b.className = 'bubble'; row.appendChild(b);
  if (inGroup && !mine && from) {
    const sn = document.createElement('div'); sn.className = 'sname'; sn.textContent = from.nick;
    let h = 0; for (const c of from.nick) h = (h * 31 + c.charCodeAt(0)) % 360; sn.style.setProperty('--h', h); b.appendChild(sn);
  }

  if (reply) {
    const q = document.createElement('div');
    q.className = 'quote' + (reply.mine === mine ? '' : ' t');
    // reply.mine is from the sender's point of view
    const fromMe = inGroup ? (reply.nick === myNick) : (mine ? reply.mine : !reply.mine);
    q.className = 'quote' + (fromMe ? '' : ' t');
    q.innerHTML = '<b></b><span></span>';
    q.firstChild.textContent = fromMe ? 'You' : (inGroup ? (reply.nick || 'Guest') : 'Stranger');
    q.lastChild.textContent = reply.preview;
    q.onclick = () => jumpTo(reply.id);
    b.appendChild(q);
  }

  const urls = [];
  if (kind === 'text') {
    const t = document.createElement('span'); t.className = 'txt'; t.textContent = body; b.appendChild(t);
    b.appendChild(metaEl(ts, mine, 'meta'));
  } else if (kind === 'image') {
    const u = blobUrl(body); urls.push(u);
    const im = document.createElement('img'); im.className = 'pic'; im.src = u; im.alt = 'Photo';
    im.onclick = () => { $('#viewer img').src = u; $('#viewer').classList.add('on'); };
    b.appendChild(im); b.appendChild(metaEl(ts, mine, 'pic-meta'));
  } else {
    const u = blobUrl(body); urls.push(u);
    b.appendChild(voiceEl(u, dur, wave, id)); b.appendChild(metaEl(ts, mine, 'meta'));
    if (inGroup && !mine) { // 3 different reports remove this voice note for everyone
      const rbn = document.createElement('button'); rbn.className = 'vrep'; rbn.textContent = '🚩'; rbn.setAttribute('aria-label', 'Report this voice note');
      rbn.onclick = () => { send({ t: 'greport_voice', id }); rbn.disabled = true; toast('Reported. Thank you.'); };
      b.appendChild(rbn);
    }
  }
  const more = document.createElement('button'); more.className = 'more'; more.setAttribute('aria-label', 'Options'); more.textContent = '⌄';
  const rc = document.createElement('div'); rc.className = 'reacts'; b.append(more, rc);

  const box = $('#msgs');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  box.insertBefore(row, $('#typing'));
  msgs.set(id, { el: row, kind, preview: previewOf(kind, body), mine, nick: mine ? myNick : (from ? from.nick : ''), uid: from ? from.uid : null, reacts: new Map(), urls });
  bindGestures(row, id);
  if (near || mine) box.scrollTop = box.scrollHeight;
  trimDom();
}
function metaEl(ts, mine, cls) {
  const m = document.createElement('span'); m.className = cls; m.append(tm(ts));
  if (mine) { m.append(' '); const t = document.createElement('span'); t.className = 'tick'; t.textContent = '✓'; m.append(t); }
  return m;
}
// photos and voice notes are shown from a temporary blob address which is released when the message leaves the screen
function blobUrl(d) {
  try {
    const i = d.indexOf(','), mime = d.slice(5, d.indexOf(';')), bin = atob(d.slice(i + 1)), a = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k);
    return URL.createObjectURL(new Blob([a], { type: mime }));
  } catch { return ''; }
}

function voiceEl(src, dur, wave, id) {
  if (!Array.isArray(wave) || !wave.length) { // no recorded shape: make a stable pseudo waveform
    let h = 7; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    wave = Array.from({ length: 40 }, () => { h = (h * 1664525 + 1013904223) >>> 0; return 15 + (h >>> 24) % 75; });
  }
  const n = wave.length;
  const w = document.createElement('div'); w.className = 'voice';
  const a = new Audio(src); a.preload = 'metadata';
  const pl = document.createElement('button'); pl.className = 'pl'; pl.innerHTML = PLAY; pl.setAttribute('aria-label', 'Play');
  const wv = document.createElement('div'); wv.className = 'wv';
  const bars = document.createElement('div'); bars.className = 'bars';
  wave.forEach(v => { const sp = document.createElement('span'); sp.style.height = (4 + Math.max(0, Math.min(100, v)) / 100 * 22) + 'px'; bars.appendChild(sp); });
  const knob = document.createElement('i'); knob.className = 'knob';
  const t = document.createElement('small'); t.textContent = fmt(dur);
  wv.append(bars, knob, t); w.append(pl, wv);
  const total = () => (a.duration && isFinite(a.duration)) ? a.duration : dur;
  const upd = () => {
    const d = total(), p = d ? Math.min(1, a.currentTime / d) : 0, k = Math.round(p * n);
    [...bars.children].forEach((x, i) => x.classList.toggle('on', i < k));
    knob.style.left = (p * 100) + '%';
    t.textContent = fmt(a.currentTime > 0 ? a.currentTime : d);
  };
  pl.onclick = () => { if (a.paused) { $$('audio').forEach(x => x.pause()); a.play(); } else a.pause(); };
  a.onplay = () => pl.innerHTML = PAUSE;
  a.onpause = () => pl.innerHTML = PLAY;
  a.ontimeupdate = upd;
  a.onended = () => { a.currentTime = 0; pl.innerHTML = PLAY; upd(); };
  wv.onclick = e => { const r = wv.getBoundingClientRect(); a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total(); upd(); };
  return w;
}

function jumpTo(id) {
  const r = msgs.get(id); if (!r) return;
  r.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  r.el.classList.remove('flash'); void r.el.offsetWidth; r.el.classList.add('flash');
}

const unseen = new Set();
function markSeen(id) {
  if (!document.hidden && $('#chat').classList.contains('on')) send({ t: 'seen', id }); else unseen.add(id);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !$('#chat').classList.contains('on')) return;
  unseen.forEach(id => send({ t: 'seen', id })); unseen.clear();
});
function incoming(m) {
  addMsg(m, false); typingUI(false); markSeen(m.id); sndRecv(); if (!inGroup) { exchanged++; updateGameBtn(); }
  if (document.hidden && navigator.vibrate) navigator.vibrate(40);
}
let tTimer;
function typingUI(on, kind, nick) {
  const t = $('#typing'), box = $('#msgs'), voice = kind === 'voice';
  t.style.display = on && !voice ? 'flex' : 'none';
  if (inChat) setStatus(on ? ((inGroup && nick ? nick + ' is ' : '') + (voice ? '🎙️ recording audio…' : 'typing…')) : '');
  if (on) {
    if (!voice && box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight;
    clearTimeout(tTimer); tTimer = setTimeout(() => typingUI(false), 4000);
  }
}

/* ---------- reactions ---------- */
function setReact(id, who, emoji) {
  const r = msgs.get(id); if (!r) return;
  if (emoji) r.reacts.set(who, emoji); else r.reacts.delete(who);
  const counts = new Map();
  for (const e of r.reacts.values()) counts.set(e, (counts.get(e) || 0) + 1);
  r.el.querySelector('.reacts').textContent = [...counts].map(([e, c]) => c > 1 ? e + c : e).join(' ');
  r.el.classList.toggle('has-r', counts.size > 0);
}

/* ---------- menu: reactions + reply ---------- */
let menuId = null;
const emo = $('#emo');
EMOJIS.forEach(e => { const b = document.createElement('button'); b.textContent = e; b.onclick = () => {
  const r = msgs.get(menuId); if (!r) return;
  const next = r.reacts.get('me') === e ? '' : e; setReact(menuId, 'me', next); send({ t: 'react', id: menuId, emoji: next }); closeMenu(); }; emo.appendChild(b); });
function openMenu(id) {
  const r = msgs.get(id); if (!r) return; menuId = id;
  $('#actReport').style.display = (inGroup && !r.mine && r.uid) ? 'block' : 'none';
  const bub = r.el.querySelector('.bubble').getBoundingClientRect();
  const m = $('#menu'); m.classList.add('on');
  const w = m.offsetWidth, h = m.offsetHeight;
  let x = r.mine ? bub.right - w : bub.left; x = Math.max(8, Math.min(innerWidth - w - 8, x));
  let y = bub.top - h - 6; if (y < 8) y = Math.min(innerHeight - h - 8, bub.bottom + 6);
  m.style.left = x + 'px'; m.style.top = y + 'px';
}
function closeMenu() { $('#menu').classList.remove('on'); menuId = null; }
document.addEventListener('pointerdown', e => { if (!e.target.closest('#menu') && !e.target.closest('.more')) closeMenu(); });
$('#msgs').addEventListener('scroll', closeMenu);
$('#actReply').onclick = () => { const id = menuId; closeMenu(); setReply(id); };
$('#actReport').onclick = () => { const r = msgs.get(menuId); closeMenu(); if (!r || r.mine || !r.uid) return; reportTarget = r.uid; sheet('reportSheet', true); };

function bindGestures(row, id) {
  row.querySelector('.more').onclick = e => { e.stopPropagation(); openMenu(id); };
  row.ondblclick = e => { if (!e.target.closest('img,.voice')) openMenu(id); };
  row.addEventListener('contextmenu', e => { e.preventDefault(); openMenu(id); });
  let x0, y0, dx = 0, lp, swiping = false;
  row.addEventListener('touchstart', e => {
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; swiping = false;
    lp = setTimeout(() => { lp = null; if (navigator.vibrate) navigator.vibrate(15); openMenu(id); }, 480);
  }, { passive: true });
  row.addEventListener('touchmove', e => {
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (Math.abs(mx) > 8 || Math.abs(my) > 8) { clearTimeout(lp); lp = null; }
    if (Math.abs(mx) > Math.abs(my) && mx > 0) { swiping = true; dx = Math.min(mx, 70); row.style.transform = `translateX(${dx}px)`; }
  }, { passive: true });
  const end = () => {
    clearTimeout(lp);
    row.style.transform = '';
    if (swiping && dx > 50) { if (navigator.vibrate) navigator.vibrate(10); setReply(id); }
    swiping = false; dx = 0;
  };
  row.addEventListener('touchend', end); row.addEventListener('touchcancel', end);
}

/* ---------- reply ---------- */
function setReply(id) {
  const bar = $('#replybar');
  if (!id || !msgs.get(id)) { replyTo = null; bar.classList.remove('on'); return; }
  const r = msgs.get(id);
  replyTo = { id, preview: r.preview, mine: r.mine, nick: r.nick };
  const q = $('#replyQ');
  q.innerHTML = '<div style="min-width:0"><b></b><span></span></div><button class="x" aria-label="Cancel reply">✕</button>';
  q.querySelector('b').textContent = r.mine ? 'You' : (inGroup ? r.nick : 'Stranger');
  q.querySelector('span').textContent = r.preview;
  q.querySelector('.x').onclick = () => setReply(null);
  q.className = 'quote' + (r.mine ? '' : ' t');
  bar.classList.add('on'); $('#inp').focus();
}

/* ---------- sending text ---------- */
const inp = $('#inp');
function grow() { inp.style.height = 'auto'; const h = inp.scrollHeight; inp.style.height = h ? Math.min(h, 110) + 'px' : ''; }
function toggleSend() { $('#sendBtn').innerHTML = inp.value.trim() ? ICON_SEND : ICON_MIC; }
let lastTyping = 0, stopT;
inp.addEventListener('paste', e => {
  const t = (e.clipboardData || window.clipboardData).getData('text') || '';
  if (!hasLink(t)) return;
  e.preventDefault(); linkWarn();
  const clean = stripLinks(t);
  if (clean) { inp.setRangeText(clean, inp.selectionStart, inp.selectionEnd, 'end'); inp.dispatchEvent(new Event('input')); }
});
inp.addEventListener('input', () => {
  if (hasLink(inp.value)) { inp.value = stripLinks(inp.value); linkWarn(); }
  if (hasPhone(inp.value)) phoneWarn();
  grow(); toggleSend();
  const n = Date.now();
  if (n - lastTyping > 2500) { send({ t: 'typing', on: true }); lastTyping = n; }
  clearTimeout(stopT); stopT = setTimeout(() => { send({ t: 'typing', on: false }); lastTyping = 0; }, 2000);
});
inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && innerWidth > 700) { e.preventDefault(); sendText(); } });
function deliver(kind, body, dur, wave) {
  if (!inChat) return false;
  if (kind === 'text') {
    body = stripLinks(body); if (!body.trim()) return false;
    if (body.length > LIM.text) { toast('Messages can have up to 400 characters'); return false; }
    if (hasPhone(body)) { toast('Phone numbers are not allowed here'); return false; }
    const n = Date.now(); if (n - lastTextAt < LIM.textGap) { toast('Please slow down a little'); return false; } lastTextAt = n;
  }
  if (!inGroup) { exchanged++; updateGameBtn(); }
  const id = mid();
  const m = { id, kind, body, dur: dur || 0, wave: wave || null, reply: replyTo, ts: Date.now() };
  send({ t: 'msg', id, kind, body, dur: dur || 0, wave: wave || null, reply: replyTo });
  addMsg(m, true); setReply(null); sndSend();
  if (DEMO) { setTimeout(() => handle({ t: 'ack', id }), 450); setTimeout(() => handle({ t: 'seen', id }), 1300); demoReply(kind, id); }
}
function sendText() {
  const v = inp.value.trim(); if (!v) return;
  if (deliver('text', v) === false) return;
  inp.value = ''; grow(); toggleSend();
  send({ t: 'typing', on: false }); lastTyping = 0; inp.focus();
}
$('#sendBtn').onclick = () => {
  if ($('#bar').classList.contains('recording')) return stopRec(false);
  if (inp.value.trim()) sendText(); else startRec();
};

/* ---------- photos: 1 per day, 1-to-1 chat only, locked for 30 seconds / 5 messages, checked on the phone before sending ---------- */
const DAY = 24 * 3600 * 1000;
function photosUsed() { const now = Date.now(); const a = store.get('photos', []).filter(t => now - t < DAY); store.set('photos', a); return a; }
function photoState() {
  if (inGroup) return 'group';
  if (Date.now() - matchAt < LIM.unlockMs && exchanged < LIM.unlockMsgs) return 'locked';
  if (photosUsed().length >= LIM.photoPerDay) return 'limit';
  return 'ok';
}
function updatePhotoBadge() {
  const st = photoState(), b = $('#photoLeft');
  b.textContent = st === 'locked' ? '🔒' : String(Math.max(0, LIM.photoPerDay - photosUsed().length));
  b.classList.toggle('lock', st === 'locked');
}
setInterval(() => { if (inChat && !inGroup) updatePhotoBadge(); }, 1000);
$('#photoBtn').onclick = () => {
  if (!inChat) return;
  const st = photoState();
  if (st === 'group') return;
  if (st === 'locked') { const left = Math.max(0, Math.ceil((LIM.unlockMs - (Date.now() - matchAt)) / 1000)); return toast(`Photos unlock in ${left}s, or after ${LIM.unlockMsgs} messages`); }
  if (st === 'limit') { const used = photosUsed(); const hrs = Math.max(1, Math.ceil((DAY - (Date.now() - used[0])) / 3600000)); return toast(`You can send 1 photo per day. Try again in about ${hrs} hour${hrs > 1 ? 's' : ''}.`); }
  $('#file').click();
};
// the adult-photo checker (NSFWJS) is a file of our own site. It is downloaded only when somebody sends a photo, and it runs on the phone.
let nsfwP = null;
function loadScript(src) { return new Promise((ok, no) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => no(new Error('load ' + src)); document.head.appendChild(el); }); }
function loadNSFW() {
  if (!nsfwP) nsfwP = (async () => {
    if (!('regeneratorRuntime' in window)) window.regeneratorRuntime = undefined; // lets the library start without 'eval', so our strict security policy stays on
    await loadScript('/vendor/tf.min.js'); await loadScript('/vendor/nsfwjs.min.js');
    const m = new window.nsfwjs.NSFWJS('/vendor/nsfw/model.json', { size: 224 }); await m.load(); return m;
  })().catch(e => { nsfwP = null; throw e; });
  return nsfwP;
}
const isAdult = sc => (sc.Porn || 0) >= 0.45 || (sc.Hentai || 0) >= 0.50 || (sc.Sexy || 0) >= 0.85;
$('#file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !inChat || photoState() !== 'ok') return;
  if (!f.type.startsWith('image/')) return toast('Please choose an image');
  try {
    toast(nsfwP ? 'Checking photo…' : 'Preparing the photo safety check… the first time takes a few seconds', 9000);
    const [model, shot] = await Promise.all([loadNSFW(), compress(f)]);
    const sc = {}; (await model.classify(shot.canvas)).forEach(p => { sc[p.className] = p.probability; });
    if (isAdult(sc)) { // blocked: it never leaves this phone. 24 hour ban.
      send({ t: 'nsfw_ban' }); showBan(Date.now() + 24 * 3600 * 1000); return;
    }
    if (!inChat || photoState() !== 'ok') return;
    toast('Sending…', 1200); deliver('image', shot.dataUrl);
  } catch (err) { toast('Could not check this photo. Please try again.'); } // if the check fails, the photo is NOT sent
};
const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
const blobToDataUrl = bl => new Promise((r, j) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = j; fr.readAsDataURL(bl); });
// small photo: longest side 800px, WebP (or JPEG) quality 0.65, at most 100 KB
function compress(file) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('img')); };
    img.onload = async () => {
      try {
        URL.revokeObjectURL(u);
        let scale = Math.min(1, 800 / Math.max(img.width, img.height));
        for (let round = 0; round < 6; round++) {
          const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          for (const q of [0.65, 0.5, 0.4, 0.3]) {
            let blob = await toBlob(c, 'image/webp', q); if (!blob || blob.type !== 'image/webp') blob = await toBlob(c, 'image/jpeg', q);
            if (blob && blob.size <= 100 * 1024) { const dataUrl = await blobToDataUrl(blob); if (dataUrl.length <= LIM.mediaMax) return res({ canvas: c, dataUrl }); }
          }
          scale *= 0.8;
        }
        rej(new Error('too big'));
      } catch (er) { rej(er); }
    };
    img.src = u;
  });
}
$('#viewer').onclick = () => $('#viewer').classList.remove('on');

/* ---------- voice messages: unlimited ---------- */
const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5.5" y="3.5" width="5" height="17" rx="1.6"/><rect x="13.5" y="3.5" width="5" height="17" rx="1.6"/></svg>';
let actx, an, anBuf, sampTimer, recPing, samples = [];
let rec, chunks = [], recStream, recStart = 0, recTimer, recCancelled = false, recPaused = false, pausedAt = 0, pausedTotal = 0, recDur = 0;
function elapsed() { if (!recStart) return 0; const now = Date.now(); return Math.max(0, (now - recStart - pausedTotal - (recPaused ? now - pausedAt : 0)) / 1000); }
function makeWave(sm) {
  const N = 40; if (sm.length < 3) return null;
  const out = [], per = sm.length / N;
  for (let i = 0; i < N; i++) { const a = Math.floor(i * per), b = Math.max(a + 1, Math.floor((i + 1) * per)); let m = 0; for (let j = a; j < b && j < sm.length; j++) m = Math.max(m, sm[j]); out.push(m); }
  const peak = Math.max(0.08, ...out);
  return out.map(v => Math.round(Math.min(1, v / peak) * 100));
}
// live waveform while recording: dots on the left, bars grow in from the right (like WhatsApp)
function drawLive() {
  const cv = $('#recWave'); if (!cv || !cv.clientWidth) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = getComputedStyle(cv).color;
  const step = 6, slots = Math.floor(W / step), mid = H / 2, last = samples.slice(-slots);
  for (let i = 0; i < slots; i++) {
    const idx = i - (slots - last.length), x = i * step + 1;
    if (idx < 0) { ctx.beginPath(); ctx.arc(x + 1.2, mid, 1.3, 0, 7); ctx.fill(); }
    else { const h = Math.max(4, Math.min(1, last[idx] * 4.5) * (H - 4)); ctx.fillRect(x, mid - h / 2, 2.6, h); }
  }
}
function showRecPanel(on) { $('#bar').style.display = on ? 'none' : ''; $('#recPanel').classList.toggle('on', on); if (on) requestAnimationFrame(drawLive); }
function setPauseUI(p) { $('#recPause').innerHTML = (p ? ICON_MIC.replace('<svg', '<svg fill="currentColor"') : PAUSE_ICON) + '<span>' + (p ? 'Resume' : 'Pause') + '</span>'; }
function togglePause() {
  if (!rec || rec.state === 'inactive') return;
  if (recPaused) { rec.resume(); pausedTotal += Date.now() - pausedAt; recPaused = false; }
  else { rec.pause(); recPaused = true; pausedAt = Date.now(); }
  setPauseUI(recPaused);
}
async function startRec() {
  if (!inChat) return;
  const wait = LIM.voiceGap - (Date.now() - lastVoiceAt);
  if (wait > 0) return toast(`Wait ${Math.ceil(wait / 1000)}s before the next voice note`);
  if (inGroup && Date.now() - groupJoinedAt < 30000) return toast(`Voice unlocks in ${Math.ceil((30000 - (Date.now() - groupJoinedAt)) / 1000)}s. This stops drive-by trolls.`);
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Voice messages are not supported in this browser');
  try { recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return toast('Please allow microphone access to send voice messages'); }
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  const mt = types.find(t => MediaRecorder.isTypeSupported(t));
  try { rec = new MediaRecorder(recStream, Object.assign(mt ? { mimeType: mt } : {}, { audioBitsPerSecond: 20000 })); }
  catch { recStream.getTracks().forEach(t => t.stop()); return toast('Could not start recording'); }
  chunks = []; recCancelled = false; recPaused = false; pausedTotal = 0; samples = []; an = null;
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    recStream.getTracks().forEach(t => t.stop());
    clearInterval(sampTimer); if (actx) { try { actx.close(); } catch {} }
    const wave = makeWave(samples), dur = recDur;
    if (recCancelled || dur < .6 || !chunks.length) return;
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const fr = new FileReader();
    fr.onload = () => { if (fr.result.length > LIM.mediaMax) return toast('That voice note is too big. Please record a shorter one.'); lastVoiceAt = Date.now(); deliver('voice', fr.result, dur, wave); };
    fr.readAsDataURL(blob);
  };
  try { // listen to the mic level: used for the live waveform and the shape of the sent message
    actx = new (window.AudioContext || window.webkitAudioContext)();
    an = actx.createAnalyser(); an.fftSize = 512; actx.createMediaStreamSource(recStream).connect(an);
    anBuf = new Uint8Array(an.fftSize);
  } catch { actx = null; an = null; }
  sampTimer = setInterval(() => {
    if (recPaused) return;
    let v = 0.04;
    if (an) { an.getByteTimeDomainData(anBuf); let sum = 0; for (const x of anBuf) { const d = (x - 128) / 128; sum += d * d; } v = Math.sqrt(sum / anBuf.length); }
    samples.push(v); drawLive();
  }, 80);
  rec.start(); recStart = Date.now();
  send({ t: 'typing', on: true, kind: 'voice' }); clearInterval(recPing); recPing = setInterval(() => send({ t: 'typing', on: true, kind: 'voice' }), 2500);
  $('#recTm').textContent = '0:00'; setPauseUI(false); showRecPanel(true);
  const maxS = inGroup ? LIM.voiceGroup : LIM.voice1;
  recTimer = setInterval(() => { const s = elapsed(); $('#recTm').textContent = fmt(s); if (s >= maxS) { toast('Time limit reached: ' + maxS + ' seconds'); stopRec(false); } }, 200);
}
function stopRec(cancel) {
  clearInterval(recTimer);
  if (rec && rec.state !== 'inactive') { recDur = elapsed(); recCancelled = cancel; recPaused = false; rec.stop(); clearInterval(recPing); send({ t: 'typing', on: false, kind: 'voice' }); }
  showRecPanel(false); toggleSend();
}
$('#recCancel').onclick = () => stopRec(true);
$('#recSend').onclick = () => stopRec(false);
$('#recPause').onclick = togglePause;

/* ---------- Adda meme soundboard (group only) ---------- */
const MEMES = [
  { id: 'faaah', label: '😱 Faaah!', file: '/sounds/faaah.mp3' },
  { id: 'awkward-moment', label: '😳 Awkward...', file: '/sounds/awkward-moment.mp3' },
  { id: 'what-a-good-boy', label: '😏 Good Boy', file: '/sounds/what-a-good-boy.mp3' },
  { id: 'boom-shaka-kr-na', label: '🔥 Boom Shaka!', file: '/sounds/boom-shaka-kr-na.mp3' },
  { id: 'nahi-nahi-saluke-yaha-kuchh-to-gadbad-hai', label: '🕵️ Kuch To Gadbad Hai!', file: '/sounds/nahi-nahi-saluke-yaha-kuchh-to-gadbad-hai.mp3' }
];
let memeUntil = 0, memeMuted = !!store.get('memeMuted', false), memeWarm = false;
function paintMute() { $('#muteBtn').textContent = memeMuted ? '🔇' : '🔊'; }
$('#muteBtn').onclick = () => { memeMuted = !memeMuted; store.set('memeMuted', memeMuted); paintMute(); toast(memeMuted ? 'Meme sounds muted' : 'Meme sounds on'); };
MEMES.forEach(mm => {
  const bt = document.createElement('button'); bt.textContent = mm.label;
  bt.onclick = () => { if (Date.now() < memeUntil) return; send({ t: 'meme_sfx', id: mm.id }); closeTray(); };
  $('#memeBtns').appendChild(bt);
});
function closeTray() { $('#memeTray').hidden = true; }
$('#memeBtn').onclick = () => {
  const tr = $('#memeTray'); tr.hidden = !tr.hidden; paintMemeCd();
  if (!tr.hidden && !memeWarm) { memeWarm = true; MEMES.forEach(f => { const a = new Audio(); a.preload = 'auto'; a.src = f.file; }); } // saves the sounds in the browser (they are small)
};
function paintMemeCd() {
  const left = Math.ceil((memeUntil - Date.now()) / 1000);
  $('#memeCd').textContent = left > 0 ? 'Wait ' + left + 's' : 'Ready';
  $$('#memeBtns button').forEach(x => { x.disabled = left > 0; });
  $('#memeBtn').style.opacity = left > 0 ? '.55' : '1';
}
setInterval(() => { if (inGroup && memeUntil > Date.now() - 1000) paintMemeCd(); }, 300);
function onMeme(m) {
  if (!inGroup) return; const f = MEMES.find(x => x.id === m.id); if (!f) return;
  memeUntil = Date.now() + (m.cd || 15000); paintMemeCd();
  const c = document.createElement('div'); c.className = 'chip meme'; c.textContent = (m.nick || 'Someone') + ' played ' + f.label;
  const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  box.insertBefore(c, $('#typing')); if (near) box.scrollTop = box.scrollHeight;
  if (!memeMuted) { try { const a = new Audio(f.file); a.volume = 0.9; a.play().catch(() => {}); } catch {} }
}
setInterval(() => { const lock = inGroup && Date.now() - groupJoinedAt < 30000; $('#sendBtn').classList.toggle('vlock', lock && !$('#inp').value.trim()); }, 500);
$('#addaHint').onclick = joinGroup; $('#addaHint2').onclick = joinGroup;
$('#reportLastBtn').onclick = () => { reportTarget = 'last'; sheet('reportSheet', true); };

/* ---------- Truth & Dare (1-on-1): appears after 10 messages, both people must say yes ---------- */
const TRUTHS = [
  'Tomar life er sob theke funny moment ta ki?', 'Last kon jinis niye tumi hashte hashte pagol hoyechile?', 'Tumi ki kokhono kono bhul kore onek lojja peyecho? Ki oita?',
  'Tomar favourite song ta ki, ar keno?', 'What is the weirdest food you have ever eaten?', 'Tomar sob theke boro bhoy ta ki?',
  'Tumi ki kokhono ghumer moddhe kotha bolecho? Ki bolechile?', 'If you could travel anywhere right now, where would you go?', 'Tomar childhood er favourite cartoon ta ki chilo?',
  'Konta beshi bhalo lage: bristi na roddur? Keno?', 'What is one habit of yours that annoys other people?', 'Tomar kono secret talent ase? Ki oita?',
  'Jibone sob theke bhalo advice ta ki pecheho?', 'Konta tomar guilty pleasure (movie, song ba food)?', 'What was your most embarrassing school moment?',
  'Tumi jodi ekdin invisible hote paro, ki korbe?', 'Tomar dream job ta ki?', 'Last kon choto lie ta bolechile?', 'Tumi ki morning person na night person? Keno?', 'Tomar sob theke pochondo khabar ta ki?'
];
const DARES = [
  'Ekta gaaner ek line voice note e gaiya shonao.', 'Eyes closed kore ekta message type koro ar pathao.', 'Describe your day in exactly 5 words.',
  'Ekta tongue twister voice note e bolo.', 'Make up a 2-line poem about the stranger you are chatting with.', 'Tomar favourite movie dialogue ta type koro.',
  'Pretend to be a news reporter and give "breaking news" about your day.', 'Tomar naam er ekta funny nickname banao.', 'Voice note e 10 theke 1 porjonto ulta gono koro.',
  'Ekta animal er moto awaj voice note e dao.', 'Tell the stranger one nice thing about them, based on this chat.', 'Draw a smiley face using only letters and symbols.',
  'Next message ta shudhu Bangla e likho, no English.', 'Ekta riddle bolo, stranger ke guess korte dao.', 'Say "She sells sea shells" 3 times fast in a voice note.',
  'Describe your room in exactly 3 sentences.', 'Ekta joke bolo. Jodi hashi na ashe, abar bolo.', 'Tomar next 3 ta message e ekta kore emoji dao.', 'Tell the stranger your best tip for a good day.', 'Ekta funny fact bolo jeta tumi jano.'
];
let game = { phase: 'idle', turn: '' }, askT = null, spinning = false, gameMode = '';
function updateGameBtn() {
  const b = $('#gameBtn'), unlocked = inChat && !inGroup && exchanged >= 10;
  b.hidden = !unlocked; b.classList.toggle('glow', game.phase === 'idle'); b.classList.toggle('ask', game.phase === 'asked');
}
function gameReset() { clearTimeout(askT); game = { phase: 'idle', turn: '' }; spinning = false; $('#gamePanel').hidden = true; $('#gameRes').textContent = ''; sheet('gameSheet', false); updateGameBtn(); }
function renderTurn() { $('#gameTurn').textContent = game.turn === 'me' ? 'Your turn: tap Spin' : "Stranger's turn…"; $('#spinBtn').disabled = game.turn !== 'me' || spinning; }
function startPlay(first) { clearTimeout(askT); game.phase = 'play'; game.turn = first; $('#gamePanel').hidden = false; $('#gameRes').textContent = ''; renderTurn(); updateGameBtn(); }
$('#gameBtn').onclick = () => {
  if (game.phase === 'idle') { gameMode = 'ask'; $('#gameQ').textContent = 'Want to play Truth & Dare?'; $('#gameP').textContent = 'The other person is asked too. The game starts only if they say yes.'; sheet('gameSheet', true); }
  else if (game.phase === 'asking') toast('Waiting for Stranger to answer…');
  else if (game.phase === 'asked') { gameMode = 'answer'; $('#gameQ').textContent = 'Stranger wants to play Truth & Dare'; $('#gameP').textContent = 'Do you want to play?'; sheet('gameSheet', true); }
  else if (game.phase === 'play') { const gp = $('#gamePanel'); gp.hidden = !gp.hidden; }
};
$('#gameYes').onclick = () => {
  sheet('gameSheet', false);
  if (gameMode === 'ask' && game.phase === 'idle') {
    send({ t: 'game', a: 'ask' }); game.phase = 'asking'; updateGameBtn(); toast('Asked. Waiting for Stranger…');
    clearTimeout(askT); askT = setTimeout(() => { if (game.phase === 'asking') { game.phase = 'idle'; updateGameBtn(); toast('No answer. Try again later.'); } }, 30000);
    if (DEMO) setTimeout(() => onGame({ a: 'accept' }), 1500);
  } else if (gameMode === 'answer' && game.phase === 'asked') { send({ t: 'game', a: 'accept' }); startPlay('them'); }
};
$('#gameNo').onclick = () => { sheet('gameSheet', false); if (gameMode === 'answer' && game.phase === 'asked') { send({ t: 'game', a: 'decline' }); game.phase = 'idle'; updateGameBtn(); } };
$('#gameClose').onclick = () => { send({ t: 'game', a: 'close' }); gameReset(); };
$('#spinBtn').onclick = () => {
  if (game.phase !== 'play' || game.turn !== 'me' || spinning) return;
  const r = Math.random() < 0.5 ? 'T' : 'D', q = Math.floor(Math.random() * 20), sd = Math.floor(Math.random() * 100);
  send({ t: 'game', a: 'spin', r, q, s: sd }); animateSpin(r, q, sd, 'me'); // only this tiny message is sent; both phones animate the same result
};
function animateSpin(r, q, sd, who) {
  spinning = true; $('#spinBtn').disabled = true; $('#gameRes').textContent = ''; $('#gamePanel').hidden = false;
  const w = $('#wheel'), deg = 360 * 5 + (r === 'T' ? -90 : 90) + ((sd % 120) - 60);
  w.style.transition = 'none'; w.style.transform = 'rotate(0deg)'; void w.offsetWidth;
  w.style.transition = 'transform 1.8s cubic-bezier(.17,.67,.2,1)'; w.style.transform = 'rotate(' + deg + 'deg)';
  $('#gameTurn').textContent = 'Spinning…';
  setTimeout(() => {
    spinning = false; if (game.phase !== 'play') return;
    const list = r === 'T' ? TRUTHS : DARES;
    $('#gameRes').textContent = (r === 'T' ? 'TRUTH: ' : 'DARE: ') + list[q % list.length];
    $('#gameTurn').textContent = who === 'me' ? 'You must answer! Then it is their turn.' : 'Stranger must answer. Then it is your turn.';
    game.turn = who === 'me' ? 'them' : 'me'; $('#spinBtn').disabled = game.turn !== 'me';
    if (DEMO && game.turn === 'them') setTimeout(() => onGame({ a: 'spin', r: Math.random() < 0.5 ? 'T' : 'D', q: Math.floor(Math.random() * 20), s: Math.floor(Math.random() * 100) }), 3500);
  }, 1900);
}
function onGame(m) {
  if (!inChat || inGroup) return;
  if (m.a === 'ask') { if (game.phase === 'idle') { game.phase = 'asked'; updateGameBtn(); } }
  else if (m.a === 'accept') { if (game.phase === 'asking') startPlay('me'); }
  else if (m.a === 'decline') { if (game.phase === 'asking') { clearTimeout(askT); game.phase = 'idle'; updateGameBtn(); toast("Stranger doesn't want to play right now"); } }
  else if (m.a === 'spin') { if (game.phase === 'play' && game.turn === 'them' && !spinning) animateSpin(m.r === 'D' ? 'D' : 'T', m.q | 0, m.s | 0, 'them'); }
  else if (m.a === 'close') { if (game.phase === 'play' || game.phase === 'asked') { gameReset(); toast('Stranger closed the game'); } }
}

function paintAdda() {
  const el = $('#addaLive'); if (!el) return;
  el.textContent = addaN > 0 ? addaN + ' chatting in Adda now' : 'Group chat · up to 20 people';
  el.classList.toggle('live', addaN > 0);
  ['#addaHint', '#addaHint2'].forEach(id => { const h = $(id); if (h) h.hidden = !(addaN > 0); }); // only shown when real people are in Adda
}
async function pollStats() {
  if (DEMO || document.hidden || !$('#home').classList.contains('on')) return;
  try { const r = await fetch('/stats', { cache: 'no-store' }); const j = await r.json(); online = j.online; addaN = j.adda; if (!shown) shown = online; paintAdda(); } catch {}
}

/* ---------- DEMO MODE (open the site with ?demo=1) ---------- */
let demoN = 0;
function chipEl(text) { const c = document.createElement('div'); c.className = 'chip warn'; c.textContent = text; $('#msgs').insertBefore(c, $('#typing')); $('#msgs').scrollTop = 1e9; return c; }
const DEMO_TXT = ['Hi 😄', 'kemon acho?', 'Hey! where are you from?', 'ami Dhaka theke, tumi?', 'haha nice 😂', 'ki koro?', 'Bangla te kotha bolo 😎', 'ok ok, tell me more', 'ekdom thik bolso 👍', 'what do you do?', 'chittagong e thaki ami'];
function demoReply(kind, myId) {
  demoN++;
  const n = demoN;
  let wait = 900;
  if (n === 2) { // show the weak-signal moment once
    setTimeout(() => { if (!inChat) return; setStatus('reconnecting…'); const c = chipEl('Stranger has a weak signal. Reconnecting…'); setTimeout(() => { c.remove(); if (inChat) setStatus(''); }, 3000); }, 500);
    wait = 3800;
  }
  setTimeout(() => { if (inChat) typingUI(true); }, wait);
  setTimeout(() => {
    if (!inChat) return;
    typingUI(false);
    const text = kind === 'image' ? 'wow nice pic 😍' : kind === 'voice' ? 'voice ta shunlam 😄' : DEMO_TXT[(n - 1) % DEMO_TXT.length];
    if (n % 3 === 0) setReact(myId, 'them', '❤️');
    const r = msgs.get(myId);
    incoming({ id: 'd' + mid(), kind: 'text', body: text, dur: 0, ts: Date.now(), reply: (n % 4 === 0 && r) ? { id: myId, preview: r.preview, mine: false } : null });
    if (n === 7) setTimeout(() => partnerGone('Stranger left the chat.'), 2500);
  }, wait + 1400 + Math.random() * 1200);
}
if (DEMO) {
  document.body.classList.add('demo');
  document.body.insertAdjacentHTML('afterbegin', '<div id="demoTag">DEMO MODE: simulated stranger, for testing only</div>');
  online = shown = 19438; addaN = 14; paintAdda();
  setInterval(() => { online = Math.max(18200, Math.min(20400, online + Math.round((Math.random() - .45) * 90))); }, 2200);
}

/* ---------- theme ---------- */
function setTheme(t) { $$('#themeSeg button').forEach(b => b.classList.toggle('sel', b.dataset.th === t)); document.documentElement.dataset.theme = t; store.set('theme', t); $('#themeBtn').textContent = t === 'dark' ? '☀️' : '🌙'; document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#202c33' : '#008069'; }
$('#themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
setTheme(store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

/* ---------- start ---------- */
document.addEventListener('visibilitychange', () => { if (!document.hidden && ws && ws.readyState > 1) connect(); });
if (window.visualViewport) visualViewport.addEventListener('resize', () => { if ($('#chat').classList.contains('on')) { const b = $('#msgs'); b.scrollTop = b.scrollHeight; } });
pollStats(); setInterval(pollStats, 12000);
})();
