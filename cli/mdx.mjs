#!/usr/bin/env node
// Modux CLI: baixa features/libs da Modux Library direto para a pasta src do projeto.
// Zero dependências. Node 18+.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const VERSION = '2.0.0';
const CONFIG = path.join(os.homedir(), '.mdx.json');
const LOCK = 'modux.lock.json';
const DOC_FILES = new Set(['feature.json', 'lib.json', 'README.md', 'LIBRARY.md']);
const IGNORE = new Set(['.git', 'node_modules', '.DS_Store', 'Thumbs.db', '__MACOSX']);
const VALUE_FLAGS = ['to', 'guest', 'game', 'dir', 'v', 'kind', 'cat', 'minq', 'limit', 'reuse', 'name', 'variant', 'summary', 'category', 'quality', 'project', 'notes', 'config', 'tags', 'add-tag', 'rm-tag', 'changelog'];
const META_FLAGS = { summary: 'summary', category: 'category', reuse: 'reusability', quality: 'quality', project: 'project', notes: 'notes', config: 'config' };

const c = process.stdout.isTTY && !process.env.NO_COLOR
  ? { dim: (s) => `\x1b[2m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, red: (s) => `\x1b[31m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m` }
  : { dim: String, green: String, yellow: String, red: String, bold: String };

// Dentro da TUI um erro não pode matar o processo (o terminal ficaria em modo raw): vira exceção.
let TUI_ACTIVE = false;
function die(msg) {
  if (TUI_ACTIVE) throw new Error(msg);
  console.error(c.red('erro: ') + msg);
  process.exit(1);
}

function parseArgs(argv) {
  const args = []; const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') && VALUE_FLAGS.includes(k)) flags[k] = argv[++i];
      else flags[k] = true;
    } else if (a === '-f') flags.force = true;
    else if (a === '-v') flags.v = argv[++i];
    else if (a === '-m') flags.changelog = argv[++i];
    else if (a === '-y') flags.yes = true;
    else args.push(a);
  }
  return { args, flags };
}

function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch {
    // Migração do nome antigo do CLI (modux -> mdx): reaproveita o login salvo em ~/.modux.json.
    try {
      cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.modux.json'), 'utf8'));
      fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    } catch {}
  }
  return { url: process.env.MDX_URL || cfg.url, key: process.env.MDX_KEY || cfg.key, guest: cfg.guest };
}

// API key (Bearer) ou token de convidado (senha da semana, header x-mx-guest).
const authHeader = (key, guest) => (key ? { authorization: `Bearer ${key}` } : guest ? { 'x-mx-guest': guest } : {});
const noAuthMsg = (key, guest) => (key
  ? 'API key inválida. Gere outra no site (API para IA) e rode mdx login.'
  : guest
    ? 'acesso de convidado expirou ou esta ação pede API key de escrita. Rode: mdx login <url> --guest <senha-da-semana>'
    : 'precisa entrar: mdx login <url> --guest <senha-da-semana> (ou mdx login <url> <api-key>)');

async function call(p, { json = false } = {}) {
  const { url, key, guest } = loadConfig();
  if (!url) die('rode primeiro: mdx login <url> --guest <senha> | <api-key>');
  const res = await fetch(url.replace(/\/$/, '') + p, { headers: authHeader(key, guest) });
  const body = json && res.ok ? await res.json() : await res.text();
  if (res.status === 300) throw new Error(`ref ambígua:
${body}use o id, feature:Nome/variante ou lib:Nome/variante`);
  if (res.status === 401) die(noAuthMsg(key, guest));
  if (!res.ok) throw new Error(typeof body === "string" && body.trim() ? body.trim() : String(res.status));
  return body;
}

// Requisições JSON/multipart para a API do site.
async function send(method, p, body) {
  const { url, key, guest } = loadConfig();
  if (!url) die('rode primeiro: mdx login <url> --guest <senha> | <api-key>');
  const isForm = body instanceof FormData;
  const res = await fetch(url.replace(/\/$/, '') + p, {
    method,
    headers: { ...authHeader(key, guest), ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 300) {
    const cs = data.candidates || [];
    const kinds = [...new Set(cs.map((x) => x.kind))];
    // Mesmo nome em tipos diferentes: sugere a ★ de cada tipo em vez de listar tudo.
    const list = kinds.length > 1
      ? kinds.map((k) => { const v = cs.filter((x) => x.kind === k); const r = v.find((x) => x.recommended) || v[0]; return `${k}:${r.ref.split('/')[0]} (★ ${r.ref.split('/')[1]}, ${v.length} variantes)`; }).join('  |  ')
      : cs.map((x) => `${x.kind}:${x.ref}${x.recommended ? ' ★' : ''}`).join(', ');
    throw new Error(`ref ambígua: ${list}`);
  }
  if (res.status === 401) die(noAuthMsg(key, guest));
  if (!res.ok) throw new Error(data.error || String(res.status));
  return data;
}

const resolveItem = (ref) => send('GET', `/api/ref/${encodeURI(ref)}`);

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

const slug = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function metaFlags(flags) {
  const o = {};
  for (const [f, k] of Object.entries(META_FLAGS)) if (flags[f] !== undefined && flags[f] !== true) o[k] = flags[f];
  if (flags.cat && !flags.category) o.category = flags.cat;
  return o;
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

// Arquivos de uma variante (para baixar só alguns). Retorna o item e [{path, size}].
async function listFiles(ref) {
  const item = await resolveItem(ref);
  const files = await send('GET', `/api/items/${item.id}/tree`);
  return { item, files };
}

// Baixa arquivos soltos de uma variante para o lugar onde o `add` os colocaria (ou --to <pasta>).
// Não registra no modux.lock.json: é uma cópia avulsa, não uma instalação.
async function getFiles(item, paths, flags, root) {
  const base = path.resolve(flags.to && flags.to !== true ? path.resolve(flags.to) : targetDir(root, item, flags));
  const out = [];
  for (const p of paths) {
    const dest = path.resolve(base, p);
    if (!dest.startsWith(base + path.sep)) continue;
    if (fs.existsSync(dest) && !flags.force) { console.log(c.yellow('pulado ') + ` ${p} ` + c.dim('(já existe; --force sobrescreve)')); continue; }
    const body = await call(`/ai/file/${item.id}?path=${encodeURIComponent(p)}&v=${item.version}`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
    out.push(dest);
    console.log(`${c.green('baixado')} ${p} ${c.dim(`→ ${path.relative(root, dest) || dest}`)}`);
  }
  return out;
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
  if (flags.wally) await addWally(item, root);
  if (!deps.length) return;
  if (flags.deps) {
    for (const [k, d] of deps) {
      if (lock[`${k}:${d}`] || seen.has(`${k}:${d}`)) continue; // já instalada neste projeto
      // Servidor escolhe: variante do mesmo jogo (origem, depois identicalIn), senão a recomendada (★).
      try {
        // Preferência: jogos da feature que o usuário pediu (raiz), depois os da dependência atual.
        const games = [...new Set([...(flags._games || []), ...(item.games || [])])];
        const q = new URLSearchParams({ kind: k, name: d, games: games.join(',') });
        const { ref, why } = await send('GET', `/ai/pick?${q}`);
        console.log(c.dim(`  dep ${k}:${d} -> ${ref.split(':')[1]} (${why})`));
        await install(ref, { ...flags, v: undefined, _games: games }, root, lock, seen);
      } catch (e) {
        seen.add(`${k}:${d}`); // avisa uma vez só por dependência
        console.log(c.yellow(`  dep ${k}:${d}`) + c.dim(` não instalada: ${e.message}. Escolha com: mdx add ${k}:${d}/<variante>`));
      }
    }
  } else {
    const missing = deps.filter(([k, d]) => !lock[`${k}:${d}`] && !fs.existsSync(path.join(root, flags.dir || 'src', k === 'lib' ? 'Libs' : '', d))).map(([k, d]) => (k === 'lib' ? `lib:${d}` : d));
    if (missing.length) console.log(c.dim(`  depende de: ${missing.join(', ')} (use --deps para baixar junto)`));
  }
}

// --wally: adiciona ao wally.toml do projeto os packages de dependsOn.packages que faltam,
// com as versões do wally.<jogo>.toml de origem (servido junto do Framework). Nunca sobrescreve.
const WALLY_SECTIONS = ['dependencies', 'server-dependencies', 'dev-dependencies'];
function parseWally(text) {
  const entries = []; let section = null;
  for (const ln of text.split(/\r?\n/)) {
    const sec = ln.match(/^\s*\[([^\]]+)\]\s*$/);
    if (sec) { section = sec[1].trim(); continue; }
    const kv = ln.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]+)"/);
    if (kv && WALLY_SECTIONS.includes(section)) entries.push({ section, key: kv[1], spec: kv[2] });
  }
  return entries;
}
let wallyAdded = 0;
async function addWally(item, root) {
  const pkgs = (item.deps?.packages || []).map((p) => String(p).split(/[\s(]/)[0].trim().toLowerCase()).filter(Boolean);
  if (!pkgs.length) return;
  const file = path.join(root, 'wally.toml');
  if (!fs.existsSync(file)) { console.log(c.yellow('  wally') + c.dim(` sem wally.toml em ${root}; packages: ${pkgs.join(', ')}`)); return; }
  let ref = null;
  for (const g of item.games || []) {
    try { ref = parseWally(await call(`/ai/wally/${g}`)); break; } catch {}
  }
  if (!ref) { console.log(c.yellow('  wally') + c.dim(` sem wally.toml de referência para ${item.name}; packages: ${pkgs.join(', ')}`)); return; }
  let text = fs.readFileSync(file, 'utf8');
  const have = parseWally(text);
  const nameOf = (spec) => spec.split('@')[0].split('/').pop().toLowerCase();
  for (const p of pkgs) {
    if (have.some((e) => e.key.toLowerCase() === p || nameOf(e.spec) === p)) continue;
    const src = ref.find((e) => e.key.toLowerCase() === p || nameOf(e.spec) === p);
    if (!src) { console.log(c.yellow('  wally') + c.dim(` ${p}: não achei versão de referência, adicione à mão`)); continue; }
    const line = `${src.key} = "${src.spec}"`;
    const lines = text.split(/\r?\n/);
    const head = lines.findIndex((l) => l.trim() === `[${src.section}]`);
    if (head === -1) text = `${text.replace(/\s*$/, '')}\n\n[${src.section}]\n${line}\n`;
    else {
      let at = head + 1;
      while (at < lines.length && !/^\s*\[/.test(lines[at])) at++;
      while (at > head + 1 && !lines[at - 1].trim()) at--;
      lines.splice(at, 0, line);
      text = lines.join('\n');
    }
    have.push({ section: src.section, key: src.key, spec: src.spec });
    wallyAdded++;
    console.log(`${c.green('wally  ')} ${line} ${c.dim(`[${src.section}]`)}`);
  }
  fs.writeFileSync(file, text);
}

// Envia uma pasta/arquivo local como feature nova ou nova versão.
async function push(target, flags, root, lock) {
  const entryKey = target && (lock[target] ? target : Object.keys(lock).find((k) => k.split(':')[1] === target));
  const entry = entryKey ? lock[entryKey] : null;
  let kind; let name; let variant; let base; let files;

  if (entry) {
    // Algo instalado pelo CLI: reenvia os arquivos dele.
    kind = entryKey.split(':')[0];
    [name, variant] = entry.ref.split('/');
    base = path.join(root, entry.path);
    if (kind === 'lib') {
      const tops = [...new Set(entry.files.map((f) => f.split('/')[0]))].filter((t) => fs.existsSync(path.join(base, t)));
      files = tops.flatMap((t) => (fs.statSync(path.join(base, t)).isDirectory() ? walk(path.join(base, t), base) : [t]));
    } else files = walk(base);
  } else {
    let p = target ? path.resolve(target) : process.cwd();
    if (target && !fs.existsSync(p)) {
      const src = path.join(root, flags.dir || 'src');
      const guess = [path.join(src, target), path.join(src, 'Libs', target), path.join(src, 'Libs', target + '.luau')].find((x) => fs.existsSync(x));
      if (!guess) throw new Error(`não achei "${target}" (nem em ${flags.dir || 'src'}/)`);
      p = guess;
    }
    const isLib = flags.kind ? flags.kind === 'lib' : p.split(path.sep).includes('Libs');
    kind = isLib ? 'lib' : 'feature';
    name = path.basename(p).replace(/\.(luau|lua)$/, '');
    const stat = fs.statSync(p);
    if (isLib) {
      // Libs guardam a pasta/arquivo da lib dentro da variante (src/Libs/<Nome>/... ou src/Libs/<Nome>.luau).
      base = path.dirname(p);
      files = stat.isDirectory() ? walk(p, base) : [path.basename(p)];
    } else {
      if (!stat.isDirectory()) throw new Error('feature precisa ser uma pasta (client/server/shared)');
      base = p; files = walk(p);
    }
  }
  name = flags.name || name;
  variant = slug(flags.variant || variant || path.basename(root)) || 'default';
  if (!files.length) throw new Error('nenhum arquivo para enviar');

  const fd = new FormData();
  fd.append('root', '1');
  fd.append('kind', kind);
  fd.append('name', name);
  fd.append('variant', variant);
  if (flags.changelog) fd.append('changelog', String(flags.changelog));
  if (flags.tags && flags.tags !== true) fd.append('tags', String(flags.tags));
  if (flags.force) fd.append('force', '1');
  if (flags.private) fd.append('visibility', 'private');
  else if (flags.public) fd.append('visibility', 'public');
  for (const [k, v] of Object.entries(metaFlags(flags))) fd.append(k, String(v));
  for (const f of files) fd.append('files', new Blob([fs.readFileSync(path.join(base, f))]), f);

  const { results } = await send('POST', '/api/upload', fd);
  const r = results[0];
  if (!r || r.status === 'empty') throw new Error('servidor não encontrou arquivos válidos');
  const label = { created: c.green('criado '), updated: c.green('nova v '), unchanged: c.dim('igual  ') }[r.status] || r.status;
  console.log(`${label} ${c.bold(name)}/${variant} ${c.dim(`v${r.version} (#${r.id}, ${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'})`)}`);
  const rel = path.relative(root, base).split(path.sep).join('/');
  lock[`${kind}:${name}`] = { ref: `${name}/${variant}`, id: r.id, version: r.version, path: rel || '.', files };
}

async function edit(ref, flags) {
  const item = await resolveItem(ref);
  const body = { overrides: metaFlags(flags) };
  if (flags.private) body.visibility = 'private';
  else if (flags.public) body.visibility = 'public';
  if ((flags.tags !== undefined && flags.tags !== true) || flags['add-tag'] || flags['rm-tag']) {
    let tags = flags.tags !== undefined && flags.tags !== true ? String(flags.tags).split(',') : item.tags;
    if (flags['add-tag']) tags = [...tags, ...String(flags['add-tag']).split(',')];
    if (flags['rm-tag']) { const rm = String(flags['rm-tag']).split(',').map((t) => t.trim()); tags = tags.filter((t) => !rm.includes(t.trim())); }
    body.tags = tags.map((t) => t.trim()).filter(Boolean);
  }
  if (!Object.keys(body.overrides).length && !body.tags && !body.visibility) throw new Error('nada para editar (use --summary, --category, --reuse, --quality, --project, --notes, --config, --tags, --add-tag, --rm-tag, --private, --public)');
  const it = await send('PATCH', `/api/items/${item.id}`, body);
  console.log(`${c.green('editado')} ${c.bold(it.name)}/${it.variant} ${c.dim(`${it.category} · ${it.reusability} · q${it.quality} · tags: ${it.tags.join(', ') || '-'}`)}`);
}

async function confirm(q) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(q);
  rl.close();
  return /^(s|sim|y|yes)$/i.test(a.trim());
}

// Apaga pastas que ficaram vazias depois de remover arquivos.
function pruneEmpty(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return;
  for (const e of fs.readdirSync(dir)) pruneEmpty(path.join(dir, e));
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
}

// =====================================================================================
// TUI: `mdx` sem argumentos abre uma interface interativa (abas, busca ao vivo,
// detalhe, instalar com deps/wally, atualizar/remover). ANSI puro, sem dependências.
// =====================================================================================
const A = { fg: (n) => `\x1b[38;5;${n}m`, bg: (n) => `\x1b[48;5;${n}m`, reset: '\x1b[0m', bold: '\x1b[1m', nobold: '\x1b[22m' };
const K = { accent: 191, text: 253, muted: 247, faint: 243, line: 238, sel: 236, bar: 235, warn: 221, info: 117, danger: 210, ok: 150 };
const paint = (n, s) => `${A.fg(n)}${s}${A.fg(K.text)}`;
const bold = (s) => `${A.bold}${s}${A.nobold}`;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const visLen = (s) => [...String(s).replace(ANSI, '')].length;
const clean = (s) => String(s ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
const tnorm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const REUSE_PT = { generic: 'genérico', adaptable: 'adaptável', 'game-specific': 'específico' };

// Corta/preenche para exatamente w colunas visíveis, preservando códigos ANSI.
function fit(s, w) {
  s = String(s ?? '');
  if (w <= 0) return '';
  const len = visLen(s);
  if (len <= w) return s + ' '.repeat(w - len);
  let out = ''; let vis = 0; let i = 0;
  while (i < s.length && vis < w - 1) {
    if (s[i] === '\x1b') {
      const m = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(s.slice(i));
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    const ch = String.fromCodePoint(s.codePointAt(i));
    out += ch; i += ch.length; vis++;
  }
  return `${out}…`;
}
function wrap(text, w) {
  const words = clean(text).split(' ');
  const lines = []; let cur = '';
  for (const word of words) {
    if (!cur) cur = word;
    else if (visLen(cur) + 1 + visLen(word) <= w) cur += ` ${word}`;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}
const dots = (q) => paint(K.accent, '●'.repeat(Math.max(0, Math.min(5, q || 0)))) + paint(K.line, '●'.repeat(5 - Math.max(0, Math.min(5, q || 0))));
const keyHint = (pairs) => pairs.map(([k, l]) => `${paint(K.accent, k)} ${paint(K.muted, l)}`).join(paint(K.line, '  ·  '));

const S = {
  tab: 0, q: '', typing: false, game: null,
  items: [], games: [], results: [], sel: [0, 0, 0], top: [0, 0, 0],
  modal: null, login: null, flash: '', flashT: null, who: '', root: null, lock: {}, loading: true,
  vsel: {}, showRefs: false, files: null,
};
const TABS = ['Buscar', 'Jogos', 'Instalados'];
const gameName = (slug) => S.games.find((g) => g.slug === slug)?.name || slug;
const installed = () => Object.entries(S.lock).map(([key, e]) => ({ key, ...e }));
const listOf = (t = S.tab) => (t === 0 ? S.results : t === 1 ? S.games : installed());
const itemById = (id) => S.items.find((i) => i.id === id);
function current() {
  const l = listOf();
  const x = l[S.sel[S.tab]];
  if (!x) return null;
  return S.tab === 2 ? itemById(x.id) || null : S.tab === 0 ? variantOf(x) : null;
}
// Grupo = uma feature (kind+nome) com suas variantes: ★ primeiro, depois alternativas, referências de jogo por último.
const TIER_ORDER = { recommended: 0, alternative: 1, reference: 2 };
function groupVariants(g) { return S.showRefs ? g.all : g.all.filter((i) => i.tier !== 'reference' || i.recommended); }
function variantOf(g) {
  const vs = groupVariants(g);
  const n = Math.max(0, Math.min(vs.length - 1, S.vsel[g.key] ?? 0));
  return vs[n] || g.all[0];
}
function flash(msg) {
  S.flash = msg; clearTimeout(S.flashT);
  S.flashT = setTimeout(() => { S.flash = ''; draw(); }, 3500);
}

function tuiFilter() {
  const terms = tnorm(S.q).split(/\s+/).filter(Boolean);
  let list = S.items;
  if (S.game) list = list.filter((i) => (i.games || []).includes(S.game));
  const scored = [];
  for (const i of list) {
    const name = tnorm(i.name); const variant = tnorm(i.variant);
    i._hay ||= tnorm([i.name, i.variant, i.category, i.project, ...(i.games || []), ...(i.tags || []), i.summary, ...(i.publicApi || [])].join(' '));
    let score = 0; let ok = true;
    for (const t of terms) {
      if (name === t) score += 14; else if (name.startsWith(t)) score += 10; else if (name.includes(t)) score += 6;
      else if (variant.includes(t)) score += 4; else if (i._hay.includes(t)) score += 1; else { ok = false; break; }
    }
    if (ok) scored.push([score + (i.recommended ? 0.5 : 0) + (i.quality || 0) * 0.05, i]);
  }
  // Agrupa por feature; a ordem do grupo segue a melhor variante encontrada.
  const all = new Map();
  for (const i of S.items) {
    if (S.game && !(i.games || []).includes(S.game)) continue;
    const key = `${i.kind}:${i.name}`;
    if (!all.has(key)) all.set(key, { key, kind: i.kind, name: i.name, all: [], score: -1 });
    all.get(key).all.push(i);
  }
  for (const g of all.values()) g.all.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || (b.quality || 0) - (a.quality || 0) || a.variant.localeCompare(b.variant));
  for (const [sc, i] of scored) {
    if (!S.showRefs && i.tier === 'reference' && !i.recommended) continue;
    const g = all.get(`${i.kind}:${i.name}`);
    if (sc > g.score) { g.score = sc; g.hit = i; }
  }
  const groups = [...all.values()].filter((g) => g.score >= 0);
  // Com busca, abre o grupo já na variante que bateu.
  if (terms.length) for (const g of groups) { const idx = groupVariants(g).indexOf(g.hit); if (idx >= 0) S.vsel[g.key] = idx; }
  S.results = terms.length
    ? groups.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    : groups.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  S.sel[0] = Math.min(S.sel[0], Math.max(0, S.results.length - 1));
}

async function tuiLoad() {
  S.loading = true; draw();
  try {
    const [items, games, me] = await Promise.all([
      send('GET', '/api/items'), send('GET', '/api/games').catch(() => []), send('GET', '/api/whoami').catch(() => null),
    ]);
    S.items = items; S.games = games;
    S.who = me ? (me.type === 'guest' ? 'convidado' : me.name) + (me.scope === 'write' ? ' · escrita' : '') : '';
    S.loading = false; tuiFilter();
    updateAvailable().then((v) => { if (v) { S.update = v; draw(); } }).catch(() => {});
  } catch (e) {
    S.loading = false;
    S.login = { fields: [loadConfig().url || 'https://moduxmarketplace.vercel.app', ''], focus: 1, err: e.message };
  }
  draw();
}

// ---------- desenho ----------
function itemRows(g, selected, w) {
  const i = variantOf(g);
  const vs = groupVariants(g);
  const idx = vs.indexOf(i);
  const bg = selected ? A.bg(K.sel) : '';
  const bar = selected ? paint(K.accent, '▌') : ' ';
  const right = `${i.kind !== 'feature' ? paint(K.info, i.kind === 'lib' ? 'lib ' : 'fw ') : ''}${dots(i.quality)} `;
  const more = vs.length > 1 ? paint(K.faint, `  ${selected ? '‹ ' : ''}${idx + 1}/${vs.length}${selected ? ' ›' : ''}`) : '';
  const left = `${bar} ${bold(i.name)}${paint(K.faint, '/')}${paint(selected ? K.text : K.muted, i.variant)}${i.recommended ? paint(K.warn, ' ★') : i.tier === 'reference' ? paint(K.faint, ' ref') : ''}${i.visibility === 'private' ? paint(K.danger, ' privado') : ''}${more}`;
  const l1 = fit(left, w - visLen(right)) + right;
  const l2 = `${selected ? paint(K.accent, '▌') : ' '}   ${paint(selected ? K.muted : K.faint, clean(i.summary) || 'sem descrição')}`;
  return [bg + fit(l1, w) + A.reset, bg + fit(l2, w) + A.reset];
}
function gameRows(g, selected, w) {
  const bg = selected ? A.bg(K.sel) : '';
  const bar = selected ? paint(K.accent, '▌') : ' ';
  return [
    bg + fit(`${bar} ${bold(g.name)}${S.game === g.slug ? paint(K.accent, '  ● filtro ativo') : ''}`, w) + A.reset,
    bg + fit(`${selected ? paint(K.accent, '▌') : ' '}   ${paint(K.faint, `${g.features} features · ${g.variants} variantes${g.universeId ? '' : ' · sem universeId'}`)}`, w) + A.reset,
  ];
}
function lockRows(e, selected, w) {
  const bg = selected ? A.bg(K.sel) : '';
  const bar = selected ? paint(K.accent, '▌') : ' ';
  const it = itemById(e.id);
  const outdated = it && it.version > e.version;
  return [
    bg + fit(`${bar} ${bold(e.ref)}  ${paint(K.muted, `v${e.version}`)}${outdated ? paint(K.warn, `  → v${it.version} disponível`) : ''}`, w) + A.reset,
    bg + fit(`${selected ? paint(K.accent, '▌') : ' '}   ${paint(K.faint, `${e.path} · ${e.files.length} ${e.files.length === 1 ? "arquivo" : "arquivos"}`)}`, w) + A.reset,
  ];
}

function detailLines(i, w) {
  const L = [];
  const head = (t) => { L.push(''); L.push(paint(K.faint, bold(t))); };
  const chip = (t, col = K.muted) => paint(K.line, '[') + paint(col, t) + paint(K.line, ']');
  L.push(bold(paint(K.accent, i.name)) + paint(K.muted, ` / ${i.variant}`) + (i.recommended ? paint(K.warn, '   ★ recomendada') : ''));
  L.push([chip(i.kind, i.kind === 'feature' ? K.muted : K.info), chip(i.category), chip(REUSE_PT[i.reusability] || i.reusability),
    chip(`q${i.quality || 0}`, K.accent), chip((i.sides || []).join('·') || '—'), chip(`v${i.version}`), chip(`${i.lines} linhas`),
    i.visibility === 'private' ? chip('privado', K.danger) : ''].filter(Boolean).join(' '));
  L.push('');
  for (const ln of wrap(i.summary || 'Sem descrição.', w)) L.push(ln);
  if (i.reason) { L.push(''); for (const ln of wrap(`★ ${i.reason}`, w)) L.push(paint(K.faint, ln)); }
  const e = S.lock[`${i.kind}:${i.name}`];
  if (e) { L.push(''); L.push(paint(K.ok, `✓ instalado ${e.ref} v${e.version} em ${e.path}`)); }
  const g = S.results.find((x) => x.key === `${i.kind}:${i.name}`);
  if (g && g.all.length > 1) {
    head(`VARIANTES  ${paint(K.line, '← → troca')}${g.all.some((x) => x.tier === 'reference' && !x.recommended) ? paint(K.line, S.showRefs ? '  ·  e esconde referências' : '  ·  e mostra referências de jogo') : ''}`);
    for (const v of groupVariants(g)) {
      const mark = v.recommended ? paint(K.warn, '★') : v.tier === 'reference' ? paint(K.faint, '~') : paint(K.muted, '·');
      const line = `${v === i ? paint(K.accent, '›') : ' '} ${mark} ${v === i ? bold(v.variant) : paint(K.muted, v.variant)}  ${paint(K.faint, `${gameName((v.games || [])[0] || '')} · q${v.quality} · ${v.lines}L`)}`;
      L.push(fit(line, w).trimEnd());
    }
  }
  if ((i.games || []).length) {
    head('JOGOS');
    for (const ln of wrap(i.games.map((g, n) => (n === 0 ? `${gameName(g)} (origem)` : gameName(g))).join(', '), w)) L.push(paint(K.info, ln));
  }
  const d = i.deps || {};
  if ((d.features || []).length || (d.libs || []).length || (d.packages || []).length) {
    head('DEPENDE DE');
    if (d.features?.length) for (const ln of wrap(`features  ${d.features.join(', ')}`, w)) L.push(ln);
    if (d.libs?.length) for (const ln of wrap(`libs      ${d.libs.join(', ')}`, w)) L.push(ln);
    if (d.packages?.length) for (const ln of wrap(`packages  ${d.packages.map((p) => String(p).split(/[\s(]/)[0]).join(', ')}`, w)) L.push(paint(K.muted, ln));
  }
  if ((i.publicApi || []).length) {
    head('API PÚBLICA');
    for (const a of i.publicApi.slice(0, 8)) L.push(paint(K.muted, '› ') + fit(clean(a), w - 2).trimEnd());
    if (i.publicApi.length > 8) L.push(paint(K.faint, `+${i.publicApi.length - 8}…`));
  }
  return L;
}

function filesPane(w, h) {
  const F = S.files;
  const L = [bold(paint(K.accent, `${F.item.name}/${F.item.variant}`)) + paint(K.muted, '  arquivos'), paint(K.faint, `baixa só os marcados para ${path.relative(S.root, targetDir(S.root, F.item, {})) || '.'} (não entra no lock)`), ''];
  if (!F.list) { L.push(paint(K.muted, 'carregando…')); return L; }
  const vis = Math.max(1, h - L.length);
  if (F.sel < F.top) F.top = F.sel;
  if (F.sel >= F.top + vis) F.top = F.sel - vis + 1;
  for (let n = F.top; n < Math.min(F.list.length, F.top + vis); n++) {
    const f = F.list[n]; const on = F.picked.has(f.path);
    const line = `${n === F.sel ? paint(K.accent, '›') : ' '} ${on ? paint(K.accent, '■') : paint(K.line, '□')} ${n === F.sel ? bold(f.path) : f.path}`;
    const size = paint(K.faint, ` ${(f.size / 1024).toFixed(1)} KB`);
    L.push(fit(line, w - visLen(size)) + size);
  }
  return L;
}

function gameDetail(g, w) {
  const items = S.items.filter((i) => (i.games || []).includes(g.slug));
  const L = [bold(paint(K.accent, g.name)), paint(K.muted, `${g.features} features · ${g.variants} variantes · ${g.origin} originais`), ''];
  const byCat = {};
  for (const i of items) (byCat[i.category] ||= new Set()).add(i.name);
  for (const [cat, names] of Object.entries(byCat).sort((a, b) => b[1].size - a[1].size)) {
    L.push(paint(K.faint, bold(cat.toUpperCase())) + paint(K.line, ` ${names.size}`));
    for (const ln of wrap([...names].sort().join(', '), w)) L.push(ln);
    L.push('');
  }
  return L;
}

function frame() {
  const W = Math.max(40, process.stdout.columns || 100);
  const H = Math.max(14, process.stdout.rows || 30);
  const rows = [];
  // Cabeçalho
  const cfg = loadConfig();
  let host = '';
  try { host = new URL(cfg.url).host; } catch {}
  const brand = `${A.bg(K.bar)} ${paint(K.accent, bold('◆ mdx'))}${paint(K.muted, '  modux library')}`;
  const info = (S.update ? paint(K.warn, `↑ ${S.update} (mdx upgrade)  `) : '') + paint(K.faint, `${host}${S.who ? `  ·  ${S.who}` : ''}  ·  ${path.basename(S.root || '')} `);
  rows.push(A.bg(K.bar) + fit(brand, W - visLen(info)) + info + A.reset);
  // Abas
  const counts = [S.results.length, S.games.length, installed().length];
  const tabs = TABS.map((t, n) => (n === S.tab ? paint(K.accent, bold(`${t} ${counts[n]}`)) : paint(K.muted, `${t} ${paint(K.faint, counts[n])}`))).join('     ');
  rows.push(fit(`  ${tabs}`, W));
  // Underline da aba ativa
  let off = 2;
  for (let n = 0; n < S.tab; n++) off += visLen(`${TABS[n]} ${counts[n]}`) + 5;
  rows.push(fit(' '.repeat(off) + paint(K.accent, '▔'.repeat(visLen(`${TABS[S.tab]} ${counts[S.tab]}`))), W));
  // Busca
  const filt = S.game ? paint(K.info, `jogo: ${gameName(S.game)}`) + paint(K.faint, '  esc limpa  ') : '';
  const prompt = S.typing ? paint(K.accent, '›') : paint(K.faint, '›');
  const qtext = S.q ? S.q : paint(K.faint, S.tab === 0 ? 'digite para buscar features, APIs, jogos…' : '');
  const cursor = S.typing ? paint(K.accent, '▏') : '';
  rows.push(fit(` ${prompt} ${qtext}${cursor}`, W - visLen(filt)) + filt);
  rows.push(paint(K.line, '─'.repeat(W)));

  const body = H - rows.length - 2;
  const two = W >= 92;
  const LW = two ? Math.max(40, Math.min(70, Math.floor(W * 0.46))) : W;
  const RW = two ? W - LW - 1 : 0;
  const left = []; const right = [];

  if (S.loading) left.push(paint(K.muted, '  carregando catálogo…'));
  else {
    const list = listOf();
    const per = 2; const vis = Math.max(1, Math.floor(body / per));
    const sel = S.sel[S.tab];
    if (sel < S.top[S.tab]) S.top[S.tab] = sel;
    if (sel >= S.top[S.tab] + vis) S.top[S.tab] = sel - vis + 1;
    const top = S.top[S.tab];
    if (!list.length) {
      left.push('');
      left.push(paint(K.muted, S.tab === 2 ? '  nada instalado neste projeto ainda' : '  nada encontrado'));
      if (S.tab === 2) left.push(paint(K.faint, '  abra Buscar e aperte enter numa feature'));
    }
    for (let n = top; n < Math.min(list.length, top + vis); n++) {
      const rowsFn = S.tab === 0 ? itemRows : S.tab === 1 ? gameRows : lockRows;
      left.push(...rowsFn(list[n], n === sel, LW));
    }
    if (two) {
      const it = current();
      const x = listOf()[S.sel[S.tab]];
      let L = [];
      if (S.files) L = filesPane(RW - 3, body - 2);
      else if (S.tab === 1 && x) L = gameDetail(x, RW - 3);
      else if (it) L = detailLines(it, RW - 3);
      else if (S.tab === 2 && x) L = [bold(x.ref), paint(K.muted, 'não está mais no catálogo (removido ou privado)')];
      const actions = S.files ? keyHint([['espaço', 'marcar'], ['a', 'todos'], ['⏎', 'baixar'], ['esc', 'voltar']])
        : S.tab === 0 && it ? keyHint([['⏎', 'instalar'], ['d', '+deps'], ['w', '+wally'], ['f', 'arquivos'], ['o', 'site']])
        : S.tab === 1 && x ? keyHint([['⏎', 'filtrar busca por este jogo']])
          : S.tab === 2 && x ? keyHint([['u', 'atualizar'], ['x', 'remover'], ['o', 'abrir no site']]) : '';
      const room = body - (actions ? 2 : 0);
      for (const ln of L.slice(0, room)) right.push(` ${ln}`);
      while (right.length < room) right.push('');
      if (actions) { right.push(''); right.push(` ${actions}`); }
    }
  }
  for (let n = 0; n < body; n++) {
    const l = fit(left[n] ?? '', LW);
    rows.push(two ? `${l}${paint(K.line, '│')}${fit(right[n] ?? '', RW)}` : l);
  }
  rows.push(paint(K.line, '─'.repeat(W)));
  const hints = S.flash ? S.flash
    : S.typing ? keyHint([['digite', 'filtra'], ['↑↓', 'navegar'], ['⏎/esc', 'sair da busca']])
      : S.tab === 0 ? keyHint([['/', 'buscar'], ['↑↓', 'feature'], ['←→', 'variante'], ['⏎', 'instalar'], ['f', 'arquivos'], ['tab', 'abas'], ['?', 'ajuda'], ['q', 'sair']])
        : S.tab === 1 ? keyHint([['↑↓', 'navegar'], ['⏎', 'ver features'], ['tab', 'abas'], ['?', 'ajuda'], ['q', 'sair']])
          : keyHint([['u', 'atualizar'], ['U', 'atualizar tudo'], ['x', 'remover'], ['tab', 'abas'], ['q', 'sair']]);
  rows.push(fit(` ${hints}`, W));

  if (S.login) return overlay(rows, W, H, loginBox(W));
  if (S.modal) return overlay(rows, W, H, modalBox(W, H));
  return rows;
}

function box(title, lines, w, footer) {
  const inner = w - 4;
  const top = paint(K.line, '╭─ ') + bold(paint(K.accent, title)) + paint(K.line, ` ${'─'.repeat(Math.max(0, w - visLen(title) - 5))}╮`);
  const out = [top];
  for (const ln of lines) out.push(paint(K.line, '│ ') + fit(ln, inner) + paint(K.line, ' │'));
  if (footer) { out.push(paint(K.line, '│ ') + fit('', inner) + paint(K.line, ' │')); out.push(paint(K.line, '│ ') + fit(footer, inner) + paint(K.line, ' │')); }
  out.push(paint(K.line, `╰${'─'.repeat(w - 2)}╯`));
  return out;
}
function overlay(rows, W, H, b) {
  const y0 = Math.max(1, Math.floor((H - b.length) / 2));
  const x0 = Math.max(0, Math.floor((W - visLen(b[0])) / 2));
  for (let n = 0; n < b.length && y0 + n < rows.length; n++) rows[y0 + n] = fit(' '.repeat(x0) + b[n], W);
  return rows;
}
function modalBox(W, H) {
  const m = S.modal; const w = Math.min(W - 4, 84);
  const maxLines = Math.max(3, H - 10);
  const lines = m.lines.length > maxLines ? [paint(K.faint, `… ${m.lines.length - maxLines} linhas acima`), ...m.lines.slice(-maxLines + 1)] : m.lines;
  const footer = m.footer || (m.done ? keyHint([['qualquer tecla', 'fechar']]) : paint(K.muted, 'trabalhando…'));
  return box(m.title, lines.length ? lines : [''], w, footer);
}
function loginBox(W) {
  const lg = S.login; const w = Math.min(W - 4, 72);
  const field = (label, val, n, mask) => {
    const on = lg.focus === n;
    const v = mask && val ? '•'.repeat(val.length) : val;
    return [paint(on ? K.accent : K.muted, label), `${on ? paint(K.accent, '› ') : '  '}${v || paint(K.faint, n === 1 ? 'XXXX-XXXX ou mx_… (API key)' : '')}${on ? paint(K.accent, '▏') : ''}`, ''];
  };
  const lines = [
    paint(K.muted, 'Conecte na Modux Library. Convidado: senha da semana.'), paint(K.muted, 'Para push/edit use uma API key de escrita.'), '',
    ...field('Servidor', lg.fields[0], 0), ...field('Senha da semana ou API key', lg.fields[1], 1, true),
    lg.err ? paint(K.danger, lg.err) : '',
  ];
  return box('Entrar', lines, w, keyHint([['tab', 'trocar campo'], ['⏎', 'entrar'], ['esc', 'sair']]));
}

let lastFrame = '';
function draw() {
  if (!TUI_ACTIVE || SNAPSHOT) return;
  const out = `\x1b[H${frame().map((r) => `${r}${A.reset}\x1b[K`).join('\r\n')}`;
  if (out !== lastFrame) { process.stdout.write(out); lastFrame = out; }
}

// ---------- ações ----------
function capture(title) {
  S.modal = { title, lines: [], done: false };
  const orig = [console.log, console.error];
  console.log = (...a) => { for (const ln of a.join(' ').split('\n')) S.modal.lines.push(ln); draw(); };
  console.error = console.log;
  return () => { [console.log, console.error] = orig; S.modal.done = true; draw(); };
}
async function tuiInstall(i, { deps = false, wally = false, force = false } = {}) {
  const ref = `${i.kind}:${i.name}/${i.variant}`;
  const end = capture(`Instalando ${i.name}/${i.variant}${deps ? ' + deps' : ''}${wally ? ' + wally' : ''}`);
  wallyAdded = 0;
  try {
    S.lock = readLock(S.root);
    await install(ref, { deps, wally, force }, S.root, S.lock);
    writeLock(S.root, S.lock);
    if (wallyAdded) console.log(paint(K.muted, `wally.toml atualizado (${wallyAdded}). Rode: wally install`));
    const skipped = S.modal.lines.some((l) => l.includes('pulado'));
    console.log('');
    console.log(skipped ? paint(K.warn, 'algo foi pulado porque a pasta já existe') : paint(K.ok, '✓ pronto'));
    if (skipped) S.modal.footer = keyHint([['f', 'sobrescrever'], ['qualquer tecla', 'fechar']]), S.modal.retry = () => tuiInstall(i, { deps, wally, force: true });
  } catch (e) {
    console.log(paint(K.danger, `erro: ${e.message}`));
  } finally { end(); }
}
async function tuiUpdate(entries) {
  const end = capture(entries.length > 1 ? `Atualizando ${entries.length} itens` : `Atualizando ${entries[0].ref}`);
  try {
    S.lock = readLock(S.root);
    for (const e of entries) {
      try { await install(`${e.key.split(':')[0]}:${e.ref}`, {}, S.root, S.lock); } catch (err) { console.log(paint(K.danger, `falhou ${e.ref}: ${err.message}`)); }
    }
    writeLock(S.root, S.lock);
    console.log(''); console.log(paint(K.ok, '✓ pronto'));
  } finally { end(); }
}
function tuiRemove(e) {
  S.modal = {
    title: `Remover ${e.ref}?`, done: true,
    lines: [`Apaga ${e.files.length} arquivos em ${e.path} e tira do ${LOCK}.`, paint(K.faint, 'Os arquivos no servidor não são afetados.')],
    footer: keyHint([['y', 'remover'], ['n/esc', 'cancelar']]),
    confirm: () => {
      for (const f of e.files) fs.rmSync(path.join(S.root, e.path, f), { force: true });
      pruneEmpty(path.join(S.root, e.path));
      delete S.lock[e.key]; writeLock(S.root, S.lock);
      S.sel[2] = Math.max(0, S.sel[2] - 1);
      flash(paint(K.ok, `✓ removido ${e.ref}`));
    },
  };
}
function openUrl(u) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : process.platform === 'darwin' ? ['open', [u]] : ['xdg-open', [u]];
  import('node:child_process').then(({ spawn }) => spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref()).catch(() => {});
  flash(paint(K.muted, `abrindo ${u}`));
}
function helpModal() {
  S.modal = {
    title: 'Atalhos', done: true,
    lines: [
      keyHint([['/ ou digite', 'buscar'], ['esc', 'sair da busca / limpar filtro de jogo']]),
      keyHint([['↑↓ j k', 'navegar'], ['pgup pgdn', 'página'], ['home end', 'início/fim']]),
      keyHint([['tab / 1 2 3', 'trocar aba'], ['r', 'recarregar catálogo']]),
      '',
      paint(K.faint, bold('BUSCAR')),
      keyHint([['⏎', 'instalar em src/'], ['d', 'com dependências'], ['w', 'deps + wally.toml'], ['o', 'abrir no site']]),
      keyHint([['← →', 'trocar variante'], ['e', 'mostrar/esconder referências de jogo'], ['f', 'arquivos (baixar só alguns)']]),
      paint(K.faint, bold('JOGOS')),
      keyHint([['⏎', 'filtrar a busca pelo jogo']]),
      paint(K.faint, bold('INSTALADOS')),
      keyHint([['u', 'atualizar'], ['U', 'atualizar tudo'], ['x', 'remover']]),
      '',
      paint(K.muted, `Projeto: ${S.root}`),
      paint(K.muted, `Comandos de linha continuam: mdx help`),
    ],
  };
}

// ---------- teclado ----------
const HOTKEYS = new Set(['q', 'd', 'w', 'o', 'u', 'U', 'x', 'r', 'j', 'k', '?', '1', '2', '3', '/', 'e', 'f']);
function move(delta) {
  const n = listOf().length;
  S.sel[S.tab] = Math.max(0, Math.min(n - 1, S.sel[S.tab] + delta));
}
async function loginKey(str, key) {
  const lg = S.login;
  if (key.name === 'escape') return tuiExit();
  if (key.name === 'tab' || key.name === 'up' || key.name === 'down') { lg.focus = 1 - lg.focus; return draw(); }
  if (key.name === 'backspace') { lg.fields[lg.focus] = lg.fields[lg.focus].slice(0, -1); return draw(); }
  if (key.name === 'return') {
    const url = lg.fields[0].trim().replace(/\/$/, ''); const secret = lg.fields[1].trim();
    if (!url || !secret) { lg.err = 'preencha servidor e senha/key'; return draw(); }
    lg.err = 'conectando…'; draw();
    try {
      const cfg = { url };
      if (/^mx_/.test(secret)) cfg.key = secret;
      else {
        const r = await fetch(`${url}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: secret }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `falhou (${r.status})`);
        cfg.guest = d.token; cfg.guestExpires = d.expires;
      }
      fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
      S.login = null; await tuiLoad();
      if (!S.login) flash(paint(K.ok, '✓ conectado'));
    } catch (e) { lg.err = e.message; draw(); }
    return;
  }
  if (str && !key.ctrl && !key.meta && /^[^\x00-\x1f\x7f]+$/.test(str)) { lg.fields[lg.focus] += str; draw(); }
}
async function onKey(str, key = {}) {
  if (key.ctrl && key.name === 'c') return tuiExit();
  if (S.login) return loginKey(str, key);
  if (S.modal) {
    const m = S.modal;
    if (!m.done) return;
    if (m.confirm) { if (str === 'y' || str === 's') { S.modal = null; m.confirm(); } else if (str === 'n' || key.name === 'escape') S.modal = null; return draw(); }
    S.modal = null;
    if (str === 'f' && m.retry) return m.retry();
    return draw();
  }
  if (S.files) {
    const F = S.files; const n = F.list?.length || 0;
    if (key.name === 'escape' || str === 'q') S.files = null;
    else if (key.name === 'up' || str === 'k') F.sel = Math.max(0, F.sel - 1);
    else if (key.name === 'down' || str === 'j') F.sel = Math.min(n - 1, F.sel + 1);
    else if (key.name === 'space' || str === ' ') { const p = F.list?.[F.sel]?.path; if (p) { F.picked.has(p) ? F.picked.delete(p) : F.picked.add(p); F.sel = Math.min(n - 1, F.sel + 1); } }
    else if (str === 'a') { if (F.picked.size === n) F.picked.clear(); else for (const f of F.list || []) F.picked.add(f.path); }
    else if (key.name === 'return' && n) {
      const paths = F.picked.size ? [...F.picked] : [F.list[F.sel].path];
      const item = F.item; S.files = null;
      const end = capture(`Baixando ${paths.length} ${paths.length === 1 ? 'arquivo' : 'arquivos'} de ${item.name}/${item.variant}`);
      try { await getFiles(item, paths, {}, S.root); console.log(''); console.log(paint(K.ok, '✓ pronto')); } catch (e) { console.log(paint(K.danger, `erro: ${e.message}`)); } finally { end(); }
      return;
    }
    return draw();
  }
  if (S.typing) {
    if (key.name === 'escape' || key.name === 'return') S.typing = false;
    else if (key.name === 'backspace') { S.q = S.q.slice(0, -1); tuiFilter(); }
    else if (key.name === 'up') move(-1);
    else if (key.name === 'down') move(1);
    else if (str && !key.ctrl && !key.meta && /^[^\x00-\x1f\x7f]+$/.test(str)) { S.q += str; S.sel[0] = 0; S.top[0] = 0; tuiFilter(); }
    return draw();
  }
  const page = Math.max(1, Math.floor(((process.stdout.rows || 30) - 7) / 2) - 1);
  switch (key.name) {
    case 'up': move(-1); break;
    case 'down': move(1); break;
    case 'pageup': move(-page); break;
    case 'pagedown': move(page); break;
    case 'home': S.sel[S.tab] = 0; break;
    case 'end': S.sel[S.tab] = Math.max(0, listOf().length - 1); break;
    case 'tab': S.tab = (S.tab + (key.shift ? 2 : 1)) % 3; break;
    case 'left': case 'right': {
      const g = S.tab === 0 ? S.results[S.sel[0]] : null;
      if (g) { const n = groupVariants(g).length; S.vsel[g.key] = ((S.vsel[g.key] ?? 0) + (key.name === 'right' ? 1 : -1) + n) % n; }
      break;
    }
    case 'escape':
      if (S.game) { S.game = null; tuiFilter(); } else if (S.q) { S.q = ''; tuiFilter(); }
      break;
    case 'return': {
      if (S.tab === 0) { const it = current(); if (it) return tuiInstall(it); }
      if (S.tab === 1) { const g = S.games[S.sel[1]]; if (g) { S.game = g.slug; S.tab = 0; S.sel[0] = 0; S.top[0] = 0; tuiFilter(); } }
      if (S.tab === 2) { const it = current(); if (it) { S.tab = 0; S.q = it.name; tuiFilter(); const gi = S.results.findIndex((g) => g.key === `${it.kind}:${it.name}`); S.sel[0] = Math.max(0, gi); if (gi >= 0) S.vsel[S.results[gi].key] = Math.max(0, groupVariants(S.results[gi]).indexOf(it)); } }
      break;
    }
    default: {
      const it = current(); const e = installed()[S.sel[2]];
      if (str === 'q') return tuiExit();
      if (str === 'j') move(1);
      else if (str === 'k') move(-1);
      else if (str === '1' || str === '2' || str === '3') S.tab = Number(str) - 1;
      else if (str === '/') { S.tab = 0; S.typing = true; }
      else if (str === '?') helpModal();
      else if (str === 'r') { await tuiLoad(); flash(paint(K.ok, '✓ catálogo recarregado')); }
      else if (str === 'd' && S.tab === 0 && it) return tuiInstall(it, { deps: true });
      else if (str === 'w' && S.tab === 0 && it) return tuiInstall(it, { deps: true, wally: true });
      else if (str === 'o' && it) openUrl(`${loadConfig().url}/#/item/${it.id}`);
      else if (str === 'e' && S.tab === 0) { S.showRefs = !S.showRefs; tuiFilter(); flash(paint(K.muted, S.showRefs ? 'mostrando referências de jogo (~)' : 'referências de jogo escondidas')); }
      else if (str === 'f' && it && (S.tab === 0 || S.tab === 2)) {
        S.files = { item: it, list: null, sel: 0, top: 0, picked: new Set() }; draw();
        try { S.files.list = (await listFiles(String(it.id))).files; } catch (e) { S.files = null; flash(paint(K.danger, e.message)); }
      }
      else if (str === 'u' && S.tab === 2 && e) return tuiUpdate([e]);
      else if (str === 'U' && S.tab === 2 && installed().length) return tuiUpdate(installed());
      else if (str === 'x' && S.tab === 2 && e) tuiRemove(e);
      else if (S.tab === 0 && str && !HOTKEYS.has(str) && /^[^\x00-\x1f\x7f]$/.test(str)) { S.typing = true; S.q += str; S.sel[0] = 0; S.top[0] = 0; tuiFilter(); }
    }
  }
  draw();
}

function tuiExit(code = 0) {
  TUI_ACTIVE = false;
  process.stdout.write('\x1b[?25h\x1b[?1049l');
  try { process.stdin.setRawMode(false); } catch {}
  process.exit(code);
}

// Teste sem terminal: MDX_TUI_SNAPSHOT="120x34" MDX_TUI_KEYS="down,down,s:d,tab" mdx ui
// simula as teclas e imprime o último quadro (usado no desenvolvimento).
async function tuiSnapshot() {
  const [w, h] = String(process.env.MDX_TUI_SNAPSHOT).split('x').map(Number);
  Object.defineProperty(process.stdout, 'columns', { value: w || 120 });
  Object.defineProperty(process.stdout, 'rows', { value: h || 34 });
  TUI_ACTIVE = true; SNAPSHOT = true;
  S.root = projectRoot(); S.lock = readLock(S.root);
  if (!loadConfig().url) S.login = { fields: ['https://moduxmarketplace.vercel.app', ''], focus: 1, err: '' }; else await tuiLoad();
  for (const k of String(process.env.MDX_TUI_KEYS || '').split(',').filter(Boolean)) {
    if (k.startsWith('s:')) await onKey(k.slice(2), { name: k.slice(2) });
    else if (k.startsWith('t:')) for (const ch of k.slice(2)) await onKey(ch, { name: ch });
    else await onKey(undefined, { name: k, shift: false });
  }
  TUI_ACTIVE = false;
  process.stdout.write(`${frame().map((r) => r + A.reset).join('\n')}\n`);
  process.exit(0);
}
let SNAPSHOT = false;

async function runTui() {
  if (process.env.MDX_TUI_SNAPSHOT) return tuiSnapshot();
  if (!process.stdin.isTTY || !process.stdout.isTTY) { console.log(HELP); return; }
  TUI_ACTIVE = true;
  S.root = projectRoot();
  S.lock = readLock(S.root);
  const { emitKeypressEvents } = await import('node:readline');
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
  process.on('exit', () => { if (TUI_ACTIVE) process.stdout.write('\x1b[?25h\x1b[?1049l'); });
  process.on('uncaughtException', (e) => { tuiExit(); console.error(e); });
  process.stdout.on('resize', () => { lastFrame = ''; process.stdout.write('\x1b[2J'); draw(); });
  process.stdin.on('keypress', (str, key) => { onKey(str, key).catch((e) => { S.modal = { title: 'Erro', lines: [paint(K.danger, e.message)], done: true }; draw(); }); });
  if (!loadConfig().url) { S.loading = false; S.login = { fields: ['https://moduxmarketplace.vercel.app', ''], focus: 1, err: '' }; draw(); }
  else await tuiLoad();
}

// ---------- atualização do próprio CLI ----------
const DEFAULT_URL = 'https://moduxmarketplace.vercel.app';
const UPDATE_FILE = path.join(os.homedir(), '.mdx-update.json');
const newer = (a, b) => { // a > b ?
  const pa = String(a).split('.').map(Number); const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};
async function latestVersion(timeout = 2500) {
  const url = (loadConfig().url || DEFAULT_URL).replace(/\/$/, '');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
  try { return (await (await fetch(`${url}/cli/version`, { signal: ctl.signal })).json()).version || null; } catch { return null; } finally { clearTimeout(t); }
}
// Checa no máximo uma vez por dia; devolve a versão nova (ou null).
async function updateAvailable() {
  let st = {};
  try { st = JSON.parse(fs.readFileSync(UPDATE_FILE, 'utf8')); } catch {}
  if (Date.now() - (st.checkedAt || 0) > 86400e3) {
    const v = await latestVersion();
    if (v) { st = { checkedAt: Date.now(), latest: v }; try { fs.writeFileSync(UPDATE_FILE, JSON.stringify(st)); } catch {} }
  }
  return st.latest && newer(st.latest, VERSION) ? st.latest : null;
}
async function upgrade(flags) {
  const url = (loadConfig().url || DEFAULT_URL).replace(/\/$/, '');
  const latest = await latestVersion(8000);
  if (latest && !newer(latest, VERSION) && !flags.force) { console.log(`${c.green('ok')} já está na versão mais nova (${VERSION})`); return; }
  console.log(`atualizando ${VERSION} -> ${latest || '?'} …`);
  const { spawnSync } = await import('node:child_process');
  const tgz = `${url}/cli/mdx-cli.tgz`;
  if (!/^https?:\/\/[^\s"'`$&|<>^%]+$/.test(tgz)) die(`URL do servidor inválida: ${tgz}`);
  // No Windows o npm é um .cmd e precisa de shell: passa uma linha única com a URL entre aspas (já validada).
  const r = process.platform === 'win32'
    ? spawnSync(`npm i -g "${tgz}"`, { stdio: 'inherit', shell: true })
    : spawnSync('npm', ['i', '-g', tgz], { stdio: 'inherit' });
  if (r.status !== 0) die(`npm falhou. Rode à mão: npm i -g ${tgz}`);
  try { fs.writeFileSync(UPDATE_FILE, JSON.stringify({ checkedAt: Date.now(), latest: latest || VERSION })); } catch {}
  console.log(`${c.green('ok')} mdx atualizado${latest ? ` para ${latest}` : ''}`);
}

const HELP = `${c.bold('mdx')} ${VERSION} — Modux Library CLI

  mdx                              abre a interface interativa (busca, jogos, instalar, atualizar)

  mdx login <url> --guest <senha> convidado: senha da semana (vale 7 dias, só leitura)
  mdx login <url> <api-key>        com API key (de escrita para push/edit/delete)
  mdx search <termos> [--kind feature|lib] [--cat camera] [--game sell-hotdogs] [--minq 3]
  mdx games                        lista os jogos de origem (use em --game)
  mdx info <ref>                   metadata, deps, API e arquivos
  mdx files <ref>                  lista os arquivos de uma variante
  mdx get <ref> <arquivo|pasta/...> [--to <pasta>]    baixa só esses arquivos (ex.: shared/Net.luau)
  mdx add <ref...> [opções]        baixa para src/<Nome> (libs em src/Libs)
      --deps        baixa também as dependências (variante do mesmo jogo, senão a ★)
      --force, -f   sobrescreve pasta existente
      --dir <pasta> pasta base (padrão: src)
      -v <n>        versão específica
      --docs        inclui feature.json/README.md
      --wally       adiciona ao wally.toml os packages que faltam (versões do jogo de origem)
  mdx update [Nome...]             atualiza o que está no ${LOCK}
  mdx list                         lista o que foi instalado neste projeto
  mdx remove <Nome>                apaga os arquivos instalados de uma feature

  ${c.bold('Escrita')} (precisa de API key com escrita)
  mdx push [pasta|Nome] [opções] cria a feature ou envia nova versão
      --name <Nome> --variant <var> --kind feature|lib
      --summary "..." --category <cat> --reuse generic|adaptable|game-specific
      --quality 1-5 --project <nome> --notes "..." --config "..."
      --tags a,b   -m "changelog"   --force (nova versão mesmo sem mudança)
      --private | --public (privado: convidados não veem)
  mdx edit <ref> [--summary --category --reuse --quality --project --notes --config]
                   [--tags a,b | --add-tag x | --rm-tag x] [--private | --public]   (campo "" volta ao original)
  mdx delete <ref> [-y]            apaga a variante e todas as versões no servidor
  mdx versions <ref>               lista versões (baixe uma com: mdx add <ref> -v N)
  mdx whoami                       mostra a key em uso e o escopo
  mdx upgrade                      atualiza o próprio CLI para a versão do servidor

  <ref> = id | Nome/variante | lib:Nome/variante | Nome (se só houver uma variante)
  Ex.: mdx add Camera/forge-a-sword --deps
      mdx push src/Inventory --variant meu-jogo --summary "Inventário com stacks" --category economy --tags vide,datastore`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { args, flags } = parseArgs(rest);
  switch (cmd) {
    case 'login': {
      const [rawUrl, key] = args;
      if (!rawUrl || (!key && (!flags.guest || flags.guest === true))) die('uso: mdx login <url> --guest <senha-da-semana>   ou   mdx login <url> <api-key>');
      const url = rawUrl.replace(/\/$/, '');
      const cfg = { url };
      if (key) cfg.key = key;
      else {
        const r = await fetch(`${url}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: String(flags.guest) }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) die(d.error || `falhou (${r.status})`);
        cfg.guest = d.token;
        cfg.guestExpires = d.expires;
      }
      fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
      await call('/ai/facets');
      console.log(c.green('ok ') + `conectado em ${url}` + (key ? '' : c.dim(` como convidado até ${new Date(cfg.guestExpires).toLocaleDateString('pt-BR')} (só leitura)`)));
      break;
    }
    case 'search': case 's': {
      const p = new URLSearchParams({ q: args.join(' '), limit: flags.limit || '20' });
      for (const k of ['kind', 'cat', 'minq', 'reuse', 'game']) if (flags[k]) p.set(k, flags[k]);
      process.stdout.write(await call(`/ai/search?${p}`));
      break;
    }
    case 'info': case 'i':
      if (!args[0]) die('uso: mdx info <ref>');
      process.stdout.write(await call(`/ai/item/${encodeURI(args[0])}?notes=1`));
      break;
    case 'add': case 'install': {
      if (!args.length) die('uso: mdx add <ref...>');
      const root = projectRoot();
      const lock = readLock(root);
      let failed = 0;
      for (const ref of args) {
        try { await install(ref, flags, root, lock); } catch (e) { failed++; console.error(c.red(`falhou  ${ref}: `) + e.message); }
      }
      writeLock(root, lock);
      if (wallyAdded) console.log(c.dim(`  wally.toml atualizado (${wallyAdded}). Rode: wally install`));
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
    case 'push': {
      const root = projectRoot();
      const lock = readLock(root);
      try { await push(args[0], flags, root, lock); } finally { writeLock(root, lock); }
      break;
    }
    case 'edit': case 'e':
      if (!args[0]) die('uso: mdx edit <ref> --summary "..." ...');
      await edit(args[0], flags);
      break;
    case 'delete': case 'del': {
      if (!args[0]) die('uso: mdx delete <ref>');
      const it = await resolveItem(args[0]);
      if (!flags.yes && !(await confirm(`Apagar ${it.name}/${it.variant} e as ${it.versions.length} versões no servidor? Não dá para desfazer. [s/N] `))) { console.log('cancelado'); break; }
      await send('DELETE', `/api/items/${it.id}`);
      console.log(`apagado ${it.name}/${it.variant}`);
      break;
    }
    case 'versions': case 'v': {
      if (!args[0]) die('uso: mdx versions <ref>');
      const it = await resolveItem(args[0]);
      console.log(c.bold(`${it.name}/${it.variant}`) + c.dim(` #${it.id}`));
      for (const v of it.versions) console.log(`  v${String(v.version).padEnd(4)} ${new Date(v.createdAt).toLocaleDateString('pt-BR')}  ${c.dim(`${v.files}f ${v.lines}L ${v.createdBy}`)}  ${v.changelog || ''}`);
      break;
    }
    case 'files': case 'f': {
      if (!args[0]) die('uso: mdx files <ref>');
      const { item, files } = await listFiles(args[0]);
      console.log(c.bold(`${item.name}/${item.variant}`) + c.dim(` v${item.version} · ${files.length} arquivos`));
      for (const f of files) console.log(`  ${f.path.padEnd(48)} ${c.dim(`${(f.size / 1024).toFixed(1)} KB`)}`);
      console.log(c.dim(`
baixar só alguns: mdx get ${item.name}/${item.variant} <arquivo> [<arquivo>...]`));
      break;
    }
    case 'get': {
      const [ref, ...paths] = args;
      if (!ref || !paths.length) die('uso: mdx get <ref> <arquivo...> [--to <pasta>] [--force]   (veja os arquivos com: mdx files <ref>)');
      const root = projectRoot();
      const { item, files } = await listFiles(ref);
      const known = new Set(files.map((f) => f.path));
      // Aceita caminho exato ou um prefixo de pasta (ex.: shared/ pega todos os shared).
      const wanted = paths.flatMap((p) => (known.has(p) ? [p] : files.map((f) => f.path).filter((f) => f.startsWith(p.replace(/\/?$/, '/')))));
      if (!wanted.length) die(`nenhum arquivo bate com: ${paths.join(', ')}`);
      await getFiles(item, [...new Set(wanted)], flags, root);
      console.log(c.dim('(cópia avulsa: não entra no modux.lock.json)'));
      break;
    }
    case 'games':
      process.stdout.write(await call('/ai/games'));
      break;
    case 'whoami': {
      const w = await send('GET', '/api/whoami');
      console.log(`${w.name} (${w.type}) escopo: ${w.scope === 'write' ? c.green('escrita') : 'leitura'} -> ${loadConfig().url}`);
      break;
    }
    case 'upgrade': case 'self-update': await upgrade(flags); break;
    case '--version': case '-V': console.log(VERSION); break;
    case undefined: case 'ui': await runTui(); break;
    default: console.log(HELP);
  }
}

main()
  .then(async () => {
    const cmd = process.argv[2];
    if (!process.stdout.isTTY || !cmd || ['ui', 'upgrade', 'self-update', '--version', '-V'].includes(cmd)) return;
    const v = await updateAvailable();
    if (v) console.log(c.dim(`\nnova versão do mdx: ${v} (você tem ${VERSION}). Atualize com: mdx upgrade`));
  })
  .catch((e) => die(e.message));
