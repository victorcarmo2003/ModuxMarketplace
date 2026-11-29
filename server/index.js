import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { config, tmpDir } from './config.js';
import { checkPassword, issueToken, currentPassword, GUEST_COOKIE } from './guest.js';
import { gameList, thumbPath, setGame, saveThumb, fetchRobloxIcon, resolveUniverseId, PLACEHOLDER_SVG, GENRES, isGenre } from './games.js';
import { db } from './db.js';
import {
  identify, requireRead, requireAdmin, requireWrite, actorName, csrf, login, logout, setSessionCookie, loginLimiter, createApiKey,
} from './auth.js';
import {
  allItems, getItem, versionsOf, readDoc, versionDir, walkFiles, safeFile, zipVersion, bumpDownloads,
  detectVariants, importVariant, extractZip, deleteItem, updateItem, resolveRef,
} from './library.js';
import { ai, llmsTxt } from './ai.js';
import { cliTarball, cliScriptPath, cliVersion } from './clipack.js';

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 'loopback');

app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(identify);
app.use(csrf);

// Atrás da Vercel (rewrite) o Host vira o IP da VM; usa o host público quando vier encaminhado. Só para exibir URLs.
const origin = (req) => {
  const fwdHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
  // A borda pública (Vercel/Caddy) é sempre HTTPS; o proto encaminhado descreve só o trecho até a VM.
  return fwdHost && /^[a-z0-9.-]+(:\d+)?$/i.test(fwdHost) ? `https://${fwdHost}` : `${req.protocol}://${req.get('host')}`;
};

// ---------- Público ----------
// /llms.txt é público de propósito (descoberta por IAs/SEO): só documenta a API, não expõe o catálogo.
app.get('/llms.txt', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('text/plain').send(llmsTxt(origin(req)));
});
// Documentação (mesmo conteúdo da página #/docs), pública como o llms.txt.
app.get('/docs.md', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=600');
  res.type('text/plain; charset=utf-8').sendFile(path.join(config.root, 'public', 'docs.md'));
});
app.get('/robots.txt', (req, res) => res.type('text/plain').send(
  `User-agent: *\nAllow: /llms.txt\nAllow: /docs.md\nAllow: /robots.txt\nDisallow: /\n\n# Guia para IAs: ${origin(req)}/llms.txt\n`,
));
// CLI: público (não contém segredo; a key fica só na máquina de quem usa).
app.get('/cli/mdx-cli.tgz', (_req, res) => { res.set('Cache-Control', 'no-cache'); res.type('application/gzip').send(cliTarball()); });
// Endereço antigo do pacote (CLI 1.x se chamava `modux`): o `modux upgrade` antigo baixa daqui e migra
// para `mdx`. O pacote npm continua "modux-cli", então a reinstalação remove o comando `modux`.
app.get('/cli/modux-cli.tgz', (_req, res) => { res.set('Cache-Control', 'no-cache'); res.type('application/gzip').send(cliTarball()); });
// Versão publicada do CLI (o `mdx` compara para avisar e para o `mdx upgrade`).
app.get('/cli/version', (_req, res) => { res.set('Cache-Control', 'no-cache'); res.json({ version: cliVersion() }); });
app.get('/cli/mdx.mjs', (_req, res) => {
  res.set('Content-Disposition', 'attachment; filename="mdx.mjs"');
  res.type('text/javascript').sendFile(cliScriptPath);
});

// ---------- Auth ----------
app.post('/api/login', loginLimiter, (req, res) => {
  const r = login(req.body?.username, req.body?.password);
  if (!r) return res.status(401).json({ error: 'Usuário ou senha inválidos' });
  setSessionCookie(res, r.token, r.expires);
  res.json({ username: r.user.username, role: r.user.role });
});
app.post('/api/logout', (req, res) => {
  logout(req, res);
  res.clearCookie(GUEST_COOKIE, { path: '/' });
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  if (req.user) return res.json(req.user);
  if (req.guest || config.guestOpen) return res.json({ username: null, role: 'guest' });
  res.status(401).json({ error: 'login required' });
});

// Convidado: troca a senha da semana por um token de até 7 dias (cookie + resposta para o CLI).
app.post('/api/guest', loginLimiter, (req, res) => {
  if (!checkPassword(req.body?.password)) return res.status(401).json({ error: 'Senha de convidado inválida ou expirada' });
  const { token, expires } = issueToken();
  res.cookie(GUEST_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, expires: new Date(expires), path: '/' });
  res.json({ role: 'guest', token, expires });
});
// Senha da semana: só o admin vê, para compartilhar.
app.get('/api/guest/password', requireAdmin, (_req, res) => res.json(currentPassword()));

// ---------- Catálogo ----------
app.get('/api/items', requireRead, (req, res) => res.json(allItems(req)));

app.get('/api/items/:id', requireRead, (req, res) => {
  const item = getItem(req.params.id, req);
  if (!item) return res.status(404).json({ error: 'not found' });
  const variants = allItems(req).filter((i) => i.name === item.name && i.kind === item.kind && i.id !== item.id)
    .sort((a, b) => (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0) || a.variant.localeCompare(b.variant))
    .map((i) => ({ id: i.id, variant: i.variant, label: i.label, recommended: i.recommended, project: i.project, quality: i.quality, lines: i.lines }));
  const dependents = allItems(req).filter((i) => i.deps.features.includes(item.name) || i.deps.libs.includes(item.name))
    .map((i) => ({ id: i.id, name: i.name, variant: i.variant }));
  res.json({ ...item, versions: versionsOf(item.id), variants, dependents, docs: readDoc(item, item.version) });
});

function versionParam(req, item) {
  const v = Number(req.query.v) || item.version;
  return v >= 1 && v <= item.version ? v : null;
}

app.get('/api/items/:id/tree', requireRead, (req, res) => {
  const item = getItem(req.params.id, req);
  const v = item && versionParam(req, item);
  if (!v) return res.status(404).json({ error: 'not found' });
  const dir = versionDir(item.id, v);
  res.json(walkFiles(dir).map((f) => ({ path: f, size: fs.statSync(path.join(dir, f)).size })));
});

app.get('/api/items/:id/raw', requireRead, (req, res) => {
  const item = getItem(req.params.id, req);
  const v = item && versionParam(req, item);
  const p = v && safeFile(item.id, v, req.query.path);
  if (!p) return res.status(404).json({ error: 'not found' });
  if (req.query.download === '1') return res.download(p, path.basename(p));
  if (fs.statSync(p).size > 2e6) return res.status(413).json({ error: 'arquivo grande demais para visualizar' });
  res.type('text/plain; charset=utf-8').sendFile(p);
});

app.get('/api/items/:id/download', requireRead, (req, res) => {
  const item = getItem(req.params.id, req);
  const v = item && versionParam(req, item);
  if (!v) return res.status(404).json({ error: 'not found' });
  bumpDownloads(item.id);
  res.set('Content-Disposition', `attachment; filename="${item.name}-${item.variant}-v${v}.zip"`);
  res.type('application/zip').send(zipVersion(item, v));
});

app.patch('/api/items/:id', requireWrite, (req, res) => {
  const item = updateItem(req.params.id, req.body || {});
  if (!item) return res.status(404).json({ error: 'not found' });
  res.json(item);
});

app.delete('/api/items/:id', requireWrite, (req, res) => {
  if (!getItem(req.params.id, req)) return res.status(404).json({ error: 'not found' });
  deleteItem(req.params.id);
  res.json({ ok: true });
});

// ---------- Upload (zip ou pasta) ----------
const upload = multer({
  storage: multer.memoryStorage(),
  preservePath: true,
  limits: { fileSize: config.maxUploadMB * 1e6, files: 30000, fieldSize: 1e6 },
});

app.post('/api/upload', requireWrite, upload.any(), (req, res) => {
  const work = path.join(tmpDir(), crypto.randomBytes(8).toString('hex'));
  fs.mkdirSync(work, { recursive: true });
  try {
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: 'nenhum arquivo enviado' });
    const zips = files.filter((f) => f.fieldname === 'archive');
    if (zips.length) {
      for (const z of zips) extractZip(z.buffer, work);
    } else {
      const root = path.resolve(work);
      for (const f of files) {
        const rel = String(f.originalname).replace(/\\/g, '/');
        const target = path.resolve(root, rel);
        if (!target.startsWith(root + path.sep)) continue;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, f.buffer);
      }
    }
    const b = req.body || {};
    const hints = {};
    for (const k of ['kind', 'name', 'variant']) if (b[k]) hints[k] = String(b[k]).trim();
    if (hints.kind && !['feature', 'lib'].includes(hints.kind)) delete hints.kind;
    // root=1: a raiz enviada já é a variante (usado pelo CLI; não desce em pastas-envelope).
    hints.asRoot = b.root === '1';
    const variants = detectVariants(work, hints);
    if (!variants.length) {
      return res.status(400).json({ error: 'Nenhuma feature encontrada. Envie uma pasta com feature.json/lib.json ou client/server/shared, ou informe o nome.' });
    }
    const tags = String(b.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const results = variants.map((v) => importVariant(v, {
      changelog: String(b.changelog || '').slice(0, 4000), user: actorName(req), force: b.force === '1', tags,
    }));
    // Metadata enviada junto (CLI/site) vira override do item, mesmo que os arquivos não tenham mudado.
    const overrides = {};
    for (const k of ['summary', 'category', 'reusability', 'quality', 'project', 'notes', 'config']) if (b[k] != null && b[k] !== '') overrides[k] = b[k];
    const visibility = ['public', 'private'].includes(b.visibility) ? b.visibility : undefined;
    if (Object.keys(overrides).length || visibility) for (const r of results) if (r.id) updateItem(r.id, { overrides, visibility });
    res.json({ results });
  } catch (e) {
    res.status(400).json({ error: e.message });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

// ---------- Jogos ----------
const gameSlugOk = (s) => /^[a-z0-9-]{1,60}$/.test(String(s || ''));
app.get('/api/games', requireRead, (req, res) => res.json(gameList(allItems(req))));
// Gêneros da home com a contagem de jogos (os que não têm gênero ficam em "outros").
app.get('/api/genres', requireRead, (req, res) => {
  const games = gameList(allItems(req));
  const count = (g) => games.filter((x) => x.genre === g).length;
  res.json([...GENRES.map((g) => ({ ...g, games: count(g.slug) })), { slug: 'outros', name: 'Outros', blurb: 'Jogos ainda sem gênero', image: null, games: count('outros') }]);
});

// Thumbnail guardada no servidor (sem hotlink); sem imagem, placeholder com as iniciais.
app.get('/api/games/:slug/thumb', requireRead, (req, res) => {
  if (!gameSlugOk(req.params.slug)) return res.status(404).end();
  const p = thumbPath(req.params.slug);
  res.set('Cache-Control', 'private, max-age=86400');
  if (p) return res.sendFile(p);
  const g = gameList(allItems(req)).find((x) => x.slug === req.params.slug);
  res.type('image/svg+xml').send(PLACEHOLDER_SVG(g?.name || req.params.slug));
});

// Admin: nome do jogo e o jogo no Roblox. `game` aceita o link (roblox.com/games/<id>/…),
// o número do link ou o universeId; o servidor descobre o universeId e baixa o ícone na hora.
app.patch('/api/games/:slug', requireWrite, async (req, res) => {
  const slug = req.params.slug;
  if (!gameSlugOk(slug)) return res.status(400).json({ error: 'slug inválido' });
  const { name, genre } = req.body || {};
  const game = req.body?.game ?? req.body?.universeId;
  const patch = {};
  if (name) patch.name = String(name).slice(0, 80);
  if (genre !== undefined) { if (!isGenre(genre)) return res.status(400).json({ error: 'gênero inválido' }); patch.genre = genre; }
  if (game !== undefined && String(game).trim() === '') patch.universeId = null;
  setGame(slug, patch);
  let thumbError = null; let universeId = null;
  if (game !== undefined && String(game).trim()) {
    try {
      universeId = await resolveUniverseId(game);
      setGame(slug, { universeId });
      await fetchRobloxIcon(slug, universeId);
    } catch (e) { thumbError = e.message; }
  }
  res.json({ ok: true, universeId, thumbError });
});

// Admin: upload manual da thumbnail (png/jpg/webp, até 5 MB).
const imgUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5e6, files: 1 } });
app.post('/api/games/:slug/thumb', requireWrite, imgUpload.single('image'), (req, res) => {
  const slug = req.params.slug;
  if (!gameSlugOk(slug) || !req.file) return res.status(400).json({ error: 'envie uma imagem' });
  const b = req.file.buffer;
  const ext = b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg'
    : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'webp' : null;
  if (!ext) return res.status(400).json({ error: 'formato aceito: png, jpg ou webp' });
  saveThumb(slug, b, ext);
  res.json({ ok: true });
});

// Resolve uma ref (id, Nome/variante, lib:Nome/variante) para o item completo + versões. Usado pelo CLI.
app.get('/api/ref/*ref', requireRead, (req, res) => {
  const { item, candidates } = resolveRef([req.params.ref].flat().join('/'), req);
  if (!item) return res.status(candidates?.length ? 300 : 404).json({ error: candidates?.length ? 'ambiguous' : 'not found', candidates: (candidates || []).map((i) => ({ id: i.id, kind: i.kind, ref: `${i.name}/${i.variant}`, recommended: Boolean(i.recommended) })) });
  res.json({ ...item, versions: versionsOf(item.id) });
});

app.get('/api/whoami', requireRead, (req, res) => {
  if (req.user) return res.json({ type: 'user', name: req.user.username, scope: 'write' });
  if (req.apiKey) return res.json({ type: 'key', name: req.apiKey.name, scope: req.apiKey.scope });
  res.json({ type: 'guest', name: 'convidado', scope: 'read' });
});

// ---------- API keys (só pela sessão do site) ----------
app.get('/api/keys', requireAdmin, (_req, res) => {
  res.json(db.prepare('SELECT id, name, prefix, scope, created_at AS createdAt, last_used AS lastUsed FROM api_keys ORDER BY id DESC').all());
});
app.post('/api/keys', requireAdmin, (req, res) => res.json({ key: createApiKey(req.body?.name, req.body?.scope) }));
app.delete('/api/keys/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- IA ----------
app.use('/ai', ai);

// ---------- Front ----------
const nm = path.join(config.root, 'node_modules');
app.use('/vendor/marked', express.static(path.join(nm, 'marked/lib')));
app.use('/vendor/dompurify', express.static(path.join(nm, 'dompurify/dist')));
app.use('/vendor/hljs', express.static(path.join(nm, '@highlightjs/cdn-assets')));
app.use('/vendor/inter', express.static(path.join(nm, '@fontsource-variable/inter/files'), { maxAge: '30d' }));
app.use(express.static(path.join(config.root, 'public'), { index: 'index.html' }));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'arquivo grande demais' : 'erro interno' });
});

app.listen(config.port, config.host, () => {
  console.log(`Modux Library em http://${config.host}:${config.port}`);
});
