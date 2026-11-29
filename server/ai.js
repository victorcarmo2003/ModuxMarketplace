// API pensada para agentes de IA: texto plano, uma linha por item, sem JSON verboso.
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { requireRead } from './auth.js';
import { allItems, resolveRef, readDoc, safeFile, versionDir, walkFiles, bumpDownloads } from './library.js';
import { filterItems, search } from './search.js';
import { gameList } from './games.js';

export const ai = Router();

const cut = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return n && s.length > n ? s.slice(0, n - 1) + '…' : s; };
const reuseCode = { generic: 'G', adaptable: 'A', 'game-specific': 'S' };

// Linha compacta: id kind Nome/variante cat reuse qN NL | resumo
function line(i, full) {
  return `${i.id} ${({ lib: 'L', framework: 'M' })[i.kind] || 'F'} ${i.name}/${i.variant}${i.recommended ? '*' : i.tier === 'reference' ? '~' : ''} ${i.category} ${reuseCode[i.reusability] || '?'} q${i.quality || 0} ${i.lines}L | ${cut(i.summary, full ? 0 : 110)}`;
}
const HEADER = '# id kind(F=feature,L=lib,M=framework) Name/variant(*=recommended,~=game reference) category reuse(G=generic,A=adaptable,S=game-specific) quality lines | summary';

function sendList(req, res, items, defLimit = 25) {
  const limit = Math.min(Number(req.query.limit) || defLimit, 1000);
  const offset = Number(req.query.offset) || 0;
  const page = items.slice(offset, offset + limit);
  if (req.query.format === 'json') return res.json({ total: items.length, items: page.map(slim) });
  const more = items.length > offset + limit ? `\n# +${items.length - offset - limit} more: &offset=${offset + limit}` : '';
  res.type('text/plain').send(`${HEADER}\n# total ${items.length}\n${page.map((i) => line(i, req.query.full === '1')).join('\n')}${more}\n`);
}

const slim = (i) => ({ id: i.id, kind: i.kind, name: i.name, variant: i.variant, category: i.category, reusability: i.reusability, quality: i.quality, lines: i.lines, summary: i.summary, tags: i.tags });

ai.get('/catalog', requireRead, (req, res) => {
  sendList(req, res, filterItems(allItems(req), req.query), 1000);
});

ai.get('/search', requireRead, (req, res) => {
  sendList(req, res, search(filterItems(allItems(req), req.query), req.query.q || ''));
});

// Contagens por faceta — para a IA saber o que existe antes de buscar.
ai.get('/facets', requireRead, (req, res) => {
  const count = (fn) => {
    const m = new Map();
    for (const i of allItems(req)) for (const v of [fn(i)].flat()) if (v) m.set(v, (m.get(v) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(' ');
  };
  res.type('text/plain').send([
    `kind: ${count((i) => i.kind)}`, `category: ${count((i) => i.category)}`,
    `reusability: ${count((i) => i.reusability)}`, `game: ${count((i) => i.games)}`,
    `tag: ${count((i) => i.tags)}`,
  ].join('\n') + '\n');
});

// Jogos de origem: slug nome variantes features. Filtre com /ai/search?game=<slug>.
ai.get('/games', requireRead, (req, res) => {
  const rows = gameList(allItems(req)).map((g) => `${g.slug} | ${g.name} | ${g.variants} variants, ${g.features} features`);
  res.type('text/plain').send(`# slug | name | counts  (use /ai/search?game=<slug>)\n${rows.join('\n')}\n`);
});

function withItem(handler) {
  return (req, res) => {
    const ref = Array.isArray(req.params.ref) ? req.params.ref.join('/') : req.params.ref;
    const { item, candidates } = resolveRef(ref, req);
    if (!item) {
      if (candidates?.length) {
        // Mesmo nome em tipos diferentes (ex.: feature Net e lib Net): uma linha por tipo, com a ★ de cada.
        const kinds = [...new Set(candidates.map((i) => i.kind))];
        if (kinds.length > 1) {
          const rows = kinds.map((k) => {
            const vs = candidates.filter((i) => i.kind === k);
            const rec = vs.find((i) => i.recommended) || vs[0];
            return `${k}:${rec.name}  (★ ${rec.variant}, ${vs.length} variante${vs.length > 1 ? 's' : ''}) -> ${k}:${rec.name}`;
          });
          return res.status(300).type('text/plain').send(`# "${candidates[0].name}" existe como ${kinds.join(' e ')}. Escolha o tipo:\n${rows.join('\n')}\n`);
        }
        return res.status(300).type('text/plain').send(`# ambiguous, pick one:\n${candidates.map((i) => line(i)).join('\n')}\n`);
      }
      return res.status(404).type('text/plain').send('404 not found\n');
    }
    const v = Number(req.query.v) || item.version;
    if (v < 1 || v > item.version) return res.status(404).type('text/plain').send('404 version\n');
    handler(req, res, item, v);
  };
}

ai.get('/item/*ref', requireRead, withItem((req, res, i, v) => {
  const d = i.deps;
  const j = (a) => (a.length ? a.join(', ') : '-');
  const out = [
    `${i.id} ${i.kind} ${i.name}/${i.variant} v${v}/${i.version} ${i.category} ${i.reusability} q${i.quality} ${i.files}f ${i.lines}L sides:${i.sides.join(',')}`,
    `project: ${i.project}${i.sourcePath ? ` (${i.sourcePath})` : ''}`,
    `summary: ${cut(i.summary)}`,
  ];
  if (i.tags.length) out.push(`tags: ${i.tags.join(', ')}`);
  out.push(`deps.features: ${j(d.features)}`, `deps.libs: ${j(d.libs)}`, `deps.packages: ${j(d.packages)}`);
  if (d.settings.length) out.push(`deps.settings: ${j(d.settings)}`);
  if (d.assets.length) out.push(`deps.assets: ${j(d.assets)}`);
  if (d.tagsAttributes.length) out.push(`deps.tags/attrs: ${j(d.tagsAttributes)}`);
  if (d.projectJson) out.push(`projectJson: ${cut(d.projectJson)}`);
  if (i.modules.length) out.push(`modules: ${i.modules.map((m) => `${m.name}(${(m.kind || '')[0] || '?'}/${m.side || '?'})`).join(', ')}`);
  if (i.publicApi.length) out.push('api:', ...i.publicApi.map((a) => `- ${a}`));
  if (i.config) out.push(`config: ${cut(i.config)}`);
  if (i.notes && req.query.notes !== '0') out.push(`notes: ${cut(i.notes)}`);
  const sibs = allItems(req).filter((x) => x.name === i.name && x.kind === i.kind && x.id !== i.id);
  if (i.recommended || i.reason) out.push(`variant: ${i.recommended ? 'recommended. ' : ''}${cut(i.reason)}`);
  if (i.identicalIn?.length) out.push(`identical in: ${i.identicalIn.join(', ')}`);
  if (sibs.length) out.push(`other variants: ${sibs.map((x) => `${x.variant}${x.recommended ? '*' : ''}#${x.id} q${x.quality}`).join(', ')}`);
  const docs = readDoc(i, v);
  if (Object.keys(docs).length) out.push(`docs: ${Object.keys(docs).join(', ')} (GET /ai/readme/${i.id})`);
  if (req.query.files !== '0') {
    const dir = versionDir(i.id, v);
    out.push('files:', ...walkFiles(dir).map((f) => {
      const txt = fs.readFileSync(path.join(dir, f), 'utf8');
      return `- ${f} ${txt.split('\n').length}L`;
    }));
  }
  res.type('text/plain').send(out.join('\n') + '\n');
}));

ai.get('/readme/*ref', requireRead, withItem((_req, res, i, v) => {
  const docs = readDoc(i, v);
  const body = Object.entries(docs).map(([n, t]) => `<!-- ${n} -->\n${t.trim()}`).join('\n\n');
  res.type('text/plain').send(body ? body + '\n' : '# sem README\n');
}));

ai.get('/file/*ref', requireRead, withItem((req, res, i, v) => {
  const p = safeFile(i.id, v, req.query.path);
  if (!p) return res.status(404).type('text/plain').send('404 file. See /ai/item/<ref> for file list\n');
  res.type('text/plain').sendFile(p);
}));

// Todos os arquivos de código concatenados num único request. ?ext=luau,json  ?side=server
ai.get('/bundle/*ref', requireRead, withItem((req, res, i, v) => {
  const exts = String(req.query.ext || 'luau,lua').split(',').map((e) => '.' + e.trim().replace(/^\./, ''));
  const side = req.query.side ? String(req.query.side) : null;
  const dir = versionDir(i.id, v);
  const parts = [];
  for (const f of walkFiles(dir)) {
    if (!exts.includes(path.extname(f).toLowerCase())) continue;
    if (side && !f.startsWith(side + '/')) continue;
    parts.push(`=== ${f}\n${fs.readFileSync(path.join(dir, f), 'utf8').trimEnd()}`);
  }
  res.type('text/plain').send(`# ${i.name}/${i.variant} v${v}\n${parts.join('\n')}\n`);
}));

// Usado pelo CLI: metadata + arquivos em base64 num único JSON (sem precisar de unzip).
ai.get('/pull/*ref', requireRead, withItem((_req, res, i, v) => {
  const dir = versionDir(i.id, v);
  const files = walkFiles(dir).map((f) => ({ path: f, b64: fs.readFileSync(path.join(dir, f)).toString('base64') }));
  bumpDownloads(i.id);
  res.json({
    id: i.id, kind: i.kind, name: i.name, variant: i.variant, version: v, latest: i.version,
    sourcePath: i.sourcePath, deps: i.deps, games: i.games || [], recommended: Boolean(i.recommended), files,
  });
}));

// Escolhe a variante de uma dependência: a do mesmo jogo (origem antes de identicalIn), senão a recomendada,
// senão a única. Usado por `mdx add --deps`.  /ai/pick?kind=feature&name=Profile&games=sell-hotdogs,taskforce
ai.get('/pick', requireRead, (req, res) => {
  const kind = String(req.query.kind || 'feature');
  const name = String(req.query.name || '').toLowerCase();
  const games = String(req.query.games || '').split(',').map((g) => g.trim()).filter(Boolean);
  const cands = allItems(req).filter((i) => i.kind === kind && i.name.toLowerCase() === name);
  if (!cands.length) {
    const hidden = allItems().some((i) => i.kind === kind && i.name.toLowerCase() === name);
    return res.status(404).json({ error: hidden ? `${kind}:${req.query.name} é privada (precisa de API key)` : `${kind}:${req.query.name} não existe` });
  }
  const pick = (item, why) => res.json({ ref: `${item.kind}:${item.name}/${item.variant}`, why });
  for (const g of games) {
    const origin = cands.find((i) => i.games?.[0] === g);
    if (origin) return pick(origin, `mesmo jogo (${g})`);
    const ident = cands.find((i) => i.games?.includes(g));
    if (ident) return pick(ident, `idêntica no jogo ${g}`);
  }
  const rec = cands.filter((i) => i.recommended);
  if (rec.length === 1) return pick(rec[0], 'recomendada');
  if (cands.length === 1) return pick(cands[0], 'única variante');
  res.status(300).json({ error: 'ambígua', candidates: cands.map((i) => ({ id: i.id, kind: i.kind, ref: `${i.name}/${i.variant}${i.recommended ? '*' : ''}` })) });
});

// wally.<jogo>.toml de referência (vem junto do item Framework Modux). Usado por `mdx add --wally`.
ai.get('/wally/:game', requireRead, (req, res) => {
  const game = String(req.params.game || '');
  if (!/^[a-z0-9-]{1,60}$/.test(game)) return res.status(400).type('text/plain').send('jogo inválido\n');
  const fw = allItems(req).find((i) => i.kind === 'framework');
  const p = fw && safeFile(fw.id, fw.version, `wally/wally.${game}.toml`);
  if (!p) return res.status(404).type('text/plain').send(`sem wally.${game}.toml\n`);
  res.type('text/plain').sendFile(p);
});

export function llmsTxt(origin) {
  return `# Modux Library
> Marketplace de sistemas prontos para jogos Roblox em Luau (framework Modux, arquitetura feature-based: <Feature>/{client,server,shared}).
> Centenas de features e libs reutilizáveis (câmera, combate, economia, inventário, UI, rede, dados, NPC, rounds, monetização…), com variantes curadas, API pública documentada, dependências e download direto para src/ via CLI.
> Acesso ao catálogo: senha de convidado (semanal) ou API key. Este guia é público.
> Respostas em text/plain compacto. Auth: \`Authorization: Bearer <api key>\` ou, como convidado, \`POST ${origin}/api/guest {"password":"<senha da semana>"}\` e depois o header \`x-mx-guest: <token>\` (vale 7 dias).

## Fluxo recomendado (economiza tokens)
1. GET ${origin}/ai/search?q=<termos>&limit=10   -> linhas "id kind Name/variant category reuse quality lines | summary"
2. GET ${origin}/ai/item/<ref>                 -> metadata completa: deps, API pública, módulos, lista de arquivos
3. GET ${origin}/ai/file/<ref>?path=<arquivo>  -> um arquivo
   GET ${origin}/ai/bundle/<ref>?side=server   -> todo o código .luau concatenado (caro: use só se precisar)

Documentação completa (CLI, integração no projeto, deps/wally, admin, FAQ): ${origin}/docs.md

## CLI \`mdx\` (baixa direto para src/ do projeto)
npm i -g ${origin}/cli/mdx-cli.tgz
mdx login ${origin} --guest XXXX-XXXX     (ou: mdx login ${origin} <api-key>)
mdx search --game last-train              mdx add Camera/shake --deps --wally
mdx                                       (interface interativa no terminal)

## Endpoints
- /ai/search?q=&kind=feature|lib&cat=&reuse=generic,adaptable&minq=3&tag=&game=<slug>&side=&limit=25&offset=0&full=1&format=json
- /ai/catalog  (mesmos filtros, sem q; até 1000 linhas)
- /ai/facets   (categorias, jogos, tags e contagens)
- /ai/games    (jogos de origem: slug, nome, contagens)
- /ai/item/<ref>?v=&files=0&notes=0
- /ai/readme/<ref>?v=
- /ai/file/<ref>?path=&v=
- /ai/bundle/<ref>?ext=luau,json&side=client|server|shared&v=
- /api/items/<id>/download?v=  (zip da variante, pasta raiz = nome da feature)

<ref> = id numérico | Name/variant | feature:Name/variant | Name (se só houver uma variante; senão HTTP 300 lista as opções)
reuse: G=generic, A=adaptable, S=game-specific. quality 1-5 (5 = limpo e portável).
`;
}
