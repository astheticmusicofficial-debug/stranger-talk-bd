// Optional account & friend persistence for Stranger Talk BD.
// Uses PostgreSQL when DATABASE_URL is set (e.g. Supabase/Neon Free on Render);
// falls back to in-memory storage when DATABASE_URL is unset (local testing).
const crypto = require('crypto');

const hasDb = !!(process.env.DATABASE_URL && process.env.DATABASE_URL.trim());
let pool = null;

function hashSecret(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const dk = crypto.scryptSync(String(plain), salt, 32).toString('hex');
  return salt + ':' + dk;
}

function verifySecret(plain, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hex] = stored.split(':');
  try {
    const dk = crypto.scryptSync(String(plain), salt, 32);
    const ref = Buffer.from(hex, 'hex');
    return dk.length === ref.length && crypto.timingSafeEqual(dk, ref);
  } catch {
    return false;
  }
}

function makeRecoveryCode() {
  const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
  return 'STB-' + raw.slice(0, 4) + '-' + raw.slice(4, 8) + '-' + raw.slice(8, 12);
}

function makeSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

// In-memory fallback store
const mem = {
  nextUid: 1,
  users: new Map(),       // id -> { id, uname, uname_lower, pass_hash, recovery_hash, created_at }
  byName: new Map(),      // uname_lower -> id
  sessions: new Map(),    // token -> { user_id, created_at }
  friends: new Map(),     // "a:b" (a < b) -> { a_id, b_id, requester_id, status, created_at }
  lifetime: { unique_visitors: 0, total_chats: 0, total_messages: 0, total_movie_rooms: 0, total_voice_notes: 0, total_adda_msgs: 0 },
  visitorsAll: new Set(),
  visitorsDaily: new Map() // day -> Set(ipHash)
};
const pairKey = (x, y) => (x < y ? x + ':' + y : y + ':' + x);

async function init() {
  if (!hasDb) {
    console.log('DB: in-memory fallback (set DATABASE_URL for persistent PostgreSQL)');
    return;
  }
  const { Pool } = require('pg');
  const isLocal = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stb_users (
      id SERIAL PRIMARY KEY,
      uname TEXT NOT NULL,
      uname_lower TEXT UNIQUE NOT NULL,
      pass_hash TEXT NOT NULL,
      recovery_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stb_sessions (
      token TEXT PRIMARY KEY,
      user_id INT NOT NULL REFERENCES stb_users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stb_friends (
      a_id INT NOT NULL REFERENCES stb_users(id) ON DELETE CASCADE,
      b_id INT NOT NULL REFERENCES stb_users(id) ON DELETE CASCADE,
      requester_id INT NOT NULL,
      status TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (a_id, b_id)
    );
    ALTER TABLE stb_users ADD COLUMN IF NOT EXISTS last_seen_at BIGINT;
    CREATE TABLE IF NOT EXISTS stb_lifetime_stats (
      id INT PRIMARY KEY DEFAULT 1,
      unique_visitors BIGINT DEFAULT 0,
      total_chats BIGINT DEFAULT 0,
      total_messages BIGINT DEFAULT 0,
      total_movie_rooms BIGINT DEFAULT 0,
      total_voice_notes BIGINT DEFAULT 0,
      total_adda_msgs BIGINT DEFAULT 0
    );
    INSERT INTO stb_lifetime_stats (id) VALUES (1) ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS stb_visitors_alltime (
      ip_hash TEXT PRIMARY KEY,
      first_seen BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stb_daily_visitors (
      day TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      PRIMARY KEY (day, ip_hash)
    );
  `);
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS stb_users_lower_idx ON stb_users (LOWER(uname))').catch(() => {});
  console.log('DB: PostgreSQL connected & ready');
}

async function createUser(uname, password) {
  const clean = String(uname || '').trim();
  const lower = clean.toLowerCase();
  const now = Date.now();
  const passHash = hashSecret(password);
  const recoveryCode = makeRecoveryCode();
  const recHash = hashSecret(recoveryCode);
  const token = makeSessionToken();

  if (!hasDb) {
    if (mem.byName.has(lower)) return { error: 'taken' };
    const id = mem.nextUid++;
    const u = { id, uname: clean, uname_lower: lower, pass_hash: passHash, recovery_hash: recHash, created_at: now };
    mem.users.set(id, u);
    mem.byName.set(lower, id);
    mem.sessions.set(token, { user_id: id, created_at: now });
    return { user: { id, uname: clean }, token, recoveryCode };
  }

  try {
    const r = await pool.query(
      'INSERT INTO stb_users (uname, uname_lower, pass_hash, recovery_hash, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id, uname',
      [clean, lower, passHash, recHash, now]
    );
    const user = r.rows[0];
    await pool.query('INSERT INTO stb_sessions (token, user_id, created_at) VALUES ($1, $2, $3)', [token, user.id, now]);
    return { user, token, recoveryCode };
  } catch (e) {
    if (e && e.code === '23505') return { error: 'taken' };
    throw e;
  }
}

async function loginUser(uname, password) {
  const lower = String(uname || '').trim().toLowerCase();
  const now = Date.now();
  if (!hasDb) {
    const id = mem.byName.get(lower);
    if (!id) return null;
    const u = mem.users.get(id);
    if (!u || !verifySecret(password, u.pass_hash)) return null;
    const token = makeSessionToken();
    mem.sessions.set(token, { user_id: id, created_at: now });
    return { user: { id: u.id, uname: u.uname }, token };
  }
  const r = await pool.query('SELECT id, uname, pass_hash FROM stb_users WHERE uname_lower = $1', [lower]);
  if (!r.rows.length) return null;
  const u = r.rows[0];
  if (!verifySecret(password, u.pass_hash)) return null;
  const token = makeSessionToken();
  await pool.query('INSERT INTO stb_sessions (token, user_id, created_at) VALUES ($1, $2, $3)', [token, u.id, now]);
  return { user: { id: u.id, uname: u.uname }, token };
}

async function resetPassword(uname, recoveryCode, newPassword) {
  const lower = String(uname || '').trim().toLowerCase();
  const code = String(recoveryCode || '').trim().toUpperCase();
  const passHash = hashSecret(newPassword);
  const token = makeSessionToken();
  const now = Date.now();

  if (!hasDb) {
    const id = mem.byName.get(lower);
    if (!id) return null;
    const u = mem.users.get(id);
    if (!u || !verifySecret(code, u.recovery_hash)) return null;
    u.pass_hash = passHash;
    for (const [t, s] of mem.sessions) if (s.user_id === id) mem.sessions.delete(t);
    mem.sessions.set(token, { user_id: id, created_at: now });
    return { user: { id: u.id, uname: u.uname }, token };
  }
  const r = await pool.query('SELECT id, uname, recovery_hash FROM stb_users WHERE uname_lower = $1', [lower]);
  if (!r.rows.length) return null;
  const u = r.rows[0];
  if (!verifySecret(code, u.recovery_hash)) return null;
  await pool.query('UPDATE stb_users SET pass_hash = $1 WHERE id = $2', [passHash, u.id]);
  await pool.query('DELETE FROM stb_sessions WHERE user_id = $1', [u.id]);
  await pool.query('INSERT INTO stb_sessions (token, user_id, created_at) VALUES ($1, $2, $3)', [token, u.id, now]);
  return { user: { id: u.id, uname: u.uname }, token };
}

async function getUserByToken(token) {
  if (!token || typeof token !== 'string') return null;
  if (!hasDb) {
    const s = mem.sessions.get(token);
    if (!s) return null;
    const u = mem.users.get(s.user_id);
    return u ? { id: u.id, uname: u.uname } : null;
  }
  const r = await pool.query(
    'SELECT u.id, u.uname FROM stb_sessions s JOIN stb_users u ON u.id = s.user_id WHERE s.token = $1',
    [token]
  );
  return r.rows[0] || null;
}

async function logoutToken(token) {
  if (!token) return;
  if (!hasDb) { mem.sessions.delete(token); return; }
  await pool.query('DELETE FROM stb_sessions WHERE token = $1', [token]);
}

async function areFriends(u1, u2) {
  if (!u1 || !u2 || u1 === u2) return false;
  const a = Math.min(u1, u2), b = Math.max(u1, u2);
  if (!hasDb) {
    const cur = mem.friends.get(pairKey(a, b));
    return !!(cur && cur.status === 'accepted');
  }
  const r = await pool.query('SELECT status FROM stb_friends WHERE a_id = $1 AND b_id = $2', [a, b]);
  return !!(r.rows.length && r.rows[0].status === 'accepted');
}

async function findUserByName(uname) {
  const lower = String(uname || '').trim().toLowerCase();
  if (!lower) return null;
  if (!hasDb) {
    const id = mem.byName.get(lower);
    const u = id ? mem.users.get(id) : null;
    return u ? { id: u.id, uname: u.uname } : null;
  }
  const r = await pool.query('SELECT id, uname FROM stb_users WHERE LOWER(TRIM(uname)) = $1 LIMIT 1', [lower]);
  return r.rows[0] || null;
}

async function updateLastSeen(userId, ts) {
  if (!userId) return;
  if (!hasDb) { const u = mem.users.get(userId); if (u) u.last_seen_at = ts; return; }
  await pool.query('UPDATE stb_users SET last_seen_at = $1 WHERE id = $2', [ts, userId]);
}

async function sendFriendRequest(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return { ok: false, code: 'self' };
  const a = Math.min(fromId, toId), b = Math.max(fromId, toId), now = Date.now();
  if (!hasDb) {
    const k = pairKey(a, b);
    const cur = mem.friends.get(k);
    if (cur) {
      if (cur.status === 'blocked') return { ok: false, code: 'blocked' };
      if (cur.status === 'accepted') return { ok: false, code: 'already_friends' };
      if (cur.status === 'pending') {
        if (cur.requester_id === fromId) return { ok: false, code: 'already_sent' };
        cur.status = 'accepted';
        return { ok: true, status: 'accepted', autoAccepted: true };
      }
      mem.friends.delete(k);
    }
    let fCount = 0, rCount = 0, rPend = 0;
    for (const f of mem.friends.values()) {
      if (f.status === 'accepted') {
        if (f.a_id === fromId || f.b_id === fromId) fCount++;
        if (f.a_id === toId || f.b_id === toId) rCount++;
      } else if (f.status === 'pending' && (f.a_id === toId || f.b_id === toId) && f.requester_id !== toId) {
        rPend++;
      }
    }
    if (fCount >= 200) return { ok: false, code: 'friend_limit' };
    if (rCount >= 200 || rPend >= 50) return { ok: false, code: 'receiver_limit' };
    mem.friends.set(k, { a_id: a, b_id: b, requester_id: fromId, status: 'pending', created_at: now });
    return { ok: true, status: 'sent', autoAccepted: false };
  }
  const r = await pool.query(
    'SELECT a_id, b_id, requester_id, status FROM stb_friends WHERE (a_id = $1 AND b_id = $2) OR (a_id = $2 AND b_id = $1)',
    [a, b]
  );
  if (r.rows.length) {
    const cur = r.rows[0];
    if (cur.status === 'blocked') return { ok: false, code: 'blocked' };
    if (cur.status === 'accepted') return { ok: false, code: 'already_friends' };
    if (cur.status === 'pending') {
      if (cur.requester_id === fromId) return { ok: false, code: 'already_sent' };
      await pool.query("UPDATE stb_friends SET status = 'accepted' WHERE a_id = $1 AND b_id = $2", [cur.a_id, cur.b_id]);
      return { ok: true, status: 'accepted', autoAccepted: true };
    }
    await pool.query('DELETE FROM stb_friends WHERE (a_id = $1 AND b_id = $2) OR (a_id = $2 AND b_id = $1)', [a, b]);
  }
  const cnt = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'accepted' AND (a_id = $1 OR b_id = $1))::int AS f_cnt,
       COUNT(*) FILTER (WHERE status = 'accepted' AND (a_id = $2 OR b_id = $2))::int AS r_cnt,
       COUNT(*) FILTER (WHERE status = 'pending' AND (a_id = $2 OR b_id = $2) AND requester_id != $2)::int AS r_pend
     FROM stb_friends WHERE a_id = $1 OR b_id = $1 OR a_id = $2 OR b_id = $2`,
    [fromId, toId]
  );
  const c = cnt.rows[0] || {};
  if ((c.f_cnt || 0) >= 200) return { ok: false, code: 'friend_limit' };
  if ((c.r_cnt || 0) >= 200 || (c.r_pend || 0) >= 50) return { ok: false, code: 'receiver_limit' };
  await pool.query(
    'INSERT INTO stb_friends (a_id, b_id, requester_id, status, created_at) VALUES ($1, $2, $3, $4, $5)',
    [a, b, fromId, 'pending', now]
  );
  return { ok: true, status: 'sent', autoAccepted: false };
}

async function acceptFriendRequest(userId, fromId) {
  const a = Math.min(userId, fromId), b = Math.max(userId, fromId);
  if (!hasDb) {
    const cur = mem.friends.get(pairKey(a, b));
    if (!cur || cur.status !== 'pending' || cur.requester_id !== fromId) return false;
    cur.status = 'accepted';
    return true;
  }
  const r = await pool.query(
    "UPDATE stb_friends SET status = 'accepted' WHERE a_id = $1 AND b_id = $2 AND requester_id = $3 AND status = 'pending'",
    [a, b, fromId]
  );
  return r.rowCount > 0;
}

async function declineOrRemoveFriend(userId, otherId, block = false) {
  const a = Math.min(userId, otherId), b = Math.max(userId, otherId);
  if (!hasDb) {
    const k = pairKey(a, b);
    if (block) { mem.friends.set(k, { a_id: a, b_id: b, requester_id: userId, status: 'blocked', created_at: Date.now() }); }
    else { mem.friends.delete(k); }
    return;
  }
  if (block) {
    await pool.query(
      `INSERT INTO stb_friends (a_id, b_id, requester_id, status, created_at) VALUES ($1, $2, $3, 'blocked', $4)
       ON CONFLICT (a_id, b_id) DO UPDATE SET status = 'blocked', requester_id = $3`,
      [a, b, userId, Date.now()]
    );
  } else {
    await pool.query('DELETE FROM stb_friends WHERE (a_id = $1 AND b_id = $2) OR (a_id = $2 AND b_id = $1)', [a, b]);
  }
}

async function listFriends(userId) {
  const friends = [], incoming = [], outgoing = [];
  if (!hasDb) {
    for (const f of mem.friends.values()) {
      if (f.a_id !== userId && f.b_id !== userId) continue;
      if (f.status === 'blocked') continue;
      const otherId = f.a_id === userId ? f.b_id : f.a_id;
      const u = mem.users.get(otherId);
      if (!u) continue;
      if (f.status === 'accepted') friends.push({ id: u.id, uname: u.uname, last_seen_at: u.last_seen_at || null });
      else if (f.status === 'pending') {
        if (f.requester_id === userId) outgoing.push({ id: u.id, uname: u.uname });
        else incoming.push({ id: u.id, uname: u.uname });
      }
    }
    return { friends, incoming, outgoing };
  }
  const r = await pool.query(
    `SELECT f.a_id, f.b_id, f.requester_id, f.status, u.id AS other_id, u.uname, u.last_seen_at
     FROM stb_friends f
     JOIN stb_users u ON u.id = (CASE WHEN f.a_id = $1 THEN f.b_id ELSE f.a_id END)
     WHERE (f.a_id = $1 OR f.b_id = $1) AND f.status != 'blocked'`,
    [userId]
  );
  for (const row of r.rows) {
    const item = { id: row.other_id, uname: row.uname, last_seen_at: row.last_seen_at ? Number(row.last_seen_at) : null };
    if (row.status === 'accepted') friends.push(item);
    else if (row.requester_id === userId) outgoing.push(item);
    else incoming.push(item);
  }
  return { friends, incoming, outgoing };
}

async function adminResetAccount(uname, customTempPass) {
  const lower = String(uname || '').trim().toLowerCase();
  if (!lower) return null;
  const tempPassword = (customTempPass && String(customTempPass).trim().length >= 4)
    ? String(customTempPass).trim().slice(0, 64)
    : crypto.randomBytes(5).toString('hex');
  const recoveryCode = makeRecoveryCode();
  const passHash = hashSecret(tempPassword);
  const recHash = hashSecret(recoveryCode);

  if (!hasDb) {
    const id = mem.byName.get(lower);
    if (!id) return null;
    const u = mem.users.get(id);
    if (!u) return null;
    u.pass_hash = passHash;
    u.recovery_hash = recHash;
    for (const [t, s] of mem.sessions) if (s.user_id === id) mem.sessions.delete(t);
    return { user: { id: u.id, uname: u.uname }, tempPassword, recoveryCode };
  }
  const r = await pool.query('SELECT id, uname FROM stb_users WHERE uname_lower = $1', [lower]);
  if (!r.rows.length) return null;
  const u = r.rows[0];
  await pool.query('UPDATE stb_users SET pass_hash = $1, recovery_hash = $2 WHERE id = $3', [passHash, recHash, u.id]);
  await pool.query('DELETE FROM stb_sessions WHERE user_id = $1', [u.id]);
  return { user: { id: u.id, uname: u.uname }, tempPassword, recoveryCode };
}

async function deleteAccount(userId, password) {
  if (!userId || !password) return { ok: false, error: 'Incorrect password' };
  if (!hasDb) {
    const u = mem.users.get(userId);
    if (!u || !verifySecret(password, u.pass_hash)) return { ok: false, error: 'Incorrect password' };
    const friendIds = [];
    for (const [k, f] of mem.friends) {
      if (f.a_id === userId || f.b_id === userId) {
        friendIds.push(f.a_id === userId ? f.b_id : f.a_id);
        mem.friends.delete(k);
      }
    }
    for (const [t, s] of mem.sessions) if (s.user_id === userId) mem.sessions.delete(t);
    mem.byName.delete(u.uname_lower);
    mem.users.delete(userId);
    return { ok: true, friendIds };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ur = await client.query('SELECT id, pass_hash FROM stb_users WHERE id = $1', [userId]);
    if (!ur.rows.length || !verifySecret(password, ur.rows[0].pass_hash)) {
      await client.query('ROLLBACK');
      return { ok: false, error: 'Incorrect password' };
    }
    const fr = await client.query('SELECT a_id, b_id FROM stb_friends WHERE a_id = $1 OR b_id = $1', [userId]);
    const friendIds = fr.rows.map(r => (r.a_id === userId ? r.b_id : r.a_id));
    await client.query('DELETE FROM stb_friends WHERE a_id = $1 OR b_id = $1', [userId]);
    await client.query('DELETE FROM stb_sessions WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM stb_users WHERE id = $1', [userId]);
    await client.query('COMMIT');
    return { ok: true, friendIds };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function adminDeleteAccount({ userId, uname }) {
  if (!hasDb) {
    let id = userId ? +userId : 0;
    if (!id && uname) id = mem.byName.get(String(uname).trim().toLowerCase()) || 0;
    const u = id ? mem.users.get(id) : null;
    if (!u) return { ok: false, error: 'User not found' };
    const friendIds = [];
    for (const [k, f] of mem.friends) {
      if (f.a_id === u.id || f.b_id === u.id) {
        friendIds.push(f.a_id === u.id ? f.b_id : f.a_id);
        mem.friends.delete(k);
      }
    }
    for (const [t, s] of mem.sessions) if (s.user_id === u.id) mem.sessions.delete(t);
    mem.byName.delete(u.uname_lower);
    mem.users.delete(u.id);
    return { ok: true, userId: u.id, uname: u.uname, friendIds };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ur = userId
      ? await client.query('SELECT id, uname FROM stb_users WHERE id = $1', [+userId])
      : await client.query('SELECT id, uname FROM stb_users WHERE LOWER(TRIM(uname)) = $1', [String(uname || '').trim().toLowerCase()]);
    if (!ur.rows.length) { await client.query('ROLLBACK'); return { ok: false, error: 'User not found' }; }
    const u = ur.rows[0];
    const fr = await client.query('SELECT a_id, b_id FROM stb_friends WHERE a_id = $1 OR b_id = $1', [u.id]);
    const friendIds = fr.rows.map(r => (r.a_id === u.id ? r.b_id : r.a_id));
    await client.query('DELETE FROM stb_friends WHERE a_id = $1 OR b_id = $1', [u.id]);
    await client.query('DELETE FROM stb_sessions WHERE user_id = $1', [u.id]);
    await client.query('DELETE FROM stb_users WHERE id = $1', [u.id]);
    await client.query('COMMIT');
    return { ok: true, userId: u.id, uname: u.uname, friendIds };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function listAccounts(q = '', page = 1, limit = 50, todayStartMs = 0) {
  const lim = Math.max(1, Math.min(100, +limit || 50));
  const pg = Math.max(1, +page || 1);
  const query = String(q || '').trim().toLowerCase();
  if (!hasDb) {
    const all = [];
    let todayNewAccounts = 0;
    for (const u of mem.users.values()) {
      if (u.created_at >= todayStartMs) todayNewAccounts++;
      if (query && !u.uname_lower.includes(query)) continue;
      let friend_count = 0;
      for (const f of mem.friends.values()) if (f.status === 'accepted' && (f.a_id === u.id || f.b_id === u.id)) friend_count++;
      all.push({ id: u.id, uname: u.uname, created_at: u.created_at, last_seen_at: u.last_seen_at || null, friend_count });
    }
    all.sort((a, b) => b.created_at - a.created_at);
    const totalFiltered = all.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / lim));
    const safePage = Math.min(pg, totalPages);
    const rows = all.slice((safePage - 1) * lim, safePage * lim);
    return { totalAccounts: mem.users.size, todayNewAccounts, page: safePage, totalPages, rows };
  }
  const sumR = await pool.query(
    'SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE created_at >= $1)::int AS today FROM stb_users',
    [todayStartMs]
  );
  const totalAccounts = sumR.rows[0].total || 0;
  const todayNewAccounts = sumR.rows[0].today || 0;
  const like = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
  const cntR = query
    ? await pool.query('SELECT COUNT(*)::int AS c FROM stb_users WHERE LOWER(uname) LIKE $1', [like])
    : { rows: [{ c: totalAccounts }] };
  const totalFiltered = cntR.rows[0].c || 0;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / lim));
  const safePage = Math.min(pg, totalPages);
  const off = (safePage - 1) * lim;
  const rowsR = await pool.query(
    `SELECT u.id, u.uname, u.created_at, u.last_seen_at,
            (SELECT COUNT(*)::int FROM stb_friends f WHERE f.status = 'accepted' AND (f.a_id = u.id OR f.b_id = u.id)) AS friend_count
     FROM stb_users u
     WHERE ($1 = '' OR LOWER(u.uname) LIKE $2)
     ORDER BY u.created_at DESC
     LIMIT $3 OFFSET $4`,
    [query, like, lim, off]
  );
  return {
    totalAccounts, todayNewAccounts, page: safePage, totalPages,
    rows: rowsR.rows.map(r => ({
      id: r.id, uname: r.uname,
      created_at: Number(r.created_at),
      last_seen_at: r.last_seen_at ? Number(r.last_seen_at) : null,
      friend_count: r.friend_count || 0
    }))
  };
}

async function recordVisitor(day, ipHash, now) {
  if (!hasDb) {
    let dset = mem.visitorsDaily.get(day);
    if (!dset) { dset = new Set(); mem.visitorsDaily.set(day, dset); }
    dset.add(ipHash);
    if (!mem.visitorsAll.has(ipHash)) { mem.visitorsAll.add(ipHash); mem.lifetime.unique_visitors++; }
    return;
  }
  await pool.query('INSERT INTO stb_daily_visitors (day, ip_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING', [day, ipHash]);
  const r = await pool.query('INSERT INTO stb_visitors_alltime (ip_hash, first_seen) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ipHash, now]);
  if (r.rowCount > 0) {
    await pool.query('UPDATE stb_lifetime_stats SET unique_visitors = unique_visitors + 1 WHERE id = 1');
  }
}

async function flushLifetimeDeltas(d) {
  if (!d) return;
  const c = d.chats || 0, m = d.msgs || 0, mv = d.movies || 0, v = d.voices || 0, a = d.addaMsgs || 0;
  if (!c && !m && !mv && !v && !a) return;
  if (!hasDb) {
    mem.lifetime.total_chats += c;
    mem.lifetime.total_messages += m;
    mem.lifetime.total_movie_rooms += mv;
    mem.lifetime.total_voice_notes += v;
    mem.lifetime.total_adda_msgs += a;
    return;
  }
  await pool.query(
    `UPDATE stb_lifetime_stats
     SET total_chats = total_chats + $1,
         total_messages = total_messages + $2,
         total_movie_rooms = total_movie_rooms + $3,
         total_voice_notes = total_voice_notes + $4,
         total_adda_msgs = total_adda_msgs + $5
     WHERE id = 1`,
    [c, m, mv, v, a]
  );
}

async function pruneDailyVisitors(cutoffDay) {
  if (!hasDb) {
    for (const k of mem.visitorsDaily.keys()) if (k < cutoffDay) mem.visitorsDaily.delete(k);
    return;
  }
  await pool.query('DELETE FROM stb_daily_visitors WHERE day < $1', [cutoffDay]);
}

async function getLifetimeStats(todayDay) {
  if (!hasDb) {
    const todaySet = mem.visitorsDaily.get(todayDay);
    return Object.assign({}, mem.lifetime, {
      today_visitors: todaySet ? todaySet.size : 0,
      total_accounts: mem.users.size
    });
  }
  const [ls, dv, ua] = await Promise.all([
    pool.query('SELECT unique_visitors, total_chats, total_messages, total_movie_rooms, total_voice_notes, total_adda_msgs FROM stb_lifetime_stats WHERE id = 1'),
    pool.query('SELECT COUNT(*)::int AS c FROM stb_daily_visitors WHERE day = $1', [todayDay]),
    pool.query('SELECT COUNT(*)::int AS c FROM stb_users')
  ]);
  const row = ls.rows[0] || {};
  return {
    unique_visitors: Number(row.unique_visitors || 0),
    today_visitors: dv.rows[0] ? dv.rows[0].c : 0,
    total_chats: Number(row.total_chats || 0),
    total_messages: Number(row.total_messages || 0),
    total_movie_rooms: Number(row.total_movie_rooms || 0),
    total_voice_notes: Number(row.total_voice_notes || 0),
    total_adda_msgs: Number(row.total_adda_msgs || 0),
    total_accounts: ua.rows[0] ? ua.rows[0].c : 0
  };
}

module.exports = {
  init, createUser, loginUser, resetPassword, adminResetAccount, adminDeleteAccount, deleteAccount, getUserByToken, logoutToken,
  findUserByName, updateLastSeen, sendFriendRequest, acceptFriendRequest, declineOrRemoveFriend, listFriends, areFriends,
  listAccounts, recordVisitor, flushLifetimeDeltas, pruneDailyVisitors, getLifetimeStats,
  isPersistent: () => hasDb
};
