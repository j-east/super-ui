// claude-pane client: tab bar, shared launcher/status chrome, alerts, themes, socket.
import { THEMES, DEFAULT_THEME, applyTheme } from './themes.js';
import { TabView } from './tabview.js';
import { initWorkspaces } from './workspaces.js';
import { setWelcomeInfo, setWelcomeWorkspaces, setFound } from './welcome.js';
import { attachTabDrag, isDragging, consumeDragClick, endDrag } from './tabdrag.js';
import { Pane } from './pane.js';
import { initInbox } from './inbox.js';
import { initRegistrar } from './registrar.js';
import { initLater } from './later.js';
import { initAccounts, setAccounts, accountError, openAccounts, accountsOn, fillAccountSelect, accountMark, accountName, limitNote, loginNote } from './accounts.js';
import { pickerOn, tabAccountName } from './accounts.js';

const $ = (id) => document.getElementById(id);
// Hosted by the native app? (WKWebView script bridge) Otherwise a plain browser window.
// (Mac app: WKWebView script bridge. Windows app: the Electron preload's bridge. Same messages.)
const native = window.webkit?.messageHandlers?.native ?? window.cpHost ?? null;
// Each window owns its own tabs on the server; keep the id across reloads.
const params = new URLSearchParams(location.search);
if (!params.get('w')) { params.set('w', crypto.randomUUID()); history.replaceState(null, '', `?${params}`); }
const views = new Map(); // tab id -> TabView
// The window shows one pane, two side by side (split) or up to four in a grid (quad). `focused` is the one the tab bar and keyboard
// act on; `active` is the tab shown in it.
const panesEl = $('panes');
const panes = [];
let focused = null;
let active = null;
const recent = []; // tab ids, most recently shown first (what a new split pane shows)
let home = '';
let platform = '';
let pendingFocus = null;

// ---------- themes ----------
let themeName = localStorage.getItem('theme') || DEFAULT_THEME;
const themeSel = $('theme');
for (const dark of [true, false]) { // the list is long: dark ones first, then light
  const g = document.createElement('optgroup');
  g.label = dark ? 'Dark' : 'Light';
  for (const [k, t] of Object.entries(THEMES)) if (t.dark === dark) g.append(new Option(t.label, k));
  themeSel.append(g);
}
themeSel.value = THEMES[themeName] ? themeName : DEFAULT_THEME;
let theme = applyTheme(themeSel.value, []);
themeSel.onchange = () => {
  localStorage.setItem('theme', themeSel.value);
  theme = applyTheme(themeSel.value, [...views.values()].map((v) => v.term));
  active?.focusInput();
};

// ---------- panes ----------
function newPane() {
  const p = new Pane(panesEl, { send, onFocus: (q) => { if (q !== focused) focusPane(q); } });
  panes.push(p);
  syncSplit();
  return p;
}
/** The window's layout follows how many panes it has: one, two side by side (split) or up to four in a grid (quad). */
function syncSplit() {
  const n = panes.length, b = $('split-btn');
  panesEl.classList.toggle('split', n > 1);
  panesEl.classList.toggle('quad', n > 2);
  b.classList.toggle('on', n > 1);
  b.textContent = n > 2 ? '⊞ Quad' : '◫ Split';
  b.title = (n > 2 ? 'Four tabs in a grid. Click to go back to one.' : n > 1 ? 'Two tabs side by side. Click for four in a grid (quad).' : 'Split: show two tabs side by side; click again for four (quad).')
    + ' ⌘\\ steps through. Drag a tab onto a pane to show it there.';
}
const paneOf = (v) => panes.find((p) => p.view === v) ?? (dockPane?.view === v ? dockPane : null);
/** The sessions that are tabs: every one but the Steward, which lives in its own panel on the right. */
const tabViews = () => [...views.values()].filter((v) => v.role !== 'steward');
const stewardView = () => [...views.values()].find((v) => v.role === 'steward') ?? null;
/** The session your typing goes to: the Steward while you are working in its panel, else the active tab. */
const kb = () => (dockFocus && dockPane?.view ? dockPane.view : active);
const shown = (v) => !!paneOf(v);

let toldActive = null;
/** The server keeps which tab is in front, so reopening the window (or reloading the page) comes back to it. */
function tellActive() {
  if (active && active.role !== 'steward' && active.id !== toldActive) { toldActive = active.id; send({ type: 'active-tab', tab: active.id }); }
}
function focusPane(p) {
  if (focused && focused !== p) focused.setFocused(false);
  focused = p;
  setDockFocus(false);
  p.setFocused(panes.length > 1);
  active = p.view;
  if (active) { active.attention = null; active.focusInput(); touch(active.id); navRecord(active.id); }
  tellActive();
  renderTabs();
}
function touch(id) {
  const i = recent.indexOf(id); if (i >= 0) recent.splice(i, 1); recent.unshift(id);
  const v = views.get(id); if (v) lastInGroup.set(v.group, id);
}

// ---------- back and forward: the sessions you have been in, in order, like a browser's history ----------
// Going to a tab any other way (click, ⌘1, a jump) starts a new branch and drops what was ahead.
const nav = { back: [], fwd: [], cur: null, moving: false };
function navRecord(id) {
  if (nav.moving || id === nav.cur) return;
  if (nav.cur) { nav.back.push(nav.cur); if (nav.back.length > 200) nav.back.shift(); }
  nav.cur = id;
  nav.fwd.length = 0;
  navButtons();
}
/** A tab is gone: it drops out of the history rather than leaving a dead stop in it. */
function navForget(id) {
  for (const s of [nav.back, nav.fwd]) { let i; while ((i = s.indexOf(id)) >= 0) s.splice(i, 1); }
  if (nav.cur === id) nav.cur = null;
  navButtons();
}
function navStep(from, to) {
  let id = null;
  while (from.length && !views.has(id = from.pop())) id = null;
  if (!id) { navButtons(); return; }
  if (nav.cur && views.has(nav.cur)) to.push(nav.cur);
  nav.cur = id;
  nav.moving = true;
  try { activate(id); } finally { nav.moving = false; }
  navButtons();
}
const goBack = () => navStep(nav.back, nav.fwd);
const goForward = () => navStep(nav.fwd, nav.back);
function navButtons() {
  $('back-btn').disabled = !nav.back.some((id) => views.has(id));
  $('fwd-btn').disabled = !nav.fwd.some((id) => views.has(id));
}
$('back-btn').onclick = goBack;
$('fwd-btn').onclick = goForward;

// ---------- lanes: a tab and the sessions it opened share one row in the list ----------
// Tabs with the same `group` are one row on the left; the row's sessions are the strip across the top.
const lastInGroup = new Map(); // group -> the tab of it you looked at last
const groupOf = (v) => [...views.values()].filter((x) => x.group === v.group);
/** The session a row is named after: the one that opened the lanes, or the oldest left. */
const headOf = (members) => members.find((x) => x.id === x.group) ?? members[0];
const groupCount = () => new Set([...views.values()].map((v) => v.group)).size;
const stage = document.createElement('div');
stage.id = 'stage';
const lanesEl = document.createElement('div');
lanesEl.id = 'lanes'; lanesEl.hidden = true;
panesEl.replaceWith(stage);
stage.append(lanesEl, panesEl);
// Right-click a lane: move it out from under the session that opened it, or close it.
const laneMenu = document.createElement('div');
laneMenu.className = 'send-to-menu'; laneMenu.hidden = true;
document.body.append(laneMenu);
document.addEventListener('click', () => { laneMenu.hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') laneMenu.hidden = true; });
window.addEventListener('resize', () => { laneMenu.hidden = true; });
function laneMenuAt(e, v) {
  e.preventDefault(); e.stopPropagation();
  laneMenu.replaceChildren();
  const item = (label, title, run) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.title = title;
    b.onclick = () => { laneMenu.hidden = true; run(); };
    laneMenu.append(b);
  };
  item('Move out as its own tab', `"${v.lane}" leaves this session and gets its own row in the tab list. ${v.agentName} keeps running; nothing is restarted.`, () => send({ type: 'detach-lane', tab: v.id }));
  item('Close lane', 'Close this lane (ends its shell)', () => send({ type: 'close-tab', tab: v.id }));
  laneMenu.hidden = false;
  laneMenu.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - laneMenu.offsetWidth - 8))}px`;
  laneMenu.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - laneMenu.offsetHeight - 8))}px`;
  laneMenu.style.right = 'auto'; laneMenu.style.bottom = 'auto';
}
function renderLanes() {
  const members = active ? groupOf(active) : [];
  const show = members.length > 1;
  if (lanesEl.hidden === show) requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
  lanesEl.hidden = !show;
  lanesEl.replaceChildren();
  if (!show) return;
  for (const v of members) {
    const c = document.createElement('div');
    c.className = 'lane' + (v === active ? ' active' : shown(v) ? ' shown' : '') + (v.attention ? ' attn' : '');
    const dot = document.createElement('span');
    dot.className = 'tdot' + (v.busy ? ' busy' : '') + (v.attention === 'input' ? ' input' : v.attention ? ' done' : '');
    const name = document.createElement('span');
    name.className = 'lane-name';
    name.textContent = v.lane || 'main';
    name.prepend(v.markEl());
    name.append(...accountMark(v)); // which login it runs under, when not the default one
    const what = document.createElement('span');
    what.className = 'lane-what';
    what.textContent = tabLabel(v) || '';
    const close = document.createElement('button');
    close.className = 'tclose'; close.textContent = '×'; close.title = 'Close this session (ends its shell)';
    close.onclick = (e) => { e.stopPropagation(); send({ type: 'close-tab', tab: v.id }); };
    c.title = `${v.lane ? `Lane: ${v.lane}` : 'The session that opened these lanes'}${tabLabel(v) ? `\n${tabLabel(v)}` : ''}`;
    c.onclick = () => activate(v.id);
    if (v.lane) c.oncontextmenu = (e) => laneMenuAt(e, v);
    c.append(dot, name, what, close);
    lanesEl.append(c);
  }
  const add = document.createElement('button');
  add.className = 'lane lane-add'; add.textContent = '+'; add.type = 'button';
  add.title = 'New lane beside these: a Claude session in the same folder, started on a task you write';
  add.onclick = () => openLaneForm(headOf(members));
  lanesEl.append(add);
}
/** The tab to fill a pane with: most recently shown one that isn't on screen. */
const nextUnshown = () => [...recent, ...views.keys()].map((id) => views.get(id)).find((v) => v && v.role !== 'steward' && !shown(v)) ?? null;

/** Split in two (the new right pane shows `id`, or the most recent other tab, or a new tab); or unsplit. */
function split(id) {
  const v = id ? views.get(id) : null;
  if (panes.length > 1) {
    if (!id) { unsplit(focused === panes[0] ? panes[1] : panes[0]); return; }
    if (!v) return;
    const holder = paneOf(v);
    if (holder === panes[1]) focusPane(holder);
    else if (holder) unsplitOrSwap(holder, panes[1], v);
    else { panes[1].show(v); focusPane(panes[1]); }
    return;
  }
  const left = panes[0];
  if (v && left.view === v) {
    // Dragging the tab that's showing to the right: the left half gets the most recent other tab.
    const other = nextUnshown();
    if (!other) return; // only one tab: nothing to put beside it
    const p = newPane();
    p.show(v);
    left.show(other, false);
    focusPane(p);
  } else {
    const show = v ?? nextUnshown();
    const p = newPane();
    if (show) { p.show(show); focusPane(p); }
    else { focusPane(p); pendingFocus = 'next'; send({ type: 'new-tab', from: left.view?.id }); }
  }
  for (const q of panes) q.setFocused(q === focused);
}
/** Remove a pane: its tabs move (hidden) to the focused one, or the first left. */
function unsplit(gone) {
  if (panes.length < 2) return;
  const keep = focused && focused !== gone ? focused : panes.find((p) => p !== gone);
  gone.view?.setActive(false);
  for (const v of views.values()) if (v.pane === gone) v.mount(keep);
  panes.splice(panes.indexOf(gone), 1);
  gone.dispose();
  syncSplit();
  keep.setFocused(false);
  focused = null;
  focusPane(keep);
  requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
}
/** The Split button and ⌘\: one pane, then two side by side, then four in a grid, then back to one. */
function cycleSplit() {
  if (panes.length === 1) { split(); return; }
  if (panes.length === 2) {
    // Quad: the two new panes show the most recent tabs that are not on screen. With none to show, back to one.
    const keep = focused;
    while (panes.length < 4) {
      const v = nextUnshown();
      if (!v) break;
      newPane().show(v, false);
    }
    if (panes.length > 2) {
      for (const q of panes) q.setFocused(q === keep);
      renderTabs();
      requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
      return;
    }
    toast('Quad needs more than two tabs open.');
  }
  const keep = focused ?? panes[0];
  for (const p of panes.filter((q) => q !== keep)) unsplit(p);
}

// ---------- tabs ----------
/** Show a tab: if it's already on screen in the other half, focus that half; else show it in the focused pane. */
function activate(id) {
  const v = views.get(id);
  if (!v) return;
  if (v.role === 'steward') { openDock(true); return; }
  const holder = paneOf(v);
  if (holder) { if (holder !== focused) focusPane(holder); else { active = v; tellActive(); renderTabs(); } return; }
  focused.show(v);
  focusPane(focused);
}

function renderTabs() {
  if (isDragging()) return; // re-rendered when the drag ends
  const box = $('tabs');
  box.replaceChildren();
  let i = 0;
  const done = new Set();
  for (const first of tabViews()) {
    if (done.has(first.group)) continue;
    done.add(first.group);
    // One row per group, named after its head; the row lights up for any of its sessions.
    const members = groupOf(first);
    const v = headOf(members);
    const attn = members.find((x) => x.attention === 'input')?.attention ?? members.find((x) => x.attention)?.attention ?? null;
    const busy = members.some((x) => x.busy);
    i++;
    const t = document.createElement('div');
    t.className = 'tab' + (members.includes(active) ? ' active' : members.some(shown) ? ' shown' : '') + (attn ? ' attn' : '');
    const n = i;
    t.onmouseenter = () => showTabCard(t, v, n);
    t.onmouseleave = hideTabCard;
    const dot = document.createElement('span');
    dot.className = 'tdot' + (busy ? ' busy' : '') + (attn === 'input' ? ' input' : attn ? ' done' : '');
    const name = document.createElement('span');
    name.className = 'ttext';
    const main = document.createElement('span');
    main.className = 'tname';
    const head = tabLabel(v) || v.title || v.name;
    main.textContent = head + (v.lunatic ? ' 🌀' : '');
    main.prepend(v.markEl());
    main.append(...accountMark(v));
    if (v.by === 'steward') { const by = document.createElement('span'); by.className = 'tby'; by.textContent = '✦'; by.title = 'Opened by the Steward'; main.prepend(by); }
    name.append(main);
    const lanes = members.filter((x) => x !== v);
    if (head !== v.name) {
      const sub = document.createElement('span'); sub.className = 'tsub';
      sub.textContent = v.name;
      name.append(sub);
    }
    // Its lanes, listed under it: each one opens the row on that lane.
    if (lanes.length) {
      const list = document.createElement('span'); list.className = 'tlanes';
      for (const x of lanes) {
        const row = document.createElement('span');
        row.className = 'tlane' + (x === active ? ' active' : '') + (x.attention ? ' attn' : '');
        const d = document.createElement('span');
        d.className = 'tdot' + (x.busy ? ' busy' : '') + (x.attention === 'input' ? ' input' : x.attention ? ' done' : '');
        const nm = document.createElement('span'); nm.className = 'tlane-name'; nm.textContent = x.lane || 'session';
        row.append(d, x.markEl(), nm, ...accountMark(x));
        const what = tabLabel(x) || (x.pending ? 'starting…' : '');
        if (what) { const w = document.createElement('span'); w.className = 'tlane-what'; w.textContent = what; row.append(w); }
        row.title = `Lane: ${x.lane || 'session'}${x.mark.trim() ? ` (${x.agentName})` : ''}${what ? `\n${what}` : ''}\nRight-click for more`;
        if (x.lane) row.oncontextmenu = (e) => laneMenuAt(e, x);
        row.onpointerdown = (e) => e.stopPropagation(); // a click on a lane is not the start of dragging the tab
        row.onclick = (e) => { e.stopPropagation(); activate(x.id); };
        list.append(row);
      }
      name.append(list);
    }
    const plus = document.createElement('button');
    plus.className = 'tclose tplus'; plus.textContent = '+';
    plus.title = 'New lane under this session: a Claude session in the same folder, started on a task you write';
    plus.onpointerdown = (e) => e.stopPropagation(); // not the start of dragging the tab
    plus.onclick = (e) => { e.stopPropagation(); openLaneForm(v); };
    const close = document.createElement('button');
    close.className = 'tclose'; close.textContent = '×';
    close.title = members.length > 1 ? `Close this tab and its ${members.length - 1} lane${members.length > 2 ? 's' : ''} (ends their shells)` : 'Close tab (ends its shell)';
    close.onclick = (e) => { e.stopPropagation(); for (const x of members) send({ type: 'close-tab', tab: x.id }); };
    t.append(dot, name, plus, close);
    t.dataset.id = v.id;
    // The row is the session that opened the lanes: clicking it goes back to that one. Each lane under it has its own row.
    t.onclick = () => { if (!consumeDragClick()) activate(v.id); };
    attachTabDrag(t, { bar: box, onReorder: reorderTabs, onDetach: detachTab, onDone: renderTabs, onOut: dropHint });
    box.append(t);
  }
  box.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('bar-title').textContent = active ? (tabLabel(active) || active.title || active.name) : '';
  $('no-tabs').hidden = tabViews().length > 0;
  renderLanes();
  for (const v of views.values()) v.setLaneBack(!!v.lane && groupOf(v).some((x) => x !== v));
  for (const p of panes) p.update();
  dockPane.update();
  const st = stewardView();
  $('steward-btn').classList.toggle('on', !dock.hidden);
  $('steward-btn').classList.toggle('attn', !!st?.attention && dock.hidden);
  dockDot.className = 'tdot' + (st?.busy ? ' busy' : '');
  const waiting = [...views.values()].filter((v) => v.attention).length;
  const base = !active ? 'Super UI'
    : active.title ? `${active.title} · ${active.name}`
    : `${active.mode === 'claude' ? active.agentName : 'shell'} · ${active.name}`;
  document.title = waiting ? `(${waiting}) ${base}` : base;
  if (waiting !== lastBadge) { lastBadge = waiting; native?.postMessage({ type: 'badge', count: waiting }); }
}
let lastBadge = 0;

// ---------- tab hover card: the auto label's sentence, the session title, folder, state ----------
// `seeded`: a tab being reopened from a workspace shows its saved label while its session comes back.
const tabLabel = (v) => (v.mode === 'claude' || v.hasTranscript || v.seeded ? v.label?.label : '') || '';
const tabCard = document.createElement('div');
tabCard.id = 'tab-card'; tabCard.hidden = true;
document.body.append(tabCard);
let cardTimer;
function showTabCard(t, v, n) {
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => {
    if (isDragging()) return;
    const row = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };
    tabCard.replaceChildren();
    const head = tabLabel(v) || v.title || v.name;
    tabCard.append(row('tc-head', head));
    if (tabLabel(v) && v.label.summary) tabCard.append(row('tc-sum', v.label.summary));
    if (v.title && v.title !== head) tabCard.append(row('tc-title', v.title));
    const state = v.mode !== 'claude' ? 'Shell' : v.attention === 'input' ? 'Waiting for you'
      : v.busy ? 'Working…' : v.attention ? 'Finished' : 'Ready';
    if (v.by === 'steward') tabCard.append(row('tc-title', '✦ Opened by the Steward'));
    if (v.agent === 'claude' ? accountsOn() : pickerOn(v.agent)) tabCard.append(row('tc-title', `Account: ${tabAccountName(v)}`));
    tabCard.append(row('tc-meta', `${state}${v.mode === 'claude' && v.agent !== 'claude' ? ` · ${v.agentName}${v.agent === 'codex' ? ' (beta)' : ''}` : ''} · ${v.tilde(v.cwd)}${n <= 9 ? ` · ⌘${n}` : ''}`));
    tabCard.hidden = false;
    const r = t.getBoundingClientRect();
    // Beside the tab list, level with the tab.
    tabCard.style.left = r.right + 8 + 'px';
    tabCard.style.top = Math.max(6, Math.min(r.top, innerHeight - tabCard.offsetHeight - 6)) + 'px';
  }, 350);
}
function hideTabCard() { clearTimeout(cardTimer); tabCard.hidden = true; }
// Tabs are re-rendered under the pointer (busy/label updates), so also hide on leaving the bar or pressing.
$('tabs').addEventListener('mouseleave', hideTabCard);
$('tabs').addEventListener('pointerdown', hideTabCard);

/** New tab order after a drag within the bar (also what ⌘1..9 follow). */
function reorderTabs(ids) {
  // A row stands for its whole group: its lanes travel with it, in their own order.
  const all = [...views.values()];
  const order = ids.map((id) => views.get(id)).filter(Boolean).flatMap((v) => all.filter((x) => x.group === v.group));
  for (const v of all) if (!order.includes(v)) order.push(v);
  views.clear();
  for (const v of order) views.set(v.id, v);
  send({ type: 'tab-order', ids: order.map((v) => v.id) }); // so the workspace and a reload keep it
}

/**
 * A tab pulled out of the bar. Released inside this window: shown in the half it was dropped on
 * (dropping on the right half of an unsplit window splits it). Released outside: into the window it
 * was dropped on, or a new window.
 */
function dropTarget(at) {
  if (!at) return null;
  const r = panesEl.getBoundingClientRect();
  if (at.x < r.left || at.x > r.right || at.y < r.top || at.y > r.bottom) return null;
  if (panes.length > 1) return { pane: panes.find((p) => { const b = p.el.getBoundingClientRect(); return at.x >= b.left && at.x <= b.right && at.y >= b.top && at.y <= b.bottom; }) ?? panes[1] };
  return at.x > r.left + r.width / 2 ? { split: true, rect: { left: r.left + r.width / 2, top: r.top, width: r.width / 2, height: r.height } } : null;
}
function detachTab(id, at) {
  const t = dropTarget(at);
  if (t?.split) { split(id); return; }
  if (t?.pane) {
    const v = views.get(id);
    if (v) { const holder = paneOf(v); if (holder && holder !== t.pane) unsplitOrSwap(holder, t.pane, v); else { t.pane.show(v); focusPane(t.pane); } }
    return;
  }
  if (at && !t) return; // released inside the window, but not on a drop target (e.g. the left half): nothing
  if (native) { native.postMessage({ type: 'tab-dropped', tab: id, only: groupCount() === 1 }); return; }
  if (groupCount() === 1) return; // browser: nothing to split off
  const w = crypto.randomUUID();
  window.open(`/?t=${params.get('t')}&w=${w}&detached=1`, '_blank', 'popup,width=1180,height=820');
  send({ type: 'move-tab', tab: id, to: w });
}
/** A tab dragged from one half onto the other: swap the two halves' tabs. */
function unsplitOrSwap(from, to, v) {
  const other = to.view;
  if (other) from.show(other, false); else from.clear();
  to.show(v);
  focusPane(to);
}
const dropEl = document.createElement('div');
dropEl.id = 'drop-hint'; dropEl.hidden = true;
document.body.append(dropEl);
/** While a tab is pulled out of the bar: outline where it would land. */
function dropHint(at) {
  const t = dropTarget(at);
  const r = t?.rect ?? t?.pane?.el.getBoundingClientRect();
  dropEl.hidden = !r;
  if (r) Object.assign(dropEl.style, { left: r.left + 6 + 'px', top: r.top + 6 + 'px', width: r.width - 12 + 'px', height: r.height - 12 + 'px' });
}

$('new-tab').onclick = () => send({ type: 'new-tab', from: active?.id });
$('no-tabs-new').onclick = () => send({ type: 'new-tab' });

$('split-btn').onclick = () => cycleSplit();
// The tab list on the left collapses to a rail of status dots.
function setSidebar(collapsed) {
  document.body.classList.toggle('side-collapsed', collapsed);
  try { localStorage.setItem('sideCollapsed', collapsed ? '1' : '0'); } catch { /* private mode */ }
  hideTabCard();
  requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
}
const toggleSidebar = () => setSidebar(!document.body.classList.contains('side-collapsed'));
$('side-btn').onclick = toggleSidebar;
document.body.classList.toggle('side-collapsed', localStorage.getItem('sideCollapsed') === '1');

// ---------- Phone: the switch for the phone view (src/remote.ts) ----------
const phoneDlg = document.createElement('dialog');
phoneDlg.className = 'ws-dialog cu-dialog';
phoneDlg.innerHTML = `
  <header><h2>Phone</h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <p class="ws-muted">See your open sessions on your phone, read them, answer their questions and send them messages. It works only over your own Tailscale network, never the public internet, and the phone cannot type into a terminal, open or close tabs, or change settings.</p>
    <label class="ph-switch"><input type="checkbox" class="ph-on"> Let my phone connect</label>
    <p class="ph-state ws-muted"></p>
    <div class="ph-link" hidden><code></code><button type="button" class="ph-copy">Copy link</button></div>
    <p class="ph-how ws-muted" hidden>Open this link once on your phone, with Tailscale on. It holds the key, so treat it like a password. After that, add the page to your home screen. If the phone cannot connect, check that Tailscale on this computer allows incoming connections.</p>
  </section>`;
document.body.append(phoneDlg);
phoneDlg.querySelector('.ws-x').onclick = () => phoneDlg.close();
phoneDlg.addEventListener('click', (e) => { if (e.target === phoneDlg) phoneDlg.close(); });
phoneDlg.querySelector('.ph-on').onchange = (e) => send({ type: 'remote-set', on: e.target.checked });
phoneDlg.querySelector('.ph-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(phoneDlg.querySelector('.ph-link code').textContent); toast('Link copied'); } catch { toast('Could not copy. Select the link and copy it.'); }
};
function showPhone(m) {
  phoneDlg.querySelector('.ph-on').checked = !!m.on;
  phoneDlg.querySelector('.ph-state').textContent = m.problem || (m.listening ? 'On. Listening on this computer\'s Tailscale address.' : m.on ? 'Starting…' : 'Off. Nothing is listening.');
  phoneDlg.querySelector('.ph-link').hidden = phoneDlg.querySelector('.ph-how').hidden = !m.link;
  phoneDlg.querySelector('.ph-link code').textContent = m.link || '';
  $('phone-btn').classList.toggle('on', !!m.listening);
  if (m.on && !m.listening && !m.problem && phoneDlg.open) setTimeout(() => send({ type: 'remote-get' }), 700);
}
$('phone-btn').onclick = () => { if (!phoneDlg.open) phoneDlg.showModal(); send({ type: 'remote-get' }); };

// ---------- Send to: what another agent should do with this session's work ----------
const SEND_ASKS = [
  ['review', 'Review it', 'Review the work described below. Read the files it mentions yourself, then tell me what is wrong, risky or missing. Do not edit anything.'],
  ['opinion', 'Second opinion', 'Below is where another agent got to. Give me your own take: what would you do differently, and why? Do not edit anything.'],
  ['continue', 'Carry on from here', 'Pick this work up where it was left off and finish it. Check the current state of the files before changing anything.'],
  ['result', 'Here is the result', 'Below is what the lane you handed this to came back with. Take it in, check anything that matters against the files, and carry on with the main task from here.'],
  ['own', 'My own words', ''],
];
/** The lane a Send to opens is named after the ask, so the strip across the top reads "review", "second-opinion"… */
const LANE_NAMES = { review: 'review', opinion: 'second-opinion', continue: 'carry-on' };
const sendDlg = document.createElement('dialog');
sendDlg.className = 'ws-dialog cu-dialog st-dialog';
sendDlg.innerHTML = `
  <header><h2></h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <label>What should it do?</label>
    <div class="st-asks"></div>
    <textarea class="st-ask" rows="4" spellcheck="true" placeholder="Say what you want from it, in your own words."></textarea>
    <label>What does it get to read?</label>
    <div class="st-with">
      <label><input type="radio" name="st-with" value="summary"> A summary of this session</label>
      <label><input type="radio" name="st-with" value="last"> Only the last reply</label>
      <label><input type="radio" name="st-with" value="none"> Nothing, only what I wrote above</label>
    </div>
    <p class="ws-muted st-note"></p>
    <div class="st-foot"><button type="button" class="st-cancel">Cancel</button><button type="button" class="primary st-go"></button></div>
  </section>`;
document.body.append(sendDlg);
{
  const q = (s) => sendDlg.querySelector(s);
  const ask = q('.st-ask');
  let target = null;
  const pick = (id) => { for (const b of q('.st-asks').children) b.classList.toggle('on', b.dataset.id === id); };
  for (const [id, label, text] of SEND_ASKS) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.id = id; b.textContent = label;
    b.onclick = () => { pick(id); if (text) ask.value = text; else { ask.value = ''; } ask.focus(); sync(); };
    q('.st-asks').append(b);
  }
  const sync = () => { q('.st-go').disabled = !ask.value.trim(); };
  ask.addEventListener('input', () => { if (!SEND_ASKS.some(([, , t]) => t && t === ask.value)) pick('own'); sync(); });
  const close = () => sendDlg.close();
  q('.ws-x').onclick = q('.st-cancel').onclick = close;
  sendDlg.addEventListener('click', (e) => { if (e.target === sendDlg) close(); });
  const go = () => {
    if (!target || !ask.value.trim()) return;
    const include = q('input[name="st-with"]:checked')?.value ?? 'summary';
    try { localStorage.setItem(target.back ? 'sendBackWith' : 'sendWith', include); } catch { /* not remembered */ }
    const picked = [...q('.st-asks').children].find((b) => b.classList.contains('on'))?.dataset.id ?? 'own';
    if (target.back) target.view.send({ type: 'send-back', text: ask.value, include });
    else target.view.send({ type: 'handoff', agent: target.agent, text: ask.value, include, lane: LANE_NAMES[picked] ?? '' });
    close();
  };
  q('.st-go').onclick = go;
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(); } });
  document.addEventListener('send-to', (e) => {
    target = e.detail;
    const back = !!target.back;
    q('h2').textContent = back ? 'Send back to the main session' : `Send to ${target.name}`;
    q('.st-go').textContent = back ? 'Send back' : `Send to ${target.name}`;
    q('.st-note').textContent = back
      ? `Goes into the session this lane was opened from (the "main" tab beside it) as a message, with what you chose of this lane's conversation, and that tab comes to the front.`
      : `${target.name} opens as a lane beside this session, in the same folder, and gets this as its first message as soon as it is up. The two stay together in the tab list; this session hears about it with your next message here.`;
    for (const b of q('.st-asks').children) b.hidden = back ? b.dataset.id === 'continue' : b.dataset.id === 'result';
    const typed = target.text.trim();
    if (typed) { ask.value = typed; pick('own'); } else if (back) { ask.value = SEND_ASKS.find(([id]) => id === 'result')[2]; pick('result'); } else { ask.value = SEND_ASKS[0][2]; pick('review'); }
    let saved = back ? 'last' : 'summary';
    try { saved = localStorage.getItem(back ? 'sendBackWith' : 'sendWith') || saved; } catch { /* default */ }
    (q(`input[name="st-with"][value="${saved}"]`) ?? q('input[name="st-with"]')).checked = true;
    sync();
    if (!sendDlg.open) sendDlg.showModal();
    ask.focus(); ask.select();
  });
}

// ---------- New lane: a session beside a tab (Claude, or another installed agent), started on a task you write ----------
const laneDlg = document.createElement('dialog');
laneDlg.className = 'ws-dialog cu-dialog st-dialog';
laneDlg.innerHTML = `
  <header><h2>New lane</h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <label>What should it do?</label>
    <textarea class="st-ask ln-prompt" rows="5" spellcheck="true" placeholder="The task, written as you would say it to a fresh session: it has none of this conversation."></textarea>
    <div class="ln-row">
      <label>Agent <select class="ln-agent"></select></label>
      <label class="ln-model-l">Model <select class="ln-model-sel"></select><input class="ln-model" maxlength="80" spellcheck="false" autocapitalize="off" placeholder="model name" hidden></label>
      <label class="ln-account-l" hidden>Account <select class="ln-account"></select></label>
    </div>
    <label class="ln-pure-l" title="Nothing on top of the agent: none of the skills, plugins, MCP servers, hooks or instruction files on this computer are loaded, and this app adds nothing either (no charter, no preamble). Claude also starts without CLAUDE.md and without this app's own tools; Codex keeps its few built-in skills. Leave the task empty to open it and drive it yourself."><input type="checkbox" class="ln-pure"> Pure: nothing on top, no skills, plugins, MCP servers or instructions</label>
    <div class="ln-row">
      <label>Lane name <input class="ln-name" maxlength="40" spellcheck="false" placeholder="from the task"></label>
    </div>
    <details class="ln-more"><summary>What it owns, and must not touch (optional)</summary>
      <textarea class="st-ask ln-charter" rows="2" spellcheck="true" placeholder="For example: the UI only; leave src/server.ts to the main session."></textarea>
    </details>
    <p class="ws-muted ln-note"></p>
    <div class="st-foot"><button type="button" class="st-cancel">Cancel</button><button type="button" class="primary ln-go">Open lane</button></div>
  </section>`;
document.body.append(laneDlg);
/** What each agent offers, as the server last read it (see src/models.ts). Until it arrives: the default and a name typed by hand. */
let laneModels = { claude: [], agy: [], codex: [], defaults: {} };
function fillLaneModels() {
  const agent = laneDlg.querySelector('.ln-agent').value, ms = laneDlg.querySelector('.ln-model-sel');
  if (!agent) return;
  const keep = ms.dataset.agent === agent ? ms.value : '';
  const def = laneModels.defaults?.[agent];
  ms.replaceChildren(new Option(def ? `Its default (${def})` : 'Its default', ''), ...(laneModels[agent] ?? []).map((m) => new Option(m.label, m.id)), new Option('Another…', '\u0000other'));
  ms.dataset.agent = agent;
  ms.value = [...ms.options].some((o) => o.value === keep) ? keep : '';
  laneDlg.querySelector('.ln-model').hidden = ms.value !== '\u0000other';
}
function openLaneForm(v) {
  const q = (s) => laneDlg.querySelector(s);
  const parent = v && views.has(v.id) ? v : active;
  if (!parent) { toast('Open a tab first'); return; }
  laneDlg.dataset.tab = parent.id;
  q('.ln-prompt').value = ''; q('.ln-name').value = ''; q('.ln-charter').value = ''; q('.ln-more').open = false; q('.ln-model').value = ''; q('.ln-model-sel').dataset.agent = ''; q('.ln-pure').checked = false;
  // Which agent runs it: only the ones installed here. The choice is kept for the next lane.
  const sel = q('.ln-agent');
  const has = (c) => document.body.classList.contains(c);
  sel.replaceChildren(new Option('✳ Claude', 'claude'), ...(has('has-agy') ? [new Option('◆ Antigravity', 'agy')] : []), ...(has('has-codex') ? [new Option('⬡ Codex', 'codex')] : []));
  const last = localStorage.getItem('laneAgent');
  sel.value = [...sel.options].some((o) => o.value === last) ? last : 'claude';
  const where = `Opens beside "${tabLabel(parent) || parent.title || parent.name}" in ${parent.tilde(parent.cwd)}.`;
  sel.onchange = () => {
    const name = sel.selectedOptions[0].text.slice(2);
    q('.ln-pure-l').hidden = sel.value === 'agy'; // Antigravity has no pure start
    q('.ln-account-l').hidden = !pickerOn(sel.value); // only for an agent with more than one account
    fillAccountSelect(q('.ln-account'), sel.value);
    fillLaneModels();
    const pure = sel.value !== 'agy' && q('.ln-pure').checked;
    q('.ln-prompt').placeholder = pure ? 'Optional for a pure session: leave it empty to open the agent and drive it yourself.' : 'The task, written as you would say it to a fresh session: it has none of this conversation.';
    q('.ln-note').textContent = pure
      ? `${where} ${name} starts there pure: nothing of yours or of this app is loaded, and only your task, if you wrote one, is sent. That session hears about the lane with your next message to it.`
      : `${where} ${name} starts there and your task is sent as its first message, after any trust question is answered; nothing is lost if one comes up. That session hears about the lane with your next message to it.`;
  };
  q('.ln-pure').onchange = sel.onchange;
  sel.onchange();
  q('.ln-model-sel').onchange = () => { const other = q('.ln-model-sel').value === '\u0000other'; q('.ln-model').hidden = !other; if (other) q('.ln-model').focus(); };
  fillAccountSelect(q('.ln-account'), sel.value);
  send({ type: 'accounts-get' }); // open tabs and limits per account, as they are now
  send({ type: 'lane-models' }); // the list is read fresh each time the form opens
  if (!laneDlg.open) laneDlg.showModal();
  q('.ln-prompt').focus();
}
{
  const q = (s) => laneDlg.querySelector(s);
  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const close = () => laneDlg.close();
  q('.ws-x').onclick = q('.st-cancel').onclick = close;
  laneDlg.addEventListener('click', (e) => { if (e.target === laneDlg) close(); });
  const go = () => {
    const prompt = q('.ln-prompt').value.trim();
    const agent = q('.ln-agent').value;
    const pure = agent !== 'agy' && q('.ln-pure').checked;
    if (!prompt && !pure) { q('.ln-prompt').focus(); return; }
    const lane = slug(q('.ln-name').value).slice(0, 40) || slug(prompt.split(/\s+/).slice(0, 3).join(' ')).slice(0, 40) || (pure ? `pure-${agent}` : 'lane');
    const model = q('.ln-model-sel').value === '\u0000other' ? q('.ln-model').value.trim() : q('.ln-model-sel').value;
    if (model && !/^[\w.:/\-[\]]{1,80}$/.test(model)) { toast('A model name has letters, digits and . _ : / - only.'); q('.ln-model').focus(); return; }
    try { localStorage.setItem('laneAgent', agent); } catch { /* private mode */ }
    send({ type: 'new-lane', tab: laneDlg.dataset.tab, lane, charter: q('.ln-charter').value.trim(), prompt, agent, model, pure, ...(pickerOn(agent) ? { account: q('.ln-account').value } : {}) });
    close();
  };
  q('.ln-go').onclick = go;
  for (const el of [q('.ln-prompt'), q('.ln-name'), q('.ln-charter'), q('.ln-model')]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || el === q('.ln-name') || el === q('.ln-model'))) { e.preventDefault(); go(); } });
}

// ---------- A workspace that looks damaged: offer its last good version before opening ----------
const fixDlg = document.createElement('dialog');
fixDlg.className = 'ws-dialog cu-dialog st-dialog';
fixDlg.innerHTML = `
  <header><h2></h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <p class="fx-what"></p>
    <ul class="ws-titles fx-titles"></ul>
    <p class="ws-muted">Restoring changes only the list of tabs. The conversations themselves are kept elsewhere and are not touched either way, and what is there now is kept as an earlier version.</p>
    <div class="st-foot"><button type="button" class="st-cancel fx-keep"></button><button type="button" class="primary fx-go">Restore and open</button></div>
  </section>`;
document.body.append(fixDlg);
{
  const q = (s) => fixDlg.querySelector(s);
  let m = null;
  q('.ws-x').onclick = () => fixDlg.close();
  fixDlg.addEventListener('click', (e) => { if (e.target === fixDlg) fixDlg.close(); });
  q('.fx-go').onclick = () => { send({ type: 'open-workspace', name: m.name, restore: m.version }); fixDlg.close(); };
  q('.fx-keep').onclick = () => { if (!m.unreadable) send({ type: 'open-workspace', name: m.name, restore: 'keep' }); fixDlg.close(); };
  document.addEventListener('workspace-damaged', (e) => {
    m = e.detail;
    const d = new Date(m.savedAt);
    const at = d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    q('h2').textContent = `"${m.name}" may have lost its tabs`;
    q('.fx-what').textContent = m.unreadable
      ? `Its file cannot be read. The last version that could, from ${at}, had these ${m.tabs} conversations:`
      : `It holds no conversations now. The version before, from ${at}, had these ${m.tabs}:`;
    q('.fx-titles').replaceChildren(...m.titles.slice(0, 12).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
    q('.fx-keep').textContent = m.unreadable ? 'Cancel' : 'Open it as it is';
    if (!fixDlg.open) fixDlg.showModal();
  });
}

// ---------- a newer release: a bar under the toolbar, with how to get it for the way this copy was installed ----------
{
  const bar = $('update-bar');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const HOW = {
    brew: { say: 'Update with Homebrew:', cmd: 'brew upgrade --cask super-ui' },
    scoop: { say: 'Update with Scoop:', cmd: 'scoop update super-ui' },
  };
  document.addEventListener('new-version', (e) => {
    const m = { ...e.detail, platform };
    bar.replaceChildren();
    bar.classList.remove('open');
    bar.append(mk('span', 'ub-text', `Super UI ${m.version} is out. You have ${m.current}.`));
    const how = HOW[m.how];
    if (how) {
      bar.append(mk('span', 'ub-how', how.say), mk('code', 'ub-cmd', how.cmd));
      const copy = mk('button', 'ub-copy', 'Copy');
      copy.type = 'button';
      copy.onclick = async () => { try { await navigator.clipboard.writeText(how.cmd); toast('Copied. Quit Super UI, run it, and open the app again.'); } catch { toast('Could not copy. Select the command and copy it.'); } };
      bar.append(copy);
    } else {
      const a = mk('a', 'ub-get primary', m.platform === 'win32' ? 'Download the installer' : 'Download');
      a.href = m.asset || m.url; a.target = '_blank'; a.rel = 'noopener';
      a.title = m.asset ? 'Opens in your browser. Quit Super UI, replace the app with the new one, and open it again.' : 'The release page, in your browser';
      bar.append(a);
    }
    const what = mk('button', 'ub-what', 'What’s new');
    what.type = 'button';
    const notes = mk('div', 'ub-notes');
    notes.hidden = true;
    what.onclick = () => {
      if (!notes.childNodes.length) {
        // Release notes are markdown from GitHub: rendered the same way as transcripts, with links out to the browser.
        notes.innerHTML = DOMPurify.sanitize(marked.parse(m.notes || 'No notes with this release.'), { USE_PROFILES: { html: true } });
        for (const l of notes.querySelectorAll('a')) { l.target = '_blank'; l.rel = 'noopener'; }
        const all = mk('a', 'ub-all', 'Open the release page'); all.href = m.url; all.target = '_blank'; all.rel = 'noopener';
        notes.append(all);
      }
      notes.hidden = !notes.hidden;
      bar.classList.toggle('open', !notes.hidden);
      requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
    };
    const skip = mk('button', 'ub-skip', 'Skip this version');
    skip.type = 'button';
    skip.title = 'Not again for this release. The next one is announced.';
    skip.onclick = () => { send({ type: 'skip-version', version: m.version }); hide(); };
    const x = mk('button', 'ub-x', '×');
    x.type = 'button'; x.title = 'Not now (again next time the app starts)';
    x.onclick = hide;
    bar.append(what, mk('span', 'spacer'), skip, x, notes);
    bar.hidden = false;
    requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); });
  });
  function hide() { bar.hidden = true; requestAnimationFrame(() => { for (const p of panes) p.view?.layout(); }); }
}

// ---------- Super UI's own files changed while it runs: offer to apply it ----------
{
  const card = document.createElement('div');
  card.className = 'gb-offer up-offer';
  card.hidden = true;
  card.innerHTML = '<b></b><span></span><div><button type="button" class="up-later">Later</button><button type="button" class="primary up-go"></button></div>';
  let kind = null, stuck;
  const show = () => {
    clearTimeout(stuck);
    card.hidden = !kind;
    if (!kind) return;
    card.querySelector('b').textContent = 'Super UI was updated';
    card.querySelector('span').textContent = kind === 'page'
      ? 'Its windows have changes to load. Your sessions keep running.'
      : 'Restart to apply it. Every window comes back with its tabs, and each conversation is resumed.';
    const go = card.querySelector('.up-go');
    go.disabled = false;
    go.textContent = kind === 'page' ? 'Reload windows' : 'Restart to apply';
  };
  card.querySelector('.up-later').onclick = () => { card.hidden = true; }; // until the next change
  card.querySelector('.up-go').onclick = (e) => {
    send({ type: 'apply-update' });
    if (kind !== 'app') return;
    e.target.disabled = true;
    e.target.textContent = 'Restarting…';
    // Still here: the restart was cancelled, or this copy of the app is too old to restart itself.
    stuck = setTimeout(() => { show(); card.querySelector('span').textContent = 'Still running. To apply the update, quit Super UI (⌘Q) and open it again.'; }, 20000);
  };
  document.addEventListener('update-ready', (e) => { kind = e.detail.kind || null; show(); });
  queueMicrotask(() => gbOffers.prepend(card)); // the corner the offer cards share (made below)
}

// ---------- Claude Code sessions running in a terminal outside the app, in a folder this window works in ----------
{
  const card = document.createElement('div');
  card.className = 'gb-offer up-offer out-offer';
  card.hidden = true;
  card.innerHTML = '<b></b><span class="out-what"></span><ul class="out-list"></ul><span class="out-note"></span><div><button type="button" class="out-later">Leave them</button><button type="button" class="primary out-go"></button></div>';
  const q = (s) => card.querySelector(s);
  const left = new Set(); // sessions you chose to leave where they are
  let items = [];
  const show = () => {
    const list = items.filter((i) => !left.has(i.pid));
    card.hidden = !list.length;
    if (!list.length) return;
    const n = list.length, also = list.filter((i) => i.also).length, busy = list.filter((i) => i.busy).length;
    q('b').textContent = also ? (also === 1 ? 'A conversation is open in two places' : `${also} conversations are open in two places`)
      : n === 1 ? 'A session is running in a terminal here' : `${n} sessions are running in terminals here`;
    q('.out-what').textContent = also
      ? 'It is running in a terminal window and in a tab here. Two copies writing to one conversation can tangle it.'
      : 'They are in this folder but outside Super UI, so closing their terminal window ends them.';
    q('.out-list').replaceChildren(...list.map((i) => {
      const li = document.createElement('li');
      li.textContent = i.title + (i.also ? ' (also in a tab here)' : '') + (i.busy ? ' (working now)' : '');
      return li;
    }));
    q('.out-note').textContent = 'Moving one ends it in its terminal and resumes the conversation in a tab here. After that its terminal window is safe to close.'
      + (busy ? ' One that is working now stops mid-turn.' : '');
    q('.out-go').disabled = false;
    q('.out-go').textContent = n === 1 ? 'Move it here' : `Move all ${n} here`;
  };
  q('.out-later').onclick = () => { for (const i of items) left.add(i.pid); show(); };
  q('.out-go').onclick = () => {
    q('.out-go').disabled = true;
    q('.out-go').textContent = 'Moving…';
    send({ type: 'adopt-sessions', items: items.filter((i) => !left.has(i.pid)).map((i) => ({ pid: i.pid, sessionId: i.sessionId })) });
  };
  document.addEventListener('outside-sessions', (e) => { items = e.detail.items ?? []; show(); });
  queueMicrotask(() => gbOffers.prepend(card));
}

// ---------- The windows that were open last time: offer them back ----------
const backDlg = document.createElement('dialog');
backDlg.className = 'ws-dialog cu-dialog st-dialog';
backDlg.innerHTML = `
  <header><h2></h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <p class="fx-what">Each conversation is resumed where it stopped.</p>
    <ul class="ws-titles bk-list"></ul>
    <div class="st-foot"><button type="button" class="st-cancel">Not now</button><button type="button" class="primary bk-go"></button></div>
  </section>`;
document.body.append(backDlg);
{
  const q = (s) => backDlg.querySelector(s);
  let answer = 'reopen-dismiss';
  q('.ws-x').onclick = q('.st-cancel').onclick = () => backDlg.close();
  q('.bk-go').onclick = () => { answer = 'reopen-windows'; backDlg.close(); };
  backDlg.addEventListener('close', () => send({ type: answer }));
  document.addEventListener('reopen-offer', (e) => {
    const list = e.detail.windows ?? [];
    if (!list.length || backDlg.open) return;
    answer = 'reopen-dismiss';
    const n = list.length;
    q('h2').textContent = n === 1 ? 'Reopen the window you had open?' : `Reopen the ${n} windows you had open?`;
    q('.bk-go').textContent = n === 1 ? 'Reopen it' : `Reopen all ${n}`;
    q('.bk-list').replaceChildren(...list.map((w) => {
      const li = document.createElement('li');
      const more = w.tabs > w.titles.length ? ` and ${w.tabs - w.titles.length} more` : '';
      li.textContent = `${w.name || 'Unnamed window'}: ${w.titles.join(', ')}${more}`;
      return li;
    }));
    backDlg.showModal();
    q('.bk-go').focus();
  });
}

// ---------- Grok Bot: where your bots stand, a new task, and the offer a session can make ----------
const gbDlg = document.createElement('dialog');
gbDlg.className = 'ws-dialog cu-dialog st-dialog';
gbDlg.innerHTML = `
  <header><h2>Grok Bot</h2><button class="ws-x" title="Close (Esc)">×</button></header>
  <section class="cu-body">
    <label>Your bots</label>
    <div class="gb-bots"></div>
    <label>Give one a new task</label>
    <select class="gb-pick"></select>
    <textarea class="st-ask gb-text" rows="5" spellcheck="true" placeholder="What to do, how often, where the result should go, and when to stop. It knows nothing about this session and cannot see this computer's files."></textarea>
    <p class="gb-count"></p>
    <p class="ws-muted st-note">Grok Bot opens with this typed in for that bot. Nothing is sent until you send it there. None of this session goes along.</p>
    <div class="st-foot"><button type="button" class="gb-draft" title="Asks the agent in this tab to write the brief from what you have been working on. It comes back as an offer you can read and change.">Have this session write it</button><button type="button" class="st-cancel">Cancel</button><button type="button" class="primary gb-go">Open Grok Bot</button></div>
  </section>`;
const gbOffers = document.createElement('div');
gbOffers.id = 'gb-offers';
document.body.append(gbDlg, gbOffers);
{
  const q = (s) => gbDlg.querySelector(s);
  const text = q('.gb-text'), pick = q('.gb-pick');
  let bots = [], main = '', from = null, want = '';
  const agoShort = (at) => {
    const m = Math.max(0, Math.round((Date.now() - at) / 60000));
    return !at ? '' : m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 60 * 24 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const sync = () => {
    const n = text.value.trim().length;
    q('.gb-count').textContent = `${n} / 1000`;
    q('.gb-count').classList.toggle('over', n > 1000);
    q('.gb-go').disabled = !n || n > 1000;
  };
  const render = () => {
    const attn = bots.filter((b) => b.waiting || b.unread).length;
    $('grokbot-btn').textContent = attn ? `⚡ Grok Bot · ${attn}` : '⚡ Grok Bot';
    $('grokbot-btn').classList.toggle('attn', attn > 0);
    const box = q('.gb-bots');
    box.replaceChildren();
    if (!bots.length) { const p = document.createElement('p'); p.className = 'ws-muted'; p.textContent = 'No bots found. Open Grok Bot once so it can save its list.'; box.append(p); }
    for (const b of bots) {
      const row = document.createElement('div');
      row.className = 'gb-bot' + (b.waiting || b.unread ? ' attn' : '');
      const mainEl = document.createElement('div'); mainEl.className = 'gb-main';
      const name = document.createElement('div');
      const nm = document.createElement('span'); nm.className = 'gb-name'; nm.textContent = b.name;
      name.append(nm);
      if (b.waiting || b.unread) { const c = document.createElement('span'); c.className = 'gb-chip'; c.textContent = b.waiting ? 'waiting on you' : `${b.unread} unread`; name.append(c); }
      const last = document.createElement('div'); last.className = 'gb-last';
      last.textContent = [agoShort(b.at), b.last || b.about].filter(Boolean).join(' · ');
      last.title = b.last || b.about;
      mainEl.append(name, last);
      const open = document.createElement('button'); open.type = 'button'; open.textContent = 'Open'; open.title = 'Show this bot in Grok Bot';
      open.onclick = () => send({ type: 'grokbot-show', bot: b.id });
      const task = document.createElement('button'); task.type = 'button'; task.textContent = 'New task';
      task.onclick = () => { pick.value = b.id; text.focus(); };
      row.append(mainEl, open, task);
      box.append(row);
    }
    const keep = want || pick.value || main;
    pick.replaceChildren();
    for (const b of bots) { const o = document.createElement('option'); o.value = b.id; o.textContent = b.about ? `${b.name}: ${b.about.slice(0, 70)}` : b.name; pick.append(o); }
    if (!bots.length) { const o = document.createElement('option'); o.value = ''; o.textContent = 'Its main bot'; pick.append(o); }
    if ([...pick.options].some((o) => o.value === keep)) pick.value = keep;
    want = '';
  };
  const show = (detail = {}) => {
    from = detail.view ?? null;
    text.value = (detail.text ?? '').trim();
    sync();
    send({ type: 'grokbot-list' });
    if (!gbDlg.open) gbDlg.showModal();
    if (text.value) text.focus();
  };
  const close = () => gbDlg.close();
  q('.ws-x').onclick = q('.st-cancel').onclick = close;
  gbDlg.addEventListener('click', (e) => { if (e.target === gbDlg) close(); });
  text.addEventListener('input', sync);
  // Messages go by way of a tab; any open one will do when the form was opened from the top bar.
  const via = () => from ?? focused?.view ?? [...views.values()][0];
  q('.gb-go').onclick = () => { via()?.send({ type: 'grokbot', text: text.value, bot: pick.value }); close(); };
  q('.gb-draft').onclick = () => { const v = from ?? focused?.view; if (!v) return; v.send({ type: 'grokbot-draft', about: text.value }); close(); v.focusInput?.(); };
  $('grokbot-btn').onclick = () => show();
  document.addEventListener('grokbot-form', (e) => show(e.detail));
  document.addEventListener('grokbots', (e) => { bots = e.detail.bots ?? []; main = e.detail.main ?? ''; render(); });
  // A session saw work that suits Grok Bot: a card with the choice. It stays until you take it or dismiss it.
  document.addEventListener('grokbot-offer', (e) => {
    const m = e.detail;
    const card = document.createElement('div'); card.className = 'gb-offer';
    const b = document.createElement('b'); b.textContent = '⚡ This could go to Grok Bot';
    const sp = document.createElement('span'); sp.textContent = m.title; sp.title = m.text;
    const row = document.createElement('div');
    const no = document.createElement('button'); no.type = 'button'; no.textContent = 'Not now'; no.onclick = () => card.remove();
    const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'primary'; yes.textContent = 'Look at it';
    yes.onclick = () => { card.remove(); show({ view: views.get(m.tab), text: m.text }); };
    row.append(no, yes); card.append(b, sp, row);
    gbOffers.append(card);
    while (gbOffers.querySelectorAll('.gb-offer:not(.up-offer)').length > 3) gbOffers.querySelector('.gb-offer:not(.up-offer)').remove();
  });
}

// Drag the edge of the tab list to resize it; double-click to go back to the default width.
{
  const grip = $('side-grip');
  const relayout = () => { for (const p of panes) p.view?.layout(); };
  const setW = (w) => {
    if (w) document.body.style.setProperty('--side-w', `${w}px`); else document.body.style.removeProperty('--side-w');
  };
  const saved = Number(localStorage.getItem('sideWidth'));
  if (saved >= 150 && saved <= 600) setW(saved);
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('side-drag');
    const left = $('sidebar').getBoundingClientRect().left;
    let w = 0;
    const move = (ev) => {
      w = Math.round(Math.max(150, Math.min(ev.clientX - left, 600, window.innerWidth - 360)));
      setW(w);
    };
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', stop);
      grip.removeEventListener('pointercancel', stop);
      document.body.classList.remove('side-drag');
      if (w) { try { localStorage.setItem('sideWidth', String(w)); } catch { /* private mode */ } }
      relayout();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', stop);
    grip.addEventListener('pointercancel', stop);
  });
  grip.addEventListener('dblclick', () => {
    setW(0);
    try { localStorage.removeItem('sideWidth'); } catch { /* private mode */ }
    relayout();
  });
}

// ---------- alerts ----------
document.addEventListener('click', () => {
  if (!native && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}, { once: true });

function alertTab(v, reason, label) {
  if (shown(v) && document.hasFocus()) return;
  v.attention = reason;
  renderTabs();
  const title = `${v.name}: ${reason === 'input' ? 'needs your input' : 'finished'}`;
  const body = label ? `Waiting on: ${label}` : v.tilde(v.cwd);
  if (native) native.postMessage({ type: 'notify', title, body, tab: v.id });
  else if ('Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(title, { body, tag: `claude-pane-${v.id}` });
    n.onclick = () => { window.focus(); activate(v.id); n.close(); };
  }
}
window.addEventListener('focus', () => {
  let changed = false;
  for (const p of panes) if (p.view?.attention) { p.view.attention = null; changed = true; }
  if (changed) renderTabs();
});
function jumpToAttention() {
  const next = [...views.values()].find((v) => v.attention && !shown(v)) ?? [...views.values()].find((v) => v.attention && v !== active);
  if (next) activate(next.id);
}

// ---------- workspaces ----------
const workspaces = initWorkspaces({
  send,
  tabs: () => [...views.values()].map((v) => ({ title: v.title || v.name, active: v === active })),
  activeId: () => active?.id,
  tilde: (p) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p),
  onClose: () => active?.focusInput(),
});
const inbox = initInbox({
  button: $('inbox-btn'), send, myWindow: params.get('w'),
  tilde: (p) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p),
  onClose: () => active?.focusInput(),
});
const registrar = initRegistrar({
  button: $('reg-btn'), send,
  tilde: (p) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p),
  onClose: () => active?.focusInput(),
});
const saveWorkspace = () => workspaces.open({ focusSave: true });
const openWsMenu = () => workspaces.open();
$('ws-btn').onclick = () => openWsMenu();

let toastTimer;
document.addEventListener('app-toast', (e) => toast(e.detail));
function toast(text) {
  const t = $('toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, Math.max(2800, Math.min(9000, text.length * 55))); // long enough to read
}

// ---------- commands (also called by the native app's menus) ----------
function cycle(step) {
  const ids = tabViews().map((v) => v.id);
  if (!ids.length || !active) return;
  activate(ids[(ids.indexOf(active.id) + step + ids.length) % ids.length]);
}
window.cp = {
  newTab: () => send({ type: 'new-tab', from: active?.id }),
  /** Close the active tab; false if there was none (the app then closes the window). */
  closeTab: () => { if (!active) return false; send({ type: 'close-tab', tab: active.id }); return true; },
  nextTab: () => cycle(1),
  prevTab: () => cycle(-1),
  back: () => goBack(),
  forward: () => goForward(),
  activate: (id) => activate(String(id)),
  jumpToAttention: () => jumpToAttention(),
  redraw: () => panes.forEach((p) => p.view?.redraw()),
  toggleSplit: () => cycleSplit(),
  toggleInbox: () => inbox.toggle(),
  reopenTab: () => send({ type: 'reopen-tab' }),
  /** The host's folder dialog answered: go there in that tab. */
  cd: (tab, dir) => send({ type: 'cd', tab: String(tab), dir: String(dir) }),
  /** ⌘Z: bring back the tab you last closed. False while you're typing in a text field (then it's a normal undo). */
  undo: () => { if (typingInField()) return false; send({ type: 'reopen-tab' }); return true; },
  saveWorkspace: () => saveWorkspace(),
  openAccounts: () => openAccounts(),
  openWorkspaceMenu: () => openWsMenu(),
  /** Type text into the active tab as a paste (bracketed if the program asked for it). */
  /** Move a tab into another window (called by the native app after a drag-out). */
  moveTab: (tab, to) => send({ type: 'move-tab', tab: String(tab), to: String(to) }),
  /** Native app: the mouse button went up (possibly outside the window, which the page never sees). */
  endDrag: (outside) => endDrag({ outside: !!outside }),
  paste: (text) => { const v = kb(); if (!v) return; if (v.composing) v.insertText(String(text)); else { v.term.paste(String(text)); v.term.focus(); } },
};
// Coming back from sleep / a hidden window: repaint the terminal.
document.addEventListener('visibilitychange', () => { if (!document.hidden) panes.forEach((p) => p.view?.redraw()); });

// ---------- keyboard ----------
/** A real text field (workspace name…), as opposed to the terminal's hidden input. */
const typingInField = () => {
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || (a.tagName === 'TEXTAREA' && !a.closest('.xterm') && !(a.closest('.composer') && !a.value)) || a.isContentEditable);
};
document.addEventListener('keydown', (e) => {
  if (workspaces.isOpen || later.isOpen) return; // the modal handles its own keys
  if (e.metaKey && !e.shiftKey && e.key === 'z' && !typingInField()) { send({ type: 'reopen-tab' }); e.preventDefault(); e.stopPropagation(); return; } // ⌘Z reopen closed tab
  if (e.metaKey && e.key === 'i') { inbox.toggle(); e.preventDefault(); e.stopPropagation(); return; } // ⌘I inbox
  if (inbox.isOpen) { if (e.key === 'Escape') { inbox.close(); e.preventDefault(); e.stopPropagation(); } return; }
  if (registrar.isOpen) { if (e.key === 'Escape') { registrar.close(); e.preventDefault(); e.stopPropagation(); } return; }
  if (e.metaKey && !e.shiftKey && e.key === 'b' && !typingInField()) { toggleSidebar(); e.preventDefault(); e.stopPropagation(); return; } // ⌘B tab list
  if (e.metaKey && e.key === '\\') { cycleSplit(); e.preventDefault(); e.stopPropagation(); return; } // ⌘\ split / unsplit
  if ((e.metaKey || (e.ctrlKey && e.shiftKey)) && !e.altKey && (e.code === 'BracketLeft' || e.code === 'BracketRight') && !(e.metaKey && e.shiftKey)) { // ⌘[ ⌘] back / forward
    if (e.code === 'BracketLeft') goBack(); else goForward();
    e.preventDefault(); e.stopPropagation(); return;
  }
  if (e.metaKey && /^[1-9]$/.test(e.key)) {          // ⌘1..9: switch tab
    const v = tabViews()[Number(e.key) - 1];
    if (v) { activate(v.id); e.preventDefault(); e.stopPropagation(); }
    return;
  }
  if (e.ctrlKey && e.shiftKey && !e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'b') { toggleSidebar(); e.preventDefault(); e.stopPropagation(); return; }
    if (k === 't') { send({ type: 'new-tab', from: active?.id }); e.preventDefault(); e.stopPropagation(); return; }
    if (k === 'a') { jumpToAttention(); e.preventDefault(); e.stopPropagation(); return; }
  }
  // Typing anywhere goes to the active terminal, even if it's collapsed or you clicked the transcript.
  const to = kb();
  if (!to || typingInField() || to.host.contains(document.activeElement) || e.metaKey || e.target.tagName === 'SELECT') return;
  if (to.composing) { to.input.focus(); return; } // the key lands in the text box
  to.term.focus();
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey) { send({ type: 'input', tab: to.id, data: e.key }); e.preventDefault(); }
  else if (e.key === 'Enter') { send({ type: 'input', tab: to.id, data: '\r' }); e.preventDefault(); }
}, true);
document.addEventListener('mouseup', (e) => {
  if (workspaces.isOpen || later.isOpen || inbox.isOpen || registrar.isOpen || e.target.closest('select, button, input, dialog, .inbox')) return;
  if (!String(window.getSelection()) && !e.target.closest('.composer')) kb()?.focusInput();
});

// ---------- socket ----------
let ws;
function send(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }
initAccounts(send, () => { renderTabs(); for (const v of views.values()) v.refreshEmpty(); });

// ---------- the Steward: a panel on the right, not a tab ----------
// It is a session like the others underneath, but it is about the workspace, so it sits beside the
// work instead of in the list with it. The button opens and closes the panel; the session keeps running.
const dock = document.createElement('aside');
dock.id = 'steward-dock'; dock.hidden = true;
dock.innerHTML = `<div id="dock-grip" title="Drag to resize. Double-click to reset."></div>
  <header class="dock-head"><span class="tdot"></span><b>✦ Steward</b><span class="dock-sub">organises this workspace</span>
    <button class="dock-new" title="End this Steward conversation and start a clean one">Start over</button>
    <button class="dock-x" title="Hide the Steward. It keeps running.">×</button></header>`;
$('main').append(dock);
const dockDot = dock.querySelector('.tdot');
let dockFocus = false;
function setDockFocus(on) { dockFocus = on; dock.classList.toggle('kb', on); }
const dockPane = new Pane(dock, { send, onFocus: () => setDockFocus(true) });
stage.addEventListener('pointerdown', () => setDockFocus(false), true);
$('sidebar').addEventListener('pointerdown', () => setDockFocus(false), true);
let stewardRestart = false;
function openDock(focus) {
  const v = stewardView();
  if (!v) return;
  dock.hidden = false;
  try { localStorage.setItem('stewardOpen', '1'); } catch { /* private mode */ }
  dockPane.show(v, focus);
  if (focus) setDockFocus(true);
  renderTabs();
}
function closeDock(remember = true) {
  dockPane.view?.setActive(false);
  dock.hidden = true;
  setDockFocus(false);
  if (remember) { try { localStorage.setItem('stewardOpen', '0'); } catch { /* private mode */ } }
  active?.focusInput();
  renderTabs();
}
$('steward-btn').onclick = () => { if (dock.hidden) send({ type: 'steward' }); else closeDock(); }; // the server starts it if needed, then focuses it
dock.querySelector('.dock-x').onclick = () => closeDock();
dock.querySelector('.dock-new').onclick = () => {
  const v = stewardView();
  if (!v || !confirm('Start a new Steward conversation? This one ends; its log is kept.')) return;
  stewardRestart = true;
  send({ type: 'close-tab', tab: v.id });
};
{
  const grip = dock.querySelector('#dock-grip');
  const setW = (w) => { if (w) document.body.style.setProperty('--dock-w', `${w}px`); else document.body.style.removeProperty('--dock-w'); };
  const saved = Number(localStorage.getItem('dockWidth'));
  if (saved >= 320 && saved <= 900) setW(saved);
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('side-drag');
    const right = dock.getBoundingClientRect().right;
    let w = 0;
    const move = (ev) => { w = Math.round(Math.max(320, Math.min(right - ev.clientX, 900, window.innerWidth - 480))); setW(w); };
    const stop = () => {
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', stop); grip.removeEventListener('pointercancel', stop);
      document.body.classList.remove('side-drag');
      if (w) { try { localStorage.setItem('dockWidth', String(w)); } catch { /* private mode */ } }
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', stop); grip.addEventListener('pointercancel', stop);
  });
  grip.addEventListener('dblclick', () => { setW(0); try { localStorage.removeItem('dockWidth'); } catch { /* private mode */ } });
}

// ---------- session tools menu ----------
const sessionMenu = document.createElement('div');
sessionMenu.id = 'session-menu'; sessionMenu.hidden = true;
document.body.append(sessionMenu);
for (const [action, name, sub] of [
  ['reload', 'Reload', 'Restart Claude and resume this conversation, with skills, MCP servers and settings read afresh. Waits for the current turn to end.'],
  ['handoff', 'Hand off and start fresh', 'Types a request for a handoff document, after which the session restarts clean and reads it. You press Enter.'],
  ['split', 'Split in two', 'Opens a copy of this conversation beside it, so each can take one direction.'],
  ['lane', 'New lane…', 'A fresh Claude session beside this one, in the same folder, started on a task you write. This session hears about it with your next message.'],
]) {
  const b = document.createElement('button');
  const t = document.createElement('b'); t.textContent = name;
  const s = document.createElement('span'); s.textContent = sub;
  b.append(t, s);
  b.onclick = () => { sessionMenu.hidden = true; if (action === 'lane') { openLaneForm(active); return; } if (active) send({ type: 'session-tool', tab: active.id, action }); active?.focusInput(); };
  sessionMenu.append(b);
}
// Antigravity tabs only: put the Registrar's plugin in this project, or take it out. Nothing is written until you click.
const agyLink = document.createElement('button');
agyLink.onclick = () => { sessionMenu.hidden = true; if (active) send({ type: 'session-tool', tab: active.id, action: active.linked ? 'agy-disconnect' : 'agy-connect' }); active?.focusInput(); };
sessionMenu.append(agyLink);
function renderAgyLink() {
  agyLink.hidden = active?.agent !== 'agy';
  const t = document.createElement('b'); const s = document.createElement('span');
  t.textContent = active?.linked ? 'Disconnect Antigravity from the Registrar' : 'Connect Antigravity to the Registrar';
  s.textContent = active?.linked ? 'Removes the folder .agents/plugins/super-ui-registrar from this project.'
    : 'Adds a small plugin folder to this project (.agents/plugins/super-ui-registrar, ignored by git) so Antigravity sessions here can check the record and receive heads-ups. Antigravity\'s own settings are not touched.';
  agyLink.replaceChildren(t, s);
}
$('session-btn').onclick = (e) => {
  e.stopPropagation();
  if (!active || active.mode !== 'claude') { toast('Open a tab with a session running first'); return; }
  const r = $('session-btn').getBoundingClientRect();
  sessionMenu.style.top = r.bottom + 4 + 'px';
  sessionMenu.style.right = Math.max(8, innerWidth - r.right) + 'px';
  renderAgyLink();
  sessionMenu.hidden = !sessionMenu.hidden;
};
document.addEventListener('click', (e) => { if (!sessionMenu.contains(e.target)) sessionMenu.hidden = true; });

const later = initLater({ send, box: $('later'), tidyBtn: $('tidy-btn'), claudeTabs: () => [...views.values()].filter((v) => v.mode === 'claude' && !v.role).length });

function onMessage(m) {
  if (m.type === 'hello') {
    home = m.home;
    $('phone-btn').hidden = !m.phoneView;
    document.documentElement.dataset.os = m.platform === 'win32' ? 'win' : 'mac';
    platform = m.platform;
    for (const v of views.values()) v.dispose();
    views.clear(); active = null; toldActive = null; recent.length = 0;
    nav.back.length = 0; nav.fwd.length = 0; nav.cur = null; navButtons();
    while (panes.length > 1) unsplit(panes[1]);
    panes[0].clear();
    dockPane.clear(); dock.hidden = true; setDockFocus(false);
    return;
  }
  if (m.type === 'workspaces') { workspaces.setList(m.list); setWelcomeWorkspaces(m.list); for (const v of views.values()) v.refreshEmpty(); return; }
  if (m.type === 'inbox') { inbox.setItems(m.items); return; }
  if (m.type === 'lane-models') { laneModels = m.models ?? laneModels; if (laneDlg.open) fillLaneModels(); return; }
  if (m.type === 'accounts') { setAccounts(m); if (laneDlg.open) { const ag = laneDlg.querySelector('.ln-agent').value; fillAccountSelect(laneDlg.querySelector('.ln-account'), ag); laneDlg.querySelector('.ln-account-l').hidden = !pickerOn(ag); } return; }
  if (m.type === 'account-error') { accountError(m.text); return; }
  if (m.type === 'later') { later.setItems(m.items, m.scheduling); return; }
  if (m.type === 'cleanup') { later.setRows(m.rows); return; }
  if (m.type === 'registrar') { registrar.setState(m); return; }
  if (m.type === 'welcome') { setWelcomeInfo(m); document.body.classList.toggle('has-grokbot', !!m.grokbot); $('grokbot-btn').hidden = !m.grokbot; if (m.grokbot) send({ type: 'grokbot-list' }); document.body.classList.toggle('has-agy', !!m.antigravity); document.body.classList.toggle('has-codex', !!m.codex); for (const v of views.values()) v.refreshEmpty(); return; }
  if (m.type === 'found-sessions') { setFound(m); for (const v of views.values()) v.refreshEmpty(); return; }
  if (m.type === 'toast') { toast(m.text); return; }
  if (m.type === 'remote') { showPhone(m); return; }
  if (m.type === 'reload') { location.reload(); return; }
  if (m.type === 'grokbots' || m.type === 'grokbot-offer' || m.type === 'workspace-damaged' || m.type === 'update-ready' || m.type === 'new-version' || m.type === 'reopen-offer' || m.type === 'outside-sessions') { document.dispatchEvent(new CustomEvent(m.type, { detail: m })); return; }
  if (m.type === 'grokbot-sent') { const v = views.get(m.tab); if (v?.input) { v.input.value = ''; v.sizeComposer?.(); } return; }
  if (m.type === 'pick-folder') { native?.postMessage({ type: 'choose-folder', tab: m.tab, cwd: m.cwd }); return; }
  if (m.type === 'workspace-name') { // this window is a workspace: the button becomes it, and opens its properties
    workspaces.setCurrent(m.name);
    $('ws-btn').textContent = m.name ? `▤ ${m.name}` : '▤ Workspaces';
    $('ws-btn').classList.toggle('named', !!m.name);
    $('ws-btn').title = m.name ? `Workspace "${m.name}", saved automatically. Click to rename it or close it (⌥⌘S)`
      : 'Reopen a saved workspace, or name this window (⌥⌘S / ⌥⌘O)';
    return;
  }
  if (m.type === 'window-empty') { // last tab moved out: close this window like Chrome does
    if (native) native.postMessage({ type: 'close-window' }); else window.close();
    return;
  }
  if (m.type === 'focus-tab') {
    if (views.has(m.tab)) activate(m.tab); else if (pendingFocus !== 'next') pendingFocus = m.tab;
    if (m.raise) { if (native) native.postMessage({ type: 'raise' }); else window.focus(); } // asked for from another window's inbox
    return;
  }
  if (m.type === 'tab-open') {
    views.get(m.tab)?.dispose();
    const v = new TabView(m.tab, { send, theme: theme.term, home, screen: m.screen, pane: m.role === 'steward' ? dockPane : focused });
    views.set(m.tab, v);
    v.group = m.group ?? m.tab; v.lane = m.lane ?? ''; v.role = m.role ?? ''; v.by = m.by ?? '';
    v.configDir = m.configDir ?? '';
    v.setMode(m.mode, m.cwd, m.agent, m.linked);
    v.reset(m.entries);
    v.setQueue(m.queue ?? []);
    v.lunatic = m.lunatic; v.busy = m.busy; v.setSnap(m.snap ?? {}); v.label = m.label ?? null; v.setDialog(m.dialog ?? null); v.setPending(m.pending ?? null);
    if (v.role === 'steward') { // into its panel: opened if you asked for it, or if it was open last time
      const asked = pendingFocus === m.tab;
      if (asked) pendingFocus = null;
      if (asked || localStorage.getItem('stewardOpen') === '1') openDock(asked); else renderTabs();
      return;
    }
    // An empty focused pane (fresh window, or a split waiting for its new tab) takes it.
    if (!focused.view || pendingFocus === m.tab || pendingFocus === 'next') { pendingFocus = null; activate(m.tab); } else renderTabs();
    return;
  }
  const v = views.get(m.tab);
  if (!v) return;
  if (m.type === 'mode') { v.configDir = m.configDir ?? ''; v.agentDir = m.agentDir ?? ''; } // the account it runs under ('' is the main one)
  if (m.type === 'account-login') { v.logInner.querySelector('.acct-login')?.remove(); v.logInner.append(loginNote(m)); v.logEl.scrollTop = v.logEl.scrollHeight; return; }
  if (m.type === 'account-limit') { v.logInner.querySelector('.acct-limit:not(.acct-login)')?.remove(); v.logInner.append(limitNote(m)); v.logEl.scrollTop = v.logEl.scrollHeight; return; }
  switch (m.type) {
    case 'output': v.term.write(m.data); return;
    case 'composer-sent': v.input.value = ''; v.sizeComposer(); return;
    case 'box-taken': v.boxTaken(m.text, () => toast(`${v.agentName}'s own box did not empty. Your text is copied to the text box, which comes back when you clear what is left there.`)); return;
    case 'transcript-reset': v.reset(m.entries); renderTabs(); break;
    case 'transcript-append': v.append(m.entries); renderTabs(); break;
    case 'mode': v.setMode(m.mode, m.cwd, m.agent, m.linked); if (shown(v)) v.layout(); renderTabs(); break;
    case 'activity': v.busy = m.busy; renderTabs(); break;
    case 'lunatic': v.lunatic = m.on; renderTabs(); break;
    case 'attention': alertTab(v, m.reason, m.label); break;
    case 'live': v.setLive(m.text); return;
    case 'paths-ok': v.pathsFound(m.paths ?? []); return;
    case 'label': v.label = m.label; v.seeded = !!m.seeded; renderTabs(); return;
    case 'dialog': v.setDialog(m.dialog); return;
    case 'pending': v.setPending(m.text); renderTabs(); return;
    case 'pending-lost': // could not be delivered (its agent never came up): into the text box, so it is not lost
      if (m.text) { v.input.value = m.text; v.sizeComposer(); v.note(`⏳ Could not send this (no agent came up in this tab):\n\n${m.text}`, 'note'); toast('The message waiting for this tab could not be sent. It is in the text box and in the transcript above.'); }
      return;
    case 'snap': v.setSnap(m); paneOf(v)?.autoSnap(); return;
    case 'queue': v.setQueue(m.items); return;
    case 'trust-auto': v.note(m.own ? 'Folder trusted: it is one of the app\'s own, as you chose before.' : 'Folder trusted, as you chose before in this app.', 'note'); break;
    case 'auto-answer': v.note(`🌀 Lunatic mode picked: ${m.label}`, 'note lunatic-note'); break;
    case 'tab-group': v.group = m.group ?? v.id; v.lane = m.lane ?? ''; renderTabs(); return; // a lane moved out on its own
    case 'tab-moved': // moved to another window: drop the view here, the tab lives on there
    case 'tab-closed': {
      endDrag({ cancel: true }); // never leave a drag ghost / frozen tab bar behind
      const holder = paneOf(v);
      v.dispose(); views.delete(m.tab);
      const ri = recent.indexOf(m.tab); if (ri >= 0) recent.splice(ri, 1);
      navForget(m.tab);
      if (v.role === 'steward') {
        dockPane.clear();
        if (stewardRestart) { stewardRestart = false; send({ type: 'steward' }); } else closeDock(false);
        renderTabs();
        return;
      }
      if (holder) {
        holder.view = null;
        const next = nextUnshown();
        if (next) { holder.show(next, holder === focused); if (holder === focused) focusPane(holder); }
        else if (panes.length > 1) unsplit(holder); // nothing left to show there: back to one pane
        else { holder.clear(); active = null; }
      }
      renderTabs();
      return;
    }
  }
  paneOf(v)?.update();
}

function connect() {
  const t = params.get('t');
  const det = params.get('detached') === '1' ? '&detached=1' : '';
  ws = new WebSocket(`ws://${location.host}/ws?t=${t}&w=${encodeURIComponent(params.get('w'))}${det}`);
  ws.onmessage = (ev) => onMessage(JSON.parse(ev.data));
  ws.onclose = () => { for (const p of panes) p.statusEl.textContent = 'disconnected, retrying…'; setTimeout(connect, 1000); };
}
focusPane(newPane());
connect();
