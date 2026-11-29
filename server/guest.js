// Acesso de convidado por senha semanal.
// senha = base32(HMAC-SHA256(GUEST_SECRET, "<ano ISO>-W<semana ISO>")) truncada em 8 caracteres (XXXX-XXXX).
// Sem o segredo não dá para calcular a senha a partir da data. A senha certa gera um token assinado (7 dias).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const GRACE_HOURS = 12; // a senha da semana anterior vale nas primeiras horas da semana nova
const TOKEN_DAYS = 7;
export const GUEST_COOKIE = 'mx_guest';

// Segredo: env GUEST_SECRET, senão um arquivo gerado uma vez em DATA_DIR (nunca vai para o git).
function loadSecret() {
  if (process.env.GUEST_SECRET) return process.env.GUEST_SECRET;
  const file = path.join(config.dataDir, '.guest-secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch {}
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

// Semana ISO-8601 (segunda-feira, UTC).
export function isoWeek(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / 86400e3 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem I, O, 0, 1 (fáceis de confundir)
export function passwordFor(week) {
  const mac = crypto.createHmac('sha256', SECRET).update(`guest-password:${week}`).digest();
  let out = '';
  for (let i = 0; i < 8; i++) out += B32[mac[i] % 32];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

function weekStart(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() || 7) - 1));
  return d;
}

export function currentPassword(now = new Date()) {
  const start = weekStart(now);
  const next = new Date(start.getTime() + 7 * 86400e3);
  return { week: isoWeek(now), password: passwordFor(isoWeek(now)), validUntil: next.toISOString() };
}

const normalize = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function checkPassword(input, now = new Date()) {
  const got = normalize(input);
  if (got.length !== 8) return false;
  if (safeEq(got, normalize(passwordFor(isoWeek(now))))) return true;
  const sinceStart = now - weekStart(now);
  if (sinceStart < GRACE_HOURS * 3600e3) {
    const prev = new Date(now.getTime() - 7 * 86400e3);
    if (safeEq(got, normalize(passwordFor(isoWeek(prev))))) return true;
  }
  return false;
}

// Token de convidado: "<expira em ms>.<assinatura>". Vai em cookie (site) ou header x-mx-guest (CLI/IA).
export function issueToken(now = Date.now()) {
  const exp = now + TOKEN_DAYS * 86400e3;
  const sig = crypto.createHmac('sha256', SECRET).update(`guest-token:${exp}`).digest('base64url').slice(0, 32);
  return { token: `${exp}.${sig}`, expires: exp };
}

export function verifyToken(token) {
  const [expStr, sig] = String(token || '').split('.');
  const exp = Number(expStr);
  if (!exp || !sig || exp < Date.now() || exp > Date.now() + TOKEN_DAYS * 86400e3 + 60e3) return false;
  const want = crypto.createHmac('sha256', SECRET).update(`guest-token:${exp}`).digest('base64url').slice(0, 32);
  return safeEq(sig, want);
}
