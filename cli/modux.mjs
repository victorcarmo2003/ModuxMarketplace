#!/usr/bin/env node
// Modux CLI: baixa features/libs da Modux Library direto para a pasta src do projeto.
// Zero dependências. Node 18+.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '1.0.0';
const CONFIG = path.join(os.homedir(), '.modux.json');
const LOCK = 'modux.lock.json';
const DOC_FILES = new Set(['feature.json', 'lib.json', 'README.md', 'LIBRARY.md']);

const c = process.stdout.isTTY && !process.env.NO_COLOR
  ? { dim: (s) => `\x1b[2m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, red: (s) => `\x1b[31m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m` }
  : { dim: String, green: String, yellow: String, red: String, bold: String };

function die(msg) { console.error(c.red('erro: ') + msg); process.exit(1); }

function parseArgs(argv) {
  const args = []; const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('-') && ['dir', 'v', 'kind', 'cat', 'minq', 'limit', 'reuse'].includes(k)) flags[k] = argv[++i];
      else flags[k] = true;
    } else if (a === '-f') flags.force = true;
    else if (a === '-v') flags.v = argv[++i];
    else args.push(a);
  }
  return { args, flags };
}

function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch {}
  return { url: process.env.MODUX_URL || cfg.url, key: process.env.MODUX_KEY || cfg.key };
}

async function call(p, { json = false } = {}) {
  const { url, key } = loadConfig();
  if (!url || !key) die('rode primeiro: modux login <url> <api-key>');
  const res = await fetch(url.replace(/\/$/, '') + p, { headers: { authorization: `Bearer ${key}` } });
  const body = json && res.ok ? await res.json() : await res.text();
  if (res.status === 300) throw new Error(`ref ambígua:
${body}use o id, feature:Nome/variante ou lib:Nome/variante`);
  if (res.status === 401) die('API key inválida. Gere outra no site (API para IA) e rode modux login.');
  if (!res.ok) throw new Error(typeof body === "string" && body.trim() ? body.trim() : String(res.status));
  return body;
}

// Sobe até achar a raiz do projeto (default.project.json, wally.toml, .git ou src/).
function projectRoot() {
  let dir = process.cwd();
  for (;;) {
    if (['default.project.json', 'wally.toml', '.git'].some((f) => fs.existsSync(path.join(dir, f)))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
}

function readLock(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, LOCK), 'utf8')); } catch { return {}; }
}
function writeLock(root, lock) {
  const sorted = Object.fromEntries(Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(path.join(root, LOCK), JSON.stringify(sorted, null, 2) + '\n');
}

function targetDir(root, item, flags) {
  const src = path.resolve(root, flags.dir || 'src');
  // Features: src/<Nome>. Libs: src/Libs (os arquivos da lib já vêm dentro da pasta <Nome>/).
  return item.kind === 'lib' ? path.join(src, 'Libs') : path.join(src, item.name);
}

async function install(ref, flags, root, lock, seen = new Set()) {
  const q = flags.v ? `?v=${encodeURIComponent(flags.v)}` : '';
  const item = await call(`/ai/pull/${encodeURI(ref)}${q}`, { json: true });
  const key = `${item.kind}:${item.name}`;
  if (seen.has(key)) return;
  seen.add(key);

  const dest = targetDir(root, item, flags);
  const files = item.files.filter((f) => flags.docs || !DOC_FILES.has(path.basename(f.path)) || f.path.includes('/'));
  const prev = lock[key];
  const exists = item.kind === 'lib'
    ? files.some((f) => fs.existsSync(path.join(dest, f.path)))
    : fs.existsSync(dest) && fs.readdirSync(dest).length > 0;
  if (exists && !flags.force && !(prev && prev.ref === `${item.name}/${item.variant}`)) {
    console.log(c.yellow(`pulado  ${item.name}`) + c.dim(` — ${path.relative(root, dest)} já existe (use --force para sobrescrever)`));
    return;
  }
  // Atualização de algo que o CLI instalou: remove os arquivos da versão anterior para não deixar lixo.
  if (prev?.files && (flags.force || prev.ref === `${item.name}/${item.variant}`)) {
    for (const f of prev.files) fs.rmSync(path.join(dest, f), { force: true });
  }
  const base = path.resolve(dest);
  for (const f of files) {
    const out = path.resolve(base, f.path);
    if (!out.startsWith(base + path.sep)) continue;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(f.b64, 'base64'));
  }
  lock[key] = { ref: `${item.name}/${item.variant}`, id: item.id, version: item.version, path: path.relative(root, dest).split(path.sep).join('/'), files: files.map((f) => f.path) };
  const tag = prev ? (prev.version === item.version ? 'igual  ' : 'atualiz') : 'instal.';
  console.log(`${c.green(tag)} ${c.bold(item.name)}/${item.variant} ${c.dim(`v${item.version} → ${lock[key].path} (${files.length} ${files.length === 1 ? "arquivo" : "arquivos"})`)}`);

  const deps = [...item.deps.features.map((d) => ['feature', d]), ...item.deps.libs.map((d) => ['lib', d])]
    .filter(([k, d]) => d && d !== 'Shared' && !(k === item.kind && d === item.name));
  if (!deps.length) return;
  if (flags.deps) {
    for (const [k, d] of deps) {
      // Usa a variante do mesmo projeto.
      try { await install(`${k}:${d}/${item.variant}`, { ...flags, v: undefined }, root, lock, seen); }
      catch { console.log(c.yellow(`  dep ${k}:${d}`) + c.dim(` sem variante ${item.variant}: rode modux search ${d}`)); }
    }
  } else {
    const missing = deps.filter(([k, d]) => !lock[`${k}:${d}`] && !fs.existsSync(path.join(root, flags.dir || 'src', k === 'lib' ? 'Libs' : '', d))).map(([k, d]) => (k === 'lib' ? `lib:${d}` : d));
    if (missing.length) console.log(c.dim(`  depende de: ${missing.join(', ')} (use --deps para baixar junto)`));
  }
}

// Apaga pastas que ficaram vazias depois de remover arquivos.
function pruneEmpty(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
  for (const e of fs.readdirSync(dir)) pruneEmpty(path.join(dir, e));
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

const HELP = `${c.bold('modux')} ${VERSION} — Modux Library CLI

  modux login <url> <api-key>      salva servidor e key em ~/.modux.json
  modux search <termos> [--kind feature|lib] [--cat camera] [--minq 3] [--limit 20]
  modux info <ref>                 metadata, deps, API e arquivos
  modux add <ref...> [opções]      baixa para src/<Nome> (libs em src/Libs)
      --deps        baixa também as dependências (mesma variante)
      --force, -f   sobrescreve pasta existente
      --dir <pasta> pasta base (padrão: src)
      -v <n>        versão específica
      --docs        inclui feature.json/README.md
  modux update [Nome...]           atualiza o que está no ${LOCK}
  modux list                       lista o que foi instalado neste projeto
  modux remove <Nome>              apaga os arquivos instalados de uma feature

  <ref> = id | Nome/variante | lib:Nome/variante | Nome (se só houver uma variante)
  Ex.: modux add Camera/forge-a-sword --deps`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { args, flags } = parseArgs(rest);
  switch (cmd) {
    case 'login': {
      const [url, key] = args;
      if (!url || !key) die('uso: modux login <url> <api-key>');
      fs.writeFileSync(CONFIG, JSON.stringify({ url: url.replace(/\/$/, ''), key }, null, 2), { mode: 0o600 });
      await call('/ai/facets');
      console.log(c.green('ok ') + `conectado em ${url}`);
      break;
    }
    case 'search': case 's': {
      const p = new URLSearchParams({ q: args.join(' '), limit: flags.limit || '20' });
      for (const k of ['kind', 'cat', 'minq', 'reuse']) if (flags[k]) p.set(k, flags[k]);
      process.stdout.write(await call(`/ai/search?${p}`));
      break;
    }
    case 'info': case 'i':
      if (!args[0]) die('uso: modux info <ref>');
      process.stdout.write(await call(`/ai/item/${encodeURI(args[0])}?notes=1`));
      break;
    case 'add': case 'install': {
      if (!args.length) die('uso: modux add <ref...>');
      const root = projectRoot();
      const lock = readLock(root);
      let failed = 0;
      for (const ref of args) {
        try { await install(ref, flags, root, lock); } catch (e) { failed++; console.error(c.red(`falhou  ${ref}: `) + e.message); }
      }
      writeLock(root, lock);
      if (failed) process.exitCode = 1;
      break;
    }
    case 'update': case 'up': {
      const root = projectRoot();
      const lock = readLock(root);
      const entries = Object.entries(lock).filter(([k]) => !args.length || args.includes(k.split(':')[1]));
      if (!entries.length) die(`nada instalado em ${LOCK}`);
      for (const [k, e] of entries) {
        try { await install(`${k.split(':')[0]}:${e.ref}`, { ...flags, v: undefined }, root, lock); } catch (err) { console.error(c.red(`falhou  ${e.ref}: `) + err.message); }
      }
      writeLock(root, lock);
      break;
    }
    case 'list': case 'ls': {
      const lock = readLock(projectRoot());
      const rows = Object.values(lock);
      if (!rows.length) console.log(c.dim('nada instalado'));
      for (const e of rows) console.log(`${e.ref.padEnd(40)} v${String(e.version).padEnd(4)} ${c.dim(e.path)}`);
      break;
    }
    case 'remove': case 'rm': {
      const root = projectRoot();
      const lock = readLock(root);
      const key = lock[args[0]] ? args[0] : Object.keys(lock).find((k) => k.split(':')[1] === args[0]);
      if (!key) die(`${args[0]} não está no ${LOCK}`);
      const e = lock[key];
      for (const f of e.files) fs.rmSync(path.join(root, e.path, f), { force: true });
      pruneEmpty(path.join(root, e.path));
      delete lock[key];
      writeLock(root, lock);
      console.log(`removido ${e.ref}`);
      break;
    }
    case '--version': case '-V': console.log(VERSION); break;
    default: console.log(HELP);
  }
}

main().catch((e) => die(e.message));
