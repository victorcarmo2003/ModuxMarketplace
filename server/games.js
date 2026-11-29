// Jogos de origem: agrupa variantes por projeto (source.project + identicalIn) e guarda as thumbnails no servidor.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const FILE = () => path.join(config.dataDir, 'games.json');
const THUMBS = () => path.join(config.dataDir, 'thumbs');
const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Slugs de jogo de uma variante: o projeto de origem + os que tinham cópia idêntica.
export function gameSlugsOf(meta) {
  if (meta.noGame) return []; // ex.: o próprio framework, que não vem de um jogo
  const own = slugify(meta.sourceSlug || meta.project);
  return [...new Set([own, ...(meta.identicalIn || []).map(slugify)].filter(Boolean))];
}

export function loadGames() {
  try { return JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { return {}; }
}
function saveGames(g) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(g, null, 2));
}

const pretty = (slug) => slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Lista de jogos com contagens, a partir dos itens visíveis para quem pede. */
export function gameList(items) {
  const meta = loadGames();
  const names = {};
  for (const i of items) {
    const own = slugify(i.sourceSlug || i.project);
    if (own && i.project && !names[own]) names[own] = i.project;
  }
  const by = new Map();
  for (const i of items) {
    for (const g of i.games || []) {
      if (!by.has(g)) by.set(g, { variants: 0, features: new Set(), origin: 0 });
      const e = by.get(g);
      e.variants++;
      e.features.add(`${i.kind}:${i.name}`);
      if (g === slugify(i.sourceSlug || i.project)) e.origin++;
    }
  }
  return [...by].map(([slug, e]) => ({
    slug,
    name: meta[slug]?.name || names[slug] || pretty(slug),
    genre: genreOf(slug, meta),
    universeId: meta[slug]?.universeId || null,
    hasThumb: Boolean(thumbPath(slug)),
    variants: e.variants,
    features: e.features.size,
    origin: e.origin,
  })).sort((a, b) => b.variants - a.variants || a.name.localeCompare(b.name));
}

// Gêneros da home (imagem 1:1 em public/genres). "outros" = jogo sem gênero definido.
export const GENRES = [
  { slug: 'rpg', name: 'RPG', blurb: 'Combate, classes, progressão e mundos para explorar', image: '/genres/rpg.webp' },
  { slug: 'simulator', name: 'Simulator', blurb: 'Coleta, pets, upgrades e loops de clicar e evoluir', image: '/genres/simulator.webp' },
  { slug: 'fps', name: 'FPS', blurb: 'Armas, mira, rounds e câmera em primeira pessoa', image: '/genres/fps.webp' },
  { slug: 'tycoon', name: 'Tycoon', blurb: 'Economia, lojas, plots e construção de negócio', image: '/genres/tycoon.webp' },
];
const GENRE_SLUGS = new Set(GENRES.map((g) => g.slug));
// Palpite inicial para jogos óbvios; o admin troca na página do jogo.
const DEFAULT_GENRE = {
  'sell-hotdogs': 'tycoon', 'hotdog-park': 'tycoon', christmasempire: 'tycoon', 'christmas-factory': 'tycoon',
  taskforce: 'fps', shotgunfarmers: 'fps', 'forge-a-sword': 'simulator', animebreakers: 'simulator',
};
function genreOf(slug, meta) {
  const g = meta[slug]?.genre ?? DEFAULT_GENRE[slug];
  return GENRE_SLUGS.has(g) ? g : 'outros';
}
export const isGenre = (g) => g === 'outros' || GENRE_SLUGS.has(g);

export function setGame(slug, patch) {
  const g = loadGames();
  g[slug] = { ...(g[slug] || {}), ...patch, updatedAt: Date.now() };
  saveGames(g);
  return g[slug];
}

// Ícones genéricos que o Roblox devolve quando o jogo não tem ícone público (privado/não moderado).
// Tratados como "sem thumbnail" para cair no placeholder com iniciais.
const ROBLOX_PLACEHOLDERS = new Set(['88edbd4c22e4a1b7ef17bb94d78ebde1', '26de3a6f3be928df6691f27dc32575c9']);
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
const isPlaceholder = (buf) => ROBLOX_PLACEHOLDERS.has(md5(buf));
const realThumb = new Map(); // caminho -> bool (cache)

export function thumbPath(slug) {
  const t = loadGames()[slug]?.thumb;
  const p = t && path.join(THUMBS(), t);
  if (!p || !fs.existsSync(p)) return null;
  if (!realThumb.has(p)) realThumb.set(p, !isPlaceholder(fs.readFileSync(p)));
  return realThumb.get(p) ? p : null;
}

export function saveThumb(slug, buf, ext = 'png') {
  fs.mkdirSync(THUMBS(), { recursive: true });
  const file = `${slugify(slug)}.${ext}`;
  fs.writeFileSync(path.join(THUMBS(), file), buf);
  setGame(slug, { thumb: file });
  return file;
}

// Aceita o que o admin tiver em mãos: link do jogo (roblox.com/games/<placeId>/Nome),
// o número do link (placeId) ou o universeId. Devolve o universeId.
export async function resolveUniverseId(input) {
  const raw = String(input || '').trim();
  // "u:123" força o número como universeId (um número solto é tratado como o id do link, o placeId).
  const forced = raw.match(/^u(?:niverse)?\s*:\s*(\d+)$/i);
  if (forced) return forced[1];
  const fromUrl = raw.match(/roblox\.com\/(?:[a-z-]+\/)?games\/(\d+)/i);
  const id = fromUrl ? fromUrl[1] : raw.replace(/\D/g, '');
  if (!id) throw new Error('cole o link do jogo (roblox.com/games/…) ou o número dele');
  // O número do link é um placeId: converte. Se não for um place, pode já ser o universeId.
  try {
    const r = await fetch(`https://apis.roblox.com/universes/v1/places/${id}/universe`);
    if (r.ok) {
      const d = await r.json();
      if (d?.universeId) return String(d.universeId);
    }
  } catch {}
  if (fromUrl) throw new Error('não achei esse jogo no Roblox (o link está certo?)');
  return id;
}

// Baixa o ícone 512x512 pela API pública de thumbnails do Roblox e guarda localmente (sem hotlink).
export async function fetchRobloxIcon(slug, universeId) {
  const id = String(universeId).replace(/\D/g, '');
  if (!id) throw new Error('universeId inválido');
  const api = `https://thumbnails.roblox.com/v1/games/icons?universeIds=${id}&returnPolicy=PlaceHolder&size=512x512&format=Png&isCircular=false`;
  const meta = await (await fetch(api)).json();
  const url = meta?.data?.[0]?.imageUrl;
  if (!url || meta.data[0].state !== 'Completed') throw new Error(`sem ícone (${meta?.data?.[0]?.state || 'sem resposta'})`);
  const host = new URL(url).hostname;
  if (!/(^|\.)rbxcdn\.com$/.test(host)) throw new Error(`host inesperado: ${host}`);
  let img = Buffer.from(await (await fetch(url)).arrayBuffer());
  if (img.length < 100 || img.length > 5e6) throw new Error('imagem inválida');
  setGame(slug, { universeId: id });
  if (isPlaceholder(img)) {
    // Sem ícone público: tenta a primeira captura 16:9 do jogo.
    const shots = await (await fetch(`https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${id}&countPerUniverse=1&defaults=false&size=768x432&format=Png`)).json().catch(() => null);
    const shot = shots?.data?.[0]?.thumbnails?.[0];
    if (shot?.state === 'Completed' && /(^|\.)rbxcdn\.com$/.test(new URL(shot.imageUrl).hostname)) {
      img = Buffer.from(await (await fetch(shot.imageUrl)).arrayBuffer());
    }
    if (isPlaceholder(img) || img.length < 100) throw new Error('o jogo não tem ícone público (Roblox devolveu o padrão); envie uma imagem');
  }
  return saveThumb(slug, img, 'png');
}

// Placeholder com as iniciais sobre um gradiente com matiz próprio de cada jogo (estável pelo nome).
export const PLACEHOLDER_SVG = (name) => {
  const n = String(name || '?');
  const words = n.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : n.slice(0, 2)).toUpperCase().replace(/[^A-Z0-9]/g, '') || '?';
  let hash = 0;
  for (const ch of n) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const hue = hash % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 45% 26%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 50% 14%)"/></linearGradient></defs><rect width="512" height="512" rx="96" fill="url(#g)"/><text x="256" y="312" font-family="system-ui,Segoe UI,sans-serif" font-size="200" font-weight="700" fill="hsl(${hue} 70% 82%)" text-anchor="middle">${initials}</text></svg>`;
};
