import crypto from 'node:crypto';
import { db, now } from './db.js';
import { config } from './config.js';
import { verifyToken, GUEST_COOKIE } from './guest.js';

const COOKIE = 'mx_session';
const SCRYPT = { N: 16384, r: 8, p: 1 };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const got = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(expected, got);
}

// Hash falso para gastar o mesmo tempo quando o usuário não existe (evita enumeração por timing).
const DUMMY = hashPassword(crypto.randomBytes(8).toString('hex'));

export function login(username, password) {
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || ''));
  const ok = verifyPassword(String(password || ''), user ? user.pass : DUMMY);
  if (!user || !ok) return null;
  const token = crypto.randomBytes(32).toString('hex');
  const expires = now() + config.sessionDays * 86400e3;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), user.id, expires);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  return { token, expires, user };
}

export function setSessionCookie(res, token, expires) {
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires: new Date(expires), path: '/',
  });
}

export function logout(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  res.clearCookie(COOKIE, { path: '/' });
}

// scope: 'read' (busca/download) ou 'write' (também envia, edita e apaga features).
export function createApiKey(name, scope = 'read') {
  const key = 'mx_' + crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO api_keys (name, key_hash, prefix, created_at, scope) VALUES (?, ?, ?, ?, ?)')
    .run(String(name || 'key').slice(0, 60), sha(key), key.slice(0, 8), now(), scope === 'write' ? 'write' : 'read');
  return key;
}

// Resolve quem está chamando: sessão (cookie) ou API key (Authorization: Bearer mx_...).
export function identify(req, _res, next) {
  req.user = null;
  req.apiKey = null;
  const token = req.cookies?.[COOKIE];
  if (token) {
    const row = db.prepare(`SELECT u.id, u.username, u.role, s.expires_at FROM sessions s
      JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(sha(token));
    if (row && row.expires_at > now()) req.user = { id: row.id, username: row.username, role: row.role };
  }
  const auth = req.headers.authorization || '';
  if (!req.user && auth.startsWith('Bearer ')) {
    const k = db.prepare('SELECT id, name, scope FROM api_keys WHERE key_hash = ?').get(sha(auth.slice(7).trim()));
    if (k) {
      req.apiKey = k;
      db.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').run(now(), k.id);
    }
  }
  // Convidado: token da senha semanal (cookie no site, header x-mx-guest no CLI/IA).
  req.guest = !req.user && !req.apiKey && verifyToken(req.cookies?.[GUEST_COOKIE] || req.headers['x-mx-guest']);
  next();
}

// Leitura: admin, API key ou convidado com a senha da semana (GUEST_OPEN=1 abre para todos).
export function requireRead(req, res, next) {
  if (req.user || req.apiKey || req.guest || config.guestOpen) return next();
  res.status(401).type('text/plain').send('401 unauthorized. Entre com a senha de convidado da semana (POST /api/guest {"password"} e envie o token no header x-mx-guest) ou use Authorization: Bearer <api key>.\n');
}

// Só sessão de admin (ex.: gerenciar API keys).
export function requireAdmin(req, res, next) {
  if (req.user?.role === 'admin') return next();
  res.status(req.user ? 403 : 401).json({ error: req.user ? 'admin only' : 'login required' });
}

// Admin logado ou API key com escopo de escrita (CLI: push/edit/delete).
export function requireWrite(req, res, next) {
  if (req.user?.role === 'admin' || req.apiKey?.scope === 'write') return next();
  res.status(req.user || req.apiKey ? 403 : 401).json({ error: req.apiKey ? 'esta API key é só leitura; gere uma com escrita no site' : 'login required' });
}

export const actorName = (req) => req.user?.username || (req.apiKey ? `key:${req.apiKey.name}` : 'system');

// Mutações do site exigem um header customizado: outro site não consegue enviá-lo sem preflight CORS.
export function csrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.user) return next();
  if (req.headers['x-mx'] === '1') return next();
  res.status(403).json({ error: 'missing x-mx header' });
}

// Limite de tentativas de login por IP: 10 falhas em 15 min.
const attempts = new Map();
export function loginLimiter(req, res, next) {
  const ip = req.ip;
  const a = attempts.get(ip);
  if (a && a.until > now() && a.count >= 10) {
    return res.status(429).json({ error: 'Muitas tentativas. Espere alguns minutos.' });
  }
  res.on('finish', () => {
    if (res.statusCode === 200) return attempts.delete(ip);
    const cur = attempts.get(ip);
    if (!cur || cur.until < now()) attempts.set(ip, { count: 1, until: now() + 15 * 60e3 });
    else cur.count++;
  });
  next();
}
