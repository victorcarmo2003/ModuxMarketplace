import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { db, now } from './db.js';
import { storeDir } from './config.js';
import { gameSlugsOf } from './games.js';

const IGNORE = new Set(['.git', '__MACOSX', '.DS_Store', 'Thumbs.db', 'node_modules']);
const CODE_EXT = new Set(['.luau', '.lua']);
const SIDE_DIRS = ['client', 'server', 'shared'];
const META_FILES = ['feature.json', 'lib.json'];

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const subdirs = (p) => fs.readdirSync(p, { withFileTypes: true })
  .filter((e) => e.isDirectory() && !IGNORE.has(e.name)).map((e) => e.name);
const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

export function walkFiles(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, base, out);
    else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out.sort();
}

export function analyze(dir) {
  const files = walkFiles(dir);
  const hash = crypto.createHash('sha256');
  let lines = 0;
  let size = 0;
  const list = [];
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    hash.update(f).update('\0').update(buf).update('\0');
    size += buf.length;
    let l = 0;
    if (CODE_EXT.has(path.extname(f).toLowerCase())) {
      for (const b of buf) if (b === 10) l++;
      if (buf.length && buf[buf.length - 1] !== 10) l++;
      lines += l;
    }
    list.push({ path: f, size: buf.length, lines: l });
  }
  return { files: list, hash: hash.digest('hex'), lines, size };
}

/** Descobre variantes (feature/lib) dentro de uma pasta enviada. */
export function detectVariants(uploadRoot, hints = {}) {
  let root = uploadRoot;
  if (hints.asRoot && hints.name) return [describeVariant(uploadRoot, hints, uploadRoot)];
  // Desce por pastas-envelope (uma única subpasta e nenhum arquivo).
  for (let i = 0; i < 4; i++) {
    const entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => !IGNORE.has(e.name));
    const only = entries.length === 1 && entries[0].isDirectory() ? entries[0].name : null;
    if (only && !hasMarker(root) && only !== 'Features' && only !== 'Libs') root = path.join(root, only);
    else break;
  }
  const describe = (dir, h = {}) => describeVariant(dir, h, uploadRoot);

  const out = [];
  // Layout de biblioteca: Features/<Nome>/<variante> e Libs/<Nome>/<variante>
  const libRoots = [['Features', 'feature'], ['Libs', 'lib']].filter(([d]) => isDir(path.join(root, d)));
  if (libRoots.length) {
    for (const [d, kind] of libRoots) {
      for (const name of subdirs(path.join(root, d))) {
        const used = new Set();
        for (const folder of subdirs(path.join(root, d, name))) {
          const json = readJson(path.join(root, d, name, folder, kind + '.json'));
          // ID curto: variant.label do json ("Shake" -> shake); sem label -> "main";
          // sem json -> nome da pasta sem o prefixo "<Nome> - ".
          let variant = json?.variant
            ? (json.variant.label ? slugify(json.variant.label) : 'main')
            : folder === name ? 'main' : slugify(folder.startsWith(`${name} - `) ? folder.slice(name.length + 3) : folder);
          variant ||= 'main';
          let unique = variant;
          for (let n = 2; used.has(unique); n++) unique = `${variant}-${n}`;
          used.add(unique);
          out.push(describe(path.join(root, d, name, folder), { kind, name: json?.name || name, variant: unique }));
        }
      }
    }
    return out;
  }

  // A própria raiz é uma variante.
  if (hasMarker(root)) return [describe(root, hints)];

  // Pastas com feature.json/lib.json ou client/server/shared até 3 níveis abaixo.
  const walk = (dir, depth) => {
    for (const s of subdirs(dir)) {
      const p = path.join(dir, s);
      if (hasMarker(p)) out.push(describe(p, { kind: hints.kind }));
      else if (depth < 3) walk(p, depth + 1);
    }
  };
  walk(root, 1);
  if (out.length) return out;

  // Sem marcador nenhum: só aceita se o admin informou o nome.
  if (hints.name) return [describe(root, hints)];
  return [];
}

function hasMarker(dir) {
  return META_FILES.some((f) => fs.existsSync(path.join(dir, f))) || SIDE_DIRS.some((d) => isDir(path.join(dir, d)));
}

function describeVariant(dir, hints, uploadRoot) {
  const metaFile = META_FILES.find((f) => fs.existsSync(path.join(dir, f)));
  const json = metaFile ? readJson(path.join(dir, metaFile)) : null;
  const kind = hints.kind || (metaFile === 'lib.json' ? 'lib' : 'feature');
  const base = path.basename(dir);
  const up = path.resolve(uploadRoot);
  const depth = path.relative(up, path.resolve(dir)).split(path.sep).filter(Boolean).length;
  const fromProject = slugify(json?.source?.project);
  let name = hints.name || json?.name;
  let variant = hints.variant;
  if (depth === 0) {
    name ||= 'SemNome';
    variant ||= fromProject || 'default';
  } else if (depth === 1) {
    name ||= base;
    variant ||= fromProject || 'default';
  } else {
    name ||= path.basename(path.dirname(dir));
    variant ||= base;
  }
  return { dir, kind, name: String(name).trim(), variant: slugify(variant) || 'default', json };
}

function normalizeMeta(v, stats) {
  const j = v.json || {};
  const dep = j.dependsOn || {};
  const sides = Array.isArray(j.sides) && j.sides.length ? j.sides : SIDE_DIRS.filter((s) => isDir(path.join(v.dir, s)));
  const arr = (x) => (Array.isArray(x) ? x.map(String) : x ? [String(x)] : []);
  return {
    summary: j.summary || '',
    category: j.category || 'misc',
    reusability: j.reusability || 'unknown',
    quality: Number(j.quality) || 0,
    project: j.source?.project || v.variant,
    sourcePath: j.source?.path || '',
    sides,
    modules: Array.isArray(j.modules) ? j.modules : [],
    deps: {
      features: arr(dep.features), libs: arr(dep.libs), packages: arr(dep.packages),
      settings: arr(dep.settings), assets: arr(dep.assets), tagsAttributes: arr(dep.tagsAttributes),
      projectJson: dep.projectJson || '',
    },
    publicApi: arr(j.publicApi),
    config: j.config || '',
    notes: j.notes || '',
    documented: Boolean(v.json),
    // Curadoria da biblioteca (feature.json.variant / identicalIn).
    label: j.variant?.label || '',
    recommended: Boolean(j.variant?.recommended),
    reason: j.variant?.reason || '',
    sourceSlug: j.variant?.sourceSlug || '',
    identicalIn: Array.isArray(j.identicalIn) ? j.identicalIn.map(String) : [],
    noGame: Boolean(j.noGame),
    files: stats.files.length,
    lines: stats.lines,
    size: stats.size,
  };
}

/** Importa uma variante como item novo ou nova versão. */
export function importVariant(v, { changelog = '', user = 'system', force = false, tags = [] } = {}) {
  const stats = analyze(v.dir);
  if (!stats.files.length) return { status: 'empty', name: v.name, variant: v.variant };
  const slug = `${v.kind}:${v.name}/${v.variant}`.toLowerCase();
  let item = db.prepare('SELECT * FROM items WHERE slug = ?').get(slug);
  if (item && !force) {
    const last = db.prepare('SELECT hash FROM versions WHERE item_id = ? AND version = ?').get(item.id, item.latest);
    if (last?.hash === stats.hash) return { status: 'unchanged', id: item.id, name: v.name, variant: v.variant, version: item.latest };
  }
  let meta = normalizeMeta(v, stats);
  // Sem feature.json na nova versão: mantém a documentação anterior, só atualiza os números.
  if (item && !v.json) {
    const prev = JSON.parse(item.meta);
    meta = { ...prev, sides: meta.sides, files: meta.files, lines: meta.lines, size: meta.size };
  }
  const t = now();
  if (!item) {
    const short = (t) => String(t).split(/[\s(]/)[0].trim();
    const seed = [...new Set([...meta.deps.packages, ...meta.deps.libs].map(short).filter((t) => t && t.length <= 24).concat(tags))];
    const r = db.prepare(`INSERT INTO items (kind, name, variant, slug, meta, tags, latest, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(v.kind, v.name, v.variant, slug, JSON.stringify(meta), JSON.stringify(seed), t, t);
    item = db.prepare('SELECT * FROM items WHERE id = ?').get(r.lastInsertRowid);
  } else if (tags.length) {
    const merged = [...new Set([...JSON.parse(item.tags), ...tags])];
    db.prepare('UPDATE items SET tags = ? WHERE id = ?').run(JSON.stringify(merged), item.id);
  }
  const version = item.latest + 1;
  const dest = versionDir(item.id, version);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of stats.files) {
    fs.mkdirSync(path.dirname(path.join(dest, f.path)), { recursive: true });
    fs.copyFileSync(path.join(v.dir, f.path), path.join(dest, f.path));
  }
  db.prepare(`INSERT INTO versions (item_id, version, hash, changelog, files, lines, size, meta, created_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(item.id, version, stats.hash, changelog || (version === 1 ? 'Versão inicial' : ''),
    stats.files.length, stats.lines, stats.size, JSON.stringify(meta), t, user);
  db.prepare('UPDATE items SET meta = ?, latest = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(meta), version, t, item.id);
  invalidate();
  return { status: version === 1 ? 'created' : 'updated', id: item.id, name: v.name, variant: v.variant, version };
}

export const versionDir = (id, version) => path.join(storeDir(), String(id), String(version));

/** Extrai um zip de forma segura (bloqueia zip-slip e zip-bomb). */
export function extractZip(buf, dest, { maxBytes = 800e6, maxEntries = 30000 } = {}) {
  const zip = new AdmZip(buf);
  const entries = zip.getEntries();
  if (entries.length > maxEntries) throw new Error('zip com arquivos demais');
  let total = 0;
  const root = path.resolve(dest);
  for (const e of entries) {
    if (e.isDirectory) continue;
    const target = path.resolve(root, e.entryName.replace(/\\/g, '/'));
    if (!target.startsWith(root + path.sep)) continue;
    total += e.header.size;
    if (total > maxBytes) throw new Error('zip descompactado grande demais');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.getData());
  }
}

/** Resolve um caminho dentro da pasta de uma versão, ou null se escapar. */
export function safeFile(id, version, rel) {
  const base = path.resolve(versionDir(id, version));
  const p = path.resolve(base, String(rel || ''));
  if (!p.startsWith(base + path.sep)) return null;
  try { if (!fs.statSync(p).isFile()) return null; } catch { return null; }
  return p;
}

export function zipVersion(item, version) {
  const dir = versionDir(item.id, version);
  const zip = new AdmZip();
  for (const f of walkFiles(dir)) zip.addFile(`${item.name}/${f}`, fs.readFileSync(path.join(dir, f)));
  return zip.toBuffer();
}

export function readDoc(item, version) {
  const dir = versionDir(item.id, version);
  const docs = {};
  for (const n of ['README.md', 'LIBRARY.md']) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) docs[n] = fs.readFileSync(p, 'utf8');
  }
  return docs;
}

// ---- Visão do catálogo (cache em memória, invalidado em toda escrita) ----

let cache = null;
export function invalidate() { cache = null; }

export function view(row) {
  const meta = JSON.parse(row.meta);
  const ov = JSON.parse(row.overrides);
  const merged = { ...meta, ...ov };
  return {
    id: row.id, kind: row.kind, name: row.name, variant: row.variant,
    ...merged,
    games: gameSlugsOf(merged),
    tier: tierOf(merged),
    tags: JSON.parse(row.tags),
    visibility: row.visibility || 'public',
    version: row.latest, createdAt: row.created_at, updatedAt: row.updated_at, downloads: row.downloads,
  };
}

// Quem vê itens privados: admin logado ou qualquer API key. Sem req (uso interno) = tudo.
const seesPrivate = (req) => !req || Boolean(req.user || req.apiKey);

export function allItems(req) {
  if (!cache) {
    cache = db.prepare('SELECT * FROM items ORDER BY name COLLATE NOCASE, variant').all().map(view);
    // A ★ da biblioteca é relativa a todas as variantes de lá. No marketplace, se a feature não tem
    // nenhuma ★ publicada (pública), a melhor variante pública vira a recomendada automaticamente.
    const groups = new Map();
    for (const i of cache) {
      const k = `${i.kind}:${i.name}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    }
    for (const vs of groups.values()) {
      const pub = vs.filter((i) => i.visibility !== 'private');
      if (!pub.length || pub.some((i) => i.recommended)) continue;
      const best = [...pub].sort((a, b) => (a.reusability === 'game-specific') - (b.reusability === 'game-specific')
        || (b.quality || 0) - (a.quality || 0) || a.variant.localeCompare(b.variant))[0];
      best.recommended = true; best.autoRecommended = true; best.tier = 'recommended';
    }
  }
  return seesPrivate(req) ? cache : cache.filter((i) => i.visibility !== 'private');
}

export function getItem(id, req) {
  return allItems(req).find((i) => i.id === Number(id)) || null;
}

/** Aceita id numérico, "Nome/variante", "feature:Nome/variante" ou só "Nome". */
export function resolveRef(ref, req) {
  ref = decodeURIComponent(String(ref || '')).trim();
  if (/^\d+$/.test(ref)) return { item: getItem(ref, req) };
  const items = allItems(req);
  let kind = null;
  const m = ref.match(/^(feature|lib|framework):(.*)$/i);
  if (m) { kind = m[1].toLowerCase(); ref = m[2]; }
  const [name, variant] = ref.toLowerCase().split('/');
  const matches = items.filter((i) => i.name.toLowerCase() === name && (!kind || i.kind === kind)
    && (!variant || i.variant === variant));
  if (matches.length === 1) return { item: matches[0] };
  // Só o nome (sem variante): se for de um tipo só, usa a ★ recomendada.
  if (!variant && matches.length > 1 && new Set(matches.map((i) => i.kind)).size === 1) {
    const rec = matches.filter((i) => i.recommended);
    if (rec.length === 1) return { item: rec[0], viaRecommended: true };
  }
  return { item: null, candidates: matches };
}

// Nível da variante dentro da feature: recomendada, alternativa ou referência de jogo
// (específica de um jogo e não recomendada: schemas/payloads, versões acopladas).
export const tierOf = (i) => (i.recommended ? 'recommended' : i.reusability === 'game-specific' ? 'reference' : 'alternative');

export function deleteItem(id) {
  db.prepare('DELETE FROM items WHERE id = ?').run(Number(id));
  fs.rmSync(path.join(storeDir(), String(Number(id))), { recursive: true, force: true });
  invalidate();
}

export function updateItem(id, { tags, overrides, visibility }) {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(id));
  if (!row) return null;
  if (visibility === 'public' || visibility === 'private') {
    db.prepare('UPDATE items SET visibility = ? WHERE id = ?').run(visibility, row.id);
  }
  if (Array.isArray(tags)) {
    const clean = [...new Set(tags.map((t) => String(t).trim()).filter(Boolean).map((t) => t.slice(0, 40)))].slice(0, 50);
    db.prepare('UPDATE items SET tags = ? WHERE id = ?').run(JSON.stringify(clean), row.id);
  }
  if (overrides && typeof overrides === 'object') {
    const allowed = ['summary', 'category', 'reusability', 'quality', 'project', 'notes', 'config'];
    const cur = JSON.parse(row.overrides);
    for (const k of allowed) {
      if (!(k in overrides)) continue;
      const val = overrides[k];
      if (val === null || val === '') delete cur[k];
      else cur[k] = k === 'quality' ? Math.max(0, Math.min(5, Number(val) || 0)) : String(val).slice(0, 4000);
    }
    db.prepare('UPDATE items SET overrides = ? WHERE id = ?').run(JSON.stringify(cur), row.id);
  }
  db.prepare('UPDATE items SET updated_at = ? WHERE id = ?').run(now(), row.id);
  invalidate();
  return getItem(row.id);
}

export function versionsOf(id) {
  return db.prepare('SELECT version, changelog, files, lines, size, created_at AS createdAt, created_by AS createdBy FROM versions WHERE item_id = ? ORDER BY version DESC').all(Number(id));
}

export function bumpDownloads(id) {
  db.prepare('UPDATE items SET downloads = downloads + 1 WHERE id = ?').run(Number(id));
  invalidate();
}
