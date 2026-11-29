// Jogos de origem: agrupa variantes por projeto (source.project + identicalIn) e guarda as thumbnails no servidor.
import fs from 'node:fs';
import path from 'node:path';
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
    universeId: meta[slug]?.universeId || null,
    hasThumb: Boolean(meta[slug]?.thumb && fs.existsSync(path.join(THUMBS(), meta[slug].thumb))),
    variants: e.variants,
    features: e.features.size,
    origin: e.origin,
  })).sort((a, b) => b.variants - a.variants || a.name.localeCompare(b.name));
}

export function setGame(slug, patch) {
  const g = loadGames();
  g[slug] = { ...(g[slug] || {}), ...patch, updatedAt: Date.now() };
  saveGames(g);
  return g[slug];
}

export function thumbPath(slug) {
  const t = loadGames()[slug]?.thumb;
  const p = t && path.join(THUMBS(), t);
  return p && fs.existsSync(p) ? p : null;
}

export function saveThumb(slug, buf, ext = 'png') {
  fs.mkdirSync(THUMBS(), { recursive: true });
  const file = `${slugify(slug)}.${ext}`;
  fs.writeFileSync(path.join(THUMBS(), file), buf);
  setGame(slug, { thumb: file });
  return file;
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
  const img = Buffer.from(await (await fetch(url)).arrayBuffer());
  if (img.length < 100 || img.length > 5e6) throw new Error('imagem inválida');
  setGame(slug, { universeId: id });
  return saveThumb(slug, img, 'png');
}

export const PLACEHOLDER_SVG = (name) => {
  const initials = String(name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="64" fill="#181b20"/><text x="256" y="300" font-family="system-ui,sans-serif" font-size="180" font-weight="700" fill="#5c636d" text-anchor="middle">${initials || '?'}</text></svg>`;
};
