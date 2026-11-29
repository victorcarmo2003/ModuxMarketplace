import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const config = {
  root,
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  // true quando servido atrás de HTTPS (Caddy). Marca o cookie como Secure.
  cookieSecure: process.env.COOKIE_SECURE === '1',
  trustProxy: process.env.TRUST_PROXY === '1',
  sessionDays: 30,
  // Convidados precisam da senha da semana. GUEST_OPEN=1 libera leitura para qualquer um (sem senha).
  guestOpen: process.env.GUEST_OPEN === '1',
  maxUploadMB: Number(process.env.MAX_UPLOAD_MB || 300),
};

export const storeDir = () => path.join(config.dataDir, 'store');
export const tmpDir = () => path.join(config.dataDir, 'tmp');
