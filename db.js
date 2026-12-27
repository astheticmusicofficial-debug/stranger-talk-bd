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
  friends: new Map()      // "a:b" (a < b) -> { a_id, b_id, requester_id, status, created_at }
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
  `);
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

async function sendFriendRequest(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return 'invalid';
  const a = Math.min(fromId, toId), b = Math.max(fromId, toId), now = Date.now();
  if (!hasDb) {
    const k = pairKey(a, b);
    const cur = mem.friends.get(k);
    if (cur) {
      if (cur.status === 'blocked') return 'blocked';
      if (cur.status === 'accepted') return 'already';
      if (cur.status === 'pending') {
        if (cur.requester_id === fromId) return 'already';
        cur.status = 'accepted';
        return 'accepted';
      }
    }
    mem.friends.set(k, { a_id: a, b_id: b, requester_id: fromId, status: 'pending', created_at: now });
    return 'sent';
  }
  const r = await pool.query('SELECT requester_id, status FROM stb_friends WHERE a_id = $1 AND b_id = $2', [a, b]);
  if (r.rows.length) {
    const cur = r.rows[0];
    if (cur.status === 'blocked') return 'blocked';
    if (cur.status === 'accepted') return 'already';
    if (cur.status === 'pending') {
      if (cur.requester_id === fromId) return 'already';
      await pool.query("UPDATE stb_friends SET status = 'accepted' WHERE a_id = $1 AND b_id = $2", [a, b]);
      return 'accepted';
    }
  }
  await pool.query(
    'INSERT INTO stb_friends (a_id, b_id, requester_id, status, created_at) VALUES ($1, $2, $3, $4, $5)',
    [a, b, fromId, 'pending', now]
  );
  return 'sent';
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
    await pool.query('DELETE FROM stb_friends WHERE a_id = $1 AND b_id = $2', [a, b]);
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
      if (f.status === 'accepted') friends.push({ id: u.id, uname: u.uname });
      else if (f.status === 'pending') {
        if (f.requester_id === userId) outgoing.push({ id: u.id, uname: u.uname });
        else incoming.push({ id: u.id, uname: u.uname });
      }
    }
    return { friends, incoming, outgoing };
  }
  const r = await pool.query(
    `SELECT f.a_id, f.b_id, f.requester_id, f.status, u.id AS other_id, u.uname
     FROM stb_friends f
     JOIN stb_users u ON u.id = (CASE WHEN f.a_id = $1 THEN f.b_id ELSE f.a_id END)
     WHERE (f.a_id = $1 OR f.b_id = $1) AND f.status != 'blocked'`,
    [userId]
  );
  for (const row of r.rows) {
    const item = { id: row.other_id, uname: row.uname };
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

module.exports = {
  init, createUser, loginUser, resetPassword, adminResetAccount, getUserByToken, logoutToken,
  sendFriendRequest, acceptFriendRequest, declineOrRemoveFriend, listFriends,
  isPersistent: () => hasDb
};
