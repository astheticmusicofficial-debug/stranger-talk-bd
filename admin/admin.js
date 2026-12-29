(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const base = location.pathname.replace(/\/+$/, '');
  const hdr = { 'Content-Type': 'application/json', 'X-Admin': '1' };
  let timer = null, cfgInit = false, accPage = 1, accQ = '', accTotalPages = 1, delTarget = null;
  const fmtLeft = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 3600) + 'h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + 'm'; };
  const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const fmtDate = t => t ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: '2-digit' }) : '-';
  const fmtAgo = t => {
    if (!t) return 'Never';
    const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (s < 60) return 'Just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  };
  const cell = (tr, text) => { const td = document.createElement('td'); td.textContent = text; tr.appendChild(td); return td; };

  async function api(path, body) {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: hdr, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    if (r.status === 401) { showLogin(); throw new Error('auth'); }
    return r.json().catch(() => ({}));
  }
  function showLogin() { clearInterval(timer); $('#login').style.display = ''; $('#dash').style.display = 'none'; $('#out').style.display = 'none'; }
  function showDash() { $('#login').style.display = 'none'; $('#dash').style.display = 'block'; $('#out').style.display = ''; refresh(); loadAccounts(); clearInterval(timer); timer = setInterval(refresh, 5000); }

  async function loadAccounts() {
    let d; try { d = await api('/api/admin/accounts?q=' + encodeURIComponent(accQ) + '&page=' + accPage + '&limit=50'); } catch { return; }
    if (!d || !d.ok) return;
    $('#acc_tot').textContent = d.totalAccounts;
    $('#acc_today').textContent = d.todayNewAccounts;
    accPage = d.page || 1; accTotalPages = d.totalPages || 1;
    $('#accPageTxt').textContent = 'Page ' + accPage + ' / ' + accTotalPages;
    $('#accPrev').disabled = accPage <= 1;
    $('#accNext').disabled = accPage >= accTotalPages;
    const tb = $('#accRows'); tb.textContent = '';
    (d.rows || []).forEach(u => {
      const tr = document.createElement('tr');
      cell(tr, u.uname); cell(tr, fmtDate(u.created_at)); cell(tr, fmtAgo(u.last_seen_at)); cell(tr, String(u.friend_count || 0));
      const td = document.createElement('td'); const bt = document.createElement('button'); bt.className = 'd'; bt.textContent = 'Delete';
      bt.onclick = () => {
        delTarget = u;
        $('#accDelMsg').textContent = 'Permanently delete "' + u.uname + '" and all their friendships/sessions? They will be logged out immediately.';
        $('#accDelPop').style.display = 'flex';
      };
      td.appendChild(bt); tr.appendChild(td); tb.appendChild(tr);
    });
    $('#noAccs').style.display = (d.rows && d.rows.length) ? 'none' : '';
  }

  async function refresh() {
    let d; try { d = await api('/api/stats'); } catch { return; }
    $('#s_online').textContent = d.realOnline; $('#s_disp').textContent = d.displayOnline; $('#s_peak').textContent = d.peakOnlineToday;
    $('#s_bots').textContent = d.botMatchesToday || 0;
    if (!cfgInit && d.counterCfg && d.botCfg) {
      cfgInit = true;
      $('#c_on').checked = !!d.counterCfg.on; $('#c_min').value = d.counterCfg.min; $('#c_max').value = d.counterCfg.max;
      $('#b_on').checked = !!d.botCfg.on; $('#b_off').value = d.botCfg.autoOffAt; $('#b_wait').value = Math.round(d.botCfg.waitMs / 1000);
    }
    $('#s_adda').textContent = d.adda; $('#s_chats').textContent = d.chats1on1; $('#s_bans').textContent = d.activeBans;
    $('#s_mv_rooms').textContent = d.activeMovieRooms; $('#s_mv_in').textContent = d.inMovieRooms;
    $('#s_mv_sess').textContent = d.movieSessions.today + ' / ' + d.movieSessions.boot;
    $('#s_q').textContent = d.queues.bd + ' / ' + d.queues.global + ' / ' + d.queues.movie;
    $('#s_rejoin_cd').textContent = d.activeRejoinCooldowns;
    $('#s_blk_prof').textContent = d.blockedToday.profanity;
    $('#s_blk_blank').textContent = d.blockedToday.blank;
    $('#s_blk_link').textContent = d.blockedToday.link;
    $('#s_blk_phone').textContent = d.blockedToday.phone;
    $('#btnToggleSounds').textContent = d.addaSoundsPaused ? 'Resume Adda Sounds' : 'Pause Adda Sounds';
    $('#s_conn_t').textContent = d.connections.today; $('#s_conn_b').textContent = d.connections.boot;
    $('#s_ch_t').textContent = d.chatsStarted.today; $('#s_ch_b').textContent = d.chatsStarted.boot;
    if (d.lifetime) {
      $('#lt_uv').textContent = d.lifetime.unique_visitors;
      $('#lt_tv').textContent = d.lifetime.today_visitors;
      $('#lt_ch').textContent = d.lifetime.total_chats;
      $('#lt_msg').textContent = d.lifetime.total_messages;
      $('#lt_mv').textContent = d.lifetime.total_movie_rooms;
      $('#lt_vn').textContent = d.lifetime.total_voice_notes;
      $('#lt_ad').textContent = d.lifetime.total_adda_msgs;
      $('#lt_ac').textContent = d.lifetime.total_accounts;
    }
    $('#s_meta').textContent = 'Reports today: ' + d.reportsToday + ' · Server running for ' + Math.round(d.uptimeMin) + ' min · numbers are in memory and reset when the server restarts';
    const rb = $('#repRows'); rb.textContent = '';
    (d.reportedUsers || []).forEach(r => {
      const tr = document.createElement('tr'); cell(tr, r.id); cell(tr, r.count + '/' + r.max); cell(tr, r.reason);
      const td = document.createElement('td'); const bt = document.createElement('button'); bt.className = 'd'; bt.textContent = 'Ban 24h';
      bt.onclick = async () => { bt.disabled = true; await api('/api/ban', { id: r.id }); refresh(); };
      td.appendChild(bt); tr.appendChild(td); tbOrRb(tr, rb);
    });
    function tbOrRb(tr, el) { el.appendChild(tr); }
    $('#noReps').style.display = (d.reportedUsers && d.reportedUsers.length) ? 'none' : '';
    const tb = $('#banRows'); tb.textContent = '';
    d.bans.forEach(b => {
      const tr = document.createElement('tr'); cell(tr, b.id); cell(tr, b.reason); cell(tr, fmtLeft(b.until - Date.now()));
      const td = document.createElement('td'); const bt = document.createElement('button'); bt.className = 'd'; bt.textContent = 'Unban';
      bt.onclick = async () => { bt.disabled = true; await api('/api/unban', { id: b.id }); refresh(); };
      td.appendChild(bt); tr.appendChild(td); tb.appendChild(tr);
    });
    $('#noBans').style.display = d.bans.length ? 'none' : '';
    const lb = $('#logRows'); lb.textContent = '';
    d.log.forEach(e => { const tr = document.createElement('tr'); cell(tr, clock(e.at)); cell(tr, e.kind); cell(tr, e.reason + (e.id ? ' · ' + e.id : '')); lb.appendChild(tr); });
  }

  async function login() {
    $('#err').textContent = '';
    const r = await fetch(base + '/login', { method: 'POST', headers: hdr, body: JSON.stringify({ password: $('#pw').value }), cache: 'no-store' });
    if (r.ok) { $('#pw').value = ''; showDash(); }
    else if (r.status === 429) $('#err').textContent = 'Too many attempts. Wait 15 minutes.';
    else $('#err').textContent = 'Wrong password';
  }
  $('#go').onclick = login;
  $('#pw').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });
  $('#out').onclick = async () => { await fetch(base + '/logout', { method: 'POST', headers: hdr }); showLogin(); };
  $('#btnClearAdda').onclick = async () => { const b = $('#btnClearAdda'); b.disabled = true; await api('/api/adda/clear', {}); b.disabled = false; refresh(); };
  $('#btnToggleSounds').onclick = async () => { const b = $('#btnToggleSounds'); b.disabled = true; await api('/api/adda/sounds', {}); b.disabled = false; refresh(); };
  $('#btnSaveCfg').onclick = async () => {
    const b = $('#btnSaveCfg'); b.disabled = true;
    await api('/api/config', {
      counterCfg: { on: $('#c_on').checked, min: +$('#c_min').value || 1, max: +$('#c_max').value || 30 },
      botCfg: { on: $('#b_on').checked, autoOffAt: +$('#b_off').value || 10, waitMs: (+$('#b_wait').value || 10) * 1000 }
    });
    cfgInit = false; b.disabled = false; refresh();
  };
  $('#btnAccReset').onclick = async () => {
    const b = $('#btnAccReset'), err = $('#recErr'), out = $('#recOut');
    err.textContent = ''; out.style.display = 'none';
    const username = $('#recUser').value.trim(), tempPassword = $('#recPass').value.trim();
    if (!username) { err.textContent = 'Enter a username'; return; }
    b.disabled = true;
    try {
      const d = await api('/api/account/reset', { username, tempPassword });
      if (!d.ok) { err.textContent = d.error || 'Reset failed'; return; }
      $('#recOutUser').textContent = d.uname;
      $('#recOutPass').textContent = d.tempPassword;
      $('#recOutCode').textContent = d.recoveryCode;
      out.style.display = 'block';
      $('#recUser').value = ''; $('#recPass').value = '';
      refresh();
    } catch { err.textContent = 'Request failed'; }
    finally { b.disabled = false; }
  };
  $('#btnRecCopy').onclick = () => {
    const txt = `Username: ${$('#recOutUser').textContent}\nTemp Password: ${$('#recOutPass').textContent}\nRecovery Code: ${$('#recOutCode').textContent}`;
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => { $('#btnRecCopy').textContent = 'Copied ✓'; setTimeout(() => $('#btnRecCopy').textContent = 'Copy both', 2000); });
  };
  $('#accSearchBtn').onclick = () => { accQ = $('#accSearch').value.trim(); accPage = 1; loadAccounts(); };
  $('#accSearch').addEventListener('keydown', e => { if (e.key === 'Enter') { accQ = $('#accSearch').value.trim(); accPage = 1; loadAccounts(); } });
  $('#accPrev').onclick = () => { if (accPage > 1) { accPage--; loadAccounts(); } };
  $('#accNext').onclick = () => { if (accPage < accTotalPages) { accPage++; loadAccounts(); } };
  $('#accDelCancel').onclick = () => { delTarget = null; $('#accDelPop').style.display = 'none'; };
  $('#accDelOk').onclick = async () => {
    if (!delTarget) return;
    const b = $('#accDelOk'); b.disabled = true;
    try { await api('/api/admin/account/delete', { userId: delTarget.id }); } catch {}
    delTarget = null; b.disabled = false; $('#accDelPop').style.display = 'none';
    loadAccounts(); refresh();
  };
  fetch(base + '/api/stats', { headers: hdr, cache: 'no-store' }).then(r => { if (r.ok) showDash(); });
})();
