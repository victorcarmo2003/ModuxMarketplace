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
  games: [],
  sort: prefs.sort || 'relevance',
  view: prefs.view || 'grid',
  expanded: new Set(),
};

// ---------- roteamento ----------
function route() {
  const [, page, id, tab] = location.hash.split('/');
  return { page: page || 'home', id, tab };
}
window.addEventListener('hashchange', () => render());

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

function render() {
  const r = route();
  if (!state.me || r.page === 'login') return renderLogin();
  $app.replaceChildren(topbar(r));
  if (r.page === 'item') renderItem(r.id, r.tab || 'overview');
  else if (r.page === 'keys') renderKeys();
  else if (r.page === 'docs') renderDocs(r.id);
  else if (r.page === 'game') { state.f.game = new Set([decodeURIComponent(r.id || '')]); renderHome(); }
  else renderHome();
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
    class: 'input', type: 'search', placeholder: 'Buscar feature, API, tag, projeto…', value: state.q, 'aria-label': 'Buscar',
    oninput: (e) => { state.q = e.target.value; if (route().page !== 'home') location.hash = '#/'; else renderResults(); },
  });
  return h('header', { class: 'top' },
    h('a', { class: 'logo', href: '#/' }, h('b', {}, 'M'), h('span', {}, 'Modux Library')),
    r.page === 'home' && h('button', { class: 'btn ghost filters-toggle', onclick: () => document.querySelector('.side')?.classList.toggle('open'), 'aria-label': 'Filtros' }, svg(ICON.filter)),
    h('div', { class: 'search' }, svg(ICON.search), searchInput, h('kbd', {}, '/')),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn', onclick: () => openCli(), title: 'Baixar o CLI' }, svg(ICON.terminal), h('span', { class: 'hide-sm' }, 'CLI')),
    state.me.role === 'admin' && h('button', { class: 'btn primary', onclick: () => openUpload() }, svg(ICON.upload), h('span', { class: 'hide-sm' }, 'Enviar')),
    h('a', { class: 'btn ghost', href: '#/docs', title: 'Ajuda e documentação', 'aria-label': 'Ajuda' }, svg(ICON.help)),
    h('a', { class: 'btn ghost hide-sm', href: '#/keys', title: 'API para IA' }, svg(ICON.key)),
    isGuest() && h('a', { class: 'btn ghost sm', href: '#/login' }, 'Admin'),
    h('span', { class: 'user' }, isGuest() ? 'convidado' : state.me.username),
    h('button', { class: 'btn ghost sm', onclick: async () => { await api('/api/logout', { method: 'POST' }); await boot(); } }, 'Sair'),
  );
}
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) { e.preventDefault(); searchInput?.focus(); }
  if (e.key === 'Escape') document.querySelector('.modal-bg')?.remove();
});

// ---------- home ----------
function query() {
  const f = state.f;
  let list = filterItems(state.items, {
    kind: f.kind, cat: [...f.cat].join(','), reuse: [...f.reuse].join(','),
    tag: [...f.tag].join(','), side: [...f.side].join(','), game: [...f.game].join(','), minq: f.minq,
  });
  list = search(list, state.q);
  const by = {
    name: (a, b) => a.name.localeCompare(b.name) || (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0) || a.variant.localeCompare(b.variant),
    quality: (a, b) => (b.quality || 0) - (a.quality || 0) || a.name.localeCompare(b.name),
    updated: (a, b) => b.updatedAt - a.updatedAt,
    lines: (a, b) => b.lines - a.lines,
    downloads: (a, b) => b.downloads - a.downloads,
  }[state.sort === 'relevance' && !state.q ? 'name' : state.sort];
  if (by) list = [...list].sort(by);
  return list;
}

function counts(items, fn) {
  const m = new Map();
  for (const i of items) for (const v of [fn(i)].flat()) if (v) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]));
}

function facet(title, key, entries, label = (x) => x, limit = 8) {
  const set = state.f[key];
  const open = state.expanded.has(key);
  const shown = open ? entries : entries.slice(0, limit);
  return [
    h('h4', {}, title, set.size ? h('button', { onclick: () => { set.clear(); renderHome(); } }, 'limpar') : null),
    h('div', { class: 'facet' },
      shown.map(([v, n]) => h('button', {
        class: set.has(v) ? 'on' : '',
        onclick: () => { set.has(v) ? set.delete(v) : set.add(v); renderHome(); },
      }, h('span', {}, label(v)), h('span', {}, n))),
      entries.length > limit && h('button', { class: 'more', onclick: () => { open ? state.expanded.delete(key) : state.expanded.add(key); renderHome(); } },
        h('span', {}, open ? 'mostrar menos' : `+${entries.length - limit} mais`), h('span')),
    ),
  ];
}

function renderHome() {
  const all = state.items;
  const f = state.f;
  const side = h('aside', { class: 'side' },
    h('h4', {}, 'Tipo'),
    h('div', { class: 'seg' }, [['', 'Todos'], ['feature', 'Features'], ['lib', 'Libs'], ['framework', 'Framework']].map(([v, l]) =>
      h('button', { class: f.kind === v ? 'on' : '', onclick: () => { f.kind = v; renderHome(); } }, l))),
    h('h4', {}, 'Qualidade mínima'),
    h('div', { class: 'seg' }, [0, 2, 3, 4, 5].map((q) =>
      h('button', { class: f.minq === q ? 'on' : '', onclick: () => { f.minq = q; renderHome(); } }, q ? `${q}+` : 'Todas'))),
    facet('Categoria', 'cat', counts(all, (i) => i.category)),
    facet('Reusabilidade', 'reuse', counts(all, (i) => i.reusability), (v) => REUSE[v]?.[1] || v),
    facet('Lado', 'side', counts(all, (i) => i.sides)),
    facet('Tags', 'tag', counts(all, (i) => i.tags)),
    facet('Jogo', 'game', counts(all, (i) => i.games), gameName),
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
  const list = query();
  const f = state.f;
  const active = [
    ...[...f.cat].map((v) => ['cat', v, v]), ...[...f.reuse].map((v) => ['reuse', v, REUSE[v]?.[1] || v]),
    ...[...f.side].map((v) => ['side', v, v]), ...[...f.tag].map((v) => ['tag', v, '#' + v]),
    ...[...f.game].map((v) => ['game', v, gameName(v)]),
  ];
  const sel = h('select', { 'aria-label': 'Ordenar', onchange: (e) => { state.sort = prefs.sort = e.target.value; savePrefs(); renderResults(); } },
    [['relevance', 'Relevância'], ['name', 'Nome'], ['quality', 'Qualidade'], ['updated', 'Atualizados'], ['lines', 'Tamanho'], ['downloads', 'Downloads']]
      .map(([v, l]) => h('option', { value: v, selected: state.sort === v }, l)));
  const viewBtn = (v, icon) => h('button', { class: `btn ghost sm ${state.view === v ? 'on' : ''}`, 'aria-label': v, style: state.view === v ? 'color:var(--text)' : '', onclick: () => { state.view = prefs.view = v; savePrefs(); renderResults(); } }, svg(icon, 15));
  const MAX = 300;
  const r = route();
  const oneGame = f.game.size === 1 ? state.games.find((g) => g.slug === [...f.game][0]) : null;
  const pristine = !state.q && !f.kind && !f.minq && ['cat', 'reuse', 'game', 'tag', 'side'].every((k) => !f[k].size);
  box.replaceChildren(...[
    oneGame ? gameHeader(oneGame) : null,
    pristine && r.page === 'home' && state.games.length ? gamesGrid() : null,
    h('div', { class: 'bar' },
      h('span', { class: 'count' }, h('b', {}, list.length), ` de ${state.items.length}`),
      h('div', { class: 'active-filters' }, active.map(([k, v, l]) => h('span', { class: 'chip', title: 'remover', onclick: () => { f[k].delete(v); if (k === 'game' && route().page === 'game') location.hash = '#/'; else renderHome(); } }, l, ' ×'))),
      h('div', { class: 'spacer', style: 'flex:1' }),
      sel, viewBtn('grid', ICON.grid), viewBtn('list', ICON.list)),
    !list.length ? h('div', { class: 'empty' }, state.items.length ? 'Nada encontrado com esses filtros.' : 'Biblioteca vazia. Envie a primeira feature.')
      : state.view === 'list'
        ? h('div', { class: 'list' }, list.slice(0, MAX).map(row))
        : h('div', { class: 'grid' }, list.slice(0, MAX).map(card)),
    list.length > MAX && h('p', { class: 'muted', style: 'text-align:center;margin-top:16px' }, `Mostrando ${MAX}. Refine a busca para ver o resto.`),
  ].filter((x) => x instanceof Node));
}

// Grade de jogos (home sem filtros) e cabeçalho da página do jogo.
function gamesGrid() {
  return h('section', { class: 'games' },
    h('div', { class: 'games-head' }, h('h2', {}, 'Jogos'), h('span', { class: 'muted' }, `${state.games.length} jogos de origem`)),
    h('div', { class: 'games-grid' }, state.games.map((g) => h('a', { class: 'game', href: `#/game/${g.slug}`, title: g.name },
      h('img', { src: thumbUrl(g.slug), alt: '', loading: 'lazy', width: 96, height: 96 }),
      h('b', {}, g.name), h('span', {}, `${g.features} features · ${g.variants} variantes`)))));
}

function gameHeader(g) {
  const isAdmin = state.me.role === 'admin';
  return h('section', { class: 'game-hero' },
    h('img', { src: thumbUrl(g.slug) + '?t=' + Date.now(), alt: '', width: 112, height: 112 }),
    h('div', {},
      h('div', { class: 'crumbs', style: 'margin:0 0 4px' }, h('a', { href: '#/' }, 'Biblioteca'), ' / Jogos'),
      h('h1', {}, g.name),
      h('p', { class: 'muted', style: 'margin:4px 0 0' }, `${g.features} features e ${g.variants} variantes vieram deste jogo (${g.origin} originais, o resto idêntico em outros projetos).`),
      isAdmin && h('div', { class: 'game-admin' },
        h('button', { class: 'btn sm', onclick: () => openGameEdit(g) }, 'Thumbnail / universeId'))));
}

function openGameEdit(g) {
  const uni = h('input', { class: 'input', placeholder: 'ex.: 10773568936', value: g.universeId || '', inputmode: 'numeric' });
  const name = h('input', { class: 'input', value: g.name });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const msg = h('div', { class: 'muted', style: 'font-size:13px' });
  modal(h('h2', {}, `Jogo: ${g.name}`),
    h('label', { class: 'field' }, 'Nome', name),
    h('label', { class: 'field' }, 'Universe ID (baixa o ícone do Roblox)', uni),
    h('label', { class: 'field' }, 'Ou envie uma imagem (png/jpg/webp, até 5 MB)', file),
    msg,
    h('div', { class: 'btns' },
      h('button', { class: 'btn ghost', onclick: () => document.querySelector('.modal-bg')?.remove() }, 'Fechar'),
      h('button', {
        class: 'btn primary', onclick: async () => {
          msg.textContent = 'Salvando…';
          try {
            const r = await api(`/api/games/${g.slug}`, { method: 'PATCH', body: { name: name.value, universeId: uni.value } });
            if (file.files[0]) { const fd = new FormData(); fd.append('image', file.files[0]); await api(`/api/games/${g.slug}/thumb`, { method: 'POST', body: fd }); }
            if (r.thumbError && !file.files[0]) { msg.textContent = 'Salvo, mas o ícone falhou: ' + r.thumbError; return; }
            document.querySelector('.modal-bg')?.remove();
            await loadItems(); render(); toast('Jogo atualizado');
          } catch (e) { msg.textContent = e.message; }
        },
      }, 'Salvar')));
}

const gameChips = (i, max = 2) => {
  const gs = i.games || [];
  return [gs.slice(0, max).map((g) => h('span', { class: 'chip game-chip', title: 'Jogo' }, gameName(g))), gs.length > max ? h('span', { class: 'chip', title: gs.slice(max).map(gameName).join(', ') }, `+${gs.length - max}`) : null];
};

function card(i) {
  return h('a', { class: 'card', href: `#/item/${i.id}` },
    h('div', { class: 'head' },
      h('h3', {}, i.kind !== 'feature' && h('span', { class: 'kind-L', title: i.kind }, i.kind + ' · '), i.name),
      dots(i.quality)),
    h('div', { class: 'variant' }, i.recommended && h('span', { title: i.reason || 'Variante recomendada', style: 'color:var(--warn)' }, '★ '), i.variant),
    h('p', {}, i.summary || h('span', { class: 'faint' }, 'Sem descrição')),
    h('div', { class: 'meta' }, i.visibility === 'private' && h('span', { class: 'chip S', title: 'Só admin e API keys veem' }, 'privado'), h('span', { class: 'chip' }, i.category), reuseChip(i.reusability), i.tags.slice(0, 3).map((t) => h('span', { class: 'chip accent' }, t))),
    h('div', { class: 'meta' }, gameChips(i)),
    h('div', { class: 'foot' }, h('span', {}, `${i.sides.join(' · ') || '—'}`), h('span', {}, `${fmtNum(i.lines)} linhas · v${i.version}`)));
}
function row(i) {
  return h('a', { class: 'row', href: `#/item/${i.id}` },
    h('div', {}, h('b', {}, i.name), ' ', h('span', { class: 'faint mono', style: 'font-size:12px' }, i.variant)),
    h('div', { class: 's' }, i.summary),
    h('div', {}, h('span', { class: 'chip' }, i.category)),
    dots(i.quality),
    h('div', { class: 'faint mono', style: 'font-size:12px;text-align:right' }, fmtNum(i.lines) + 'L'));
}

// ---------- detalhe ----------
async function renderItem(id, tab) {
  const main = h('main', { class: 'main detail' }, h('p', { class: 'muted' }, 'Carregando…'));
  $app.append(main);
  let it;
  try { it = await api(`/api/items/${id}`); } catch (e) { setKids(main, h('div', { class: 'empty' }, e.message)); return; }
  const isAdmin = state.me.role === 'admin';
  const docs = Object.values(it.docs);
  const ref = `${it.name}/${it.variant}`;
  const cmd = `modux add ${ref}`;
  const tabs = [['overview', 'Visão geral'], ['files', 'Arquivos', it.files], ['versions', 'Versões', it.versions.length], ['ai', 'Para IA']];
  const body = h('div');
  setKids(main, 
    h('div', { class: 'crumbs' }, h('a', { href: '#/' }, 'Biblioteca'), ' / ', it.kind === 'lib' ? 'Libs' : 'Features', ' / ', it.name),
    h('div', { class: 'dhead' },
      h('div', {},
        h('h1', {}, it.name, h('small', {}, it.variant), it.recommended && h('small', { style: 'color:var(--warn)', title: 'Variante recomendada' }, '★ recomendada')),
        it.reason && h('p', { class: 'muted', style: 'margin:4px 0 0;font-size:13px' }, it.reason),
        h('p', { class: 'lead' }, it.summary || 'Sem descrição.'),
        h('div', { class: 'taglist' }, it.visibility === 'private' && h('span', { class: 'chip S', title: 'Só admin e API keys veem' }, 'privado'), h('span', { class: 'chip' }, it.kind), h('span', { class: 'chip' }, it.category), reuseChip(it.reusability),
          h('span', { class: 'chip' }, dots(it.quality)), it.tags.map((t) => h('span', { class: 'chip accent' }, t)))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', title: ref, onclick: () => copy(ref, 'ID copiado') }, svg(ICON.copy, 15), 'Copiar ID'),
        h('button', { class: 'btn', title: cmd, onclick: () => copy(cmd, 'Comando copiado') }, svg(ICON.terminal, 15), 'Copiar comando'),
        h('a', { class: 'btn primary', href: `/api/items/${it.id}/download` }, svg(ICON.download), 'Baixar v' + it.version),
        isAdmin && h('button', { class: 'btn', onclick: () => openUpload(it) }, svg(ICON.upload), 'Nova versão'),
        isAdmin && h('button', { class: 'btn', onclick: () => openEdit(it) }, 'Editar'))),
    h('nav', { class: 'tabs' }, tabs.map(([k, l, n]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { location.hash = `#/item/${it.id}/${k}`; } }, l, n != null && h('span', {}, n)))),
    body);

  if (tab === 'files') return renderFiles(it, body);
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
      h('p', { class: 'muted', style: 'margin-top:0' }, 'Texto plano, sem JSON. Header: Authorization: Bearer <api key>. Guia completo em ', h('a', { href: '/llms.txt', target: '_blank', style: 'color:var(--accent)' }, '/llms.txt'), '.'),
      h('ul', { class: 'api' }, cmds.map(([l, u]) => h('li', { style: 'display:flex;justify-content:space-between;gap:10px;align-items:center' },
        h('span', {}, h('span', { class: 'faint' }, l + ': '), u),
        h('button', { class: 'btn ghost sm', onclick: () => { navigator.clipboard.writeText(u); toast('Copiado'); } }, svg(ICON.copy, 14)))))));
    return;
  }

  // overview
  const d = it.deps;
  const left = h('div', {},
    it.publicApi.length && h('div', { class: 'box' }, h('h4', {}, 'API pública'), h('ul', { class: 'api' }, it.publicApi.map((a) => h('li', {}, a)))),
    docs.length ? h('div', { class: 'box' }, docs.map(md)) : null,
    it.notes && h('div', { class: 'box' }, h('h4', {}, 'Notas'), h('div', { class: 'note' }, it.notes)),
    it.config && h('div', { class: 'box' }, h('h4', {}, 'Configuração'), h('div', { class: 'note' }, it.config)));
  const kvList = (pairs) => h('dl', { class: 'kv' }, pairs.filter(([, v]) => v && (!Array.isArray(v) || v.length)).map(([k, v]) => [h('dt', {}, k), h('dd', {}, Array.isArray(v) ? v.join(', ') : v)]));
  const featLink = (n) => {
    const t = state.items.find((x) => x.name === n);
    return t ? h('a', { href: `#/item/${t.id}`, style: 'color:var(--accent)' }, n) : n;
  };
  const right = h('div', {},
    h('div', { class: 'box' }, h('h4', {}, 'Detalhes'), kvList([
      ['Projeto', it.project], ['Origem', it.sourcePath], ['Lados', it.sides], ['Arquivos', String(it.files)],
      ['Linhas', fmtNum(it.lines)], ['Versão', `v${it.version}`], ['Atualizado', fmtDate(it.updatedAt)], ['Downloads', String(it.downloads)],
    ])),
    (it.games || []).length && h('div', { class: 'box links' }, h('h4', {}, `Jogos (${it.games.length})`),
      it.games.map((g) => h('a', { href: `#/game/${g}` }, gameName(g), g === (it.games[0]) ? h('span', { class: 'faint' }, ' · origem') : null))),
    (d.features.length || d.libs.length || d.packages.length) && h('div', { class: 'box' }, h('h4', {}, 'Depende de'),
      h('dl', { class: 'kv' },
        d.features.length && [h('dt', {}, 'Features'), h('dd', {}, d.features.flatMap((n, k) => [k ? ', ' : '', featLink(n)]))],
        d.libs.length && [h('dt', {}, 'Libs'), h('dd', {}, d.libs.flatMap((n, k) => [k ? ', ' : '', featLink(n)]))],
        d.packages.length && [h('dt', {}, 'Packages'), h('dd', {}, d.packages.join(', '))]),
      (d.settings.length || d.assets.length || d.projectJson) && h('div', { style: 'margin-top:10px' }, kvList([['Settings', d.settings], ['Assets', d.assets], ['Project', d.projectJson]]))),
    it.variants.length && h('div', { class: 'box links' }, h('h4', {}, `Outras variantes (${it.variants.length})`),
      it.variants.map((v) => h('a', { href: `#/item/${v.id}` }, v.recommended ? '★ ' : '', v.variant, h('span', { class: 'faint' }, ` · q${v.quality} · ${fmtNum(v.lines)}L`)))),
    it.dependents.length && h('div', { class: 'box links' }, h('h4', {}, `Usado por (${it.dependents.length})`),
      it.dependents.slice(0, 30).map((v) => h('a', { href: `#/item/${v.id}` }, `${v.name} `, h('span', { class: 'faint' }, v.variant)))),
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
  let lastDir = null;
  const open = async (f, btn) => {
    tree.querySelectorAll('button.on').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    const txt = await api(`/api/items/${it.id}/raw?path=${encodeURIComponent(f.path)}`);
    const copyBtn = h('button', { class: 'btn ghost sm', onclick: () => { navigator.clipboard.writeText(txt); toast('Copiado'); } }, svg(ICON.copy, 14), 'Copiar');
    vhead.replaceChildren(h('span', {}, f.path), h('span', {}, `${txt.split('\n').length} linhas `, copyBtn));
    code.textContent = txt;
    code.className = 'hljs';
    const lang = /\.(luau|lua)$/.test(f.path) ? 'lua' : /\.json$/.test(f.path) ? 'json' : null;
    if (window.hljs && lang && window.hljs.getLanguage(lang) && txt.length < 300000) {
      code.innerHTML = window.hljs.highlight(txt, { language: lang }).value;
    }
  };
  let first;
  for (const f of files) {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    if (dir !== lastDir) { if (dir) tree.append(h('div', { class: 'dir' }, dir + '/')); lastDir = dir; }
    const name = f.path.slice(dir ? dir.length + 1 : 0);
    const b = h('button', { title: f.path, style: dir ? 'padding-left:24px' : '', onclick: () => open(f, b) }, name);
    tree.append(b);
    if (!first && /\.luau$/.test(f.path)) first = [f, b];
  }
  body.append(h('div', { class: 'files' }, tree, viewer));
  const pick = first || (files[0] && [files[0], tree.querySelector('button')]);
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
    line('1. Instalar', `npm i -g ${o}/cli/modux-cli.tgz`),
    line('2. Conectar com a senha da semana (ou uma API key para push/edit)', `modux login ${o} --guest XXXX-XXXX`),
    line('3. Usar na raiz do projeto', 'modux add Camera/forge-a-sword --deps'),
    h('pre', { class: 'cmdhelp' }, h('code', {}, [
      'modux search <termos>       buscar',
      'modux info <ref>            deps, API e arquivos',
      'modux add <ref> [--deps]    baixar para src/',
      'modux update                atualizar tudo do lock',
      'modux list | remove <Nome>',
      '',
      'Com key de escrita:',
      'modux push src/<Nome> --variant <var> --summary "..." --tags a,b',
      'modux edit <ref> --quality 4 --add-tag vide',
      'modux versions <ref> | delete <ref>',
    ].join('\n'))),
    h('div', { class: 'btns' },
      h('a', { class: 'btn ghost', href: '#/keys', onclick: () => document.querySelector('.modal-bg')?.remove() }, svg(ICON.key, 15), 'Gerar key'),
      h('a', { class: 'btn primary', href: '/cli/modux.mjs', download: 'modux.mjs' }, svg(ICON.download), 'Baixar modux.mjs')));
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
      h('p', { class: 'muted', style: 'margin:10px 0 0;font-size:13px' }, `CLI: modux login ${base} --guest ${week.password}`)),
    h('div', { class: 'box' }, h('h4', {}, 'Exemplo'),
      h('pre', { class: 'md' }, h('code', {}, `curl -X POST -H "content-type: application/json" -d '{"password":"XXXX-XXXX"}' ${base}/api/guest   # -> token\ncurl -H "x-mx-guest: <token>" "${base}/ai/search?q=inventory&limit=10"\ncurl -H "Authorization: Bearer mx_..." "${base}/ai/item/Camera/shake"`))),
    isAdmin && h('div', { class: 'box' }, h('h4', {}, 'Nova key'),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, nameIn,
        h('label', { class: 'muted', style: 'display:inline-flex;gap:6px;align-items:center;font-size:13px', title: 'Permite modux push, edit e delete' }, writeIn, 'Escrita (push/edit/delete)'),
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
