'use strict';
const {createRawToken,hashToken} = require('./auth_tokens');
const IDLE_MS = 60 * 60 * 1000;
const MAX_MS = 12 * 60 * 60 * 1000;
const WARNING_MS = 5 * 60 * 1000;
const cookieOptions = () => ({httpOnly:true, secure:process.env.NODE_ENV==='production', sameSite:'Strict', path:'/'});
const validToken = token => typeof token==='string' && /^[a-f0-9]{64}$/.test(token);
const now = () => Date.now();

function deadlines(row, time) {
  const created=Number(row.created_ms), last=Number(row.last_activity_ms);
  if (!Number.isSafeInteger(created) || !Number.isSafeInteger(last) || created<=0 || last<created || created>time || last>time) return null;
  const idleExpiresAt=last+IDLE_MS, absoluteExpiresAt=created+MAX_MS;
  if(time>=idleExpiresAt || time>=absoluteExpiresAt) return null;
  return {serverNow:time,idleExpiresAt,absoluteExpiresAt,warningMs:WARNING_MS};
}

async function createSession(pool,userId,authVersion,time=now()) {
  // Remove only expired login sessions belonging to this user; never billing or company data.
  await pool.query('DELETE FROM luqtech_auth_sessions WHERE user_id=? AND (created_ms<=? OR last_activity_ms<=?)',[userId,time-MAX_MS,time-IDLE_MS]);
  const token=createRawToken();
  await pool.query('INSERT INTO luqtech_auth_sessions (token_hash,user_id,auth_version,created_ms,last_activity_ms) VALUES (?,?,?,?,?)',
    [hashToken(token),userId,authVersion,time,time]);
  return token;
}

async function readSession(pool,token,userId,authVersion,clock=now) {
  if(!validToken(token) || !userId || authVersion==null) return null;
  const hash=hashToken(token);
  const [rows]=await pool.query(`SELECT s.created_ms,s.last_activity_ms,u.email_verified,u.auth_version,u.company_id,u.is_admin,u.status
    FROM luqtech_auth_sessions s INNER JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.user_id=? AND s.auth_version=? AND u.auth_version=s.auth_version LIMIT 1`,[hash,userId,authVersion]);
  const row=rows[0];
  if(!row || row.status!=='active' || Number(row.email_verified)!==1 || Number(row.auth_version)!==Number(authVersion))return null;
  const times=deadlines(row,clock());
  if(!times)return null;
  return {row,hash,times:{...times,sessionMarker:hash.slice(0,24)}};
}

async function touchSession(pool,session,userId,authVersion,time=now()) {
  // Atomic expiry check prevents stale tabs/concurrent requests from reviving sessions.
  await pool.query(`UPDATE luqtech_auth_sessions s INNER JOIN users u ON u.id=s.user_id
    SET s.last_activity_ms=GREATEST(s.last_activity_ms,?)
    WHERE s.token_hash=? AND s.user_id=? AND s.auth_version=? AND u.auth_version=s.auth_version
    AND u.status='active' AND u.email_verified=1 AND s.created_ms>? AND s.last_activity_ms>?`,
    [time,session.hash,userId,authVersion,time-MAX_MS,time-IDLE_MS]);
}

async function revokeSession(pool,session) {
  if(session?.hash) await pool.query('DELETE FROM luqtech_auth_sessions WHERE token_hash=?',[session.hash]);
}

module.exports={IDLE_MS,MAX_MS,WARNING_MS,cookieOptions,deadlines,createSession,readSession,touchSession,revokeSession};
