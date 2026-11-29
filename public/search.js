// Compartilhado entre front e back. Busca em memória: tokeniza, pontua por campo, exige que todos os termos apareçam em algum campo.
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const FIELDS = [
  ['name', 8], ['variant', 3], ['tags', 4], ['category', 3], ['project', 2],
  ['summary', 2], ['api', 1], ['modules', 1], ['deps', 1], ['notes', 0.5],
];

const LOOSE = new Set(['name', 'variant', 'tags']);
const wordStart = (v, t) => {
  let i = v.indexOf(t);
  while (i !== -1) {
    if (i === 0 || !/[a-z0-9]/.test(v[i - 1])) return true;
    i = v.indexOf(t, i + 1);
  }
  return false;
};

const index = new WeakMap();
function docOf(item) {
  let d = index.get(item);
  if (!d) {
    d = {
      name: norm(item.name), variant: norm(item.variant), tags: norm(item.tags.join(' ')),
      category: norm(item.category), project: norm([item.project, ...(item.games || [])].join(' ')), summary: norm(item.summary),
      api: norm(item.publicApi.join(' ')), modules: norm(item.modules.map((m) => m.name).join(' ')),
      deps: norm([...item.deps.features, ...item.deps.libs, ...item.deps.packages].join(' ')),
      notes: norm(item.notes),
    };
    index.set(item, d);
  }
  return d;
}

export function filterItems(items, f = {}) {
  const list = (v) => (v ? String(v).split(',').map((x) => norm(x.trim())).filter(Boolean) : []);
  const kinds = list(f.kind); const cats = list(f.cat); const reuse = list(f.reuse);
  const tags = list(f.tag); const projects = list(f.project); const sides = list(f.side);
  const games = list(f.game);
  const tiers = list(f.tier); // recommended | alternative | reference
  const minQ = Number(f.minq) || 0;
  return items.filter((i) => (!kinds.length || kinds.includes(i.kind))
    && (!tiers.length || tiers.includes(i.tier))
    && (!games.length || games.some((g) => (i.games || []).includes(g)))
    && (!cats.length || cats.includes(norm(i.category)))
    && (!reuse.length || reuse.includes(norm(i.reusability)))
    && (!projects.length || projects.includes(norm(i.project)) || projects.includes(i.variant))
    && (!sides.length || sides.every((s) => i.sides.includes(s)))
    && (!tags.length || tags.every((t) => i.tags.some((x) => norm(x) === t)))
    && (i.quality || 0) >= minQ);
}

export function search(items, q) {
  const terms = norm(q).split(/[\s,]+/).filter(Boolean);
  if (!terms.length) return items;
  const scored = [];
  for (const item of items) {
    const d = docOf(item);
    let score = 0;
    let ok = true;
    for (const t of terms) {
      let best = 0;
      for (const [f, w] of FIELDS) {
        const v = d[f];
        if (!v) continue;
        if (v === t) best = Math.max(best, w * 3);
        else if (v.startsWith(t)) best = Math.max(best, w * 2);
        // Nome/variante/tags casam em qualquer posição; texto longo só no começo de palavra
        // (senão "net" casaria "internet", "cabinet"…).
        else if (LOOSE.has(f) ? v.includes(t) : wordStart(v, t)) best = Math.max(best, w);
      }
      if (!best) { ok = false; break; }
      score += best;
    }
    if (ok) scored.push([score + (item.quality || 0) * 0.1, item]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((s) => s[1]);
}
