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
const initOc = parseInt((($('.oc') && $('.oc').textContent) || '').replace(/,/g, ''), 10);
if (initOc > 0) online = shown = initOc;
let inGroup = false, wantGroup = false, myNick = '', myUid = 0, gcount = 0, lastKind = 'chat', reportTarget = null;
const GROUP_MAX = 20;
let findMode = 'bd', inMovie = false, groupJoinedAt = 0, lastTextAt = 0, lastVoiceAt = 0, matchAt = 0, exchanged = 0, autoReconnect = true, slotT = null, addaN = 0;
let tok = store.get('tok', null);
if (typeof tok !== 'string' || tok.length < 8) { tok = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('tok', tok); }

const { hasLink, stripLinks, hasPhone, cleanText } = window.STBRules;
let linkToastAt = 0;
function linkWarn() { const n = Date.now(); if (n - linkToastAt > 2500) { linkToastAt = n; toast('Links are not allowed here'); } }
const LIM = { text: 400, textGap: 800, voice1: 30, voiceGroup: 20, voiceGap: 5000, photoPerDay: 1, unlockMs: 30000, unlockMsgs: 5, skipDelay: 2500, domMax: 100, mediaMax: 135000, voiceMax: Math.round(1.8 * 1024 * 1024) };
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
let mvSfxOn = store.get('mvSfx', true), mvActiveSrc = null;
const mvBuf = { join: null, leave: null }, mvBufLoading = { join: false, leave: false };
const mvAudio = { join: new Audio('/sounds/wiko-5-1-low-battery-sound.mp3'), leave: new Audio('/sounds/discord-leave-sound.mp3') };
mvAudio.join.preload = 'auto'; mvAudio.leave.preload = 'auto';
function loadMvBuf(which) {
  if (mvBuf[which] || mvBufLoading[which]) return;
  const ctx = audio(); if (!ctx) return;
  mvBufLoading[which] = true;
  const url = which === 'join' ? '/sounds/wiko-5-1-low-battery-sound.mp3' : '/sounds/discord-leave-sound.mp3';
  fetch(url).then(r => r.arrayBuffer()).then(ab => ctx.decodeAudioData(ab)).then(buf => {
    mvBuf[which] = buf; mvBufLoading[which] = false;
  }).catch(() => { mvBufLoading[which] = false; });
}
function unlockMvSfx() {
  audio();
  loadMvBuf('join'); loadMvBuf('leave');
}
function playMvSfx(which) {
  try {
    if (mvActiveSrc) { try { mvActiveSrc.stop(); } catch {} mvActiveSrc = null; }
    Object.values(mvAudio).forEach(a => { try { a.pause(); a.currentTime = 0; } catch {} });
    if (!mvSfxOn) return;
    const ctx = audio();
    if (ctx && mvBuf[which]) {
      const src = ctx.createBufferSource();
      src.buffer = mvBuf[which];
      src.connect(ctx.destination);
      src.onended = () => { if (mvActiveSrc === src) mvActiveSrc = null; };
      mvActiveSrc = src;
      src.start(0);
      return;
    }
    loadMvBuf(which);
    const a = mvAudio[which];
    if (a) { a.volume = 1.0; a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); }
  } catch {}
}
document.addEventListener('pointerdown', () => { if (sndOn) audio(); unlockMvSfx(); });
function paintSoundSw() { $('#soundSw').setAttribute('aria-checked', String(sndOn)); }
function paintMvMuteSw() { const b = $('#mvMuteSw'); if (b) b.setAttribute('aria-checked', String(mvSfxOn)); }
$('#soundSw').onclick = () => { sndOn = !sndOn; store.set('sound', sndOn); paintSoundSw(); if (sndOn) { audio(); sndRecv(); } };
$('#mvMuteSw').onclick = () => { mvSfxOn = !mvSfxOn; store.set('mvSfx', mvSfxOn); paintMvMuteSw(); };
$$('#themeSeg button').forEach(b => b.onclick = () => setTheme(b.dataset.th));
function openOptions() {
  const safety = inChat && !inGroup;
  $('#safetyOpts').style.display = safety ? '' : 'none';
  $('#groupHint').style.display = inGroup ? '' : 'none';
  const showFriend = inChat && !inGroup && canFriend && !partnerIsFriend;
  const showGame = inChat && !inGroup && !inMovie && (gameOffered || game.phase !== 'idle');
  const showMv = inChat && !inGroup && !inMovie && mvInviteOffered && game.phase === 'idle';
  $('#optFriend').style.display = showFriend ? '' : 'none';
  $('#optGame').style.display = showGame ? '' : 'none';
  $('#optMovie').style.display = showMv ? '' : 'none';
  $('#dotsChatOpts').style.display = (showFriend || showGame || showMv) ? '' : 'none';
  if (showGame) $('#optGameSub').textContent = game.phase === 'asked' ? 'Stranger invited you! Tap to answer' : 'Play Truth & Dare together';
  if (showMv) $('#optMovieSub').textContent = mvInviteState === 'asked' ? 'Stranger invited you! Tap to answer' : 'Watch YouTube videos in sync';
  paintSoundSw(); paintMvMuteSw(); sheet('dotsSheet', true);
}

/* ---------- online counter (smooth floating number) ---------- */
function paintOnline() {
  if (shown !== online) { shown += Math.sign(online - shown) * Math.max(1, Math.floor(Math.abs(online - shown) / 6)); if (Math.abs(online - shown) < 1) shown = online; }
  $$('.oc').forEach(e => e.textContent = shown.toLocaleString());
  const ot = $('#onlTxt'); if (ot) ot.textContent = inGroup ? `${gcount}/${GROUP_MAX} · ${myNick}` : `${shown.toLocaleString()} online`;
}
setInterval(paintOnline, 120);

/* ---------- socket ---------- */
let authToken = store.get('stb_auth', ''), authUser = null, canFriend = false;
let friendsData = { friends: [], incoming: [], outgoing: [] }, guestPendingReqs = [], incomingInvites = [], afterAuthAction = null;
let wantPrivateCreate = false, friendsServerNow = 0, friendsFetchedAt = 0, friendsLastSeenIv = null;
const sentInvites = new Map();
function setSentInvite(toUserId, kind, ttlMs) {
  const id = +toUserId; const old = sentInvites.get(id); if (old && old.timer) clearTimeout(old.timer);
  const ttl = (typeof ttlMs === 'number' && ttlMs > 0 && ttlMs <= 120000) ? ttlMs : 30000;
  const exp = Date.now() + ttl;
  const timer = setTimeout(() => { sentInvites.delete(id); renderFriendsSheet(); }, ttl);
  sentInvites.set(id, { kind, expiresAt: exp, timer });
  renderFriendsSheet();
}
function clearSentInvite(toUserId) {
  const id = +toUserId; const old = sentInvites.get(id);
  if (old) { if (old.timer) clearTimeout(old.timer); sentInvites.delete(id); renderFriendsSheet(); }
}
let reconnectTries = 0, reconnectT = null;
function connect() {
  if (ws && ws.readyState <= 1) return;
  const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  ws = sock; let opened = false;
  sock.onopen = () => {
    opened = true; reconnectTries = 0; clearTimeout(slotT); clearTimeout(reconnectT);
    send({ t: 'hello', tok, reconnecting: inChat, inMode: inGroup ? 'adda' : (inMovie ? 'movie' : (inChat ? 'chat' : '')) });
    if (authToken) send({ t: 'auth', token: authToken });
    if (inChat) syncMovieHeaderStatus();
    else if (pendingRoomCode && $('#ageChk').checked) {
      const c = pendingRoomCode; pendingRoomCode = ''; cleanRoomUrl();
      send({ t: 'join_private_room', code: c });
    } else if (wantPrivateCreate) {
      wantPrivateCreate = false;
      send({ t: 'create_private_room' });
    } else if (wantMatch && (!DEMO || findMode === 'movie')) send({ t: 'find', mode: findMode });
    else if (wantGroup) send({ t: 'group_join' });
  };
  sock.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } handle(m); };
  sock.onclose = () => {
    if (sock !== ws) return;
    if (!opened) { if (wantMatch || wantGroup) waitForSlot(); else if (inChat && autoReconnect && reconnectTries < 6) scheduleSilentReconnect(); return; }
    if (inChat && autoReconnect) scheduleSilentReconnect();
    else if ((wantMatch || wantGroup) && autoReconnect) setTimeout(connect, 1500);
  };
}
function scheduleSilentReconnect() {
  if (reconnectTries >= 6) {
    partnerGone(inGroup ? 'Connection lost.' : 'Connection lost. Please find a new stranger.');
    return;
  }
  const delays = [1000, 2000, 3000, 4000, 5000, 5000];
  const d = delays[reconnectTries++] || 5000;
  setStatus('Reconnecting…');
  clearTimeout(reconnectT);
  reconnectT = setTimeout(() => { if (inChat && autoReconnect) connect(); }, d);
}
setInterval(() => { if (ws && ws.readyState === 1) send({ t: 'ka' }); }, 22000);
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
    case 'hello': myUid = m.uid || myUid; break;
    case 'online': if (!DEMO) { online = m.n; addaN = m.g || 0; if (!shown) shown = m.n; paintAdda(); } break;
    case 'waiting': show('search'); break;
    case 'matched': if (!DEMO || m.kind === 'movie') startChat(m.kind, m); break;
    case 'to_movie': onToMovie(m); break;
    case 'movie_offer': onMovieOffer(); break;
    case 'movie_ask': onMovieAsk(); break;
    case 'movie_no': onMovieNo(); break;
    case 'mv_joined': onMvJoined(m); break;
    case 'mv_private':
      updatePrivUI(!!m.isPrivate, m.code || '');
      if (m.expired) toast('Private room expired');
      else if (m.isPrivate && wantPrivSheet) { wantPrivSheet = false; openPrivSheet(); }
      break;
    case 'mv_private_err':
      wantPrivateCreate = false; wantPrivSheet = false; pendingRoomCode = ''; cleanRoomUrl();
      if (m.code === 'cooldown') { toast(m.msg || 'Please wait a few seconds.'); break; }
      $('#privErrTxt').textContent = m.msg || 'This private room has expired or closed.';
      show('home'); sheet('privErrSheet', true);
      break;
    case 'mv_partner_reconnecting': mvPartnerReconnecting = true; syncMovieHeaderStatus(); break;
    case 'mv_reconnected':
      mvMembers = (m && m.members) || 2;
      mvHostUid = (m && m.hostUid) || mvHostUid;
      mvPartnerReconnecting = false;
      setMovieAloneUI(mvMembers < 2);
      syncMovieHeaderStatus();
      toast('Movie buddy reconnected!');
      break;
    case 'reattached':
      if (m.kind === 'adda') { if (m.nick) myNick = m.nick; if (m.count) gcount = m.count; paintOnline(); }
      syncMovieHeaderStatus();
      break;
    case 'session_expired':
      partnerGone('Connection expired while away. Tap below to start again.', false);
      break;
    case 'account_deleted':
      closeAllTransientSheets();
      if (inChat || inGroup || inMovie || wantMatch || wantGroup) leaveToHome();
      onAuthOk(null);
      toast('Account deleted');
      break;
    case 'partner_reconnecting': setStatus('Stranger reconnecting…'); break;
    case 'partner_reconnected': syncMovieHeaderStatus(); break;
    case 'mv_partner_left': onMvPartnerLeft(m); break;
    case 'alone': if (m.id) removeMsg(m.id); toast('Nobody else is in the room yet'); break;
    case 'yt_ask': onYtAsk(m); break;
    case 'yt_deny': toast('Stranger wants to keep watching the current video'); break;
    case 'yt_load': case 'yt_play': case 'yt_pause': case 'yt_seek': case 'yt_state': case 'yt_hb': onYt(m); break;
    case 'banned': showBan(m.until); break;
    case 'joined': startGroup(m); break;
    case 'adda_cd': wantGroup = false; show('home'); toast(m.msg || 'Please wait before rejoining আড্ডাবাজি.', 4000); break;
    case 'adda_sounds': addaSoundsPaused = !!m.paused; toast(addaSoundsPaused ? 'Adda meme sounds paused by admin' : 'Adda meme sounds resumed'); break;
    case 'meme_paused': toast('Meme sounds are currently paused by admin'); break;
    case 'gcount': gcount = m.n; paintOnline(); break;
    case 'gsys': sysChip(m.text); break;
    case 'history': showHistory(m.msgs); break;
    case 'meme_sfx': onMeme(m); break;
    case 'meme_cd': memeUntil = Date.now() + m.ms; paintMemeCd(); toast('Someone just played a sound. Wait a moment.'); break;
    case 'voice_removed': removeMsg(m.id); sysChip('A voice note was removed after reports'); break;
    case 'game_offer': onGameOffer(m); break;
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
    case 'auth_ok': onAuthOk(m.user); break;
    case 'friends_list': friendsServerNow = m.serverNow || Date.now(); friendsFetchedAt = Date.now(); friendsData = { friends: m.friends || [], incoming: m.incoming || [], outgoing: m.outgoing || [] }; paintFriendDots(); renderFriendsSheet(); break;
    case 'friend_req_in': onFriendReqIn(m); break;
    case 'friend_ok': onFriendReqOk(m); break;
    case 'friend_err': toast(m.msg || 'Could not send request'); break;
    case 'friend_accepted': toast('👋 ' + m.fromName + ' accepted your friend request!'); if (authUser) send({ t: 'friends_list' }); break;
    case 'friend_invite': onFriendInviteIn(m); break;
    case 'friend_invite_sent': toast(m.kind === 'movie' ? '🎬 Movie Room invite sent' : '💬 Chat invite sent'); if (m.toUserId) setSentInvite(m.toUserId, m.kind, m.ttlMs); break;
    case 'friend_invite_no': toast((m.fromName || 'Friend') + ' is busy right now'); if (m.fromUserId) clearSentInvite(m.fromUserId); break;
    case 'friend_invite_cancelled':
      incomingInvites = incomingInvites.filter(x => x.fromUserId !== m.fromId);
      paintFriendDots(); renderFriendsSheet();
      break;
    case 'friend_invite_clear': if (m.toUserId) clearSentInvite(m.toUserId); break;
    case 'friend_chat_state': onFriendChatState(!!m.isFriend); break;
  }
}

/* ---------- flow ---------- */
function lockSkip() { const b = $('#skipBtn'); b.disabled = true; setTimeout(() => { b.disabled = false; }, LIM.skipDelay); } // Skip works 2-3 seconds after a match
function clearMsgs() { msgs.forEach(r => (r.urls || []).forEach(u => { try { URL.revokeObjectURL(u); } catch {} })); msgs.clear(); }
function removeMsg(id) { const r = msgs.get(id); if (!r) return; r.el.querySelectorAll('audio').forEach(a => { a.onerror = null; a.pause(); a.src = ''; }); (r.urls || []).forEach(u => { try { URL.revokeObjectURL(u); } catch {} }); r.el.remove(); msgs.delete(id); }
function trimDom() { const rows = $('#msgs').querySelectorAll('.row'); for (let i = 0; i < rows.length - LIM.domMax; i++) removeMsg(rows[i].dataset.id); } // keep 100 messages at most
function showHistory(list) {
  if (!inGroup || !Array.isArray(list) || !list.length) return;
  sysChip('💬 Last ' + list.length + ' messages');
  list.forEach(h => addMsg({ id: 'h' + h.id, kind: 'text', body: String(h.body), ts: h.ts, from: h.from, reply: null }, false));
}
function resetGroupView() { $$('#msgs .row').forEach(e => removeMsg(e.dataset.id)); sysChip('🌅 Daily reset at 12:00 PM (Bangladesh time). Adda is fresh!'); }
const DENY_TXT = { movie: 'Movie Room is text only', phone: 'Phone numbers are not allowed', link: 'Links are not allowed', slow: 'Please slow down a little', long: 'That is too long', size: 'That file is too big', mime: 'Unsupported audio format', locked: 'Photos unlock after 30 seconds or 5 messages', limit: 'You can send 1 photo per day', group: 'Photos are not allowed in আড্ডাবাজি', cooldown: 'Wait a few seconds before the next voice note', vlocked: 'Voice unlocks 30 seconds after you join আড্ডাবাজি', profanity: 'Please keep it respectful', blank: 'Message cannot be empty', duplicate: 'Please do not repeat the same message', reconnecting: 'Stranger is reconnecting — try again in a moment', disconnected: 'Not connected to a chat' };
function closeAllTransientSheets() {
  $$('.sheet.on').forEach(s => { if (s.id !== 'recCodeSheet') s.classList.remove('on'); });
}
function handleDenied(m) {
  removeMsg(m.id);
  if (m.reason === 'profanity') return toast('Please keep it respectful. Warning ' + (m.strikes || 1) + ' of 3. At 3 you are banned for 24 hours.', 4500);
  toast(DENY_TXT[m.reason] || 'Message not sent');
}
function exitGroupUI() { inGroup = false; $('#chat').classList.remove('group'); $('#whoName').textContent = 'Stranger'; $('#memeBtn').hidden = true; $('#muteBtn').hidden = true; closeTray(); }
function startPrivateMovie() {
  wantMatch = false; wantGroup = false; inChat = false; lastKind = 'movie'; findMode = 'movie';
  exitGroupUI(); exitMovieUI(); wantPrivSheet = true;
  ensureSocket();
  if (ws && ws.readyState === 1) { wantPrivateCreate = false; send({ t: 'create_private_room' }); }
  else wantPrivateCreate = true;
}
function findNew(kind) {
  const k = kind || ((lastKind === 'movie' && !mvFromChat) ? 'movie' : 'chat'); // if entered Movie Room from chat, Skip goes back to normal chat
  wantMatch = true; wantGroup = false; inChat = false; demoN = 0; lastKind = k; findMode = k === 'movie' ? 'movie' : mode; exitGroupUI(); exitMovieUI(inMovie);
  $('#searchTitle').textContent = k === 'movie' ? 'Finding a movie buddy…' : 'Looking for a stranger…';
  if (!DEMO || k === 'movie') { ensureSocket(); send({ t: 'find', mode: findMode }); }
  show('search');
  if (DEMO && k !== 'movie') setTimeout(() => { if (wantMatch && !inChat) startChat(); }, 1500 + Math.random() * 1000);
}
let inlineFriendShown = false, inlineFriendT = null, partnerIsFriend = false;
function onFriendChatState(isFr) {
  partnerIsFriend = !!isFr;
  $$('#msgs .fr-inline, #msgs .fr-already').forEach(e => e.remove());
  if (partnerIsFriend) {
    clearTimeout(inlineFriendT);
    $('#optFriend').style.display = 'none';
    $('#addFriendLastBtn').hidden = true;
    if (inChat && !inGroup) {
      const c = document.createElement('div'); c.className = 'chip fr-already';
      c.textContent = 'You are already friends';
      const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
      box.insertBefore(c, $('#typing')); if (near) box.scrollTop = box.scrollHeight;
    }
  } else {
    $('#optFriend').disabled = false;
    inlineFriendShown = false;
    maybeShowInlineFriend();
  }
}
function maybeShowInlineFriend() {
  if (inlineFriendShown || !inChat || inGroup || !canFriend || partnerIsFriend) return;
  inlineFriendShown = true; clearTimeout(inlineFriendT);
  const c = document.createElement('div'); c.className = 'chip fr-inline';
  c.innerHTML = '<span>👋 Enjoying the chat?</span><button>Add Friend</button>';
  c.querySelector('button').onclick = () => requestAddFriend({});
  const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  box.insertBefore(c, $('#typing')); if (near) box.scrollTop = box.scrollHeight;
}
function startChat(kind, meta) {
  unseen.clear(); matchAt = Date.now(); exchanged = 0; gameReset(); gameInit(); movieInviteReset();
  closeAllTransientSheets(); stopRec(true); closeMenu();
  inChat = true; disarmSkip(); exitGroupUI();
  canFriend = !!(meta && meta.canFriend);
  partnerIsFriend = false;
  inlineFriendShown = false; clearTimeout(inlineFriendT);
  if (canFriend) inlineFriendT = setTimeout(maybeShowInlineFriend, 45000);
  $('#optFriend').disabled = false;
  inMovie = kind === 'movie'; lastKind = inMovie ? 'movie' : 'chat'; mvFromChat = false;
  $('#chat').classList.toggle('movie', inMovie);
  if (inMovie) enterMovieUI(meta);
  else { exitMovieUI(); $('#inp').disabled = false; $('#sendBtn').disabled = false; $('#inp').placeholder = 'Type a message'; }
  if (meta && meta.reconnected) sysChip('🔄 Reconnected to your Movie Room');
  $('#warnChip').textContent = inMovie ? '🎬 Movie Room for two. Paste a YouTube link above and press Play. Text chat only. Never share money, OTPs or passwords.' : '🔒 You are chatting with a real stranger. Chats are temporary and deleted when you leave. Never share money, OTPs or passwords.';
  $$('#msgs .row, #msgs .chip:not(:nth-child(-n+2))').forEach(e => e.remove());
  clearMsgs(); setReply(null); typingUI(false);
  $('#gone').classList.remove('on'); $('#inputWrap').style.display = '';
  syncMovieHeaderStatus(); $('#inp').value = ''; grow(); toggleSend();
  updatePhotoBadge();
  show('chat'); sndMatch(); lockSkip();
  if (navigator.vibrate) navigator.vibrate(60);
  setTimeout(() => $('#inp').focus(), 150);
}
function partnerGone(text, canReport) {
  inChat = false; disarmSkip(); typingUI(false); clearTimeout(inlineFriendT);
  $('#newBtn').textContent = lastKind === 'group' ? 'Rejoin আড্ডাবাজি' : 'Find a new stranger';
  gameReset(); movieInviteReset(); closeTray();
  exitMovieUI();
  const rb = $('#reportLastBtn'); rb.hidden = !(canReport && (lastKind === 'chat' || lastKind === 'movie')); rb.disabled = false; rb.textContent = '🚩 Report';
  const fb = $('#addFriendLastBtn'); fb.hidden = !(canReport && canFriend && !partnerIsFriend && (lastKind === 'chat' || lastKind === 'movie')); fb.disabled = false; fb.textContent = '👋 Add Friend';
  paintAdda();
  setStatus('left the chat');
  $('#goneTxt').textContent = text;
  $('#gone').classList.add('on'); $('#inputWrap').style.display = 'none';
  stopRec(true); closeMenu();
}
function leaveToHome() { exitMovieUI(inMovie); wantMatch = false; wantGroup = false; inChat = false; send({ t: 'leave' }); exitGroupUI(); show('home'); pollStats(); }

/* ---------- Adda (group chat) ---------- */
function joinGroup() {
  wantGroup = true; wantMatch = false; inChat = false; lastKind = 'group';
  $('#searchTitle').textContent = 'Joining আড্ডাবাজি…';
  ensureSocket(); send({ t: 'group_join' }); show('search');
}
function startGroup(m) {
  closeAllTransientSheets(); stopRec(true); closeMenu(); exitMovieUI();
  $('#inp').disabled = false; $('#sendBtn').disabled = false; $('#inp').placeholder = 'Type a message';
  inGroup = true; wantGroup = false; inChat = true; lastKind = 'group'; myNick = m.nick; myUid = m.uid; gcount = m.count; disarmSkip();
  canFriend = false; clearTimeout(inlineFriendT);
  addaSoundsPaused = !!m.soundsPaused;
  groupJoinedAt = Date.now(); memeUntil = Date.now() + (m.memeCd || 0); gameReset(); movieInviteReset(); $('#memeBtn').hidden = false; $('#muteBtn').hidden = false; paintMute(); paintMemeCd();
  $$('#msgs .row, #msgs .chip:not(:nth-child(-n+2))').forEach(e => e.remove());
  clearMsgs(); setReply(null); typingUI(false);
  $('#gone').classList.remove('on'); $('#inputWrap').style.display = '';
  $('#chat').classList.add('group'); $('#whoName').textContent = 'আড্ডাবাজি'; setStatus(''); paintOnline();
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
$('#startBtn').onclick = () => { if (ageOK()) findNew('chat'); };
$('#movieBtn').onclick = () => { if (ageOK()) sheet('mvChoiceSheet', true); };
$('#mvChoiceMatch').onclick = () => { sheet('mvChoiceSheet', false); if (ageOK()) findNew('movie'); };
$('#mvChoicePriv').onclick = () => { sheet('mvChoiceSheet', false); if (ageOK()) startPrivateMovie(); };
$('#privErrMatch').onclick = () => { sheet('privErrSheet', false); if (ageOK()) findNew('movie'); };
$('#privErrCreate').onclick = () => { sheet('privErrSheet', false); if (ageOK()) startPrivateMovie(); };
$('#privLeaveYes').onclick = () => { sheet('privLeaveSheet', false); disarmSkip(); findNew('movie'); };
$('#groupBtn').onclick = () => { if (ageOK()) joinGroup(); };
$('#newBtn').onclick = () => lastKind === 'group' ? joinGroup() : findNew();
$('#cancelBtn').onclick = () => { wantMatch = false; wantGroup = false; send({ t: 'cancel' }); send({ t: 'group_leave' }); show('home'); };
let skipArmed = false, skipT;
function disarmSkip() { skipArmed = false; clearTimeout(skipT); const b = $('#skipBtn'); b.textContent = 'Skip'; b.classList.remove('sure'); }
$('#skipBtn').onclick = () => {
  if (!inChat) return findNew();
  if (inMovie && mvPrivate && mvMembers < 2) { sheet('privLeaveSheet', true); return; }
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
  if (inGroup && (mine || from)) {
    const label = mine ? (myNick + ' (You)') : from.nick;
    const sn = document.createElement('div'); sn.className = 'sname'; sn.textContent = label;
    let h = 0; for (const c of (mine ? myNick : from.nick)) h = (h * 31 + c.charCodeAt(0)) % 360; sn.style.setProperty('--h', h); b.appendChild(sn);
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
  pl.onclick = () => {
    if (a.paused) {
      $$('audio').forEach(x => x.pause());
      a.play().catch(() => toast('This voice note could not be played on your device'));
    } else a.pause();
  };
  a.onerror = () => { pl.innerHTML = PLAY; toast('This voice note could not be played on your device'); };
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
  if (inMovie && mvMembers < 2) { mvMembers = 2; mvPartnerReconnecting = false; setMovieAloneUI(false); }
  addMsg(m, false); typingUI(false); markSeen(m.id); sndRecv(); if (!inGroup) { exchanged++; updateGameBtn(); if (exchanged >= 8) maybeShowInlineFriend(); }
  if (document.hidden && navigator.vibrate) navigator.vibrate(40);
}
let tTimer;
function typingUI(on, kind, nick) {
  const t = $('#typing'), box = $('#msgs'), voice = kind === 'voice';
  t.style.display = on && !voice ? 'flex' : 'none';
  if (inChat) {
    if (on) setStatus((inGroup && nick ? nick + ' is ' : '') + (voice ? '🎙️ recording audio…' : 'typing…'));
    else syncMovieHeaderStatus();
  }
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
  $('#actFriend').style.display = (inGroup && !r.mine && r.uid) ? 'block' : 'none';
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
$('#actFriend').onclick = () => { const r = msgs.get(menuId); closeMenu(); if (!r || r.mine || !r.uid) return; requestAddFriend({ uid: r.uid }); };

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
function toggleSend() { $('#sendBtn').innerHTML = (inp.value.trim() || inMovie) ? ICON_SEND : ICON_MIC; }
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
    body = stripLinks(cleanText(body)); if (!body.trim()) return false;
    if (body.length > LIM.text) { toast('Messages can have up to 400 characters'); return false; }
    if (hasPhone(body)) { toast('Phone numbers are not allowed here'); return false; }
    const gap = inGroup ? 1400 : LIM.textGap;
    const n = Date.now(); if (n - lastTextAt < gap) { toast('Please slow down a little'); return false; } lastTextAt = n;
  }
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
  if (inp.value.trim()) sendText(); else if (!inMovie) startRec(); // Movie Room is text only
};

/* ---------- photos: 1 per day, 1-to-1 chat only, locked for 30 seconds / 5 messages, checked on the phone before sending ---------- */
const DAY = 24 * 3600 * 1000;
function photosUsed() { const now = Date.now(); const a = store.get('photos', []).filter(t => now - t < DAY); store.set('photos', a); return a; }
function photoState() {
  if (inGroup || inMovie) return 'group';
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
  try {
    recStream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, sampleRate: { ideal: 16000 }, echoCancellation: true, noiseSuppression: true }
    });
  } catch {
    try { recStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return toast('Please allow microphone access to send voice messages'); }
  }
  const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  const mt = types.find(t => MediaRecorder.isTypeSupported(t));
  try { rec = new MediaRecorder(recStream, Object.assign(mt ? { mimeType: mt } : {}, { audioBitsPerSecond: 24000 })); }
  catch {
    try { rec = new MediaRecorder(recStream); }
    catch { recStream.getTracks().forEach(t => t.stop()); return toast('Could not start recording'); }
  }
  chunks = []; recCancelled = false; recPaused = false; pausedTotal = 0; samples = []; an = null;
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    recStream.getTracks().forEach(t => t.stop());
    clearInterval(sampTimer); if (actx) { try { actx.close(); } catch {} }
    const wave = makeWave(samples), dur = recDur;
    if (recCancelled || dur < .6 || !chunks.length) return;
    let rawType = String(rec.mimeType || (chunks[0] && chunks[0].type) || 'audio/mp4').split(';')[0].trim().toLowerCase();
    if (rawType === 'video/mp4' || !rawType.startsWith('audio/')) rawType = 'audio/mp4';
    const rawBlob = new Blob(chunks, { type: rawType });
    const fr = new FileReader();
    fr.onload = () => {
      if (fr.result.length > LIM.voiceMax) return toast('Voice note too large — try keeping it under 30s');
      lastVoiceAt = Date.now();
      deliver('voice', fr.result, dur, wave);
    };
    fr.readAsDataURL(rawBlob);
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
  const maxS = Math.min(45, inGroup ? LIM.voiceGroup : LIM.voice1);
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

/* ---------- Adda meme soundboard (group only, 8 sounds) ---------- */
const MEMES = [
  { id: 'faaah', label: '😱 Faaah!', file: '/sounds/faaah.mp3' },
  { id: 'awkward-moment', label: '😳 Awkward...', file: '/sounds/awkward-moment.mp3' },
  { id: 'what-a-good-boy', label: '😏 Good Boy', file: '/sounds/what-a-good-boy.mp3' },
  { id: 'boom-shaka-kr-na', label: '🔥 Boom Shaka!', file: '/sounds/boom-shaka-kr-na.mp3' },
  { id: 'nahi-nahi-saluke-yaha-kuchh-to-gadbad-hai', label: '🕵️ Kuch To Gadbad Hai!', file: '/sounds/nahi-nahi-saluke-yaha-kuchh-to-gadbad-hai.mp3' },
  { id: 'le-ho-are-you', label: '🤨 Le Ho Are You', file: '/sounds/le-ho-are-you.mp3' },
  { id: 'hindi-guy-said-sorry', label: '🙏 Sorry Sorry', file: '/sounds/hindi-guy-said-sorry.mp3' },
  { id: 'masti-dekho-bc-cid-dubbing', label: '😂 Masti Dekho', file: '/sounds/masti-dekho-bc-cid-dubbing.mp3' }
];
let memeUntil = 0, memeMuted = !!store.get('memeMuted', false), memeWarm = false, addaSoundsPaused = false;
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

/* ---------- 4 mini-games (1-on-1). They run in the browser; only tiny messages are sent ---------- */
const GAMES = {
  td: { ico: '🎲', name: 'Truth & Dare' }, wyr: { ico: '🤔', name: 'Would You Rather' },
  tot: { ico: '⚡', name: 'This or That' }, nhie: { ico: '😅', name: 'Never Have I Ever' }
};
const GKEYS = Object.keys(GAMES);
const TD_T = [
  'Tomar life er sob theke funny moment ta ki?', 'Last kon jinis niye hashte hashte pagol hoyechile?', 'Kono bhul kore sob theke beshi lojja peyecho? Ki oita?',
  'Tomar favourite gaan ta ki, ar keno?', 'Sob theke ojanu khabar ta ki khayecho?', 'Tomar sob theke boro bhoy ta ki?',
  'Ghumer moddhe kokhono kotha bolecho? Ki bolechile?', 'Ekhon jekhane khushi sekhane jete parle kothay jabe?', 'Childhood er favourite cartoon ta ki chilo?',
  'Bristi na roddur, kon ta beshi bhalo lage? Keno?', 'Tomar kon obhyas ta onno der birokto kore?', 'Tomar kono secret talent ase? Ki oita?',
  'Jibone paowa sob theke bhalo advice ta ki?', 'Tomar guilty pleasure ta ki (movie, gaan ba khabar)?', 'School er sob theke embarrassing moment ta ki chilo?',
  'Ek din invisible hole ki korbe?', 'Tomar dream job ta ki?', 'Last kon choto lie ta bolechile?', 'Tumi morning person na night person? Keno?',
  'Tomar sob theke pochondo khabar ta ki?', 'Kon movie ta tumi baar baar dekhte paro?', 'Tomar sob theke boro rag er karon ta ki?',
  'Bondhu der moddhe tumi kon type er? Funny na serious?', 'Last kobe tumi mon khule kendechile?', 'Phone e sob theke beshi use kora app ta ki?',
  'Nijer moddhe ekta jinis bodlate chaile ki bodlabe?', 'Kauke surprise gift diye khushi korecho? Ki dile?', 'Tomar sob theke boro swapno ta ki?',
  'Kon gaan shunle tomar mon bhalo hoye jay?', 'Class ba office e kokhono ghumiye poreco?', 'Tomar favourite cha er dokan ba khabar er jayga kon ta?',
  'Last kon choto bhalo kaj ta korecho?', 'Tomar nickname ta ki, ar keno oita?', 'Last kon kaj ta tumi dair kore korecho?',
  'Tomar sob theke priyo festival kon ta?', 'Tomar favourite season kon ta?', 'Ekhono ki shikhte chao?', 'Kon superpower pete chao?',
  'Bondhu er shathe tomar sob theke bhalo moment ta ki?', 'Kon din ta abar fire pete chao?', 'Raat e beshi shomoy kothay kaatao?',
  'Mobile na thakle ki korte?', 'Ekta khabar ja dekhlei tomar mon bhalo hoy?', 'Kokhono onek lucky kichu peyecho? Ki?',
  'Kon jinis kinbe na bhebeo kinecho?', 'Tomar life er sob theke boro goal ki?', 'Kon jaygay bohudin dhore jete chao?',
  'Tomar mathay ashe ek rokom pagla idea ki?', 'Aaj tomar din ta kemon gelo? Ek line e bolo.', 'Tomar sob theke priyo gaan er shilpi ke?'
];
const TD_D = [
  'Ekta gaaner ek line voice note e gaiya shonao.', 'Eyes closed kore ekta message type kore pathao.', 'Describe your day in exactly 5 words.',
  'Ekta tongue twister voice note e bolo.', 'Stranger er jonno 2 line er ekta poem banao.', 'Tomar favourite movie dialogue ta type koro.',
  'News reporter hoye tomar din er breaking news dao.', 'Nijer jonno ekta funny nickname banao.', 'Voice note e 10 theke 1 porjonto ulta gono koro.',
  'Ekta animal er moto awaj voice note e dao.', 'Stranger ke ekta bhalo kotha bolo.', 'Shudhu letters ar symbols diye ekta smiley banao.',
  'Next message ta shudhu Bangla e likho, no English.', 'Ekta riddle bolo, stranger ke guess korte dao.', '"She sells sea shells" 3 bar druto bolo (voice note e).',
  'Tomar room ta exactly 3 line e borno koro.', 'Ekta joke bolo. Hashi na ashle abar bolo.', 'Tomar next 3 ta message e ekta kore emoji dao.',
  'Stranger ke ekta bhalo din er tip dao.', 'Ekta funny fact bolo jeta tumi jano.', '30 sec er moddhe 5 ta fruit er naam likho.',
  'Tomar naam ta ulta kore likho.', 'Tomar pen er jonno 2 line er ad banao.', 'Stranger er jonno ekta chhoto motivation line bolo.',
  'Ekta dhadha banao ar stranger ke jiggesh koro.', 'Tomar favourite emoji ta bolo, ar keno bolo.', 'Ekta gaan er naam bolo, stranger guess korbe.',
  '5 ta Bangla shobdo likho jeta "a" diye shuru.', 'Tomar ekta funny story 3 line e bolo.', 'Tomar mood er upor ekta weather report dao.',
  'Ekta funny style e "Ki khobor?" voice note e bolo.', 'Tomar ekta unusual hobby er kotha bolo.', 'Ekta cartoon character er moto voice note e kotha bolo.',
  'Nijer ekta fun fact dao (naam ba thikana chhara).', 'Ekta shundor shobdo bolo ar tar mane bolo.', '20 sec e 3 line er ekta mini golpo banao.',
  'Ekta khabar er naam bolo jeta ekhon khete chao.', 'Stranger ke ekta chhoto challenge dao.', 'Ekta song er line type koro, stranger guess korbe.',
  'Tomar sob theke bhalo smile ta describe koro.', 'Ekta ekdom bad joke bolo, stranger rate korbe.', 'Ekta line e bolo: 10 bochor por tumi ki hote chao?',
  'Ekta bhalo smriti er kotha bolo.', 'Tomar naam niye ekta funny rhyme banao.', 'Ekta line e bolo aaj ki shikhecho.',
  'Stranger er sathe 3 ta shobdo diye golpo banao.', 'Ekta funny voice e nijer porichoy dao (naam chhara).', 'Ekta khub bhalo jinis er kotha bolo jeta aaj hoyeche.',
  'Stranger ke ekta quiz question koro.', 'Ekta "ki hobe jodi" question banao.'
];
const WYR = [
  ['Ek mash internet charai', 'Ek mash phone charai'], ['Shobsomoy load shedding', 'Shobsomoy slow net'], ['Roj bhat-dal', 'Roj fast food'],
  ['Bristi te bhijte', 'Gorom e ghamte'], ['Exam er age ghumabo', 'Shara raat poRbo'], ['Shobar kotha shunte pabo', 'Shobai tomar kotha shunbe'],
  ['Shobsomoy trafik jam', 'Shobsomoy ghamer gondho'], ['Shara jibon cha chara', 'Shara jibon coffee chara'], ['Chhutir din e kaj', 'Kajer din e chhuti'],
  ['Ek din raja', 'Ek din jadukor'], ['Pakhi hoye uRte', 'Machh hoye shantar kaatte'], ['Roj ekta bhalo gaan shunbo', 'Roj ekta bhalo movie dekhbo'],
  ['Shobar shathe bhromon', 'Ekai bhromon'], ['Pahar e ghurbo', 'Shomudro te ghurbo'], ['Shobsomoy shotti bolbo', 'Shobsomoy mojar lie bolbo'],
  ['Phone charge 100% thakbe', 'Net speed shobsomoy fast thakbe'], ['Roj biryani', 'Roj kacchi'], ['Beshi bondhu kom paisha', 'Kom bondhu beshi paisha'],
  ['Shokale uthte', 'Raat jaga'], ['Boro bari te thakbo', 'Chhoto shundor flat e thakbo'], ['Shara jibon shobuj cha', 'Shara jibon dudh cha'],
  ['Gaan gaite parbo', 'Chhobi akte parbo'], ['Bhoy nei emon hobo', 'Kono kichu te late hobo na'], ['Ek bochor gram e', 'Ek bochor Dhaka te'],
  ['Time e travel bhobishyote', 'Time e travel atite'], ['Phone chara ekdin', 'Bondhu chara ekdin'], ['Roj ekta notun jayga dekhbo', 'Roj ekta notun khabar khabo'],
  ['Shobar shamne gaan gaibo', 'Shobar shamne nachbo'], ['Moja kore kotha bolbo', 'Shundor kore likhbo'], ['Shob bhasha bujhbo', 'Shob gaan gaite parbo']
];
const NHIE = [
  'Kokhono class faki diye ghurte geso?', 'Kokhono raat jege shara raat movie dekhecho?', 'Kokhono bus e ghumiye stop miss koreso?', 'Kokhono nijer chhobi dekhe nijei hashe feleso?',
  'Kokhono rastay ekai ekai gaan gaiya feleso?', 'Kokhono kauke vul number e call koreso?', 'Kokhono phone charge shesh hoye bipode poreso?', 'Kokhono exam e ekdom kichu mone porenai?',
  'Kokhono bristi te bhije ghur theke beriye poreso?', 'Kokhono kauke bhul kore onno naam e dakso?', 'Kokhono ghumiye class ba office e late koreso?', 'Kokhono nijer birthday bhule geso?',
  'Kokhono mobile hariye feleso?', 'Kokhono aynay nijer shathe kotha boleso?', 'Kokhono lift e vul floor e noreso?', 'Kokhono ek raate pura series shesh koreso?',
  'Kokhono chhotobela kauke bhoy dekhaiso?', 'Kokhono WiFi password bhule geso?', 'Kokhono kono gaan er lyrics vul gaiso?', 'Kokhono cha ba coffee dhale feleso?',
  'Kokhono train ba bus ek minute er jonno miss koreso?', 'Kokhono shopping e bag bhule eseso?', 'Kokhono ektu lie bole dhora poreso?', 'Kokhono kono prank koreso?',
  'Kokhono shokale uthei abar ghumiye poreso?', 'Kokhono ekta bhalo kotha bolte giye hashi pheleso?', 'Kokhono nijer handwriting nijei porte parooni?', 'Kokhono phone e shob rat kaatiye feleso?',
  'Kokhono kono movie dekhe kende feleso?', 'Kokhono class e hashte hashte dhora poreso?'
];
const TOT = [
  ['Cha', 'Coffee'], ['Pahar', 'Shomudro'], ['Raat Jaga', 'Bhor'], ['Kacchi', 'Biryani'], ['Bristi', 'Roddur'], ['Cricket', 'Football'], ['Phuchka', 'Chotpoti'], ['Ghum', 'Gaming'],
  ['Gaan', 'Movie'], ['Bhat', 'Ruti'], ['Winter', 'Summer'], ['Beach', 'Forest'], ['Dog', 'Cat'], ['Book', 'Movie'], ['Dhaka', 'Gram'], ['Train', 'Bus'], ['Ilish', 'Chicken'],
  ['Mishti', 'Jhal'], ['Morning', 'Night'], ['Voice', 'Text'], ['Phone', 'Laptop'], ['Rickshaw', 'CNG'], ['Pizza', 'Burger'], ['Aam', 'Lichu'], ['Selfie', 'Group pic'],
  ['Early', 'Late'], ['Tea', 'Juice'], ['Solo', 'Group'], ['Netflix', 'YouTube'], ['Chips', 'Chocolate'], ['Panjabi', 'Jeans'], ['Ludo', 'Carrom'], ['Boi', 'Podcast'],
  ['Pahar', 'Nodi'], ['Past', 'Future'], ['Kheer', 'Payesh'], ['Aam', 'Kathal'], ['Sketch', 'Photo'], ['Mountain', 'River'], ['Rain', 'Snow']
];
const DECK_LEN = { usedTD: 100, usedWYR: WYR.length, usedNHIE: NHIE.length, usedTOT: TOT.length };
// a question is never repeated in the same browser session (until the whole deck has been used once)
const memUsed = {};
function usedSet(key) { try { return new Set(JSON.parse(sessionStorage.getItem(key) || '[]')); } catch { return memUsed[key] || (memUsed[key] = new Set()); } }
function saveUsed(key, set) { try { sessionStorage.setItem(key, JSON.stringify([...set])); } catch { memUsed[key] = set; } }
function markUsed(key, q) { const u = usedSet(key); u.add(q); saveUsed(key, u); }
function draw(key, lo, hi) {
  let u = usedSet(key), pool = [];
  for (let i = lo; i < hi; i++) if (!u.has(i)) pool.push(i);
  if (!pool.length) { for (let i = lo; i < hi; i++) { u.delete(i); pool.push(i); } saveUsed(key, u); }
  const q = pool[Math.floor(Math.random() * pool.length)]; markUsed(key, q); return q;
}
const tdText = q => q < 50 ? TD_T[q] : TD_D[q - 50];
const KEY = { wyr: 'usedWYR', nhie: 'usedNHIE', tot: 'usedTOT' };

let game = { phase: 'idle', g: null, starter: false }, gx = {}, offerG = 'td', gameOffered = false;
let askT = null, syncT = null, applyT = null, gameMode = '', rolling = false, demoGameN = 0, gameOfferT = null, offerSeqT = null, offerGapT = null, gameOfferPending = false;
function clearOfferPopups() {
  clearTimeout(gameOfferT); clearTimeout(offerSeqT); clearTimeout(offerGapT);
  gameOfferT = null; offerSeqT = null; offerGapT = null; gameOfferPending = false;
  const mb = $('#hdrMovieBtn'), gb = $('#hdrGameBtn');
  if (mb) mb.hidden = true;
  if (gb) gb.hidden = true;
}
function hideGameOfferPop() { clearOfferPopups(); }
function showOfferPopup(kind) {
  const mb = $('#hdrMovieBtn'), gb = $('#hdrGameBtn');
  if (!mb || !gb) return;
  if (kind === 'movie') {
    if (!inChat || inGroup || inMovie || mvInviteState !== 'idle' || game.phase !== 'idle') return;
    gb.hidden = true; mb.hidden = false;
    clearTimeout(offerSeqT);
    offerSeqT = setTimeout(() => {
      if (mvInviteState === 'idle') mb.hidden = true;
      offerSeqT = null;
      if (gameOfferPending && inChat && !inGroup && !inMovie && game.phase === 'idle') {
        offerGapT = setTimeout(() => {
          offerGapT = null;
          if (gameOfferPending) { gameOfferPending = false; showOfferPopup('game'); }
        }, 5000);
      }
    }, 15000);
  } else {
    if (!inChat || inGroup || inMovie || game.phase !== 'idle') return;
    mb.hidden = true; gb.hidden = false;
    clearTimeout(gameOfferT);
    gameOfferT = setTimeout(() => {
      if (game.phase === 'idle') gb.hidden = true;
      gameOfferT = null;
    }, 20000);
  }
}
const rand = n => Math.floor(Math.random() * n);
function gameInit() { offerG = 'td'; gameOffered = false; }
function updateGameBtn() {
  const inOneOnOne = inChat && !inGroup && !inMovie;
  const gameAsked = inOneOnOne && game.phase === 'asked';
  const mvAsked = inOneOnOne && mvInviteState === 'asked';
  const d = $('#dotsDot'); if (d) d.classList.toggle('on', gameAsked || mvAsked);
  const md = $('#hdrMovieDot'); if (md) md.classList.toggle('on', mvAsked);
  const gd = $('#hdrGameDot'); if (gd) gd.classList.toggle('on', gameAsked);
}
function gameReset() {
  clearTimeout(askT); clearTimeout(syncT); clearTimeout(applyT);
  hideGameOfferPop();
  game = { phase: 'idle', g: null, starter: false }; gx = {}; rolling = false;
  $('#gameCard').hidden = true; $('#gameCard').classList.remove('min'); $('#gcMin').textContent = '▾';
  sheet('gameSheet', false); updateGameBtn();
}
function gameEnd() { gameOffered = false; gameReset(); }
function onGameOffer(m) {
  if (!inChat || inGroup || inMovie) return;
  offerG = GAMES[m.g] ? m.g : 'td';
  gameOffered = true;
  updateGameBtn();
  if (game.phase === 'idle') {
    const mb = $('#hdrMovieBtn');
    if ((mb && !mb.hidden) || offerSeqT || offerGapT) {
      gameOfferPending = true;
    } else {
      showOfferPopup('game');
    }
  }
}

function sendState(delay = 250) {
  if (!game.starter || game.phase !== 'play') return;
  send({
    t: 'game', a: 'st', g: game.g,
    r: gx.r || 0,
    turn: gx.turn === 1 ? 1 : 0,
    q: gx.q,
    sp: gx.sp, op: gx.op,
    rev: !!gx.rev, done: !!gx.done,
    mat: gx.mat || 0, spin: gx.spin || 0,
    tdr: gx.tdr || null, tdq: gx.tdq == null ? null : gx.tdq, tdw: gx.tdw == null ? null : gx.tdw,
    d: delay
  });
}

function startPlay(g, starter) {
  clearTimeout(askT); clearTimeout(syncT); clearTimeout(applyT);
  game.phase = 'play'; game.g = g; game.starter = starter;
  gx = { r: 0, turn: 0, q: null, sp: null, op: null, rev: false, done: false, mat: 0, spin: 0, tdr: null, tdq: null, tdw: null, gotState: starter };
  if (starter) {
    if (g !== 'td') dealQuestion(true);
    else sendState(0);
  } else {
    syncT = setTimeout(() => {
      if (game.phase === 'play' && !game.starter && !gx.gotState) send({ t: 'game', a: 'int', k: 'sync' });
    }, 2500);
  }
  renderGame(); updateGameBtn();
}

function dealQuestion(immediate) {
  if (!game.starter || game.phase !== 'play') return;
  if (game.g === 'tot') gx.q = [0, 1, 2, 3, 4].map(() => draw('usedTOT', 0, TOT.length));
  else gx.q = draw(KEY[game.g], 0, DECK_LEN[KEY[game.g]]);
  gx.r = 0; gx.sp = null; gx.op = null; gx.rev = false; gx.done = false; gx.mat = 0;
  sendState(immediate ? 0 : 250);
  renderGame();
  demoPick();
}

function currentQid() {
  if (game.g === 'tot' && Array.isArray(gx.q)) return gx.q[gx.r];
  return typeof gx.q === 'number' ? gx.q : null;
}

function demoPick() {
  if (!DEMO || !(game.phase === 'play' && game.g !== 'td')) return;
  const r = gx.r, qid = currentQid();
  setTimeout(() => {
    if (game.phase === 'play' && gx.r === r && currentQid() === qid) onGame({ a: 'int', k: 'pick', v: rand(2), r, qid });
  }, 1400 + rand(1000));
}

function applyStarterPick(who, v, r, qid) {
  if (!game.starter || game.phase !== 'play' || gx.rev || gx.done) return;
  if (r != null && r !== gx.r) return;
  if (qid != null && currentQid() != null && qid !== currentQid()) return;
  if (who === 0 && gx.sp == null) gx.sp = v;
  else if (who === 1 && gx.op == null) gx.op = v;
  else return;

  if (gx.sp != null && gx.op != null) {
    gx.rev = true;
    if (gx.sp === gx.op) gx.mat++;
    sendState(250);
    renderGame();
    if (game.g === 'tot') {
      const curR = gx.r;
      setTimeout(() => {
        if (!game.starter || game.phase !== 'play' || gx.r !== curR) return;
        if (curR >= 4) { gx.done = true; }
        else { gx.r++; gx.sp = null; gx.op = null; gx.rev = false; demoPick(); }
        sendState(250);
        renderGame();
      }, 1400);
    }
  } else {
    sendState(0);
    renderGame();
  }
}

function pick(v) {
  if (game.phase !== 'play' || gx.rev || gx.done) return;
  const myPick = game.starter ? gx.sp : gx.op;
  if (myPick != null) return;
  if (game.starter) {
    applyStarterPick(0, v, gx.r, currentQid());
  } else {
    gx.op = v;
    send({ t: 'game', a: 'int', k: 'pick', v, r: gx.r, qid: currentQid() });
    renderGame();
  }
}

function requestNext() {
  if (game.phase !== 'play') return;
  if (game.starter) dealQuestion(false);
  else send({ t: 'game', a: 'int', k: 'next' });
}

function spinTD() {
  if (game.phase !== 'play' || rolling) return;
  const myTurn = (game.starter && gx.turn === 0) || (!game.starter && gx.turn === 1);
  if (!myTurn) return;
  if (game.starter) {
    doStarterSpin(0);
  } else {
    send({ t: 'game', a: 'int', k: 'spin' });
  }
}

function doStarterSpin(who) {
  if (!game.starter || game.phase !== 'play' || rolling || gx.turn !== who) return;
  const r = Math.random() < 0.5 ? 'T' : 'D';
  const q = r === 'T' ? draw('usedTD', 0, 50) : draw('usedTD', 50, 100);
  gx.spin = (gx.spin || 0) + 1;
  gx.tdr = r; gx.tdq = q; gx.tdw = who;
  gx.turn = who === 0 ? 1 : 0;
  sendState(250);
  runSpinAnim(r, q, who === 0);
}

let wheelDeg = 0;
function runSpinAnim(r, q, isMe) {
  localTdSuggestion = null;
  rolling = true; renderGame(); $('#gameCard').hidden = false;
  // Left half (TRUTH) lands under top pointer at +90deg; Right half (DARE) lands at +270deg
  const targetMod = r === 'T' ? 90 : 270;
  const curMod = ((wheelDeg % 360) + 360) % 360;
  const delta = (targetMod - curMod + 360) % 360;
  wheelDeg += 720 + delta;
  const w = $('#tdWheel'); if (w) w.style.transform = `rotate(${wheelDeg}deg)`;
  setTimeout(() => {
    rolling = false;
    if (game.phase !== 'play') return;
    renderGame();
    if (DEMO && !isMe === false && gx.turn === 1) {
      setTimeout(() => { if (game.phase === 'play' && gx.turn === 1) doStarterSpin(1); }, 2500);
    }
  }, 1250);
}

function btn(label, fn, cls, dis) {
  const b = document.createElement('button');
  b.className = 'gc-btn' + (cls ? ' ' + cls : '');
  b.textContent = label; b.onclick = fn; b.disabled = !!dis;
  return b;
}

let localTdSuggestion = null;
function pickTdSuggestion() {
  const wantDare = gx.tdr === 'D' ? true : (gx.tdr === 'T' ? false : Math.random() < 0.5);
  localTdSuggestion = wantDare ? draw('usedTD', 50, 100) : draw('usedTD', 0, 50);
  renderGame();
}
function renderGame() {
  const card = $('#gameCard');
  if (game.phase !== 'play') { card.hidden = true; return; }
  card.hidden = false;
  const G = GAMES[game.g], acts = $('#gcActs'), txt = $('#gcText'), st = $('#gcStatus');
  acts.replaceChildren();
  $('#gcTitle').textContent = G.ico + ' ' + G.name;

  if (game.g === 'td') {
    if (rolling) { $('#gcBulb').hidden = true; st.textContent = 'Spinning…'; txt.textContent = 'Spinning the wheel…'; return; }
    const myTurn = (game.starter && gx.turn === 0) || (!game.starter && gx.turn === 1);
    const isAsker = myTurn && gx.tdr != null;
    $('#gcBulb').hidden = !isAsker;
    st.textContent = myTurn ? 'Your turn' : "Stranger's turn";
    if (gx.tdr != null) {
      const whoMe = (game.starter && gx.tdw === 0) || (!game.starter && gx.tdw === 1);
      const head = (gx.tdr === 'T' ? 'TRUTH' : 'DARE') + ' · ' + (whoMe ? 'You' : 'Stranger') + '!';
      txt.textContent = localTdSuggestion != null ? `${head} 💡 ${tdText(localTdSuggestion)}` : `${head} ${myTurn ? 'Tap wheel to spin' : 'Ask or do your turn!'}`;
    } else {
      txt.textContent = localTdSuggestion != null ? `💡 ${tdText(localTdSuggestion)}` : (myTurn ? 'Tap the wheel to spin!' : "Stranger's turn to spin…");
    }
    return;
  }

  const mine = game.starter ? gx.sp : gx.op;
  const theirs = game.starter ? gx.op : gx.sp;
  const theirsIn = theirs != null && !gx.rev;

  if (game.g === 'wyr' || game.g === 'nhie') {
    if (gx.q == null) { st.textContent = 'Syncing…'; txt.textContent = 'Getting a question…'; return; }
    if (!gx.rev) {
      st.textContent = mine != null ? 'Waiting for Stranger…' : (theirsIn ? 'Stranger answered ✓' : 'Your turn');
      if (game.g === 'wyr') {
        const o = WYR[gx.q];
        txt.textContent = 'Would you rather…';
        o.forEach((opt, i) => acts.appendChild(btn(opt, () => pick(i), mine === i ? 'sel' : '', mine != null)));
      } else {
        txt.textContent = NHIE[gx.q];
        ['✅ Koresi', '❌ Korini'].forEach((l, i) => acts.appendChild(btn(l, () => pick(i), mine === i ? 'sel' : '', mine != null)));
      }
    } else {
      const o = game.g === 'wyr' ? WYR[gx.q] : ['Koresi', 'Korini'];
      st.textContent = mine === theirs ? 'Matched! 🎉' : 'Different picks 😄';
      txt.textContent = `You: ${o[mine]} / Stranger: ${o[theirs]}`;
      acts.appendChild(btn('Next ▸', requestNext));
    }
    return;
  }

  // This or That: 5 rounds
  if (!Array.isArray(gx.q) || gx.q[gx.r] == null) { st.textContent = 'Syncing…'; txt.textContent = 'Getting the questions…'; return; }
  if (gx.done) {
    const pct = Math.round((gx.mat || 0) / 5 * 100);
    st.textContent = '⚡ Vibe Match ' + pct + '%';
    txt.textContent = pct >= 80 ? 'Wow, same vibe! 🎉' : pct >= 40 ? 'Nice, some things match!' : 'Very different, so fun!';
    acts.appendChild(btn('Play again ▸', requestNext));
    return;
  }
  const o = TOT[gx.q[gx.r]];
  if (!gx.rev) {
    st.textContent = `Round ${gx.r + 1}/5 · ` + (mine != null ? 'Waiting for Stranger…' : (theirsIn ? 'Stranger answered ✓' : 'Tap fast!'));
    txt.textContent = `${o[0]}  or  ${o[1]}?`;
    o.forEach((l, i) => acts.appendChild(btn(l, () => pick(i), mine === i ? 'sel' : '', mine != null)));
  } else {
    st.textContent = mine === theirs ? 'Matched! 🎉' : 'Different ✖';
    txt.textContent = `Round ${gx.r + 1}/5 · You: ${o[mine]} / Stranger: ${o[theirs]}`;
  }
}

$('#tdWheelWrap').onclick = () => { localTdSuggestion = null; spinTD(); };
$('#gcBulb').onclick = pickTdSuggestion;
$('#hdrMovieBtn').onclick = () => { clearOfferPopups(); $('#optMovie').click(); };
$('#hdrGameBtn').onclick = () => { clearOfferPopups(); $('#optGame').click(); };
$('#optGame').onclick = () => { clearOfferPopups();
  sheet('dotsSheet', false);
  const G = GAMES[game.phase === 'idle' ? offerG : game.g];
  if (game.phase === 'idle') {
    gameMode = 'ask'; $('#gameQ').textContent = 'Want to play ' + G.name + '?';
    $('#gameP').textContent = 'The other person is asked too. The game starts only if they say yes.';
    sheet('gameSheet', true);
  } else if (game.phase === 'asking') toast('Waiting for Stranger to answer…');
  else if (game.phase === 'asked') {
    gameMode = 'answer'; $('#gameQ').textContent = 'Stranger wants to play ' + G.name;
    $('#gameP').textContent = 'Do you want to play?';
    sheet('gameSheet', true);
  } else if (game.phase === 'play') {
    const c = $('#gameCard'); c.hidden = false; c.classList.remove('min'); $('#gcMin').textContent = '▾';
  }
};
$('#gameYes').onclick = () => {
  sheet('gameSheet', false);
  if (gameMode === 'ask' && game.phase === 'idle') {
    game.g = offerG; send({ t: 'game', a: 'ask', g: offerG }); game.phase = 'asking'; updateGameBtn(); toast('Asked. Waiting for Stranger…');
    clearTimeout(askT); askT = setTimeout(() => { if (game.phase === 'asking') { game.phase = 'idle'; game.g = null; updateGameBtn(); toast('No answer. Try again later.'); } }, 30000);
    if (DEMO) setTimeout(() => onGame({ a: 'go', g: game.g, s: 1 }), 1200);
  } else if (gameMode === 'answer' && game.phase === 'asked') {
    send({ t: 'game', a: 'accept' });
  }
};
$('#gameNo').onclick = () => {
  sheet('gameSheet', false);
  if (gameMode === 'answer' && game.phase === 'asked') { send({ t: 'game', a: 'decline' }); gameEnd(); }
};
$('#gcX').onclick = () => { send({ t: 'game', a: 'close' }); gameEnd(); };
$('#gcMin').onclick = () => { const c = $('#gameCard'); c.classList.toggle('min'); $('#gcMin').textContent = c.classList.contains('min') ? '▴' : '▾'; };

// Auto-shrink Game Card when on-screen keyboard opens on touch devices
const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
inp.addEventListener('focus', () => {
  if (isTouchDevice && game.phase === 'play') {
    const c = $('#gameCard');
    if (!c.classList.contains('min')) { c.classList.add('min'); $('#gcMin').textContent = '▴'; }
  }
});

function onGame(m) {
  if (!inChat || inGroup || inMovie) return;
  if (m.a === 'ask') {
    if (game.phase === 'idle') {
      clearOfferPopups();
      game.phase = 'asked'; game.g = GAMES[m.g] ? m.g : 'td';
      const gb = $('#hdrGameBtn'); if (gb) gb.hidden = false;
      updateGameBtn();
    }
  } else if (m.a === 'go') {
    clearTimeout(askT); hideGameOfferPop();
    startPlay(GAMES[m.g] ? m.g : 'td', m.s === 1);
  } else if (m.a === 'end') {
    if (game.phase !== 'idle') {
      toast(m.reason === 'decline' ? "Stranger doesn't want to play right now" : 'Game closed');
      gameEnd();
    }
  } else if (m.a === 'st') {
    if (game.phase !== 'play' || game.starter) return;
    gx.gotState = true; clearTimeout(syncT);
    const prevSpin = gx.spin || 0;
    const apply = () => {
      if (game.phase !== 'play' || game.starter) return;
      if (Array.isArray(m.q)) m.q.forEach(i => markUsed('usedTOT', i));
      else if (typeof m.q === 'number' && KEY[game.g]) markUsed(KEY[game.g], m.q);
      if (typeof m.tdq === 'number') markUsed('usedTD', m.tdq);
      Object.assign(gx, { r: m.r, turn: m.turn, q: m.q, sp: m.sp, op: m.op, rev: m.rev, done: m.done, mat: m.mat, spin: m.spin, tdr: m.tdr, tdq: m.tdq, tdw: m.tdw });
      if (game.g === 'td' && m.spin > prevSpin && m.tdr && m.tdq != null) {
        runSpinAnim(m.tdr, m.tdq, m.tdw === 1);
      } else {
        renderGame();
      }
    };
    clearTimeout(applyT);
    if (m.d > 0) applyT = setTimeout(apply, m.d); else apply();
  } else if (m.a === 'int') {
    if (game.phase !== 'play' || !game.starter) return;
    if (m.k === 'pick') applyStarterPick(1, m.v, m.r, m.qid);
    else if (m.k === 'spin') doStarterSpin(1);
    else if (m.k === 'next') dealQuestion(false);
    else if (m.k === 'sync') sendState(0);
  }
}

/* ---------- Watch Together invite inside a normal 1-on-1 chat ---------- */
let mvInviteOffered = false, mvInviteState = 'idle', mvFromChat = false;
function movieInviteReset() {
  clearOfferPopups();
  mvInviteOffered = false; mvInviteState = 'idle';
  sheet('movieInviteSheet', false);
  updateGameBtn();
}
function updateMovieBtn() { updateGameBtn(); }
function onMovieOffer() {
  if (!inChat || inGroup || inMovie) return;
  mvInviteOffered = true; mvInviteState = 'idle'; updateGameBtn();
  if (game.phase === 'idle') {
    clearTimeout(gameOfferT); clearTimeout(offerGapT); gameOfferT = null; offerGapT = null;
    showOfferPopup('movie');
  }
}
function onMovieAsk() {
  if (!inChat || inGroup || inMovie) return;
  clearOfferPopups();
  mvInviteOffered = true; mvInviteState = 'asked';
  const mb = $('#hdrMovieBtn'); if (mb) mb.hidden = false;
  updateGameBtn();
}
function onMovieNo() {
  clearOfferPopups();
  mvInviteOffered = false; mvInviteState = 'idle'; updateGameBtn();
  toast('Stranger declined Watch Together');
}
$('#optMovie').onclick = () => {
  sheet('dotsSheet', false);
  if (mvInviteState === 'idle') {
    $('#mvInvQ').textContent = 'Want to watch a movie together on YouTube?';
    $('#mvInvP').textContent = 'Both of you will move into a Watch Together room. Chat stays on screen.';
    sheet('movieInviteSheet', true);
  } else if (mvInviteState === 'asking') {
    toast('Waiting for Stranger to answer…');
  } else if (mvInviteState === 'asked') {
    $('#mvInvQ').textContent = 'Stranger wants to watch a movie together. Watch Together?';
    $('#mvInvP').textContent = 'You will both watch YouTube together in sync.';
    sheet('movieInviteSheet', true);
  }
};
$('#mvInvYes').onclick = () => {
  sheet('movieInviteSheet', false);
  if (mvInviteState === 'idle') {
    mvInviteState = 'asking'; updateMovieBtn();
    send({ t: 'movie_ask' }); toast('Invited Stranger to Watch Together…');
  } else if (mvInviteState === 'asked') {
    send({ t: 'movie_answer', ok: true });
  }
};
$('#mvInvNo').onclick = () => {
  sheet('movieInviteSheet', false);
  if (mvInviteState === 'asked') {
    send({ t: 'movie_answer', ok: false });
    mvInviteOffered = false; mvInviteState = 'idle'; updateMovieBtn();
  }
};
function onToMovie(m) {
  if (!inChat || inGroup) return;
  closeAllTransientSheets(); stopRec(true); closeMenu();
  gameReset(); movieInviteReset();
  inMovie = true; mvFromChat = true; lastKind = 'movie';
  $('#chat').classList.add('movie');
  $('#warnChip').textContent = '🎬 Movie Room for two. Paste a YouTube link above and press Play. Text chat only. Never share money, OTPs or passwords.';
  updatePhotoBadge(); toggleSend();
  enterMovieUI(m);
  setMovieAloneUI(mvMembers < 2);
  sysChip('🎬 Switched to Watch Together! Paste a YouTube link above.');
}

/* ---------- Movie Room: persistent rooms + autoplay fix + drift correction ---------- */
function ytId(raw) {
  let t = String(raw || '').trim(); if (!t) return null;
  if (!/^https?:\/\//i.test(t)) { if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]*\.[a-z]{2,}/i.test(t)) return null; t = 'https://' + t; }
  let u; try { u = new URL(t); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const h = u.hostname.toLowerCase().replace(/^(www|m|music)\./, ''); let id = null;
  if (h === 'youtu.be') id = u.pathname.split('/')[1];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const mm = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname); if (mm) id = mm[2]; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
let ytIgnorePlay = false, player = null, ytReady = false, ytP = null, curVid = null, ytRemote = 0, baseT = 0, baseAt = 0, ytPoll = null, ytHb = null;
let mvHostUid = 0, mvMembers = 2, mvAutoplayT = null, mvExpT = 0, mvExpAt = 0, mvExpPlaying = false, mvGoneT = null, mvWaitIv = null, mvWaitShow = false;
let mvHostOnly = false, mvQueue = [], mvMood = 'cinema', mvPartnerReconnecting = false;
let mvPrivate = false, mvPrivCode = '', wantPrivSheet = false;
let pendingRoomCode = new URLSearchParams(location.search).get('room') || '';
function syncMovieHeaderStatus() {
  if (inMovie && mvMembers < 2) setStatus(mvPrivate ? 'Private · Waiting…' : 'Public · Waiting…');
  else if (inMovie && mvPartnerReconnecting) setStatus('Buddy reconnecting…');
  else setStatus('');
}
function cleanRoomUrl() { try { const u = new URL(location.href); if (u.searchParams.has('room')) { u.searchParams.delete('room'); history.replaceState(null, '', u.pathname + u.search + u.hash); } } catch {} }
function openPrivSheet() {
  if (!mvPrivCode) return;
  $('#privLinkVal').textContent = location.origin + '/?room=' + encodeURIComponent(mvPrivCode);
  $('#privCopyBtn').textContent = 'Copy Link';
  sheet('privRoomSheet', true);
}
function updatePrivUI(isPriv, code) {
  mvPrivate = !!isPriv; mvPrivCode = code || '';
  const b = $('#mvPrivBtn'); if (b) { b.hidden = !inMovie; b.classList.toggle('priv-on', mvPrivate); }
  if (mvPrivate && mvPrivCode) $('#privLinkVal').textContent = location.origin + '/?room=' + encodeURIComponent(mvPrivCode);
  else sheet('privRoomSheet', false);
  if (inMovie) syncMovieHeaderStatus();
}
function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!ytP) ytP = new Promise((res, rej) => { window.onYouTubeIframeAPIReady = res; loadScript('https://www.youtube.com/iframe_api').catch(rej); setTimeout(() => rej(new Error('timeout')), 15000); }).catch(e => { ytP = null; throw e; });
  return ytP;
}
function showMv(text) { const m = $('#mvMsg'); m.textContent = text; m.hidden = false; }
function enterMovieUI(meta) {
  destroyPlayer();
  mvPartnerReconnecting = false;
  $('#movieBox').hidden = false; $('#ytInput').value = ''; curVid = null; $('#mvHint').hidden = true; $('#mvGone').hidden = true;
  mvHostUid = (meta && meta.hostUid) || 0;
  mvMembers = (meta && meta.members) || 2;
  updatePrivUI(!!(meta && meta.isPrivate), (meta && meta.privateCode) || '');
  setMovieAloneUI(mvMembers < 2);
  showMv('Paste a YouTube link above and press Play. You both watch together.');
  clearInterval(ytPoll); ytPoll = setInterval(seekWatch, 500);
  clearInterval(ytHb); ytHb = setInterval(() => {
    if (inMovie && player && ytReady && curVid && mvHostUid === myUid) {
      try { if (player.getPlayerState() === 1) send({ t: 'yt_hb', ts: nowT() }); } catch {}
    }
  }, 12000);
  if (meta && meta.state && meta.state.videoId) {
    loadVideo(meta.state.videoId, true, meta.state.time || 0, !!meta.state.playing);
  }
}
function destroyPlayer() { try { if (player && player.destroy) player.destroy(); } catch {} player = null; ytReady = false; curVid = null; $('#mvHost').replaceChildren(); }
function setMovieAloneUI(alone) {
  $('#inp').disabled = !!alone;
  $('#sendBtn').disabled = !!alone;
  $('#inp').placeholder = alone ? 'Waiting for buddy…' : 'Type a message';
  syncMovieHeaderStatus();
}
function stopMvWait() { clearTimeout(mvGoneT); mvGoneT = null; }
function exitMovieUI(pauseOnly) {
  if (pauseOnly && inMovie && player && ytReady && curVid) {
    ytRemote = Date.now() + 900; try { player.pauseVideo(); } catch {} mvExpPlaying = false;
  }
  inMovie = false; mvFromChat = false; $('#chat').classList.remove('movie'); $('#movieBox').hidden = true; $('#mvGone').hidden = true;
  wantPrivSheet = false; updatePrivUI(false, '');
  setMovieAloneUI(false);
  sheet('ytAskSheet', false);
  clearInterval(ytPoll); clearInterval(ytHb); clearTimeout(mvAutoplayT); stopMvWait(); destroyPlayer();
}
const nowT = () => { try { return Math.round(player.getCurrentTime() * 10) / 10; } catch { return 0; } };
const expectedLivePos = () => mvExpT + (mvExpPlaying ? (Date.now() - mvExpAt) / 1000 : 0);

function onYtState(e) {
  if (e.data === 1 && ytIgnorePlay) { ytIgnorePlay = false; return; } // check BEFORE lock check
  if (Date.now() < ytRemote || !curVid) return;
  if (e.data === 1) {
    mvExpT = nowT(); mvExpAt = Date.now(); mvExpPlaying = true;
    baseT = mvExpT; baseAt = mvExpAt;
    send({ t: 'yt_play', ts: mvExpT }); $('#mvHint').hidden = true;
  } else if (e.data === 2) {
    if (document.hidden) return; // ignore OS/browser background pause when switching apps
    mvExpT = nowT(); mvExpAt = Date.now(); mvExpPlaying = false;
    baseT = mvExpT; baseAt = mvExpAt;
    send({ t: 'yt_pause', ts: mvExpT });
  }
}
function onYtError() {
  curVid = null; $('#mvHint').hidden = true;
  showMv('This video cannot be played here — try another YouTube link');
}
function seekWatch() {
  if (!player || !ytReady || !curVid) return;
  let cur, st; try { cur = player.getCurrentTime(); st = player.getPlayerState(); } catch { return; }
  if (st === 3) { baseT = cur; baseAt = Date.now(); return; } // skip while buffering
  const expected = baseT + (st === 1 ? (Date.now() - baseAt) / 1000 : 0);
  if (Date.now() > ytRemote && Math.abs(cur - expected) > 1.8) {
    mvExpT = Math.round(cur * 10) / 10; mvExpAt = Date.now();
    send({ t: 'yt_seek', ts: mvExpT });
  }
  baseT = cur; baseAt = Date.now();
}
function makePlayer(id, startAt, shouldPlay = true) {
  return new Promise(res => {
    const host = document.createElement('div'); host.id = 'ytPlayer'; $('#mvHost').replaceChildren(host);
    player = new window.YT.Player('ytPlayer', {
      host: 'https://www.youtube-nocookie.com', width: '100%', height: '100%', videoId: id,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, autoplay: shouldPlay ? 1 : 0, start: Math.floor(startAt || 0), origin: location.origin },
      events: {
        onReady: () => {
          ytReady = true;
          try {
            if (shouldPlay) {
              if (startAt > 0) player.seekTo(startAt, true);
              player.playVideo();
            } else {
              player.cueVideoById(id, startAt || 0);
            }
          } catch {}
          $('#mvMsg').hidden = true;
          res();
        },
        onStateChange: e => {
          if (e.data === 1 || e.data === 2 || e.data === 5) $('#mvMsg').hidden = true;
          onYtState(e);
        },
        onError: onYtError
      }
    });
  });
}

function checkRemoteAutoplay() {
  clearTimeout(mvAutoplayT);
  mvAutoplayT = setTimeout(() => {
    if (!inMovie || !player || !ytReady || !curVid || !mvExpPlaying) return;
    try {
      if (player.getPlayerState() !== 1) {
        ytRemote = Date.now() + 600;
        player.mute();
        player.playVideo();
        setTimeout(() => {
          if (!inMovie || !player || !ytReady) return;
          try {
            const st = player.getPlayerState();
            const hb = $('#mvHint');
            if (st === 1 && player.isMuted()) { hb.textContent = '🔊 Tap to turn on the sound'; hb.hidden = false; }
            else if (st !== 1) { hb.textContent = '▶ Tap to play'; hb.hidden = false; }
          } catch {}
        }, 600);
      } else if (player.isMuted()) {
        const hb = $('#mvHint'); hb.textContent = '🔊 Tap to turn on the sound'; hb.hidden = false;
      }
    } catch {}
  }, 1300);
}

async function loadVideo(id, remote, startAt = 0, shouldPlay = true) {
  curVid = id; $('#mvHint').hidden = true; showMv('Loading video…');
  mvExpT = startAt || 0; mvExpAt = Date.now(); mvExpPlaying = shouldPlay;
  ytRemote = Date.now() + 8000; // hold lock while YT API / player initializes
  try { await loadYT(); } catch { curVid = null; ytRemote = 0; return showMv('Could not load YouTube. Check your internet and try again.'); }
  if (!inMovie) return;
  ytIgnorePlay = true; setTimeout(() => { ytIgnorePlay = false; }, 5000);
  if (player && ytReady) {
    if (shouldPlay) player.loadVideoById(id, startAt || 0);
    else player.cueVideoById(id, startAt || 0);
    $('#mvMsg').hidden = true;
  } else {
    await makePlayer(id, startAt || 0, shouldPlay);
  }
  ytRemote = Date.now() + 2000; // 2s echo lock AFTER player is ready
  baseT = startAt || 0; baseAt = Date.now();
  if (remote) {
    toast('Stranger loaded a video');
    if (shouldPlay) checkRemoteAutoplay();
  } else {
    send({ t: 'yt_load', v: id });
  }
}

function playClicked() {
  const id = ytId($('#ytInput').value);
  if (!id) return toast('Please paste a valid YouTube link (watch, youtu.be or shorts)');
  $('#ytInput').value = ''; $('#ytInput').blur();
  if (mvMembers === 2 && curVid) {
    send({ t: 'yt_ask', v: id });
    toast('Asked stranger to switch video…');
  } else {
    loadVideo(id, false);
  }
}
$('#ytPlay').onclick = playClicked;
$('#ytPaste').onclick = async () => {
  const inp = $('#ytInput');
  if (!navigator.clipboard || !navigator.clipboard.readText) { inp.focus(); toast('Tap and hold to paste'); return; }
  try {
    const txt = (await navigator.clipboard.readText() || '').trim();
    if (!txt) { toast('Clipboard is empty'); return; }
    inp.value = txt; inp.focus();
    const btn = $('#ytPaste'), old = btn.innerHTML;
    btn.textContent = '✓';
    setTimeout(() => { btn.innerHTML = old; }, 1000);
    if (!ytId(txt)) toast("That doesn't look like a YouTube link");
    else toast('Link pasted');
  } catch {
    inp.focus(); toast('Tap and hold to paste');
  }
};
$('#ytInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); playClicked(); } });
$('#mvHint').onclick = () => {
  try {
    ytRemote = Date.now() + 600;
    player.unMute();
    player.seekTo(expectedLivePos(), true);
    player.playVideo();
  } catch {}
  $('#mvHint').hidden = true;
};

function onYtAsk() {
  if (!inMovie) return;
  sheet('ytAskSheet', true);
}
$('#ytAskYes').onclick = () => { sheet('ytAskSheet', false); send({ t: 'yt_allow' }); };
$('#ytAskNo').onclick = () => { sheet('ytAskSheet', false); send({ t: 'yt_deny' }); };

function onMvPartnerLeft(m) {
  if (!inMovie) return;
  if (player && ytReady && curVid) {
    ytRemote = Date.now() + 2000;
    try { player.pauseVideo(); } catch {}
    mvExpPlaying = false;
  }
  playMvSfx('leave');
  mvMembers = 1; mvHostUid = (m && m.hostUid) || myUid; mvPartnerReconnecting = false;
  stopMvWait();
  setMovieAloneUI(true);
  $('#mvGone').hidden = false;
  $('#mvReportBtn').disabled = false; $('#mvReportBtn').textContent = '🚩 Report';
  mvGoneT = setTimeout(() => { $('#mvGone').hidden = true; }, 5000);
}
function onMvJoined(m) {
  if (!inMovie) return;
  sheet('privRoomSheet', false);
  if (player && ytReady && curVid) {
    ytRemote = Date.now() + 2000;
    try { player.pauseVideo(); } catch {}
    mvExpPlaying = false;
  }
  playMvSfx('join');
  mvMembers = (m && m.members) || 2;
  mvHostUid = (m && m.hostUid) || mvHostUid;
  mvPartnerReconnecting = false;
  stopMvWait();
  setMovieAloneUI(false);
  if (m && typeof m.isPrivate === 'boolean') updatePrivUI(m.isPrivate, m.privateCode || '');
  $('#mvGone').hidden = true;
  sysChip('— New stranger joined —');
}
$('#mvReportBtn').onclick = () => { reportTarget = 'last'; sheet('reportSheet', true); };

function onYt(m) {
  if (!inMovie) return;
  if (m.t === 'yt_load') { loadVideo(m.v, true); return; }
  if (m.t === 'yt_state') {
    if (m.slow) toast('Too many changes. Please wait a moment');
    if (!m.videoId) return;
    if (m.videoId !== curVid) { loadVideo(m.videoId, true, m.time || 0, !!m.playing); return; }
    if (!player || !ytReady) return;
    ytRemote = Date.now() + 700;
    mvExpT = m.time || 0; mvExpAt = Date.now(); mvExpPlaying = !!m.playing;
    try {
      player.seekTo(mvExpT, true);
      if (mvExpPlaying) player.playVideo(); else player.pauseVideo();
    } catch {}
    return;
  }
  if (!player || !ytReady || !curVid) return;
  if (m.t === 'yt_hb') {
    mvExpT = m.ts; mvExpAt = Date.now(); mvExpPlaying = true;
    try {
      const st = player.getPlayerState();
      const off = Math.abs(player.getCurrentTime() - m.ts) > 2.5;
      if (off || st !== 1) {
        ytRemote = Date.now() + 1500;
        if (off) player.seekTo(m.ts, true);
        if (st !== 1) {
          player.playVideo();
          checkRemoteAutoplay();
        }
        baseT = m.ts; baseAt = Date.now();
      }
    } catch {}
    return;
  }
  ytRemote = Date.now() + 1500;
  const far = (ts, d) => { try { return Math.abs(player.getCurrentTime() - ts) > d; } catch { return false; } };
  try {
    if (m.t === 'yt_play') {
      mvExpT = m.ts; mvExpAt = Date.now(); mvExpPlaying = true;
      if (far(m.ts, 1.2)) player.seekTo(m.ts, true);
      player.playVideo();
      toast('Stranger played ▶', 1500);
      checkRemoteAutoplay();
    } else if (m.t === 'yt_pause') {
      mvExpT = m.ts; mvExpAt = Date.now(); mvExpPlaying = false;
      player.pauseVideo();
      if (far(m.ts, 0.6)) player.seekTo(m.ts, true);
      toast('Stranger paused ⏸', 1500);
    } else if (m.t === 'yt_seek') {
      mvExpT = m.ts; mvExpAt = Date.now();
      player.seekTo(m.ts, true);
      toast('Stranger jumped to ' + fmt(m.ts), 1500);
    }
  } catch {}
  baseT = nowT(); baseAt = Date.now();
}

function paintAdda() {
  const el = $('#addaLive'); if (!el) return;
  el.textContent = addaN > 0 ? addaN + ' chatting in Adda now' : 'Group chat · up to 20 people';
  el.classList.toggle('live', addaN > 0);
  ['#addaHint', '#addaHint2'].forEach(id => { const h = $(id); if (h) h.hidden = !(addaN > 0); }); // only shown when real people are in Adda
}
let firstStats = true;
async function pollStats() {
  if (DEMO || document.hidden || !$('#home').classList.contains('on')) return;
  try {
    const r = await fetch('/stats', { cache: 'no-store' }); const j = await r.json();
    online = Math.max(1, j.online || 0); addaN = j.adda;
    if (firstStats || !shown) { firstStats = false; shown = online; paintOnline(); }
    paintAdda();
  } catch {}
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
    if (n === 5) onGameOffer({ g: GKEYS[rand(GKEYS.length)] });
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

/* ---------- Optional Account & No-Drop Friend Requests ---------- */
function paintFriendDots() {
  const hasPending = (friendsData.incoming && friendsData.incoming.length > 0) || guestPendingReqs.length > 0 || incomingInvites.length > 0;
  $('#homeFdot').classList.toggle('on', hasPending);
  $('#chatFdot').classList.toggle('on', hasPending);
  $('#homeFriendsTxt').textContent = authUser ? authUser.uname : 'Friends';
}
function onAuthOk(u) {
  authUser = u || null;
  if (!authUser) { authToken = ''; store.set('stb_auth', ''); friendsData = { friends: [], incoming: [], outgoing: [] }; }
  paintFriendDots();
  renderFriendsSheet();
  if (authUser && afterAuthAction) {
    const act = afterAuthAction; afterAuthAction = null;
    if (act.type === 'send_req') send({ t: 'friend_req', target: act.target, uid: act.uid });
    else if (act.type === 'accept_guest') send({ t: 'friend_accept', fromUserId: act.fromUserId });
  }
}
function onFriendReqIn(m) {
  if (m.isGuest || !authUser) {
    if (!guestPendingReqs.some(x => x.fromUserId === m.fromUserId)) guestPendingReqs.push({ fromUserId: m.fromUserId, fromName: m.fromName });
    paintFriendDots();
    if (inChat) sysChip('👋 ' + m.fromName + ' sent you a friend request (tap 👥 to accept)');
  } else {
    send({ t: 'friends_list' });
    if (inChat) sysChip('👋 ' + m.fromName + ' sent you a friend request');
  }
}

function onFriendReqOk(m) {
  toast(m.status === 'accepted' ? '🎉 You are now friends!' : m.status === 'already' ? 'Already friends or request pending' : '👋 Friend request sent!');
  $('#optFriend').disabled = true;
  if ($('#addFriendLastBtn')) $('#addFriendLastBtn').disabled = true;
}
function onFriendInviteIn(m) {
  const ttl = (typeof m.ttlMs === 'number' && m.ttlMs > 0 && m.ttlMs <= 120000) ? m.ttlMs : 30000;
  const exp = Date.now() + ttl;
  incomingInvites = incomingInvites.filter(x => !(x.fromUserId === m.fromUserId && x.kind === m.kind));
  incomingInvites.push({ fromUserId: m.fromUserId, fromName: m.fromName, kind: m.kind, expiresAt: exp });
  setTimeout(() => {
    const before = incomingInvites.length;
    incomingInvites = incomingInvites.filter(x => !(x.fromUserId === m.fromUserId && x.kind === m.kind && x.expiresAt === exp));
    if (incomingInvites.length !== before) { paintFriendDots(); renderFriendsSheet(); }
  }, ttl);
  paintFriendDots();
  renderFriendsSheet();
}
function requestAddFriend(opts) {
  if (DEMO) return toast('Friends require a real connection (not Demo mode)');
  if (!authUser) {
    afterAuthAction = Object.assign({ type: 'send_req' }, opts || {});
    openAuthModal('signup', 'Create a username & password to send this friend request (your chat will stay open).');
    return;
  }
  send(Object.assign({ t: 'friend_req' }, opts || {}));
}
$('#optFriend').onclick = () => { sheet('dotsSheet', false); requestAddFriend({}); };
$('#addFriendLastBtn').onclick = () => requestAddFriend({ target: 'last' });

let authTab = 'signup';
function setAuthTab(tab) {
  authTab = tab;
  $$('#authTabs button').forEach(b => b.classList.toggle('sel', b.dataset.tab === tab));
  $('#authRec').hidden = tab !== 'reset';
  $('#authPass').placeholder = tab === 'reset' ? 'New password (4+ characters)' : 'Password (4+ characters)';
  $('#authSubmit').textContent = tab === 'signup' ? 'Create account' : tab === 'login' ? 'Log in' : 'Reset password';
  $('#authErr').textContent = '';
}
$$('#authTabs button').forEach(b => b.onclick = () => setAuthTab(b.dataset.tab));
function openAuthModal(tab, contextMsg) {
  setAuthTab(tab || 'signup');
  $('#authContext').textContent = contextMsg || 'Create a username & password to add friends (no email or phone needed).';
  $('#authUser').value = ''; $('#authPass').value = ''; $('#authRec').value = '';
  sheet('authSheet', true);
  setTimeout(() => $('#authUser').focus(), 100);
}
$('#authSubmit').onclick = async () => {
  const username = $('#authUser').value.trim(), password = $('#authPass').value, recoveryCode = $('#authRec').value.trim();
  $('#authErr').textContent = '';
  const ep = authTab === 'signup' ? '/api/auth/signup' : authTab === 'login' ? '/api/auth/login' : '/api/auth/reset';
  try {
    const r = await fetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, recoveryCode }) });
    const j = await r.json();
    if (!r.ok || !j.ok) { $('#authErr').textContent = j.error || 'Failed'; return; }
    authToken = j.token; store.set('stb_auth', authToken);
    sheet('authSheet', false);
    ensureSocket();
    if (ws && ws.readyState === 1) send({ t: 'auth', token: authToken });
    else onAuthOk(j.user);
    if (j.recoveryCode) {
      $('#recCodeVal').textContent = j.recoveryCode;
      sheet('recCodeSheet', true);
    }
  } catch { $('#authErr').textContent = 'Connection error'; }
};
$('#recCopyBtn').onclick = () => { navigator.clipboard && navigator.clipboard.writeText($('#recCodeVal').textContent).then(() => toast('Recovery code copied')); };
$('#recDlBtn').onclick = () => {
  const blob = new Blob(['Stranger Talk BD Recovery Code\nUsername: ' + (authUser ? authUser.uname : '') + '\nCode: ' + $('#recCodeVal').textContent + '\nKeep this safe!\n'], { type: 'text/plain' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'strangertalkbd-recovery.txt'; a.click();
};
$('#recDoneBtn').onclick = () => sheet('recCodeSheet', false);

function openFriendsPanel() {
  ensureSocket();
  if (authUser) send({ t: 'friends_list' });
  renderFriendsSheet();
  sheet('friendsSheet', true);
  clearInterval(friendsLastSeenIv);
  friendsLastSeenIv = setInterval(() => {
    if (!$('#friendsSheet').classList.contains('on')) { clearInterval(friendsLastSeenIv); friendsLastSeenIv = null; return; }
    renderFriendsSheet();
  }, 15000);
}
$('#homeFriendsBtn').onclick = openFriendsPanel;
$('#chatFriendsBtn').onclick = openFriendsPanel;
$('#frAuthBtn').onclick = () => { sheet('friendsSheet', false); openAuthModal('signup'); };
let confirmCb = null;
function openConfirm(title, msg, onOk) {
  confirmCb = onOk;
  $('#confirmTitle').textContent = title;
  $('#confirmMsg').textContent = msg;
  sheet('confirmSheet', true);
}
function closeConfirm() { confirmCb = null; sheet('confirmSheet', false); }
$('#confirmCancel').onclick = closeConfirm;
$('#confirmOk').onclick = () => { const fn = confirmCb; closeConfirm(); if (fn) fn(); };
$('#confirmSheet').onclick = e => { if (e.target.id === 'confirmSheet') closeConfirm(); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if ($('#delAccSheet').classList.contains('on')) sheet('delAccSheet', false);
    else if ($('#confirmSheet').classList.contains('on')) closeConfirm();
  }
});
$('#delAccBtn').onclick = () => { $('#delAccPass').value = ''; $('#delAccErr').textContent = ''; sheet('delAccSheet', true); setTimeout(() => $('#delAccPass').focus(), 100); };
$('#delAccCancel').onclick = () => sheet('delAccSheet', false);
$('#delAccSheet').onclick = e => { if (e.target.id === 'delAccSheet') sheet('delAccSheet', false); };
$('#delAccOk').onclick = async () => {
  const pw = $('#delAccPass').value;
  if (!pw) { $('#delAccErr').textContent = 'Enter your password to confirm'; $('#delAccPass').focus(); return; }
  const btn = $('#delAccOk'); btn.disabled = true; $('#delAccErr').textContent = '';
  try {
    const r = await fetch('/api/auth/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auth': authToken }, body: JSON.stringify({ password: pw }) });
    const j = await r.json();
    if (!j || !j.ok) { $('#delAccErr').textContent = (j && j.error) || 'Incorrect password'; btn.disabled = false; return; }
    sheet('delAccSheet', false); sheet('friendsSheet', false); sheet('confirmSheet', false); sheet('authSheet', false);
    if (inChat || inGroup || inMovie || wantMatch || wantGroup) leaveToHome();
    onAuthOk(null);
    toast('Account deleted');
  } catch {
    $('#delAccErr').textContent = 'Network error. Please try again.';
  } finally {
    btn.disabled = false;
  }
};
$('#frLogoutBtn').onclick = () => {
  openConfirm('Log out', 'Are you sure you want to log out?', async () => {
    if (inChat || inGroup || inMovie || wantMatch || wantGroup) leaveToHome();
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: authToken }) }).catch(() => {});
    send({ t: 'auth_logout' });
    onAuthOk(null);
    sheet('friendsSheet', false);
    toast('Logged out');
  });
};

let frTab = 'friends';
function setFrTab(tab) {
  frTab = tab;
  $$('#frTabs button').forEach(b => b.classList.toggle('sel', b.dataset.ftab === tab));
  $('#frTabFriends').hidden = tab !== 'friends';
  $('#frTabProfile').hidden = tab !== 'profile';
  $('#frLogoutBtn').hidden = !(authUser && tab === 'friends');
}
$$('#frTabs button').forEach(b => b.onclick = () => setFrTab(b.dataset.ftab));

const STATUS_TXT = { free: 'Online', chat: 'In 1-on-1 Chat', movie: 'In Movie Room', adda: 'In আড্ডাবাজি', offline: 'Offline' };
function formatLastSeen(lastSeenAt) {
  if (!lastSeenAt) return 'Offline';
  const estNow = (friendsServerNow || Date.now()) + (Date.now() - (friendsFetchedAt || Date.now()));
  const diffSec = Math.max(0, Math.floor((estNow - lastSeenAt) / 1000));
  if (diffSec < 60) return 'Last seen just now';
  if (diffSec < 3600) return `Last seen ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `Last seen ${Math.floor(diffSec / 3600)}h ago`;
  return `Last seen ${Math.floor(diffSec / 86400)}d ago`;
}
function renderFriendsSheet() {
  const invBox = $('#frInvites'), pendBox = $('#frPending'), listBox = $('#frList'), profBox = $('#frProfileInfo');
  invBox.replaceChildren(); pendBox.replaceChildren(); listBox.replaceChildren(); profBox.replaceChildren();
  $('#frLogoutBtn').hidden = !(authUser && frTab === 'friends');
  $('#frAuthBtn').hidden = !!authUser;
  $('#delAccWrap').hidden = !authUser;
  const onlineCount = (friendsData.friends || []).filter(f => f.online).length;
  $('#frHeader').textContent = authUser ? `Friends · ${onlineCount} online` : 'Friends';
  $('#frSub').textContent = authUser ? `Username: ${authUser.uname}` : (guestPendingReqs.length ? 'Create an account to accept your pending friend request.' : 'Optional: create a username & password to save friends (no email or phone needed).');
  if (authUser) {
    profBox.innerHTML = `<div class="mut" style="font-size:13px;line-height:1.5">Keep your Recovery Code safe — it is the only way to reset a forgotten password.<br>Total friends: <b>${friendsData.friends.length}</b> (${onlineCount} online)</div>`;
  }

  if (incomingInvites.length) {
    const h = document.createElement('div'); h.className = 'fr-sec'; h.textContent = 'Incoming Invites'; invBox.appendChild(h);
    incomingInvites.forEach(inv => {
      const row = document.createElement('div'); row.className = 'fr-row';
      row.innerHTML = `<div class="fr-name"><span>${inv.kind === 'movie' ? '🎬' : '💬'}</span><span></span></div><div class="fr-acts"><button class="p">Join</button><button>Ignore</button></div>`;
      row.querySelector('.fr-name span:last-child').textContent = inv.fromName + (inv.kind === 'movie' ? ' · Movie' : ' · Chat');
      const [yes, no] = row.querySelectorAll('.fr-acts button');
      yes.onclick = () => {
        incomingInvites = incomingInvites.filter(x => !(x.fromUserId === inv.fromUserId && x.kind === inv.kind));
        paintFriendDots(); sheet('friendsSheet', false);
        send({ t: 'friend_invite_ans', fromUserId: inv.fromUserId, kind: inv.kind, ok: true });
      };
      no.onclick = () => {
        incomingInvites = incomingInvites.filter(x => !(x.fromUserId === inv.fromUserId && x.kind === inv.kind));
        paintFriendDots(); renderFriendsSheet();
        send({ t: 'friend_invite_ans', fromUserId: inv.fromUserId, kind: inv.kind, ok: false });
      };
      invBox.appendChild(row);
    });
  }

  const allPending = authUser ? (friendsData.incoming || []) : guestPendingReqs.map(x => ({ id: x.fromUserId, uname: x.fromName, isGuest: true }));
  if (allPending.length) {
    const h = document.createElement('div'); h.className = 'fr-sec'; h.textContent = 'Friend Requests'; pendBox.appendChild(h);
    allPending.forEach(p => {
      const row = document.createElement('div'); row.className = 'fr-row';
      row.innerHTML = `<div class="fr-name"><span>👋</span><span></span></div><div class="fr-acts"><button class="p">Accept</button><button>Decline</button></div>`;
      row.querySelector('.fr-name span:last-child').textContent = p.uname;
      const [acc, dec] = row.querySelectorAll('.fr-acts button');
      acc.onclick = () => {
        if (!authUser) {
          guestPendingReqs = guestPendingReqs.filter(x => x.fromUserId !== p.id);
          afterAuthAction = { type: 'accept_guest', fromUserId: p.id };
          sheet('friendsSheet', false);
          openAuthModal('signup', 'Create a username & password to accept this friend request.');
          return;
        }
        send({ t: 'friend_accept', fromUserId: p.id });
      };
      dec.onclick = () => {
        if (!authUser) { guestPendingReqs = guestPendingReqs.filter(x => x.fromUserId !== p.id); paintFriendDots(); renderFriendsSheet(); return; }
        send({ t: 'friend_decline', fromUserId: p.id });
      };
      pendBox.appendChild(row);
    });
  }

  if (authUser) {
    const h = document.createElement('div'); h.className = 'fr-sec'; h.textContent = 'Your Friends'; listBox.appendChild(h);
    if (!friendsData.friends.length) {
      const emp = document.createElement('div'); emp.className = 'mut'; emp.style.fontSize = '13px'; emp.textContent = 'No friends yet. Tap 👋 during a chat to add someone!'; listBox.appendChild(emp);
    }
    friendsData.friends.forEach(f => {
      const st = f.status || (f.online ? 'free' : 'offline');
      const row = document.createElement('div'); row.className = 'fr-row';
      row.innerHTML = `<div class="fr-name"><i class="fr-dot${f.online ? ' on' : ''}"></i><div><div></div><small class="mut" style="font-size:11px;font-weight:500"></small></div></div><div class="fr-acts"></div>`;
      row.querySelector('.fr-name > div > div').textContent = f.uname;
      row.querySelector('.fr-name > div > small').textContent = f.online ? (STATUS_TXT[st] || 'Online') : formatLastSeen(f.last_seen_at);
      const acts = row.querySelector('.fr-acts');
      if (f.online) {
        if (f.inSameRoom) {
          const b = document.createElement('span'); b.className = 'mut'; b.style.fontSize = '11.5px'; b.textContent = 'In room';
          acts.append(b);
        } else {
          const pend = sentInvites.get(f.id);
          const activeKind = (pend && pend.expiresAt > Date.now()) ? pend.kind : '';
          const mv = document.createElement('button'); if (activeKind === 'movie') mv.className = 'p'; mv.textContent = '🎬'; mv.title = 'Invite to Movie Room';
          mv.onclick = () => send({ t: 'friend_invite', toUserId: f.id, kind: 'movie' });
          const ch = document.createElement('button'); if (activeKind === 'chat') ch.className = 'p'; ch.textContent = '💬'; ch.title = 'Direct Chat';
          ch.onclick = () => send({ t: 'friend_invite', toUserId: f.id, kind: 'chat' });
          acts.append(mv, ch);
        }
      }
      const rm = document.createElement('button'); rm.textContent = '✕'; rm.title = 'Unfriend';
      rm.onclick = () => openConfirm('Unfriend', 'Are you sure you want to unfriend ' + f.uname + '?', () => send({ t: 'friend_remove', userId: f.id, block: false }));
      acts.appendChild(rm);
      listBox.appendChild(row);
    });
  }
}

/* ---------- start ---------- */
if (authToken) {
  fetch('/api/auth/me', { headers: { 'X-Auth': authToken }, cache: 'no-store' })
    .then(r => r.json()).then(j => { if (j && j.ok && j.user) onAuthOk(j.user); else onAuthOk(null); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && ws && ws.readyState > 1) connect();
  if (!document.hidden && inMovie && curVid && player && ytReady && mvExpPlaying) {
    try {
      if (player.getPlayerState() !== 1) {
        ytRemote = Date.now() + 1500;
        player.seekTo(expectedLivePos(), true);
        player.playVideo();
        baseT = expectedLivePos(); baseAt = Date.now();
        checkRemoteAutoplay();
      }
    } catch {}
  }
});
if (window.visualViewport) visualViewport.addEventListener('resize', () => { if ($('#chat').classList.contains('on')) { const b = $('#msgs'); b.scrollTop = b.scrollHeight; } });
$('#mvPrivBtn').onclick = () => {
  if (!inMovie) return;
  if (!mvPrivate) { wantPrivSheet = true; send({ t: 'mv_private_set', on: true }); }
  else openPrivSheet();
};
$('#privCopyBtn').onclick = () => {
  const u = $('#privLinkVal').textContent;
  if (!u) return;
  const done = () => { $('#privCopyBtn').textContent = 'Copied ✓'; setTimeout(() => { $('#privCopyBtn').textContent = 'Copy Link'; }, 1800); };
  const fb = () => {
    try {
      const ta = document.createElement('textarea'); ta.value = u; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); document.body.removeChild(ta);
      if (ok) done(); else toast('Copy failed');
    } catch { toast('Copy failed'); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(done).catch(fb);
  else fb();
};
$('#privUnlockBtn').onclick = () => { send({ t: 'mv_private_set', on: false }); sheet('privRoomSheet', false); toast(mvMembers < 2 ? 'Room is now public — waiting for someone to join…' : 'Room is now public'); };
$('#ageModalYes').onclick = () => {
  $('#ageChk').checked = true; $('#ageChk').dispatchEvent(new Event('change'));
  sheet('ageModalSheet', false);
  if (!pendingRoomCode) return;
  if (ws && ws.readyState === 1) { const c = pendingRoomCode; pendingRoomCode = ''; cleanRoomUrl(); send({ t: 'join_private_room', code: c }); }
  else connect();
};
if (pendingRoomCode) {
  if ($('#ageChk').checked) connect();
  else sheet('ageModalSheet', true);
}
pollStats(); setInterval(pollStats, 6000);
})();
