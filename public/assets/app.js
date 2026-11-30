/* Group Agent dashboard. */
(() => {
'use strict';

/* ─── Helpers ──────────────────────────────────────────────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const root = document.documentElement;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (r.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
  return r.json();
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

/* ─── Symbols (drawn in the spirit of SF Symbols: 1.7 stroke, round caps) ───── */
const P = {
  house: 'M4 10.4 12 4l8 6.4V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.6a.9.9 0 0 0-.9-.9H9.9a.9.9 0 0 0-.9.9v5.6H5.5A1.5 1.5 0 0 1 4 19z',
  houseF: 'M12.6 3.3l8.1 6.4c.4.3.6.7.6 1.2V19a2.2 2.2 0 0 1-2.2 2.2H15.6v-6.1a1.3 1.3 0 0 0-1.3-1.3H9.7a1.3 1.3 0 0 0-1.3 1.3v6.1H4.9A2.2 2.2 0 0 1 2.7 19v-8.1c0-.5.2-.9.6-1.2l8.1-6.4a1 1 0 0 1 1.2 0z',
  tray: 'M3.6 13.4v4.4a2.2 2.2 0 0 0 2.2 2.2h12.4a2.2 2.2 0 0 0 2.2-2.2v-4.4M3.6 13.4 6 6.6A2.2 2.2 0 0 1 8.1 5h7.8a2.2 2.2 0 0 1 2.1 1.6l2.4 6.8M3.6 13.4h4.6l1.3 2.3h5l1.3-2.3h4.6',
  trayF: 'M8.1 4.2h7.8a3 3 0 0 1 2.8 2.1l2.4 6.5h-4.6a.9.9 0 0 0-.8.5l-1.1 2H9.4l-1.1-2a.9.9 0 0 0-.8-.5H2.9l2.4-6.5a3 3 0 0 1 2.8-2.1zM2.8 14.6h4.4l1.1 2a.9.9 0 0 0 .8.5h5.8a.9.9 0 0 0 .8-.5l1.1-2h4.4v3.3a2.9 2.9 0 0 1-2.9 2.9H5.7a2.9 2.9 0 0 1-2.9-2.9z',
  doc: 'M7.4 3h9.2A2.4 2.4 0 0 1 19 5.4v13.2a2.4 2.4 0 0 1-2.4 2.4H7.4A2.4 2.4 0 0 1 5 18.6V5.4A2.4 2.4 0 0 1 7.4 3zM8.6 8h6.8M8.6 11.5h6.8M8.6 15h4.2',
  docF: 'M7.4 2.3h9.2a3.1 3.1 0 0 1 3.1 3.1v13.2a3.1 3.1 0 0 1-3.1 3.1H7.4a3.1 3.1 0 0 1-3.1-3.1V5.4a3.1 3.1 0 0 1 3.1-3.1z',
  docCut: 'M8.6 8h6.8M8.6 11.5h6.8M8.6 15h4.2',
  circleCheck: 'M12 3.3a8.7 8.7 0 1 1 0 17.4 8.7 8.7 0 0 1 0-17.4zM8.2 12.2l2.6 2.6 5-5.4',
  circleF: 'M12 2.5a9.5 9.5 0 1 1 0 19 9.5 9.5 0 0 1 0-19z',
  checkCut: 'M8.2 12.2l2.6 2.6 5-5.4',
  people: 'M9.2 4.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM3.6 19.2c.4-3.1 2.6-5 5.6-5s5.2 1.9 5.6 5M15.4 5.1a3.1 3.1 0 0 1 0 5.9M17.2 14.4c1.9.6 3.1 2.2 3.4 4.8',
  peopleF: 'M9.2 4a3.9 3.9 0 1 1 0 7.8 3.9 3.9 0 0 1 0-7.8zM9.2 13.3c3.6 0 6.3 2.2 6.6 5.6.1.6-.4 1.1-1 1.1H3.6c-.6 0-1.1-.5-1-1.1.3-3.4 3-5.6 6.6-5.6zM15.3 4.3a3.9 3.9 0 0 1 0 7.2 5.3 5.3 0 0 0 0-7.2zM17.6 13.6c2.4.7 3.8 2.6 4 5.3 0 .6-.4 1.1-1 1.1h-2.8c.3-.4.4-.9.4-1.4-.2-2-.9-3.7-2.1-5z',
  bubble: 'M12 4.2c4.6 0 8.3 3 8.3 6.8S16.6 17.8 12 17.8c-.9 0-1.8-.1-2.6-.4L5.3 19.3l1.1-3.3C4.9 14.8 3.7 13 3.7 11c0-3.8 3.7-6.8 8.3-6.8z',
  bubbleF: 'M12 3.4c5 0 9.1 3.3 9.1 7.6S17 18.6 12 18.6c-.9 0-1.8-.1-2.6-.3l-4.3 1.9c-.5.2-1-.3-.8-.8l.9-2.9C3.9 15.2 2.9 13.2 2.9 11c0-4.3 4.1-7.6 9.1-7.6z',
  sun: 'M12 7.6a4.4 4.4 0 1 1 0 8.8 4.4 4.4 0 0 1 0-8.8zM12 2.6v1.6M12 19.8v1.6M4.9 4.9 6 6M18 18l1.1 1.1M2.6 12h1.6M19.8 12h1.6M4.9 19.1 6 18M18 6l1.1-1.1',
  moon: 'M20 14.6A8.2 8.2 0 0 1 9.4 4a8.3 8.3 0 1 0 10.6 10.6z',
  logout: 'M14 4.5H7.6A1.6 1.6 0 0 0 6 6.1v11.8a1.6 1.6 0 0 0 1.6 1.6H14M11 12h9.4M17.4 8.8 20.6 12l-3.2 3.2',
  check: 'M5.5 12.5l4 4 9-9.5',
  search: 'M10.6 4.2a6.4 6.4 0 1 1 0 12.8 6.4 6.4 0 0 1 0-12.8zM15.4 15.4l4.4 4.4',
  pin: 'M9 3.8h6l-.9 5.4 3 3.3v1.2H6.9v-1.2l3-3.3zM12 13.7v6.5',
  pinF: 'M8.6 3h6.8c.5 0 .8.4.7.9l-.8 5 2.9 3.1c.2.2.3.4.3.6v1c0 .5-.4.8-.8.8h-4.9v5.4a.8.8 0 0 1-1.6 0v-5.4H6.3c-.4 0-.8-.3-.8-.8v-1c0-.2.1-.4.3-.6l2.9-3.1-.8-5c-.1-.5.2-.9.7-.9z',
  file: 'M7.4 3h6.4L19 8.2v10.4A2.4 2.4 0 0 1 16.6 21H7.4A2.4 2.4 0 0 1 5 18.6V5.4A2.4 2.4 0 0 1 7.4 3zM13.6 3.2v5.2h5.2',
  up: 'M12 19V5.5M6.5 11 12 5.5 17.5 11',
  boltF: 'M13.3 2.6 4.8 13.1c-.4.5 0 1.2.6 1.2h5.3l-1.1 7c-.1.8.9 1.2 1.4.6l8.5-10.5c.4-.5 0-1.2-.6-1.2h-5.3l1.1-7c.1-.8-.9-1.2-1.4-.6z',
  clock: 'M12 3.3a8.7 8.7 0 1 1 0 17.4 8.7 8.7 0 0 1 0-17.4zM12 7.4V12l3 2',
  list: 'M4 6.5l1.5 1.5L8.4 5M4 12.5 5.5 14l2.9-3M4 18.5 5.5 20l2.9-3M11.5 6.6h8.5M11.5 12.6h8.5M11.5 18.6h8.5',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2',
};
let maskSeq = 0;
const sf = (d, cls = 'sf', w = 1.7) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const sfFill = (d, cls = 'sf') => `<svg class="${cls}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
const sfCut = (d, cut, cls = 'sf') => {
  const id = `sfm${++maskSeq}`;
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><defs><mask id="${id}"><rect width="24" height="24" fill="#fff"/><path d="${cut}" fill="none" stroke="#000" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></mask></defs><path d="${d}" fill="currentColor" mask="url(#${id})"/></svg>`;
};

/* ─── Formatting ───────────────────────────────────────────────────────────── */
const t24 = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
const dayDiff = (ts) => Math.round((startOfDay(ts) - startOfDay(Date.now())) / 864e5);
function listTime(ts) { // Mail-style
  const d = dayDiff(ts);
  if (d === 0) return t24(ts);
  if (d === -1) return 'Yesterday';
  if (d > -7) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
function dayHeader(ts) {
  const d = dayDiff(ts);
  if (d === 0) return 'Today';
  if (d === -1) return 'Yesterday';
  return new Date(ts).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}
function dueText(ts) { // Reminders-style
  const d = dayDiff(ts);
  const time = t24(ts);
  if (d === 0) return `Today, ${time}`;
  if (d === 1) return `Tomorrow, ${time}`;
  if (d === -1) return `Yesterday, ${time}`;
  if (d > 1 && d < 7) return `${new Date(ts).toLocaleDateString([], { weekday: 'long' })}, ${time}`;
  return `${new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}
function inWords(ts) {
  const diff = ts - Date.now(), m = Math.round(Math.abs(diff) / 6e4);
  const v = m < 60 ? `${Math.max(1, m)} min` : m < 36 * 60 ? `${Math.round(m / 60)} hour${Math.round(m / 60) === 1 ? '' : 's'}` : `${Math.round(m / 1440)} days`;
  return diff >= 0 ? `In ${v}` : `${v} ago`;
}
const dueClass = (ts, done) => (done ? '' : ts < Date.now() ? 'over' : ts - Date.now() < 864e5 ? 'soon' : '');

const AV = ['#4a9a95', '#4f7fc2', '#d0843a', '#c85a50', '#4d9a68', '#a2845e', '#7d8a96', '#c56483', '#5f8fae', '#8a9a4a'];
const avColor = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AV[h % AV.length]; };
const initials = (s) => (String(s || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()) || '#';
const avatar = (name, sm) => `<span class="av${sm ? ' sm' : ''}" style="--c:${avColor(name)}" aria-hidden="true">${esc(initials(name))}</span>`;
const CAT = { academic: 'Academic', schedule: 'Schedule', opportunity: 'Opportunity', payment: 'Payment', document: 'Document' };
const cat = (c) => (CAT[c] ? `<span class="cat ${c}">${CAT[c]}</span>` : '');

const unavailable = (icon, title, text) => `<div class="group"><div class="unavail">${icon}<h3>${title}</h3><p>${text}</p></div></div>`;
const redacted = (n = 3) => `<div class="group">${Array.from({ length: n }, () => `<div class="row" style="--inset:68px"><span class="av" style="--c:#c7c7cc;opacity:.35"></span><div class="main"><div class="redacted" style="width:40%"></div><div class="redacted" style="width:85%;margin-top:9px"></div></div></div>`).join('')}</div>`;
const hero = (title, sub, extra = '', tall = false) => `<header class="hero col${tall ? ' tall' : ''}"><h1 class="t-large">${title}</h1>${sub ? `<p class="t-callout" data-sub>${sub}</p>` : ''}${extra}</header>`;
const sheet = (inner) => `<div class="sheet"><div class="col">${inner}</div></div>`;

/* ─── Toast ────────────────────────────────────────────────────────────────── */
let toastTimer;
function toast(text, action) {
  const t = $('#toast');
  $('#toastText').textContent = text;
  const b = $('#toastAction');
  if (action) { b.hidden = false; b.textContent = action.label; b.onclick = () => { action.fn(); t.classList.remove('show'); }; } else b.hidden = true;
  t.classList.add('show');
  LiquidGlass.refresh(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 5000 : 2400);
}

/* ─── Appearance ───────────────────────────────────────────────────────────── */
function applyTheme(t, persist) {
  root.dataset.theme = t;
  if (persist) localStorage.setItem('theme', t);
  $('#themeIcon').innerHTML = sf(t === 'dark' ? P.sun : P.moon);
  $('meta[name=theme-color]').content = t === 'dark' ? '#040a10' : '#4f7d86';
  Wallpaper.apply(t);
}
applyTheme(root.dataset.theme);
$('#logoutIcon').innerHTML = sf(P.logout);
$('#themeBtn').onclick = () => {
  const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
  if (document.startViewTransition && !reduceMotion) document.startViewTransition(() => applyTheme(next, true));
  else applyTheme(next, true);
};
$('#logoutBtn').onclick = async () => { await fetch('/logout', { method: 'POST' }); location.href = '/login'; };
$('#sendBtn').innerHTML = sf(P.up, 'sf', 2.4);

/* Content floats on the wallpaper, so the top controls stay clear glass; the
   scroll-edge effects switch on once content passes under the floating bars. */
function adaptTop() {
  const sh = $('.view.active .sheet');
  $('#edgeTop').classList.toggle('on', sh ? sh.getBoundingClientRect().top < 64 : false);
  $('#edgeBottom').classList.toggle('on', sh ? sh.getBoundingClientRect().top < innerHeight - 100 : false);
}
addEventListener('scroll', () => requestAnimationFrame(adaptTop), { passive: true });

/* ─── Tab bar with a draggable lens ────────────────────────────────────────── */
const TABS = [
  ['home', 'Home', P.house, P.houseF],
  ['feed', 'Feed', P.tray, P.trayF],
  ['digest', 'Digests', P.doc, [P.docF, P.docCut]],
  ['tasks', 'Tasks', P.circleCheck, [P.circleF, P.checkCut]],
  ['groups', 'Groups', P.people, P.peopleF],
  ['ask', 'Ask', P.bubble, P.bubbleF],
];
const tabbar = $('#tabbar'), lens = $('#lens');
tabbar.insertAdjacentHTML('beforeend', TABS.map(([k, label, o, f]) =>
  `<button class="tab" data-tab="${k}" aria-label="${label}">${sf(o, 'sf o')}${Array.isArray(f) ? sfCut(f[0], f[1], 'sf f') : sfFill(f, 'sf f')}<span>${label}</span></button>`).join(''));
const tabBtns = $$('.tab', tabbar);
let tab = null;

function placeLens(btn, animate = true) {
  if (!btn) return;
  if (!animate) lens.style.transition = 'none';
  lens.style.width = `${btn.offsetWidth}px`;
  lens.style.transform = `translateX(${btn.offsetLeft}px)`;
  if (!animate) { void lens.offsetWidth; lens.style.transition = ''; return; }
  // squash and stretch while it travels
  lens.classList.add('moving');
  clearTimeout(placeLens.t);
  placeLens.t = setTimeout(() => lens.classList.remove('moving'), 180);
}

let drag = null;
tabbar.addEventListener('pointerdown', (e) => {
  const btn = e.target.closest('.tab');
  drag = { x: e.clientX, btn, moved: false, id: e.pointerId };
  tabbar.classList.add('pressed');
});
tabbar.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.moved && Math.abs(e.clientX - drag.x) < 6) return;
  if (!drag.moved) { drag.moved = true; tabbar.setPointerCapture(e.pointerId); tabbar.classList.add('dragging'); }
  const bar = tabbar.getBoundingClientRect();
  const w = lens.offsetWidth;
  const x = Math.max(4, Math.min(bar.width - w - 4, e.clientX - bar.left - w / 2));
  lens.style.transform = `translateX(${x}px)`;
  const center = x + w / 2;
  const near = tabBtns.reduce((a, b) => (Math.abs(b.offsetLeft + b.offsetWidth / 2 - center) < Math.abs(a.offsetLeft + a.offsetWidth / 2 - center) ? b : a));
  tabBtns.forEach((b) => b.classList.toggle('active', b === near));
  drag.near = near;
});
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  tabbar.classList.remove('pressed', 'dragging');
  const target = drag.moved ? drag.near : drag.btn;
  drag = null;
  if (target) go(target.dataset.tab); else placeLens(tabBtns.find((b) => b.dataset.tab === tab));
}
tabbar.addEventListener('pointerup', endDrag);
tabbar.addEventListener('pointercancel', endDrag);
tabbar.addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const i = TABS.findIndex(([k]) => k === tab) + (e.key === 'ArrowRight' ? 1 : -1);
  if (TABS[i]) { go(TABS[i][0]); tabBtns[i].focus(); }
});
addEventListener('resize', () => { placeLens(tabBtns.find((b) => b.dataset.tab === tab), false); $$('.seg').forEach(placeThumb); });

/* ─── Navigation ───────────────────────────────────────────────────────────── */
function go(next) {
  if (!TABS.some(([k]) => k === next)) next = 'home';
  const first = tab === null;
  const same = next === tab;
  tab = next;
  tabBtns.forEach((b) => { const on = b.dataset.tab === next; b.classList.toggle('active', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
  placeLens(tabBtns.find((b) => b.dataset.tab === next), !first);
  if (!same) {
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `v-${next}`));
    const v = $(`#v-${next}`);
    v.classList.remove('fade-in'); void v.offsetWidth; v.classList.add('fade-in');
    scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    $('#composer').hidden = next !== 'ask';
    if (next === 'ask') LiquidGlass.register($('#composer'));
    history.replaceState(null, '', `#${next}`);
  }
  load(next);
  requestAnimationFrame(adaptTop);
}
addEventListener('hashchange', () => go(location.hash.slice(1)));
document.addEventListener('click', (e) => { const a = e.target.closest('[data-go]'); if (a) { e.preventDefault(); go(a.dataset.go); } });

/* Segmented controls */
const seg = (id, options, value) =>
  `<div class="seg" id="${id}" role="tablist"><span class="thumb"></span>${options.map(([k, l]) => `<button role="tab" data-v="${k}" class="${k === value ? 'on' : ''}" aria-selected="${k === value}">${l}</button>`).join('')}</div>`;
function placeThumb(el) {
  const on = $('button.on', el), th = $('.thumb', el);
  if (!on || !th) return;
  th.style.width = `${on.offsetWidth}px`;
  th.style.transform = `translateX(${on.offsetLeft - 2}px)`;
}
function bindSeg(id, fn) {
  const el = $(`#${id}`);
  if (!el) return;
  $('.thumb', el).style.transition = 'none';
  requestAnimationFrame(() => { placeThumb(el); requestAnimationFrame(() => { $('.thumb', el).style.transition = ''; }); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.classList.contains('on')) return;
    $$('button', el).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
    placeThumb(el);
    fn(b.dataset.v);
  });
}

/* ─── State ────────────────────────────────────────────────────────────────── */
const S = {
  status: {}, feedMode: 'important', taskMode: 'open', gFilter: 'all', gQuery: '', digestMode: 'latest', rangePreset: null, rangeResult: null,
  chat: JSON.parse(sessionStorage.getItem('chat') || '[]'),
};

/* ─── Rows ─────────────────────────────────────────────────────────────────── */
function msgRow(m, { dot = false } = {}) {
  const body = (m.body || '').trim();
  return `<div class="row tap msg" style="--inset:68px" data-id="${esc(m.id)}" tabindex="0">
    ${dot ? '<span class="unread" aria-label="Important"></span>' : ''}
    ${avatar(m.chat_name)}
    <div class="main">
      <div class="line"><span class="ttl">${esc(m.chat_name)}</span><span class="meta"><time data-ts="${m.ts}">${listTime(m.ts)}</time></span></div>
      <div class="sub">${esc(m.sender_name)}</div>
      ${body ? `<div class="txt peek">${esc(body)}</div><div class="expand"><div><div class="txt">${esc(body)}</div></div></div>` : ''}
      ${m.file_name ? `<div class="attach">${sf(P.file, 'sf sm')}${esc(m.file_name)}</div>` : ''}
      ${cat(m.category)}
    </div>
  </div>`;
}
document.addEventListener('click', (e) => {
  const r = e.target.closest('.row.msg');
  if (r && !e.target.closest('a,button')) r.classList.toggle('open');
});
document.addEventListener('keydown', (e) => {
  const r = e.target.closest && e.target.closest('.row.msg');
  if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); r.classList.toggle('open'); }
});

function taskRow(t) {
  const due = t.due_at ? `<span class="due ${dueClass(t.due_at, t.completed)}">${dueText(t.due_at)}</span>` : t.deadline_text ? `<span class="due">${esc(t.deadline_text)}</span>` : '';
  const src = t.source_group ? esc(t.source_group) : '';
  return `<div class="row task ${t.completed ? 'done' : ''}" style="--inset:52px" data-id="${t.id}">
    <button class="chk" aria-label="${t.completed ? 'Mark as not done' : 'Mark as done'}" aria-pressed="${!!t.completed}">${sf(P.check, 'sf', 2.8).replace('class="sf"', 'class="sf" style="color:#fff"')}</button>
    <div class="main"><div class="ttl regular" style="white-space:normal">${esc(t.text)}</div>
      <div class="sub">${[due, src].filter(Boolean).join(' · ')}</div></div>
  </div>`;
}

/* ─── Home ─────────────────────────────────────────────────────────────────── */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good Evening' : h < 12 ? 'Good Morning' : h < 17 ? 'Good Afternoon' : 'Good Evening';
}
async function loadHome() {
  const v = $('#v-home');
  if (!v.dataset.built) {
    v.innerHTML = hero(greeting(), '&nbsp;', `
      <div class="widgets">
        <div class="widget glass clear" id="wImp" data-bezel="20" data-frost="4"><div class="w-k">${sfFill(P.boltF)}Important</div><div class="w-v">–</div><div class="w-s">today</div></div>
        <div class="widget glass clear wide" id="wNext" data-bezel="20" data-frost="4"><div class="w-k">${sf(P.clock)}Next Deadline</div><div class="w-title">&nbsp;</div><div class="w-when">&nbsp;</div><div class="w-s">&nbsp;</div></div>
        <div class="widget glass clear" id="wTasks" data-bezel="20" data-frost="4"><div class="w-k">${sf(P.list)}Open Tasks</div><div class="w-v">–</div><div class="w-s">&nbsp;</div></div>
      </div>`, true) +
      sheet(`
        <section class="sec"><div class="sec-h"><h2 class="t-title2">Important</h2><a href="#feed" class="more-link" data-go="feed">See All</a></div><div id="homeImp">${redacted(3)}</div></section>
        <section class="sec"><div class="sec-h"><h2 class="t-title2">Up Next</h2><a href="#tasks" class="more-link" data-go="tasks">See All</a></div><div id="homeNext">${redacted(2)}</div></section>
        <section class="sec"><div class="sec-h"><h2 class="t-title2">Latest Digest</h2><a href="#digest" class="more-link" data-go="digest">See All</a></div><div id="homeDigest">${redacted(1)}</div></section>`);
    v.dataset.built = '1';
    LiquidGlass.scan(v);
  }
  const [o, msgs, sums] = await Promise.all([api('/api/overview'), api('/api/messages?limit=4&relevant=1'), api('/api/summaries')]);
  const first = String(o.userName || '').split(' ')[0];
  $('h1', v).textContent = `${greeting()}${first && first !== 'User' ? `, ${first}` : ''}`;
  const next = o.upcoming.find((t) => t.due_at > Date.now()) || o.upcoming[0];
  $('[data-sub]', v).textContent = o.importantToday
    ? `${o.importantToday} important update${o.importantToday === 1 ? '' : 's'} across your groups today.`
    : 'Nothing important in your groups yet today.';

  $('#wImp .w-v').textContent = o.importantToday;
  $('#wImp .w-s').textContent = `of ${o.messagesToday} group message${o.messagesToday === 1 ? '' : 's'} today`;
  $('#wTasks .w-v').textContent = o.openTasks;
  const week = o.upcoming.filter((t) => t.due_at - Date.now() < 7 * 864e5).length;
  $('#wTasks .w-s').textContent = week ? `${week} due this week` : 'none due this week';
  if (next) {
    $('#wNext .w-title').textContent = next.text;
    $('#wNext .w-when').textContent = inWords(next.due_at);
    $('#wNext .w-s').textContent = `${dueText(next.due_at)}${next.source_group ? ` · ${next.source_group}` : ''}`;
  } else {
    $('#wNext .w-title').textContent = 'Nothing scheduled';
    $('#wNext .w-when').textContent = 'All clear';
    $('#wNext .w-s').textContent = 'Deadlines from your groups appear here';
  }

  $('#homeImp').innerHTML = msgs.length
    ? `<div class="group">${msgs.map((m) => msgRow(m)).join('')}</div>`
    : unavailable(sf(P.tray, 'sf'), 'All Quiet', 'Important group messages will appear here as they arrive.');
  $('#homeNext').innerHTML = o.upcoming.length
    ? `<div class="group">${o.upcoming.slice(0, 4).map((t) => {
      const d = new Date(t.due_at);
      return `<div class="row" style="--inset:72px"><div class="cal"><small>${d.toLocaleDateString([], { weekday: 'short' })}</small><b>${d.getDate()}</b></div>
        <div class="main"><div class="ttl regular" style="white-space:normal">${esc(t.text)}</div><div class="sub">${t24(t.due_at)}${t.source_group ? ` · ${esc(t.source_group)}` : ''}</div></div>
        <span class="due ${dueClass(t.due_at)}">${inWords(t.due_at).replace(/^In /, 'in ')}</span></div>`;
    }).join('')}</div>`
    : unavailable(sf(P.clock, 'sf'), 'No Deadlines', 'When a group mentions a due date, it shows up here.');
  const s = sums[0];
  $('#homeDigest').innerHTML = s ? digestGroup([s]) : unavailable(sf(P.doc, 'sf'), 'No Digest Yet', `Your first digest arrives within ${o.digestEveryMinutes} minutes.`);
}

/* ─── Feed ─────────────────────────────────────────────────────────────────── */
async function loadFeed() {
  const v = $('#v-feed');
  if (!v.dataset.built) {
    v.innerHTML = hero('Feed', 'Messages from your groups, newest first.') + sheet(`${seg('feedSeg', [['important', 'Important'], ['all', 'All Messages']], S.feedMode)}<div id="feedList">${redacted(4)}</div>`);
    bindSeg('feedSeg', (val) => { S.feedMode = val; loadFeed(); });
    v.dataset.built = '1';
  }
  const rows = await api(`/api/messages?limit=150${S.feedMode === 'important' ? '&relevant=1' : ''}`);
  const list = $('#feedList');
  if (!rows.length) {
    list.innerHTML = unavailable(sf(P.tray, 'sf'), S.feedMode === 'important' ? 'Nothing Important Yet' : 'No Messages', S.feedMode === 'important' ? 'When something worth your attention lands in a group, it shows up here.' : 'Group messages appear here as they arrive.');
    return;
  }
  const byDay = [];
  for (const m of rows) {
    const k = dayHeader(m.ts);
    if (!byDay.length || byDay[byDay.length - 1].k !== k) byDay.push({ k, items: [] });
    byDay[byDay.length - 1].items.push(m);
  }
  list.innerHTML = byDay.map((d) => `<div class="daylabel">${d.k}</div><div class="group">${d.items.map((m) => msgRow(m, { dot: S.feedMode === 'all' && m.relevant })).join('')}</div>`).join('');
}

/* ─── Digests ──────────────────────────────────────────────────────────────── */
function digestGroup(items) {
  return `<div class="group">${items.map((s) => `<div class="row" style="--inset:68px">${avatar(s.chat_name)}<div class="main">
    <div class="line"><span class="ttl">${esc(s.chat_name)}</span><span class="meta">${t24(s.created_at)}</span></div>
    <div class="sub">${s.message_count} messages</div>
    ${s.summary ? `<div class="txt" style="color:var(--label)">${esc(s.summary)}</div>` : ''}
    ${(s.highlights || []).map((h) => `<div class="txt" style="margin-top:6px">${CAT[h.category] ? `<span class="cat ${h.category}" style="margin:0 6px 0 0">${CAT[h.category]}</span>` : ''}${esc(h.text)}</div>`).join('')}
  </div></div>`).join('')}</div>`;
}
/* Time range: quick presets plus From/To pickers. Times are the browser's local time. */
const HOUR = 36e5;
const toInput = (ts) => { const d = new Date(ts); d.setSeconds(0, 0); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const RANGE_PRESETS = [
  ['3h', 'Last 3 Hours', () => [Date.now() - 3 * HOUR, Date.now()]],
  ['morning', 'This Morning', () => { let d = startOfDay(Date.now()); if (Date.now() < d + 6 * HOUR) d -= 24 * HOUR; return [d + 6 * HOUR, Math.min(d + 12 * HOUR, Date.now())]; }],
  ['today', 'Today', () => [startOfDay(Date.now()), Date.now()]],
  ['yesterday', 'Yesterday', () => [startOfDay(Date.now()) - 24 * HOUR, startOfDay(Date.now())]],
  ['24h', 'Last 24 Hours', () => [Date.now() - 24 * HOUR, Date.now()]],
];
function setRange(key) {
  const p = RANGE_PRESETS.find(([k]) => k === key);
  if (!p) return;
  const [from, to] = p[2]();
  $('#rFrom').value = toInput(from); $('#rTo').value = toInput(to);
  S.rangePreset = key;
  $$('#rangeChips .chip-r').forEach((c) => c.classList.toggle('on', c.dataset.p === key));
}
function rangeGroups(r) {
  return `<div class="group">${r.groups.map((g) => `<div class="row" style="--inset:68px">${avatar(g.chatName)}<div class="main">
    <div class="line"><span class="ttl">${esc(g.chatName)}</span><span class="meta">${g.messageCount} message${g.messageCount === 1 ? '' : 's'}</span></div>
    ${g.summary ? `<div class="txt" style="color:var(--label)">${esc(g.summary)}</div>` : ''}
    ${(g.highlights || []).map((h) => `<div class="txt" style="margin-top:6px">${CAT[h.category] ? `<span class="cat ${h.category}" style="margin:0 6px 0 0">${CAT[h.category]}</span>` : ''}${esc(h.text)}${h.sender ? ` <span class="c3">· ${esc(h.sender)}</span>` : ''}</div>`).join('')}
    ${(g.tasks || []).map((t) => `<div class="txt" style="margin-top:6px"><span class="cat todo" style="margin:0 6px 0 0">To Do</span>${esc(t.text)}${t.dueAt ? ` <span class="c3">· ${esc(dueText(t.dueAt))}</span>` : t.deadlineText ? ` <span class="c3">· ${esc(t.deadlineText)}</span>` : ''}</div>`).join('')}
  </div></div>`).join('')}</div>`;
}
function rangeResult(r) {
  if (r.error) return unavailable(sf(P.clock, 'sf'), 'Couldn’t Summarize', esc(r.error));
  const head = `<div class="daylabel">${esc(r.label)}  ·  ${r.messageCount} message${r.messageCount === 1 ? '' : 's'}</div>`;
  const early = r.recordsStart ? `<p class="t-foot sec-foot">The agent has no messages from before it started recording, so the start of this window is empty.</p>` : '';
  if (!r.groups.length) {
    return head + unavailable(sf(P.tray, 'sf'), r.messageCount ? 'Nothing Important' : 'No Messages',
      r.messageCount ? 'Your groups were active, but nothing in this window needed your attention.' : 'No group messages were stored for this window.') + early;
  }
  const more = r.moreGroups ? `<p class="t-foot sec-foot">${r.moreGroups} quieter group${r.moreGroups === 1 ? '' : 's'} not shown.</p>` : '';
  return head + rangeGroups(r) + more + early;
}
async function runRange() {
  const b = $('#runRange'), out = $('#rangeOut');
  const from = new Date($('#rFrom').value).getTime(), to = new Date($('#rTo').value).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to)) { out.innerHTML = rangeResult({ error: 'Pick a start and an end.' }); return; }
  if (from >= to) { out.innerHTML = rangeResult({ error: 'The start must be before the end.' }); return; }
  b.disabled = true; b.innerHTML = '<span class="spinner"></span><span>Summarizing</span>';
  out.innerHTML = `<div class="daylabel">Reading your groups…</div>${redacted(3)}<p class="t-foot sec-foot">Busy windows can take up to a minute.</p>`;
  let r;
  try { r = await post('/api/digest/range', { from, to, send: $('#rSend').checked }); } catch (e) { r = { error: 'Couldn’t reach the server.' }; }
  b.disabled = false; b.innerHTML = `${sf(P.doc, 'sf sm', 2)}<span>Summarize This Window</span>`;
  S.rangeResult = r;
  out.innerHTML = rangeResult(r);
  out.classList.remove('fade-in'); void out.offsetWidth; out.classList.add('fade-in');
  if (!r.error && $('#rSend').checked) toast('Sent to Telegram');
}

async function loadDigest() {
  const v = $('#v-digest');
  if (!v.dataset.built) {
    v.innerHTML = hero('Digests', `What mattered in each group, every ${S.status.digestEveryMinutes || 60} minutes.`) +
      sheet(`${seg('digestSeg', [['latest', 'Latest'], ['range', 'Time Range']], S.digestMode)}
        <div id="digestLatest"${S.digestMode === 'range' ? ' hidden' : ''}>
          <button class="btn tinted block" id="runDigest" style="margin-bottom:6px">${sf(P.refresh, 'sf sm', 2)}<span>Summarize Now</span></button><div id="digestList">${redacted(3)}</div>
        </div>
        <div id="digestRange"${S.digestMode === 'range' ? '' : ' hidden'}>
          <div class="chips-row" id="rangeChips" role="group" aria-label="Quick ranges">${RANGE_PRESETS.map(([k, l]) => `<button class="chip-r" data-p="${k}">${l}</button>`).join('')}</div>
          <div class="group">
            <label class="row field-row"><span class="ttl regular">From</span><input class="dt" type="datetime-local" id="rFrom"></label>
            <label class="row field-row"><span class="ttl regular">To</span><input class="dt" type="datetime-local" id="rTo"></label>
            <div class="row field-row"><span class="ttl regular">Also Send to Telegram</span><label class="switch" aria-label="Also send to Telegram"><input type="checkbox" id="rSend"><span></span></label></div>
          </div>
          <p class="t-foot sec-foot">Covers every message stored in that window, including ones already in a digest. Up to 7 days.</p>
          <button class="btn filled block" id="runRange" style="margin-top:16px">${sf(P.doc, 'sf sm', 2)}<span>Summarize This Window</span></button>
          <div id="rangeOut" style="margin-top:8px"></div>
        </div>`);
    bindSeg('digestSeg', (val) => {
      S.digestMode = val;
      $('#digestLatest').hidden = val !== 'latest';
      $('#digestRange').hidden = val !== 'range';
      const shown = $(val === 'range' ? '#digestRange' : '#digestLatest');
      shown.classList.remove('fade-in'); void shown.offsetWidth; shown.classList.add('fade-in');
    });
    $('#rangeChips').onclick = (e) => { const c = e.target.closest('.chip-r'); if (c) setRange(c.dataset.p); };
    ['#rFrom', '#rTo'].forEach((s) => $(s).addEventListener('input', () => { S.rangePreset = null; $$('#rangeChips .chip-r').forEach((c) => c.classList.remove('on')); }));
    $('#runRange').onclick = runRange;
    setRange(S.rangePreset || 'morning');
    if (S.rangeResult) $('#rangeOut').innerHTML = rangeResult(S.rangeResult);
    $('#runDigest').onclick = async () => {
      const b = $('#runDigest');
      b.disabled = true; b.querySelector('svg').outerHTML = '<span class="spinner"></span>'; b.querySelector('span:last-child').textContent = 'Summarizing';
      await post('/api/digest/run');
      setTimeout(() => {
        b.disabled = false; b.querySelector('.spinner').outerHTML = sf(P.refresh, 'sf sm', 2); b.querySelector('span:last-child').textContent = 'Summarize Now';
        loadDigest(); toast('Digest updated');
      }, 9000);
    };
    v.dataset.built = '1';
  }
  const rows = await api('/api/summaries');
  const list = $('#digestList');
  if (!rows.length) { list.innerHTML = `<div style="margin-top:18px">${unavailable(sf(P.doc, 'sf'), 'No Digests Yet', 'The first one arrives once your groups have something worth summarizing.')}</div>`; return; }
  const byDay = [];
  for (const s of rows) {
    const k = dayHeader(s.created_at);
    if (!byDay.length || byDay[byDay.length - 1].k !== k) byDay.push({ k, items: [] });
    byDay[byDay.length - 1].items.push(s);
  }
  list.innerHTML = byDay.map((d) => `<div class="daylabel">${d.k}</div>${digestGroup(d.items)}`).join('');
}

/* ─── Tasks ────────────────────────────────────────────────────────────────── */
async function loadTasks() {
  const v = $('#v-tasks');
  if (!v.dataset.built) {
    v.innerHTML = hero('Tasks', '&nbsp;') + sheet(`${seg('taskSeg', [['open', 'Open'], ['done', 'Completed']], S.taskMode)}<div id="taskList">${redacted(3)}</div>`);
    bindSeg('taskSeg', (val) => { S.taskMode = val; loadTasks(); });
    v.dataset.built = '1';
  }
  const all = await api('/api/tasks');
  const open = all.filter((t) => !t.completed);
  $('[data-sub]', v).textContent = open.length ? `${open.length} open, found in your group chats.` : 'Nothing open. Deadlines from your groups land here.';
  const list = $('#taskList');
  if (S.taskMode === 'done') {
    const done = all.filter((t) => t.completed);
    list.innerHTML = done.length ? `<div class="group">${done.map(taskRow).join('')}</div>` : unavailable(sf(P.circleCheck, 'sf'), 'No Completed Tasks', 'Tasks you tick off appear here.');
    return;
  }
  if (!open.length) { list.innerHTML = unavailable(sf(P.circleCheck, 'sf'), 'All Done', 'No open tasks. New ones appear when a group mentions a deadline.'); return; }
  const buckets = [['Overdue', []], ['Today', []], ['Tomorrow', []], ['This Week', []], ['Later', []], ['No Date', []]];
  const B = Object.fromEntries(buckets);
  for (const t of open) {
    if (!t.due_at) B['No Date'].push(t);
    else if (t.due_at < Date.now()) B.Overdue.push(t);
    else { const d = dayDiff(t.due_at); (d === 0 ? B.Today : d === 1 ? B.Tomorrow : d < 7 ? B['This Week'] : B.Later).push(t); }
  }
  list.innerHTML = buckets.filter(([, items]) => items.length).map(([k, items]) =>
    `<div class="daylabel"${k === 'Overdue' ? ' style="color:var(--red)"' : ''}>${k}</div><div class="group">${items.map(taskRow).join('')}</div>`).join('');
}
$('#v-tasks').addEventListener('click', async (e) => {
  const b = e.target.closest('.chk');
  if (!b) return;
  const row = b.closest('.task'), id = row.dataset.id, done = !row.classList.contains('done');
  row.classList.toggle('done', done);
  b.setAttribute('aria-pressed', done);
  await post(`/api/tasks/${id}/done`, { done });
  // Like Reminders: the row lingers a moment, then tidies itself away.
  setTimeout(() => {
    const group = row.parentElement;
    row.classList.add('leaving');
    setTimeout(() => { row.remove(); loadTasks(); }, 450);
  }, 900);
  toast(done ? 'Completed' : 'Moved back to Open', { label: 'Undo', fn: async () => { await post(`/api/tasks/${id}/done`, { done: !done }); loadTasks(); } });
});

/* ─── Groups ───────────────────────────────────────────────────────────────── */
let groupsCache = [];
async function loadGroups() {
  const v = $('#v-groups');
  if (!v.dataset.built) {
    v.innerHTML = hero('Groups', '&nbsp;') + sheet(`
      <label class="search">${sf(P.search, 'sf sm')}<input id="gq" type="search" placeholder="Search" aria-label="Search groups"></label>
      ${seg('gSeg', [['all', 'All'], ['active', 'Active'], ['pinned', 'Pinned'], ['muted', 'Muted']], S.gFilter)}
      <div id="groupList">${redacted(5)}</div>
      <p class="t-foot sec-foot">Turn off a group to stop alerts and digests from it. Pinned groups are listed first.</p>`);
    bindSeg('gSeg', (val) => { S.gFilter = val; renderGroups(); });
    $('#gq').addEventListener('input', (e) => { S.gQuery = e.target.value.trim().toLowerCase(); renderGroups(); });
    v.dataset.built = '1';
  }
  groupsCache = await api('/api/groups');
  const watched = groupsCache.filter((g) => !g.muted).length;
  $('[data-sub]', v).textContent = `${watched} watched${groupsCache.length - watched ? `, ${groupsCache.length - watched} turned off` : ''}.`;
  renderGroups();
}
function renderGroups() {
  let rows = groupsCache.filter((g) => !S.gQuery || g.name.toLowerCase().includes(S.gQuery));
  if (S.gFilter === 'pinned') rows = rows.filter((g) => g.pinned);
  if (S.gFilter === 'muted') rows = rows.filter((g) => g.muted);
  if (S.gFilter === 'active') rows = rows.filter((g) => g.recent_count > 0).sort((a, b) => b.recent_count - a.recent_count);
  const list = $('#groupList');
  if (!rows.length) {
    list.innerHTML = unavailable(sf(P.people, 'sf'), S.gQuery ? 'No Results' : 'No Groups', S.gQuery ? `No groups match "${esc(S.gQuery)}".` : groupsCache.length ? 'Nothing in this filter.' : 'Groups appear once WhatsApp is linked.');
    return;
  }
  list.innerHTML = `<div class="group">${rows.slice(0, 300).map((g) => `<div class="row" style="--inset:60px;align-items:center" data-id="${esc(g.id)}">
    ${avatar(g.name, true)}
    <div class="main"><div class="ttl regular">${esc(g.name)}</div><div class="t-foot c2">${g.recent_count} in the last day${g.recent_relevant ? `, ${g.recent_relevant} important` : ''}</div></div>
    <button class="pin${g.pinned ? ' on' : ''}" data-flag="pinned" aria-pressed="${!!g.pinned}" aria-label="${g.pinned ? 'Unpin' : 'Pin'} ${esc(g.name)}">${g.pinned ? sfFill(P.pinF, 'sf sm') : sf(P.pin, 'sf sm')}</button>
    <label class="switch" aria-label="Watch ${esc(g.name)}"><input type="checkbox" data-flag="muted" ${g.muted ? '' : 'checked'}><span></span></label>
  </div>`).join('')}</div>`;
}
async function setGroupFlag(id, flag, value) {
  await post(`/api/groups/${encodeURIComponent(id)}`, { [flag]: value });
  const g = groupsCache.find((x) => x.id === id);
  if (g) g[flag] = value ? 1 : 0;
  return g;
}
$('#v-groups').addEventListener('change', async (e) => {
  const inp = e.target.closest('input[data-flag="muted"]');
  if (!inp) return;
  const id = inp.closest('.row').dataset.id, muted = !inp.checked;
  const g = await setGroupFlag(id, 'muted', muted);
  toast(`${muted ? 'Stopped watching' : 'Watching'} ${g ? g.name : 'group'}`, { label: 'Undo', fn: async () => { await setGroupFlag(id, 'muted', !muted); renderGroups(); } });
});
$('#v-groups').addEventListener('click', async (e) => {
  const b = e.target.closest('.pin');
  if (!b) return;
  const id = b.closest('.row').dataset.id, pinned = !b.classList.contains('on');
  b.classList.toggle('on', pinned);
  b.innerHTML = pinned ? sfFill(P.pinF, 'sf sm') : sf(P.pin, 'sf sm');
  await setGroupFlag(id, 'pinned', pinned);
});

/* ─── Ask ──────────────────────────────────────────────────────────────────── */
const SUGGEST = ['What deadlines are coming up?', 'Summarize today in my class groups', 'Any scholarships or internships posted?', 'Did anyone share lecture slides?'];
function loadAsk() {
  const v = $('#v-ask');
  if (!v.dataset.built) { v.innerHTML = hero('Ask', 'Questions about the last seven days of group messages.') + sheet('<div class="thread" id="thread"></div>'); v.dataset.built = '1'; }
  renderThread();
}
function renderThread(typing = false) {
  const th = $('#thread');
  if (!th) return;
  th.innerHTML = (S.chat.length ? '' : `<p class="t-foot c2" style="margin:0 4px 10px">Try asking</p><div class="chips">${SUGGEST.map((s) => `<button class="chip-q">${esc(s)}</button>`).join('')}</div>`) +
    S.chat.map((m) => `<div class="bubble ${m.me ? 'me' : 'ai'}">${esc(m.text)}</div>`).join('') +
    (typing ? '<div class="bubble ai" aria-label="Thinking"><span class="dots"><i></i><i></i><i></i></span></div>' : '');
  const last = th.lastElementChild;
  if (last && S.chat.length) last.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'end' });
}
async function ask(text) {
  const q = (text ?? $('#q').value).trim();
  if (!q) return;
  $('#q').value = ''; $('#sendBtn').disabled = true;
  S.chat.push({ me: true, text: q }); renderThread(true);
  try { const r = await post('/api/ask', { question: q }); S.chat.push({ me: false, text: r.answer }); }
  catch { S.chat.push({ me: false, text: 'Couldn’t reach the server. Try again.' }); }
  S.chat = S.chat.slice(-30);
  sessionStorage.setItem('chat', JSON.stringify(S.chat));
  $('#sendBtn').disabled = false;
  renderThread();
}
$('#sendBtn').onclick = () => ask();
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') ask(); });
$('#v-ask').addEventListener('click', (e) => { const b = e.target.closest('.chip-q'); if (b) ask(b.textContent); });

/* ─── Status & linking ─────────────────────────────────────────────────────── */
async function refreshStatus() {
  const s = await api('/api/status');
  S.status = s;
  $('#dot').classList.toggle('on', !!s.connected);
  $('#statusText').textContent = s.connected ? 'Connected' : 'Not Linked';
  LiquidGlass.refresh($('#status'));
  if (!s.connected) showLink(); else $('#linkScrim').classList.remove('show');
}
async function showLink() {
  const l = await api('/api/link');
  if (l.connected) { $('#linkScrim').classList.remove('show'); return; }
  $('#linkScrim').classList.add('show');
  $('#linkBody').innerHTML =
    (l.qr ? `<div class="qr"><img src="${l.qr}" alt="QR code for linking WhatsApp"></div>` : '<p class="t-sub" style="margin:18px 0">Preparing a code…</p>') +
    (l.pairingCode ? `<p class="t-sub">Or tap Link with Phone Number Instead, and enter</p><div class="code">${esc(l.pairingCode)}</div>` : '');
  LiquidGlass.register($('#linkScrim .modal'));
}

/* ─── Live updates ─────────────────────────────────────────────────────────── */
const loaders = { home: loadHome, feed: loadFeed, digest: loadDigest, tasks: loadTasks, groups: loadGroups, ask: loadAsk };
function load(t) { Promise.resolve(loaders[t] && loaders[t]()).catch((err) => console.error(err)).finally(() => requestAnimationFrame(adaptTop)); }
let refreshTimer;
function refreshSoon(which) { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { if (which.includes(tab)) load(tab); }, 700); }

let ws, wsDelay = 1000;
function connectWS() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);
  ws.onopen = () => { wsDelay = 1000; };
  ws.onmessage = (ev) => {
    const e = JSON.parse(ev.data);
    if (e.type === 'status') refreshStatus();
    else if (e.type === 'qr') showLink();
    else if (e.type === 'message_update') refreshSoon(['feed', 'home']);
    else if (e.type === 'digest') { refreshSoon(['digest', 'home']); toast('New digest'); }
    else if (e.type === 'tasks_changed') refreshSoon(['tasks', 'home']);
    else if (e.type === 'groups_changed') refreshSoon(['groups', 'home']);
  };
  ws.onclose = () => { setTimeout(connectWS, wsDelay); wsDelay = Math.min(wsDelay * 2, 15000); };
}

/* ─── Boot ─────────────────────────────────────────────────────────────────── */
LiquidGlass.scan();
go(location.hash.slice(1) || 'home');
addEventListener('load', () => placeLens(tabBtns.find((b) => b.dataset.tab === tab), false));
refreshStatus().catch(() => {});
connectWS();
setInterval(() => refreshStatus().catch(() => {}), 30000);
setInterval(() => $$('time[data-ts]').forEach((t) => { t.textContent = listTime(Number(t.dataset.ts)); }), 60000);
})();
