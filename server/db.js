import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, storeDir, tmpDir } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(storeDir(), { recursive: true });
fs.mkdirSync(tmpDir(), { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'modux.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT UNIQUE NOT NULL, prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL, last_used INTEGER
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, variant TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL, meta TEXT NOT NULL DEFAULT '{}', overrides TEXT NOT NULL DEFAULT '{}',
  tags TEXT NOT NULL DEFAULT '[]', latest INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, downloads INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, hash TEXT NOT NULL, changelog TEXT, files INTEGER, lines INTEGER,
  size INTEGER, meta TEXT, created_at INTEGER NOT NULL, created_by TEXT,
  UNIQUE(item_id, version)
);
`);

// Migrações simples (colunas adicionadas depois da primeira versão).
const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
// visibility: 'public' (convidados veem) ou 'private' (só admin/API key).
if (!cols('items').includes('visibility')) db.exec("ALTER TABLE items ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'");
if (!cols('api_keys').includes('scope')) db.exec("ALTER TABLE api_keys ADD COLUMN scope TEXT NOT NULL DEFAULT 'read'");

export const now = () => Date.now();
