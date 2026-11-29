import { marked } from '/vendor/marked/marked.esm.js';
import DOMPurify from '/vendor/dompurify/purify.es.mjs';
import { search, filterItems } from '/search.js';

// ---------- helpers ----------
const $app = document.getElementById('app');
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // só usado com DOMPurify
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const svg = (d, s = 16) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('width', s); el.setAttribute('height', s); el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('fill', 'none'); el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '2');
  el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
  el.innerHTML = d; return el;
};
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  upload: '<path d="M12 15V3m0 0-4 4m4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  download: '<path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3m-3 3 3 3m-6 0 2 2"/>',
  terminal: '<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7"/><path d="M12 17h.01"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'x-mx': '1', ...(opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : {}), ...opts.headers },
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  if ((res.status === 401 || res.status === 403) && path !== '/api/login' && state.me?.role === 'guest') {
    location.hash = '#/login'; throw new Error('Entre como admin para isso');
  }
  if (res.status === 401 && path !== '/api/login') { state.me = null; render(); throw new Error('login required'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}

let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400);
}
const fmtDate = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtNum = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace('.0', '') + 'k' : String(n || 0));
const REUSE = { generic: ['G', 'genérico'], adaptable: ['A', 'adaptável'], 'game-specific': ['S', 'específico'] };
const reuseChip = (r) => h('span', { class: `chip ${REUSE[r]?.[0] || ''}`, title: 'Reusabilidade' }, REUSE[r]?.[1] || r);
const dots = (q) => h('span', { class: 'dots', title: `Qualidade ${q || 0}/5` }, [1, 2, 3, 4, 5].map((i) => h('i', { class: i <= q ? 'on' : '' })));
const md = (src) => h('div', { class: 'md', html: DOMPurify.sanitize(marked.parse(src || '')) });
// replaceChildren que ignora false/null/undefined (evita "false"/"null" escritos na tela).
const setKids = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

// ---------- estado ----------
const LS = 'mx.prefs';
const prefs = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } })();
const savePrefs = () => { try { localStorage.setItem(LS, JSON.stringify(prefs)); } catch {} };

const state = {
  me: undefined,
  items: [],
  q: '',
  f: { kind: '', cat: new Set(), reuse: new Set(), game: new Set(), tag: new Set(), side: new Set(), minq: 0 },
  showRefs: false, // variantes "referência de jogo" (específicas e não recomendadas) ficam escondidas por padrão
  games: [],
  sort: prefs.sort || 'relevance',
  view: prefs.view || 'grid',
  expanded: new Set(),
  homeScroll: 0,
};

// ---------- roteamento ----------
// #/pagina/id/aba?filtros  (os filtros da busca ficam na URL: dá para voltar e compartilhar)
function route() {
  const [p, qs = ''] = location.hash.slice(1).split('?');
  const [, page, id, tab] = (p || '/').split('/');
  return { page: page || 'home', id, tab, qs };
}
let lastQs = null;
function applyQs(qs) {
  const u = new URLSearchParams(qs);
  const f = state.f;
  state.q = u.get('q') || '';
  f.kind = u.get('kind') || '';
  f.minq = Number(u.get('minq')) || 0;
  for (const k of ['cat', 'reuse', 'game', 'tag', 'side']) f[k] = new Set((u.get(k) || '').split(',').filter(Boolean));
  state.showRefs = u.get('refs') === '1';
  lastQs = qs;
}
function syncUrl() {
  const r = route();
  if (r.page !== 'home') return;
  const f = state.f; const u = new URLSearchParams();
  if (state.q) u.set('q', state.q);
  if (f.kind) u.set('kind', f.kind);
  if (f.minq) u.set('minq', f.minq);
  for (const k of ['cat', 'reuse', 'game', 'tag', 'side']) if (f[k].size) u.set(k, [...f[k]].join(','));
  if (state.showRefs) u.set('refs', '1');
  const qs = u.toString();
  lastQs = qs;
  history.replaceState(null, '', `#/${qs ? `?${qs}` : ''}`);
}
window.addEventListener('hashchange', (e) => {
  if (/#\/?(\?|$)/.test(new URL(e.oldURL).hash || '#/')) state.homeScroll = window.scrollY;
  render();
});

async function boot() {
  try { state.me = await api('/api/me'); } catch { state.me = null; }
  if (state.me) await loadItems();
  render();
}
async function loadItems() {
  [state.items, state.games] = await Promise.all([api('/api/items'), api('/api/games')]);
}
const gameName = (slug) => state.games.find((g) => g.slug === slug)?.name || slug;
const thumbUrl = (slug) => `/api/games/${encodeURIComponent(slug)}/thumb`;

const isGuest = () => state.me?.role === 'guest';
const TIER = { recommended: 0, alternative: 1, reference: 2 };
const byTier = (a, b) => TIER[a.tier] - TIER[b.tier] || (b.quality || 0) - (a.quality || 0) || a.variant.localeCompare(b.variant);
// Todas as variantes de uma feature (kind + nome), ★ primeiro.
const variantsOf = (it) => state.items.filter((x) => x.kind === it.kind && x.name === it.name).sort(byTier);

function render() {
  const r = route();
  if (!state.me || r.page === 'login') return renderLogin();
  $app.replaceChildren(topbar(r));
  if (r.page === 'item') renderItem(r.id, r.tab || 'overview');
  else if (r.page === 'keys') renderKeys();
  else if (r.page === 'docs') renderDocs(r.id);
  else if (r.page === 'games') renderGames();
  else if (r.page === 'game') { state.f.game = new Set([decodeURIComponent(r.id || '')]); state.inGame = true; renderHome(); }
  else {
    if (r.qs !== lastQs || state.inGame) { applyQs(r.qs); state.inGame = false; }
    renderHome();
    if (state.homeScroll) { const y = state.homeScroll; state.homeScroll = 0; requestAnimationFrame(() => window.scrollTo(0, y)); }
  }
}

// ---------- login ----------
function renderLogin() {
  // Convidado: senha da semana (o admin compartilha).
  const gErr = h('div', { class: 'err' });
  const gPass = h('input', { class: 'input mono', name: 'guest', placeholder: 'XXXX-XXXX', autocomplete: 'off', required: true, autofocus: !isGuest(), style: 'text-transform:uppercase;letter-spacing:.08em' });
  const gBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Entrar como convidado');
  const guestForm = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); gBtn.disabled = true; gErr.textContent = '';
      try {
        await api('/api/guest', { method: 'POST', body: { password: gPass.value } });
        await boot(); location.hash = '#/';
      } catch (ex) { gErr.textContent = ex.message; gBtn.disabled = false; }
    },
  },
  h('div', { class: 'logo' }, h('b', {}, 'M'), h('span', {}, 'Modux Library')),
  h('h1', {}, 'Acesso de convidado'),
  h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'Digite a senha desta semana. Ela muda toda segunda-feira; peça ao administrador.'),
  h('label', { class: 'field' }, 'Senha da semana', gPass),
  gErr, gBtn);

  const err = h('div', { class: 'err' });
  const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', required: true });
  const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Entrar');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault(); btn.disabled = true; err.textContent = '';
      try {
        state.me = await api('/api/login', { method: 'POST', body: { username: user.value, password: pass.value } });
        await loadItems(); location.hash = '#/'; render();
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    },
  },
  h('h1', {}, 'Administrador'),
  h('label', { class: 'field' }, 'Usuário', user),
  h('label', { class: 'field' }, 'Senha', pass),
  err, btn,
  isGuest() && h('a', { href: '#/', class: 'muted', style: 'text-align:center;font-size:13px' }, 'Continuar como convidado'));
  $app.replaceChildren(h('div', { class: 'login', style: 'gap:16px;align-content:center' },
    !isGuest() && guestForm,
    h('details', { class: 'admin-login', open: isGuest() || undefined }, h('summary', {}, 'Entrar como administrador'), form)));
}

// ---------- topo ----------
let searchInput;
function topbar(r) {
  searchInput = h('input', {
    class: 'input', type: 'search', placeholder: 'Buscar features, APIs, jogos…', value: state.q, 'aria-label': 'Buscar',
    oninput: (e) => {
      state.q = e.target.value;
      if (route().page !== 'home') { location.hash = '#/'; return; }
      renderResults(); syncUrl();
    },
  });
  const isAdmin = state.me.role === 'admin';
  const nav = (href, label, on) => h('a', { href, class: on ? 'on' : '' }, label);
  return h('header', { class: 'top' },
    h('a', { class: 'logo', href: '#/' }, h('b', {}, 'M'), h('span', {}, 'Modux')),
    h('nav', { class: 'topnav' },
      nav('#/', 'Explorar', r.page === 'home' || r.page === 'item'),
      nav('#/games', 'Jogos', r.page === 'games' || r.page === 'game'),
      nav('#/docs', 'Ajuda', r.page === 'docs')),
    h('div', { class: 'search' }, svg(ICON.search), searchInput, h('kbd', {}, '/')),
    h('div', { class: 'top-actions' },
      h('button', { class: 'btn', onclick: () => openCli(), title: 'Instalar o CLI' }, svg(ICON.terminal), h('span', { class: 'hide-sm' }, 'CLI')),
      isAdmin && h('button', { class: 'btn primary', onclick: () => openUpload() }, svg(ICON.upload), h('span', { class: 'hide-sm' }, 'Enviar')),
      accountMenu()));
}

// Menu da conta: agrupa API para IA, entrar como admin e sair.
function accountMenu() {
  const label = isGuest() ? 'convidado' : state.me.username;
  const menu = h('div', { class: 'menu', hidden: true },
    h('div', { class: 'menu-head' }, h('b', {}, label), h('span', {}, isGuest() ? 'só leitura' : 'administrador')),
    h('a', { href: '#/keys' }, svg(ICON.key, 15), 'API para IA'),
    h('a', { href: '#/docs' }, svg(ICON.help, 15), 'Ajuda e documentação'),
    isGuest() && h('a', { href: '#/login' }, svg(ICON.upload, 15), 'Entrar como admin'),
    h('button', { onclick: async () => { await api('/api/logout', { method: 'POST' }); await boot(); } }, 'Sair'));
  const btn = h('button', {
    class: 'btn ghost acct', 'aria-haspopup': 'menu',
    onclick: (e) => {
      e.stopPropagation(); menu.hidden = !menu.hidden;
      if (!menu.hidden) setTimeout(() => document.addEventListener('click', () => { menu.hidden = true; }, { once: true }));
    },
  }, h('span', { class: 'avatar' }, label[0].toUpperCase()), h('span', { class: 'hide-sm' }, label), '▾');
  return h('div', { class: 'acct-wrap' }, btn, menu);
}
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) { e.preventDefault(); searchInput?.focus(); }
  if (e.key === 'Escape') document.querySelector('.modal-bg')?.remove();
});

// ---------- explorar ----------
// Busca nas variantes (respeitando os filtros) e agrupa por feature: um card por kind+nome.
function query() {
  const f = state.f;
  let list = filterItems(state.items, {
    kind: f.kind, cat: [...f.cat].join(','), reuse: [...f.reuse].join(','),
    tag: [...f.tag].join(','), side: [...f.side].join(','), game: [...f.game].join(','), minq: f.minq,
    tier: state.showRefs ? '' : 'recommended,alternative',
  });
  list = search(list, state.q);
  const groups = new Map();
  for (const i of list) {
    const key = `${i.kind}:${i.name}`;
    if (!groups.has(key)) groups.set(key, { key, kind: i.kind, name: i.name, hits: [] });
    groups.get(key).hits.push(i);
  }
  const out = [...groups.values()].map((g) => {
    const all = variantsOf(g.hits[0]);
    // Sem busca, o card mostra a ★; com busca, a variante que bateu melhor.
    // Se a busca casou o próprio nome da feature, todas as variantes empatam: mostra a ★.
    const nameHit = state.q && state.q.trim().toLowerCase().split(/\s+/).every((t) => g.name.toLowerCase().includes(t));
    const hit = state.q && !nameHit ? g.hits[0] : (g.hits.find((x) => x.recommended) || [...g.hits].sort(byTier)[0]);
    const shown = state.showRefs ? all : all.filter((x) => x.tier !== 'reference' || x.recommended);
    return { ...g, all, shown, hit };
  });
  const by = {
    name: (a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind),
    quality: (a, b) => (b.hit.quality || 0) - (a.hit.quality || 0) || a.name.localeCompare(b.name),
    updated: (a, b) => b.hit.updatedAt - a.hit.updatedAt,
    variants: (a, b) => b.shown.length - a.shown.length || a.name.localeCompare(b.name),
  }[state.sort === 'relevance' && !state.q ? 'name' : state.sort];
  if (by) out.sort(by);
  return { groups: out, variants: list.length };
}

function counts(items, fn) {
  const m = new Map();
  for (const i of items) for (const v of [fn(i)].flat()) if (v) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]));
}
const refresh = () => { renderHome(); syncUrl(); };

function facet(title, key, entries, label = (x) => x, limit = 8) {
  const set = state.f[key];
  const open = state.expanded.has(key);
  const shown = open ? entries : entries.slice(0, limit);
  return [
    h('h4', {}, title, set.size ? h('button', { onclick: () => { set.clear(); refresh(); } }, 'limpar') : null),
    h('div', { class: 'facet' },
      shown.map(([v, n]) => h('button', {
        class: set.has(v) ? 'on' : '',
        onclick: () => { set.has(v) ? set.delete(v) : set.add(v); refresh(); },
      }, h('span', {}, label(v)), h('span', {}, n))),
      entries.length > limit && h('button', { class: 'more', onclick: () => { open ? state.expanded.delete(key) : state.expanded.add(key); renderHome(); } },
        h('span', {}, open ? 'mostrar menos' : `+${entries.length - limit} mais`), h('span')),
    ),
  ];
}

function renderHome() {
  // Facetas contam features (um por nome), não variantes.
  const base = state.items.filter((i) => state.showRefs || i.tier !== 'reference' || i.recommended);
  const uniq = (fn) => {
    const m = new Map();
    for (const i of base) for (const v of [fn(i)].flat()) if (v) { if (!m.has(v)) m.set(v, new Set()); m.get(v).add(`${i.kind}:${i.name}`); }
    return [...m].map(([k, s]) => [k, s.size]).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]));
  };
  const f = state.f;
  const refCount = state.items.filter((i) => i.tier === 'reference' && !i.recommended).length;
  const more = ['reuse', 'side', 'tag'].some((k) => f[k].size);
  const side = h('aside', { class: 'side' },
    h('div', { class: 'seg' }, [['', 'Tudo'], ['feature', 'Features'], ['lib', 'Libs']].map(([v, l]) =>
      h('button', { class: f.kind === v ? 'on' : '', onclick: () => { f.kind = v; refresh(); } }, l))),
    facet('Categoria', 'cat', uniq((i) => i.category)),
    facet('Jogo', 'game', uniq((i) => i.games), gameName, 6),
    h('h4', {}, 'Qualidade mínima'),
    h('div', { class: 'seg' }, [0, 3, 4, 5].map((q) =>
      h('button', { class: f.minq === q ? 'on' : '', onclick: () => { f.minq = q; refresh(); } }, q ? `${q}+` : 'Todas'))),
    h('label', { class: 'toggle', title: 'Variantes específicas de um jogo (schemas, payloads, versões acopladas). Servem de exemplo, não para plugar direto.' },
      h('input', { type: 'checkbox', checked: state.showRefs || undefined, onchange: (e) => { state.showRefs = e.target.checked; refresh(); } }),
      h('span', {}, 'Mostrar referências de jogo', h('small', {}, ` ${refCount}`))),
    h('details', { class: 'more-filters', open: more || undefined },
      h('summary', {}, 'Mais filtros'),
      facet('Reusabilidade', 'reuse', uniq((i) => i.reusability), (v) => REUSE[v]?.[1] || v),
      facet('Lado', 'side', uniq((i) => i.sides)),
      facet('Packages e libs', 'tag', uniq((i) => i.tags), (v) => v, 6)),
  );
  const main = h('main', { class: 'main' }, h('div', { id: 'results' }));
  const shell = h('div', { class: 'shell' }, side, main);
  $app.querySelector('.shell')?.remove();
  $app.append(shell);
  renderResults();
}

function renderResults() {
  const box = document.getElementById('results');
  if (!box) return;
  if (!state.items.length) {
    // Catálogo vazio: orienta a enviar a primeira feature em vez de mostrar "0 sistemas de 0 jogos".
    const isAdmin = state.me.role === 'admin';
    setKids(box, h('section', { class: 'empty-cat' },
      h('h1', {}, 'Catálogo vazio'),
      isAdmin
        ? [h('p', { class: 'muted' }, 'Envie as features que quiser publicar: uma pasta com client/server/shared (ou feature.json), um .zip, ou várias de uma vez.'),
          h('div', { class: 'empty-actions' },
            h('button', { class: 'btn primary', onclick: () => openUpload() }, svg(ICON.upload), 'Enviar feature'),
            h('button', { class: 'btn', onclick: () => copy('mdx push src/<Nome> --summary "..." --category <cat>', 'Comando copiado') }, svg(ICON.terminal), 'Copiar comando mdx push')),
          h('p', { class: 'faint', style: 'font-size:13px' }, 'Pelo CLI: mdx push src/<Nome> --variant <var> --summary "..." --category <cat> --tags a,b (API key de escrita).')]
        : h('p', { class: 'muted' }, 'Ainda não há features publicadas. Volte em breve.')));
    return;
  }
  const { groups, variants } = query();
  const f = state.f;
  const active = [
    ...[...f.cat].map((v) => ['cat', v, v]), ...[...f.reuse].map((v) => ['reuse', v, REUSE[v]?.[1] || v]),
    ...[...f.side].map((v) => ['side', v, v]), ...[...f.tag].map((v) => ['tag', v, v]),
    ...[...f.game].map((v) => ['game', v, gameName(v)]),
  ];
  const sel = h('select', { 'aria-label': 'Ordenar', onchange: (e) => { state.sort = prefs.sort = e.target.value; savePrefs(); renderResults(); } },
    [['relevance', 'Relevância'], ['name', 'Nome'], ['quality', 'Qualidade'], ['variants', 'Mais variantes'], ['updated', 'Atualizados']]
      .map(([v, l]) => h('option', { value: v, selected: state.sort === v }, l)));
  const viewBtn = (v, icon) => h('button', { class: `btn ghost sm ${state.view === v ? 'on' : ''}`, 'aria-label': v === 'grid' ? 'Grade' : 'Lista', onclick: () => { state.view = prefs.view = v; savePrefs(); renderResults(); } }, svg(icon, 15));
  const MAX = 240;
  const r = route();
  const oneGame = f.game.size === 1 ? state.games.find((g) => g.slug === [...f.game][0]) : null;
  const pristine = !state.q && !f.kind && !f.minq && ['cat', 'reuse', 'game', 'tag', 'side'].every((k) => !f[k].size);
  setKids(box,
    oneGame && gameHeader(oneGame),
    pristine && r.page === 'home' && hero(),
    h('div', { class: 'bar' },
      h('button', { class: 'btn sm filters-toggle', onclick: () => document.querySelector('.side')?.classList.toggle('open') }, svg(ICON.filter, 14), 'Filtros'),
      h('span', { class: 'count' }, h('b', {}, groups.length), ` ${groups.length === 1 ? 'feature' : 'features'}`, h('span', { class: 'faint' }, ` · ${variants} variantes`)),
      h('div', { class: 'active-filters' }, active.map(([k, v, l]) => h('button', { class: 'chip', title: 'remover filtro', onclick: () => { f[k].delete(v); if (k === 'game' && route().page === 'game') location.hash = '#/'; else refresh(); } }, l, ' ×'))),
      h('div', { style: 'flex:1' }),
      sel, viewBtn('grid', ICON.grid), viewBtn('list', ICON.list)),
    !groups.length ? h('div', { class: 'empty' }, state.items.length
      ? ['Nada encontrado. ', !state.showRefs && h('button', { class: 'linkish', onclick: () => { state.showRefs = true; refresh(); } }, 'Incluir referências de jogo')]
      : 'Biblioteca vazia. Envie a primeira feature.')
      : state.view === 'list'
        ? h('div', { class: 'list' }, groups.slice(0, MAX).map(row))
        : h('div', { class: 'grid' }, groups.slice(0, MAX).map(card)),
    groups.length > MAX && h('p', { class: 'muted', style: 'text-align:center;margin-top:16px' }, `Mostrando ${MAX}. Refine a busca para ver o resto.`),
  );
}

// Home sem filtros: chamada, atalhos por categoria e uma faixa de jogos.
function hero() {
  const feats = new Set(state.items.map((i) => `${i.kind}:${i.name}`)).size;
  const cats = counts([...new Map(state.items.map((i) => [`${i.kind}:${i.name}`, i])).values()], (i) => i.category).slice(0, 12);
  return h('section', { class: 'hero' },
    h('h1', {}, 'O que você vai construir hoje?'),
    h('p', { class: 'muted' }, `${feats} sistemas prontos para Roblox, de ${state.games.length} jogos. Escolha a ★ recomendada e instale com `, h('code', {}, 'mdx add <Nome>'), '.'),
    h('div', { class: 'cat-chips' }, cats.map(([c, n]) => h('button', { class: 'cat-chip', onclick: () => { state.f.cat = new Set([c]); refresh(); } }, c, h('span', {}, n)))),
    state.games.length > 0 && h('div', { class: 'games-strip' },
      h('div', { class: 'strip-head' }, h('b', {}, 'Por jogo'), h('a', { href: '#/games' }, 'ver todos →')),
      h('div', { class: 'strip' }, state.games.map((g) => h('a', { class: 'strip-game', href: `#/game/${g.slug}`, title: `${g.name}: ${g.features} features` },
        h('img', { src: thumbUrl(g.slug), alt: '', loading: 'lazy', width: 56, height: 56 }), h('span', {}, g.name))))));
}

function renderGames() {
  const main = h('main', { class: 'main detail' },
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'Explorar'), ' › Jogos'),
    h('h1', { class: 'page-title' }, 'Jogos'),
    h('p', { class: 'muted', style: 'margin:-6px 0 18px' }, 'De onde vieram as features. Abra um jogo para ver tudo que saiu dele.'),
    h('div', { class: 'games-grid' }, state.games.map((g) => h('a', { class: 'game', href: `#/game/${g.slug}`, title: g.name },
      h('img', { src: thumbUrl(g.slug), alt: '', loading: 'lazy', width: 96, height: 96 }),
      h('b', {}, g.name), h('span', {}, `${g.features} features`)))));
  $app.append(main);
}

function gameHeader(g) {
  const isAdmin = state.me.role === 'admin';
  return h('section', { class: 'game-hero' },
    h('img', { src: thumbUrl(g.slug) + '?t=' + Date.now(), alt: '', width: 96, height: 96 }),
    h('div', {},
      h('div', { class: 'crumbs', style: 'margin:0 0 4px' }, h('a', { href: '#/games' }, 'Jogos'), ' › ', g.name),
      h('h1', {}, g.name),
      h('p', { class: 'muted', style: 'margin:4px 0 0' }, `${g.features} features vieram deste jogo (${g.origin} originais; o resto é idêntico em outros projetos).`),
      isAdmin && h('div', { class: 'game-admin' },
        h('button', { class: 'btn sm', onclick: () => openGameEdit(g) }, 'Thumbnail / jogo no Roblox'))));
}

function openGameEdit(g) {
  const uni = h('input', { class: 'input', placeholder: 'https://www.roblox.com/games/98401155489357/Nome', value: '' });
  const name = h('input', { class: 'input', value: g.name });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const msg = h('div', { class: 'muted', style: 'font-size:13px' });
  modal(h('h2', {}, `Jogo: ${g.name}`),
    h('label', { class: 'field' }, 'Nome', name),
    h('label', { class: 'field' }, 'Link do jogo no Roblox (ou o número que aparece nele)', uni,
      h('span', { class: 'faint', style: 'font-size:12px' }, g.universeId ? `Atual: universe ${g.universeId}. Deixe vazio para manter.` : 'Abra o jogo no Roblox e copie a URL da barra do navegador.')),
    h('label', { class: 'field' }, 'Ou envie uma imagem (png/jpg/webp, até 5 MB)', file),
    msg,
    h('div', { class: 'btns' },
      h('button', { class: 'btn ghost', onclick: () => document.querySelector('.modal-bg')?.remove() }, 'Fechar'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          msg.textContent = 'Salvando…';
          try {
            const r = await api(`/api/games/${g.slug}`, { method: 'PATCH', body: { name: name.value, ...(uni.value.trim() ? { game: uni.value.trim() } : {}) } });
            if (file.files[0]) { const fd = new FormData(); fd.append('image', file.files[0]); await api(`/api/games/${g.slug}/thumb`, { method: 'POST', body: fd }); }
            if (r.thumbError && !file.files[0]) { msg.textContent = 'Salvo, mas o ícone falhou: ' + r.thumbError; return; }
            document.querySelector('.modal-bg')?.remove();
            await loadItems(); render(); toast('Jogo atualizado');
          } catch (e) { msg.textContent = e.message; }
        },
      }, 'Salvar')));
}

const variantLabel = (i) => (i.variant === 'main' ? 'única' : i.variant);
const kindBadge = (k) => k !== 'feature' && h('span', { class: `kind kind-${k}` }, k === 'lib' ? 'lib' : 'framework');

function card(g) {
  const i = g.hit;
  const n = g.shown.length;
  return h('a', { class: 'card', href: `#/item/${i.id}` },
    h('div', { class: 'head' }, h('h3', {}, g.name, kindBadge(g.kind)), dots(i.quality)),
    // Linha de variante só quando há escolha (mais de uma variante).
    n > 1 && h('div', { class: 'variant' },
      i.recommended ? h('span', { class: 'star', title: i.reason || 'Variante recomendada' }, '★') : i.tier === 'reference' ? h('span', { class: 'ref', title: 'Referência de jogo' }, '~') : null,
      variantLabel(i),
      h('span', { class: 'nvar' }, `${n} variantes`)),
    h('p', {}, i.summary || h('span', { class: 'faint' }, 'Sem descrição')),
    h('div', { class: 'meta' },
      i.visibility === 'private' && h('span', { class: 'chip S', title: 'Só admin e API keys veem' }, 'privado'),
      h('span', { class: 'chip' }, i.category), reuseChip(i.reusability)),
    h('div', { class: 'foot' },
      h('span', { class: 'game-from' }, (i.games || [])[0] ? gameName(i.games[0]) : '—', (i.games || []).length > 1 ? h('span', { class: 'faint' }, ` +${i.games.length - 1}`) : null),
      h('span', {}, `${fmtNum(i.lines)} linhas`)));
}
function row(g) {
  const i = g.hit;
  return h('a', { class: 'row', href: `#/item/${i.id}` },
    h('div', {}, h('b', {}, g.name), kindBadge(g.kind), ' ', h('span', { class: 'faint mono', style: 'font-size:12px' }, i.recommended ? '★ ' : '', variantLabel(i)), g.shown.length > 1 ? h('span', { class: 'nvar' }, ` ${g.shown.length}`) : null),
    h('div', { class: 's' }, i.summary),
    h('div', {}, h('span', { class: 'chip' }, i.category)),
    dots(i.quality),
    h('div', { class: 'faint mono', style: 'font-size:12px;text-align:right' }, fmtNum(i.lines) + 'L'));
}

// ---------- feature (página do item) ----------
async function renderItem(id, tab) {
  const main = h('main', { class: 'main detail' }, h('p', { class: 'muted' }, 'Carregando…'));
  $app.append(main);
  let it;
  try { it = await api(`/api/items/${id}`); } catch (e) { setKids(main, h('div', { class: 'empty' }, e.message)); return; }
  const isAdmin = state.me.role === 'admin';
  const docs = Object.values(it.docs);
  const all = variantsOf(it).length ? variantsOf(it) : [it];
  const rec = all.find((x) => x.recommended);
  const main3 = all.filter((x) => x.tier !== 'reference' || x.recommended || x.id === it.id);
  const refs = all.filter((x) => x.tier === 'reference' && !x.recommended && x.id !== it.id);
  const ref = `${it.name}/${it.variant}`;
  const kindRef = it.kind === 'feature' ? ref : `${it.kind}:${ref}`;
  const cmd = `mdx add ${kindRef}`;
  const tabs = [['overview', 'Visão geral'], ['files', 'Arquivos', it.files], all.length > 1 && ['compare', 'Comparar variantes', all.length], ['versions', 'Versões', it.versions.length], ['ai', 'Para IA']].filter(Boolean);
  const body = h('div');
  const pill = (v) => h('a', {
    class: `vpill ${v.id === it.id ? 'on' : ''} ${v.tier}`, href: `#/item/${v.id}${tab && tab !== 'overview' ? `/${tab}` : ''}`,
    title: v.reason || v.summary,
  }, v.recommended ? h('span', { class: 'star' }, '★') : v.tier === 'reference' ? h('span', { class: 'ref' }, '~') : null, variantLabel(v),
  h('span', { class: 'vgame' }, gameName((v.games || [])[0] || '')));
  const note = it.recommended
    ? h('p', { class: 'vnote rec' }, h('b', {}, '★ Recomendada'), it.reason ? ` · ${it.reason}` : '')
    : it.tier === 'reference'
      ? h('p', { class: 'vnote ref' }, h('b', {}, '~ Referência de jogo'), ` · específica de ${gameName((it.games || [])[0] || '')}: serve de exemplo, não para plugar direto.`, rec ? [' Comece pela ', h('a', { href: `#/item/${rec.id}` }, `★ ${variantLabel(rec)}`), '.'] : '')
      : h('p', { class: 'vnote alt' }, h('b', {}, 'Alternativa'), it.reason ? ` · ${it.reason}` : '', rec ? [' · Recomendada: ', h('a', { href: `#/item/${rec.id}` }, `★ ${variantLabel(rec)}`)] : '');

  setKids(main,
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'Explorar'), ' › ', h('a', { href: `#/?cat=${encodeURIComponent(it.category)}` }, it.category), ' › ', it.name),
    h('div', { class: 'dhead' },
      h('div', { class: 'dtitle' },
        h('h1', {}, it.name, kindBadge(it.kind), it.visibility === 'private' && h('span', { class: 'chip S', title: 'Só admin e API keys veem' }, 'privado')),
        h('p', { class: 'lead' }, it.summary || 'Sem descrição.'),
        h('div', { class: 'taglist' }, h('span', { class: 'chip' }, it.category), reuseChip(it.reusability), h('span', { class: 'chip', title: `Qualidade ${it.quality}/5` }, dots(it.quality)),
          h('span', { class: 'chip' }, (it.sides || []).join(' · ') || '—'), h('span', { class: 'chip' }, `${fmtNum(it.lines)} linhas`))),
      h('div', { class: 'install' },
        h('div', { class: 'install-label' }, 'Instalar no projeto'),
        h('div', { class: 'cmd big' }, h('code', {}, cmd), h('button', { class: 'btn sm primary', onclick: () => copy(cmd, 'Comando copiado') }, svg(ICON.copy, 14), 'Copiar')),
        h('div', { class: 'cmd' }, h('code', {}, `${cmd} --deps --wally`), h('button', { class: 'btn ghost sm', 'aria-label': 'Copiar com dependências', onclick: () => copy(`${cmd} --deps --wally`, 'Comando copiado') }, svg(ICON.copy, 14))),
        h('div', { class: 'install-more' },
          h('a', { class: 'btn ghost sm', href: `/api/items/${it.id}/download` }, svg(ICON.download, 14), 'Baixar .zip'),
          h('button', { class: 'btn ghost sm', onclick: () => copy(kindRef, 'ID copiado') }, svg(ICON.copy, 14), 'Copiar ID'),
          isAdmin && h('button', { class: 'btn ghost sm', onclick: () => openUpload(it) }, svg(ICON.upload, 14), 'Nova versão'),
          isAdmin && h('button', { class: 'btn ghost sm', onclick: () => openEdit(it) }, 'Editar')))),
    all.length > 1 && h('section', { class: 'variants' },
      h('div', { class: 'variants-head' }, h('b', {}, `${all.length} variantes`), h('span', { class: 'faint' }, 'mesma feature, implementações de jogos diferentes')),
      h('div', { class: 'vpills' }, main3.map(pill),
        refs.length > 0 && h('details', { class: 'vrefs' }, h('summary', {}, `~ ${refs.length} referência${refs.length > 1 ? 's' : ''} de jogo`), h('div', { class: 'vpills' }, refs.map(pill)))),
      note),
    all.length <= 1 && it.reason && h('p', { class: 'vnote rec' }, it.reason),
    h('nav', { class: 'tabs' }, tabs.map(([k, l, n]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { location.hash = `#/item/${it.id}/${k}`; } }, l, n != null && h('span', {}, n)))),
    body);

  if (tab === 'files') return renderFiles(it, body);
  if (tab === 'compare') {
    const rows = all.map((v) => h('tr', { class: v.id === it.id ? 'on' : '' },
      h('td', {}, h('a', { href: `#/item/${v.id}/compare` }, v.recommended ? '★ ' : v.tier === 'reference' ? '~ ' : '', variantLabel(v))),
      h('td', {}, gameName((v.games || [])[0] || '')),
      h('td', {}, REUSE[v.reusability]?.[1] || v.reusability),
      h('td', {}, dots(v.quality)),
      h('td', { class: 'mono' }, fmtNum(v.lines)),
      h('td', {}, (v.sides || []).join(' · ')),
      h('td', { class: 'why' }, v.reason || v.summary)));
    body.append(h('div', { class: 'box', style: 'overflow:auto' }, h('table', { class: 'compare' },
      h('thead', {}, h('tr', {}, ['Variante', 'Jogo', 'Reuso', 'Qualidade', 'Linhas', 'Lados', 'Por quê / o que faz'].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows))));
    return;
  }
  if (tab === 'versions') {
    body.append(h('div', { class: 'versions' }, it.versions.map((v) => h('div', { class: 'version' },
      h('div', {}, h('b', {}, `v${v.version}`), ' ', h('span', { class: 'muted' }, v.changelog || '—'),
        h('div', { class: 'faint', style: 'font-size:12px' }, `${fmtDate(v.createdAt)} · ${v.createdBy} · ${v.files} arquivos · ${fmtNum(v.lines)} linhas`)),
      h('a', { class: 'btn sm', href: `/api/items/${it.id}/download?v=${v.version}` }, svg(ICON.download, 14), 'zip')))));
    return;
  }
  if (tab === 'ai') {
    const base = location.origin;
    const cmds = [
      ['Metadata compacta', `${base}/ai/item/${it.id}`],
      ['README', `${base}/ai/readme/${it.id}`],
      ['Código inteiro (.luau)', `${base}/ai/bundle/${it.id}`],
      ['Um arquivo', `${base}/ai/file/${it.id}?path=<caminho>`],
    ];
    body.append(h('div', { class: 'box' }, h('h4', {}, 'Endpoints desta variante'),
      h('p', { class: 'muted', style: 'margin-top:0' }, 'Texto plano, sem JSON. Auth: Bearer <api key> ou x-mx-guest <token>. Guia em ', h('a', { href: '/llms.txt', target: '_blank', style: 'color:var(--accent)' }, '/llms.txt'), '.'),
      h('ul', { class: 'api' }, cmds.map(([l, u]) => h('li', { style: 'display:flex;justify-content:space-between;gap:10px;align-items:center' },
        h('span', {}, h('span', { class: 'faint' }, l + ': '), u),
        h('button', { class: 'btn ghost sm', onclick: () => copy(u) }, svg(ICON.copy, 14)))))));
    return;
  }

  // visão geral
  const d = it.deps;
  const left = h('div', {},
    it.publicApi.length > 0 && h('div', { class: 'box' }, h('h4', {}, 'API pública'), h('ul', { class: 'api' }, it.publicApi.map((a) => h('li', {}, a)))),
    docs.length ? h('div', { class: 'box' }, docs.map(md)) : null,
    it.notes && h('div', { class: 'box' }, h('h4', {}, 'Notas'), h('div', { class: 'note' }, it.notes)),
    it.config && h('div', { class: 'box' }, h('h4', {}, 'Configuração'), h('div', { class: 'note' }, it.config)));
  const kvList = (pairs) => h('dl', { class: 'kv' }, pairs.filter(([, v]) => v && (!Array.isArray(v) || v.length)).map(([k, v]) => [h('dt', {}, k), h('dd', {}, Array.isArray(v) ? v.join(', ') : v)]));
  // Link para a feature da dependência (abre a ★ dela; lib quando a dep é lib).
  const depLink = (n, kind) => {
    const vs = state.items.filter((x) => x.name === n && x.kind === kind);
    const t = vs.find((x) => x.recommended) || vs[0];
    return t ? h('a', { href: `#/item/${t.id}` }, n) : h('span', { class: 'faint', title: 'privada ou fora do catálogo' }, n);
  };
  const right = h('div', {},
    (d.features.length || d.libs.length || d.packages.length) && h('div', { class: 'box links-inline' }, h('h4', {}, 'Depende de'),
      h('dl', { class: 'kv' },
        d.features.length > 0 && [h('dt', {}, 'Features'), h('dd', {}, d.features.flatMap((n, k) => [k ? ', ' : '', depLink(n, 'feature')]))],
        d.libs.length > 0 && [h('dt', {}, 'Libs'), h('dd', {}, d.libs.flatMap((n, k) => [k ? ', ' : '', depLink(n, 'lib')]))],
        d.packages.length > 0 && [h('dt', {}, 'Packages'), h('dd', {}, d.packages.map((p) => String(p).split(/[\s(]/)[0]).join(', '))]),
      (d.settings.length || d.assets.length || d.projectJson) && h('div', { style: 'margin-top:10px' }, kvList([['Settings', d.settings], ['Assets', d.assets], ['Project', d.projectJson]])),
      h('p', { class: 'faint', style: 'margin:10px 0 0;font-size:12px' }, '--deps baixa as features e libs; --wally completa o wally.toml.')),
    (it.games || []).length > 0 && h('div', { class: 'box links' }, h('h4', {}, `Jogos (${it.games.length})`),
      it.games.map((g, n) => h('a', { href: `#/game/${g}` }, gameName(g), n === 0 ? h('span', { class: 'faint' }, ' · origem') : null))),
    h('div', { class: 'box' }, h('h4', {}, 'Detalhes'), kvList([
      ['Projeto', it.project], ['Origem', it.sourcePath], ['Arquivos', String(it.files)],
      ['Versão', `v${it.version}`], ['Atualizado', fmtDate(it.updatedAt)], ['Downloads', String(it.downloads)],
    ])),
    it.dependents.length > 0 && h('div', { class: 'box links' }, h('h4', {}, `Usado por (${it.dependents.length})`),
      it.dependents.slice(0, 30).map((v) => h('a', { href: `#/item/${v.id}` }, `${v.name} `, h('span', { class: 'faint' }, variantLabel(v))))),
    isAdmin && h('div', { class: 'box' }, h('button', {
      class: 'btn danger sm', onclick: async () => {
        if (!confirm(`Apagar ${it.name}/${it.variant} e todas as ${it.versions.length} versões? Não dá para desfazer.`)) return;
        await api(`/api/items/${it.id}`, { method: 'DELETE' }); await loadItems(); location.hash = '#/'; toast('Apagado');
      },
    }, 'Apagar variante')));
  body.append(h('div', { class: 'cols' }, left, right));
}

async function renderFiles(it, body) {
  const files = await api(`/api/items/${it.id}/tree`);
  const tree = h('div', { class: 'tree' });
  const vhead = h('div', { class: 'vhead' });
  const code = h('code', { class: 'hljs' });
  const viewer = h('div', { class: 'viewer' }, vhead, h('pre', {}, code));
  const dl = (p) => `/api/items/${it.id}/raw?path=${encodeURIComponent(p)}&download=1`;
  let lastDir = null;
  const open = async (f, btn) => {
    tree.querySelectorAll('.tf.on').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    const txt = await api(`/api/items/${it.id}/raw?path=${encodeURIComponent(f.path)}`);
    setKids(vhead, h('span', { class: 'vpath' }, f.path),
      h('span', { class: 'vact' }, h('span', { class: 'faint' }, `${txt.split('\n').length} linhas`),
        h('button', { class: 'btn ghost sm', onclick: () => copy(txt) }, svg(ICON.copy, 14), 'Copiar'),
        h('a', { class: 'btn ghost sm', href: dl(f.path), download: '' }, svg(ICON.download, 14), 'Baixar'),
        h('button', { class: 'btn ghost sm', title: 'Comando do CLI para baixar só este arquivo', onclick: () => copy(`mdx get ${it.kind === 'feature' ? '' : `${it.kind}:`}${it.name}/${it.variant} ${f.path}`, 'Comando copiado') }, svg(ICON.terminal, 14), 'CLI')));
    code.textContent = txt;
    code.className = 'hljs';
    const lang = /\.(luau|lua)$/.test(f.path) ? 'lua' : /\.json$/.test(f.path) ? 'json' : null;
    if (window.hljs && lang && window.hljs.getLanguage(lang) && txt.length < 300000) {
      code.innerHTML = window.hljs.highlight(txt, { language: lang }).value;
    }
  };
  let first;
  tree.append(h('div', { class: 'tree-head' }, h('span', {}, `${files.length} arquivos`), h('a', { href: `/api/items/${it.id}/download`, class: 'faint' }, 'tudo (.zip)')));
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    if (dir !== lastDir) { if (dir) tree.append(h('div', { class: 'dir' }, dir + '/')); lastDir = dir; }
    const name = f.path.slice(dir ? dir.length + 1 : 0);
    const b = h('div', { class: 'tf', style: dir ? 'padding-left:24px' : '' },
      h('button', { title: f.path, onclick: () => open(f, b) }, name),
      h('a', { href: dl(f.path), download: '', title: `Baixar ${name}`, 'aria-label': `Baixar ${name}` }, svg(ICON.download, 13)));
    tree.append(b);
    if (!first && /\.luau$/.test(f.path)) first = [f, b];
  }
  body.append(h('div', { class: 'files' }, tree, viewer));
  const pick = first || (files[0] && [files[0], tree.querySelector('.tf')]);
  if (pick) open(...pick);
}

function copy(text, msg = 'Copiado') {
  navigator.clipboard.writeText(text).then(() => toast(msg), () => toast('Não deu para copiar'));
}

// ---------- CLI ----------
function openCli() {
  const o = location.origin;
  const line = (label, text) => h('div', { class: 'field' }, h('span', {}, label),
    h('div', { class: 'cmd' }, h('code', {}, text), h('button', { class: 'btn ghost sm', 'aria-label': 'Copiar', onclick: () => copy(text) }, svg(ICON.copy, 14))));
  modal(
    h('h2', {}, 'Modux CLI'),
    h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'Baixa features direto para a pasta src do projeto (src/<Nome>, libs em src/Libs) e registra tudo em modux.lock.json. Precisa de Node 18+.'),
    line('1. Instalar', `npm i -g ${o}/cli/mdx-cli.tgz`),
    line('2. Conectar com a senha da semana (ou uma API key para push/edit)', `mdx login ${o} --guest XXXX-XXXX`),
    line('3. Usar na raiz do projeto', 'mdx add Camera/forge-a-sword --deps'),
    h('pre', { class: 'cmdhelp' }, h('code', {}, [
      'mdx search <termos>       buscar',
      'mdx info <ref>            deps, API e arquivos',
      'mdx add <ref> [--deps]    baixar para src/',
      'mdx update                atualizar tudo do lock',
      'mdx list | remove <Nome>',
      '',
      'Com key de escrita:',
      'mdx push src/<Nome> --variant <var> --summary "..." --tags a,b',
      'mdx edit <ref> --quality 4 --add-tag vide',
      'mdx versions <ref> | delete <ref>',
    ].join('\n'))),
    h('div', { class: 'btns' },
      h('a', { class: 'btn ghost', href: '#/keys', onclick: () => document.querySelector('.modal-bg')?.remove() }, svg(ICON.key, 15), 'Gerar key'),
      h('a', { class: 'btn primary', href: '/cli/mdx.mjs', download: 'mdx.mjs' }, svg(ICON.download), 'Baixar mdx.mjs')));
}

// ---------- modais ----------
function modal(...content) {
  const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) bg.remove(); } }, h('div', { class: 'modal', role: 'dialog' }, ...content));
  document.body.append(bg);
  return bg;
}

function openUpload(item) {
  let files = null; let isZip = false;
  const info = h('div', {}, h('b', {}, 'Arraste um .zip ou uma pasta'), h('div', { style: 'font-size:13px;margin-top:4px' }, 'ou clique para escolher'));
  const zipIn = h('input', { type: 'file', accept: '.zip', hidden: true, onchange: (e) => setFiles(e.target.files, true) });
  const dirIn = h('input', { type: 'file', webkitdirectory: true, multiple: true, hidden: true, onchange: (e) => setFiles(e.target.files, false) });
  function setFiles(list, zip) {
    files = [...list]; isZip = zip;
    info.replaceChildren(h('b', {}, zip ? files[0].name : `${files.length} arquivos`), h('div', { style: 'font-size:13px;margin-top:4px' }, zip ? `${(files[0].size / 1e6).toFixed(1)} MB` : (files[0].webkitRelativePath || '').split('/')[0]));
  }
  const drop = h('div', {
    class: 'drop', onclick: () => zipIn.click(),
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: async (e) => {
      e.preventDefault(); drop.classList.remove('over');
      const entry = e.dataTransfer.items?.[0]?.webkitGetAsEntry?.();
      if (entry?.isDirectory) setFiles(await readEntry(entry), false);
      else if (e.dataTransfer.files[0]) setFiles(e.dataTransfer.files, true);
    },
  }, info);
  const name = h('input', { class: 'input', placeholder: 'auto (feature.json)', value: item?.name || '' });
  const variant = h('input', { class: 'input', placeholder: 'auto', value: item?.variant || '' });
  const kind = h('select', { class: 'input' }, h('option', { value: '' }, 'auto'), h('option', { value: 'feature', selected: item?.kind === 'feature' }, 'feature'), h('option', { value: 'lib', selected: item?.kind === 'lib' }, 'lib'));
  const tags = h('input', { class: 'input', placeholder: 'ex.: vide, datastore' });
  const changelog = h('textarea', { class: 'input', placeholder: 'O que mudou?' });
  const report = h('div');
  const go = h('button', { class: 'btn primary', onclick: send }, 'Enviar');
  async function send() {
    if (!files) return toast('Escolha um arquivo ou pasta');
    const fd = new FormData();
    for (const [k, el] of [['name', name], ['variant', variant], ['kind', kind], ['tags', tags], ['changelog', changelog]]) if (el.value) fd.append(k, el.value);
    if (isZip) fd.append('archive', files[0]);
    else for (const f of files) fd.append('files', f, f.webkitRelativePath || f.relPath || f.name);
    go.disabled = true; go.textContent = 'Enviando…';
    try {
      const r = await api('/api/upload', { method: 'POST', body: fd });
      const c = {}; r.results.forEach((x) => { c[x.status] = (c[x.status] || 0) + 1; });
      report.replaceChildren(h('div', { class: 'report' },
        h('div', {}, Object.entries(c).map(([k, n]) => `${n} ${k}`).join(' · ')),
        r.results.filter((x) => x.status !== 'unchanged').map((x) => h('div', { class: x.status }, `${x.status} ${x.name}/${x.variant} ${x.version ? 'v' + x.version : ''}`))));
      await loadItems();
      if (item) { document.querySelector('.modal-bg')?.remove(); render(); toast('Nova versão enviada'); } else renderResults();
    } catch (e) { report.replaceChildren(h('div', { class: 'report', style: 'color:var(--danger)' }, e.message)); }
    go.disabled = false; go.textContent = 'Enviar';
  }
  modal(
    h('h2', {}, item ? `Nova versão de ${item.name}/${item.variant}` : 'Enviar features'),
    h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, item ? 'A pasta da variante (client/server/shared). Só cria versão se algo mudou.'
      : 'Uma variante (pasta com client/server/shared ou feature.json) ou a biblioteca inteira (Features/ e Libs/). Itens existentes viram nova versão.'),
    drop, zipIn, dirIn,
    h('div', { style: 'display:flex;gap:8px' }, h('button', { class: 'btn sm', onclick: () => zipIn.click() }, 'Escolher .zip'), h('button', { class: 'btn sm', onclick: () => dirIn.click() }, 'Escolher pasta')),
    !item && h('div', { class: 'row2' }, h('label', { class: 'field' }, 'Nome', name), h('label', { class: 'field' }, 'Variante', variant)),
    !item && h('div', { class: 'row2' }, h('label', { class: 'field' }, 'Tipo', kind), h('label', { class: 'field' }, 'Tags', tags)),
    h('label', { class: 'field' }, 'Changelog', changelog),
    report,
    h('div', { class: 'btns' }, h('button', { class: 'btn ghost', onclick: () => document.querySelector('.modal-bg')?.remove() }, 'Fechar'), go));
}

// Lê uma pasta arrastada (DataTransfer) recursivamente.
async function readEntry(entry, prefix = '') {
  if (entry.isFile) {
    const f = await new Promise((res, rej) => entry.file(res, rej));
    f.relPath = prefix + f.name;
    return [f];
  }
  const reader = entry.createReader();
  const out = [];
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) out.push(...await readEntry(e, `${prefix}${entry.name}/`));
  }
  return out;
}

function openEdit(it) {
  const tags = h('input', { class: 'input', value: it.tags.join(', ') });
  const summary = h('textarea', { class: 'input' }, it.summary);
  const category = h('input', { class: 'input', value: it.category, list: 'cats' });
  const cats = h('datalist', { id: 'cats' }, [...new Set(state.items.map((i) => i.category))].map((c) => h('option', { value: c })));
  const reuse = h('select', { class: 'input' }, Object.entries(REUSE).map(([k, [, l]]) => h('option', { value: k, selected: it.reusability === k }, l)));
  const quality = h('select', { class: 'input' }, [0, 1, 2, 3, 4, 5].map((q) => h('option', { value: q, selected: it.quality === q }, q || '—')));
  const visibility = h('select', { class: 'input' }, h('option', { value: 'public', selected: it.visibility !== 'private' }, 'Pública (convidados veem)'), h('option', { value: 'private', selected: it.visibility === 'private' }, 'Privada (só admin/API key)'));
  modal(
    h('h2', {}, `Editar ${it.name}/${it.variant}`),
    h('label', { class: 'field' }, 'Tags (separadas por vírgula)', tags),
    h('label', { class: 'field' }, 'Resumo', summary),
    h('div', { class: 'row2' }, h('label', { class: 'field' }, 'Categoria', category, cats), h('label', { class: 'field' }, 'Reusabilidade', reuse)),
    h('div', { class: 'row2' }, h('label', { class: 'field' }, 'Qualidade', quality), h('label', { class: 'field' }, 'Visibilidade', visibility)),
    h('div', { class: 'btns' },
      h('button', { class: 'btn ghost', onclick: () => document.querySelector('.modal-bg')?.remove() }, 'Cancelar'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          await api(`/api/items/${it.id}`, {
            method: 'PATCH',
            body: {
              tags: tags.value.split(',').map((t) => t.trim()).filter(Boolean),
              visibility: visibility.value,
              overrides: { summary: summary.value, category: category.value, reusability: reuse.value, quality: Number(quality.value) },
            },
          });
          document.querySelector('.modal-bg')?.remove();
          await loadItems(); render(); toast('Salvo');
        },
      }, 'Salvar')));
}

// ---------- Docs ----------
// Fonte única: /docs.md (também servido em texto para IAs). Seções "## Título {#id}"; "<!-- admin -->" = só admin.
let docsCache = null;
async function renderDocs(anchor) {
  const main = h('main', { class: 'main docs' }, h('p', { class: 'muted' }, 'Carregando…'));
  $app.append(main);
  if (!docsCache) docsCache = await (await fetch('/docs.md')).text();
  const [intro, ...parts] = docsCache.replace(/\r\n/g, '\n').split(/\n(?=## )/);
  const isAdmin = state.me.role === 'admin';
  const sections = parts.map((p) => {
    const [head, ...body] = p.split('\n');
    const m = head.match(/^##\s+(.*?)\s*(?:\{#([\w-]+)\})?\s*$/);
    const text = body.join('\n');
    return { title: m[1], id: m[2] || m[1].toLowerCase().replace(/[^a-z0-9]+/g, '-'), text, admin: text.includes('<!-- admin -->') };
  }).filter((x) => isAdmin || !x.admin);

  const fixLinks = (el) => {
    el.querySelectorAll('a[href^="#"]').forEach((a) => { const id = a.getAttribute('href').slice(1); if (!id.startsWith('/')) a.setAttribute('href', `#/docs/${id}`); });
    el.querySelectorAll('pre code').forEach((c) => { if (window.hljs) window.hljs.highlightElement(c); });
    return el;
  };
  const blocks = sections.map((x) => h('section', { class: 'box doc-sec', id: `doc-${x.id}` }, fixLinks(md(`## ${x.title}\n${x.text}`))));
  const empty = h('p', { class: 'muted', hidden: true }, 'Nada encontrado nesta página.');
  const q = h('input', {
    class: 'input', type: 'search', placeholder: 'Buscar na documentação…', 'aria-label': 'Buscar na documentação',
    oninput: () => {
      const t = q.value.trim().toLowerCase();
      let shown = 0;
      sections.forEach((x, i) => { const hit = !t || (x.title + ' ' + x.text).toLowerCase().includes(t); blocks[i].hidden = !hit; if (hit) shown++; });
      empty.hidden = shown > 0;
    },
  });
  const toc = h('nav', { class: 'doc-toc' }, q,
    sections.map((x) => h('a', { href: `#/docs/${x.id}`, class: anchor === x.id ? 'on' : '' }, x.title)),
    h('a', { href: '/docs.md', target: '_blank', class: 'faint' }, 'Versão em texto (/docs.md)'));
  setKids(main, h('div', { class: 'doc-layout' }, toc, h('div', { class: 'doc-body' }, fixLinks(md(intro)), blocks, empty)));
  if (anchor) document.getElementById(`doc-${anchor}`)?.scrollIntoView({ block: 'start' });
  else window.scrollTo(0, 0);
}

// ---------- API keys ----------
async function renderKeys() {
  const main = h('main', { class: 'main detail' });
  $app.append(main);
  const isAdmin = state.me.role === 'admin';
  const keys = isAdmin ? await api('/api/keys') : [];
  const week = isAdmin ? await api('/api/guest/password') : null;
  const nameIn = h('input', { class: 'input', placeholder: 'Nome (ex.: claude-code)', style: 'max-width:260px' });
  const writeIn = h('input', { type: 'checkbox' });
  const created = h('div');
  const base = location.origin;
  setKids(main, 
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'Biblioteca'), ' / API para IA'),
    h('div', { class: 'dhead' }, h('div', {}, h('h1', {}, 'API para IA'),
      h('p', { class: 'lead' }, 'Respostas em texto plano, uma linha por item, para gastar o mínimo de tokens. Aponte seu agente para ', h('a', { href: '/llms.txt', target: '_blank', style: 'color:var(--accent)' }, '/llms.txt'), '.'))),
    week && h('div', { class: 'box' }, h('h4', {}, `Senha de convidado · semana ${week.week}`),
      h('div', { class: 'weekpass' }, h('code', {}, week.password),
        h('button', { class: 'btn sm', onclick: () => copy(week.password, 'Senha copiada') }, svg(ICON.copy, 14), 'Copiar'),
        h('span', { class: 'muted', style: 'font-size:13px' }, `troca sozinha em ${fmtDate(week.validUntil)} (a anterior ainda vale 12 h)`)),
      h('p', { class: 'muted', style: 'margin:10px 0 0;font-size:13px' }, `CLI: mdx login ${base} --guest ${week.password}`)),
    h('div', { class: 'box' }, h('h4', {}, 'Exemplo'),
      h('pre', { class: 'md' }, h('code', {}, `curl -X POST -H "content-type: application/json" -d '{"password":"XXXX-XXXX"}' ${base}/api/guest   # -> token\ncurl -H "x-mx-guest: <token>" "${base}/ai/search?q=inventory&limit=10"\ncurl -H "Authorization: Bearer mx_..." "${base}/ai/item/Camera/shake"`))),
    isAdmin && h('div', { class: 'box' }, h('h4', {}, 'Nova key'),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, nameIn,
        h('label', { class: 'muted', style: 'display:inline-flex;gap:6px;align-items:center;font-size:13px', title: 'Permite mdx push, edit e delete' }, writeIn, 'Escrita (push/edit/delete)'),
        h('button', {
        class: 'btn primary', onclick: async () => {
          const r = await api('/api/keys', { method: 'POST', body: { name: nameIn.value || 'agent', scope: writeIn.checked ? 'write' : 'read' } });
          created.replaceChildren(h('p', { class: 'muted' }, 'Copie agora, ela não aparece de novo:'), h('div', { class: 'keybox' }, r.key));
          navigator.clipboard.writeText(r.key).then(() => toast('Key copiada'), () => {});
          setTimeout(() => renderKeysList(), 0);
        },
      }, 'Gerar')), created),
    isAdmin && h('div', { class: 'box', id: 'keylist' }));
  const renderKeysList = async (list) => {
    list ||= await api('/api/keys');
    const box = document.getElementById('keylist');
    if (!box) return;
    setKids(box, h('h4', {}, 'Keys ativas'), !list.length ? h('p', { class: 'muted' }, 'Nenhuma.')
      : h('div', { class: 'versions' }, list.map((k) => h('div', { class: 'version' },
        h('div', {}, h('b', {}, k.name), ' ', h('span', { class: 'mono faint' }, k.prefix + '…'), ' ',
          h('span', { class: `chip ${k.scope === 'write' ? 'S' : ''}` }, k.scope === 'write' ? 'escrita' : 'leitura'),
          h('div', { class: 'faint', style: 'font-size:12px' }, `criada ${fmtDate(k.createdAt)} · ${k.lastUsed ? 'usada ' + fmtDate(k.lastUsed) : 'nunca usada'}`)),
        h('button', { class: 'btn danger sm', onclick: async () => { if (confirm(`Revogar a key "${k.name}"?`)) { await api(`/api/keys/${k.id}`, { method: 'DELETE' }); renderKeysList(); } } }, 'Revogar')))));
  };
  if (isAdmin) renderKeysList(keys);
}

boot();
