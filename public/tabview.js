// One tab's view: its own xterm (bottom pane) and rendered transcript (top pane).
const MIN_PTY_ROWS = 12; // pty never shrinks below this; a short pane just shows the bottom rows
// Claude gets a taller pty than a snapped pane shows, so its screen (and the live preview) keeps room.
const MIN_CLAUDE_ROWS = 30;
const RUN_MAX = 4; // more tool calls than this in a row collapse into a scrolling box

DOMPurify.addHook('afterSanitizeAttributes', (n) => { if (n.tagName === 'A') { n.target = '_blank'; n.rel = 'noopener'; } });
// Inline code that reads like a file path: "src/a.ts", "~/x/y", "notes.md:12". The server says which ones exist.
const PATHISH = /^(?:~|\.{1,2})?\/?[\w.@+~()\[\] -]+(?:\/[\w.@+~()\[\] -]*)*(?::\d+(?::\d+)?)?$/;
const pathish = (s) => s.length < 300 && PATHISH.test(s) && (s.includes('/') || (!s.includes(' ') && /\.[A-Za-z]\w{0,5}(?::\d+)*$/.test(s)));
// A picture's address is held back until the tab knows where to load it from (see showImages).
DOMPurify.addHook('beforeSanitizeAttributes', (n) => {
  if (n.tagName !== 'IMG' || !n.hasAttribute('src')) return;
  n.setAttribute('data-src', n.getAttribute('src')); n.removeAttribute('src'); n.removeAttribute('srcset');
});
const TOKEN = new URLSearchParams(location.search).get('t') ?? '';
const md = (text) => DOMPurify.sanitize(marked.parse(text, { gfm: true }));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const BOX = /[│┃├┤┌┐└┘┬┴┼╭╮╰╯]|[─━]{4,}/; // a line of a terminal-drawn table or box
let ratio = 0;
/** Width of one character of the live preview's font, as a fraction of its font size. */
function monoRatio() {
  if (ratio) return ratio;
  const probe = el('span', 'live', '0'.repeat(100));
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;padding:0;border:0;margin:0;font-size:100px';
  document.body.append(probe);
  ratio = probe.getBoundingClientRect().width / 10000 || 0.602;
  probe.remove();
  return ratio;
}
// Claude Code's "✶ Symbioting… (10s · ↓ 317 tokens)", Codex's "• Working (10s • esc to interrupt)".
const SPINNER = /^\s*\S\s+\S.*(…\s*\(|\(\d+s • esc to interrupt\))/;
const PLAIN = new Set(['text', 'txt', 'plain', 'plaintext', 'none', 'md', 'markdown']);
/** Highlight only fences that name a real language; unlabeled/plain-text blocks (often prose) wrap instead. */
function highlight(code) {
  const lang = [...code.classList].find((c) => c.startsWith('language-'))?.slice('language-'.length).toLowerCase();
  if (lang && !PLAIN.has(lang) && hljs.getLanguage(lang)) { hljs.highlightElement(code); return; }
  code.closest('pre')?.classList.add('plain');
}

/** Wraps a code block so a Copy button can sit in its top right corner (outside the block's own scrolling). */
function copyable(pre) {
  const wrap = el('div', 'codewrap');
  pre.replaceWith(wrap);
  const b = el('button', 'copy-btn', 'Copy');
  b.type = 'button';
  b.title = 'Copy this block';
  b.onclick = async () => {
    const text = (pre.querySelector('code') ?? pre).textContent.replace(/\n$/, '');
    let ok = true;
    try { await navigator.clipboard.writeText(text); } catch {
      // No clipboard access: select the block and use the old copy command.
      const sel = getSelection(); const r = document.createRange();
      r.selectNodeContents(pre); sel.removeAllRanges(); sel.addRange(r);
      ok = document.execCommand('copy'); sel.removeAllRanges();
    }
    b.textContent = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { b.textContent = 'Copy'; }, 1400);
  };
  wrap.append(pre, b);
}

import { dialogCard } from './dialogcard.js';
import { dictating, startDictation, stopDictation, toggleDictation } from './dictate.js';
import { welcomeEl } from './welcome.js';

export class TabView {
  /** File paths in a rendered message become clickable (shown in Finder) once the server confirms they exist. */
  markPaths(n) {
    this.paths ??= new Map(); this.askPaths ??= new Set();
    const mark = (x, p) => {
      x.dataset.path = p;
      if (this.paths.get(p)) x.classList.add('path');
      else if (!this.paths.has(p)) this.askPaths.add(p);
    };
    for (const c of n.querySelectorAll(':not(pre) > code')) { const p = c.textContent.trim(); if (pathish(p) && !c.closest('a')) mark(c, p); }
    for (const a of n.querySelectorAll('a[href]')) {
      const h = a.getAttribute('href');
      if (/^[a-z][a-z0-9+.-]*:/i.test(h) && !/^file:/i.test(h) || h.startsWith('#')) continue;
      let p = h.replace(/^file:\/\//i, '').replace(/[?#].*$/, '');
      try { p = decodeURIComponent(p); } catch { /* as written */ }
      mark(a, p);
    }
    if (!this.askPaths.size || this.pathTimer) return;
    this.pathTimer = setTimeout(() => {
      this.pathTimer = null;
      const paths = [...this.askPaths].slice(0, 400); this.askPaths.clear();
      for (const p of paths) this.paths.set(p, false);
      this.send({ type: 'paths-check', paths });
    }, 80);
  }
  /**
   * Pictures in a message. One on this computer loads through the server (by its path, as the tab's folder
   * resolves it) and a click shows the file. One on the web is not fetched: it becomes a link to open.
   */
  showImages(n) {
    for (const img of n.querySelectorAll('img[data-src]')) {
      const src = img.dataset.src; delete img.dataset.src;
      if (/^data:image\//i.test(src)) { img.src = src; continue; }
      const link = (href, text) => { const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; img.replaceWith(a); };
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^file:/i.test(src)) { link(src, img.alt || src); continue; }
      let p = src.replace(/^file:\/\//i, '').replace(/[?#].*$/, '');
      try { p = decodeURIComponent(p); } catch { /* as written */ }
      img.classList.add('shot'); img.loading = 'lazy'; img.title = p; img.dataset.path = p;
      img.onerror = () => { const c = el('code', null, p); img.replaceWith(c); this.markPaths(c.parentNode ?? n); };
      img.onload = () => { if (this.pinned) this.scrollToBottom(); };
      const a = img.closest('a'); // a picture wrapped in a link to itself: the picture is the link
      if (a && !/^[a-z][a-z0-9+.-]*:/i.test(a.getAttribute('href') ?? '')) a.replaceWith(img);
      img.src = `/api/image?t=${TOKEN}&tab=${encodeURIComponent(this.id)}&p=${encodeURIComponent(p)}`;
    }
  }
  pathsFound(found) {
    for (const p of found) this.paths?.set(p, true);
    for (const x of this.logInner.querySelectorAll('[data-path]')) if (this.paths?.get(x.dataset.path)) x.classList.add('path');
  }
  /** `pane`: where it starts out mounted (hidden); `mount()` moves it to another pane of a split. */
  constructor(id, { send, theme, home, screen, pane }) {
    this.id = id;
    this.send = (m) => send({ ...m, tab: id });
    this.home = home;
    this.mode = 'shell'; this.agent = 'claude'; this.linked = false; this.cwd = ''; this.busy = false; this.lunatic = false;
    this.attention = null; this.hasTranscript = false; this.tools = new Map();
    this.titles = { ai: '', custom: '', first: '' }; // session summary line sources
    this.pinned = true;      // transcript follows new content only while you're at the very bottom
    this.unseen = 0;         // messages that arrived while you were scrolled up
    this.needsRedraw = true; // fresh terminal: ask the program inside to repaint once visible

    this.logEl = el('div', 'tab-log');
    this.logInner = el('div', 'log');
    this.liveEl = el('div', 'msg live');
    this.liveEl.hidden = true;
    this.queueEl = el('div', 'queue');
    this.queueEl.hidden = true;
    this.dialogEl = el('div', 'dlg-dock'); // the question Claude is asking, stuck to the bottom of the transcript
    this.dialogEl.hidden = true;
    this.dialog = null;
    this.logEl.append(this.logInner, this.queueEl, this.dialogEl);
    this.logInner.addEventListener('click', (e) => {
      const x = e.target.closest?.('[data-path]');
      if (!x) return;
      if (x.tagName === 'A') e.preventDefault(); // a link to a file is not a page to open
      else if (x.tagName !== 'IMG' && (!x.classList.contains('path') || String(getSelection()))) return;
      this.send({ type: 'show-file', path: x.dataset.path });
    });
    // Scrolling up unpins; reaching the bottom again re-pins. Only an upward move counts as leaving,
    // so our own smooth scrolls (and content growing under you) never unpin by accident.
    let lastTop = 0;
    this.logEl.addEventListener('scroll', () => {
      if (!this.active) return;
      const top = this.logEl.scrollTop;
      if (this.atBottom()) this.setPinned(true);
      else if (top < lastTop - 1) this.setPinned(false);
      lastTop = top;
    });
    // The pane changes height (terminal auto-fit, window resize): stay at the bottom if pinned.
    new ResizeObserver(() => { if (this.pinned) this.scrollToBottom(); }).observe(this.logEl);

    this.jumpEl = el('button', 'jump-latest');
    this.jumpEl.hidden = true;
    this.jumpEl.addEventListener('click', () => { this.setPinned(true); this.glideToBottom(); this.focusInput(); });

    this.host = el('div', 'term-host');
    this.mount(pane);
    this.term = new Terminal({ fontFamily: 'Menlo, ui-monospace, monospace', fontSize: 13, cursorBlink: true,
      scrollback: 5000, theme, allowProposedApi: true, cols: screen?.cols ?? 120, rows: screen?.rows ?? 30 });
    this.fit = new FitAddon.FitAddon();
    this.term.loadAddon(this.fit);
    this.term.open(this.host);
    if (screen?.data) this.term.write(screen.data);
    this.term.onData((data) => this.send({ type: 'input', data }));
    this.buildComposer();
    this.term.onResize(({ cols, rows }) => this.send({ type: 'resize', cols, rows }));
    this.setActive(false);
  }

  get name() { return this.cwd ? this.cwd.split(/[\\/]/).filter(Boolean).pop() || this.cwd : 'shell'; }
  /** Session summary line: Claude's AI title, else one you set, else your first message. */
  /** The mark before a running session's name: ✳ Claude, ◆ Antigravity, ⬡ Codex. */
  get mark() { return this.mode !== 'claude' ? '' : this.agent === 'agy' ? '◆ ' : this.agent === 'codex' ? '⬡ ' : '✳ '; }
  /** The mark as an element in its agent's colour (set per theme); empty for a plain shell. */
  markEl() {
    const m = el('span', 'agent-mark ' + (this.mark ? this.agent : 'none'), this.mark.trim());
    if (this.mark) m.title = this.agentName;
    return m;
  }
  get agentName() { return this.agent === 'agy' ? 'Antigravity' : this.agent === 'codex' ? 'Codex' : 'Claude'; }
  get title() { return this.mode === 'claude' || this.hasTranscript ? (this.titles.ai || this.titles.custom || this.titles.first) : ''; }
  tilde(p) { return this.home && p.startsWith(this.home) ? '~' + p.slice(this.home.length) : p; }

  /** Put this tab's transcript and terminal into a pane (no-op if already there). */
  mount(pane) {
    if (this.pane === pane) return;
    this.pane = pane;
    pane.transcriptEl.append(this.logEl, this.jumpEl);
    pane.termEl.append(this.host, this.composerEl ?? '', this.pendingEl ?? '');
  }

  /** The app is holding a message for this tab (shown until it is in), or nothing (null). */
  setPending(text) {
    this.pending = text ?? null;
    if (!this.pendingEl) return;
    this.pendingEl.hidden = this.pending === null;
    this.pendingEl.textContent = this.pending === null ? '' : `⏳ Goes to ${this.agentName} once it is ready: ${(this.pending || 'a message').replace(/\s+/g, ' ').slice(0, 140)}`;
    this.pendingEl.title = this.pending ? `${this.pending}\n\nGoes into the input box once ${this.agentName} is up and asking nothing. A trust question is waited for; a message it swallows is typed again.` : '';
  }
  /** This tab is a lane whose main session is still open: its Send to menu offers a way back. */
  setLaneBack(on) { this.menuEl?.classList.toggle('is-lane', !!on); }

  // ---------- text box ----------
  // An ordinary text box that stands in for the agent's own input box while that one is empty: click to
  // place the cursor, select, Shift+Enter for a new line. Enter pastes the message into the agent and sends
  // it. Whenever the agent's box holds something (a draft the app typed, a "/" menu, history), the box
  // steps aside and the real terminal is what you type in.
  buildComposer() {
    this.snap = { rows: 0, blank: 0, foot: 0, empty: false };
    this.composing = false;
    this.rawHold = false; // you handed a key to the terminal: stay there until its box has been used
    this.sentAt = 0;
    this.composerEl = el('div', 'composer');
    this.composerEl.hidden = true;
    const t = this.input = el('textarea');
    t.rows = 1; t.spellcheck = true;
    // Hand what is typed here to another agent instead of this one. Each choice shows only if that agent is installed.
    const g = el('div', 'send-to');
    const b = el('button', 'send-to-btn', 'Send to ▾');
    b.type = 'button';
    b.title = 'Bring another agent in on this work. You choose what it should do (review it, give a second opinion, carry on) and what it gets to read.';
    const menu = this.menuEl = el('div', 'send-to-menu');
    menu.hidden = true;
    const item = (cls, label, title, run) => {
      const i = el('button', cls, label);
      i.type = 'button'; i.title = title;
      i.addEventListener('click', () => { menu.hidden = true; run(); });
      menu.append(i);
    };
    // Choosing an agent opens a short form (app.js) where you say what it should do and what goes with it.
    const handoff = (agent, name) => () => document.dispatchEvent(new CustomEvent('send-to', { detail: { view: this, agent, name, text: t.value } }));
    const what = 'Opens a short form: say what it should do and what it gets to read. Then a new tab in this folder, with that typed in. You press Enter there.';
    item('', '✳ Claude…', what, handoff('claude', 'Claude'));
    item('if-agy', '◆ Antigravity…', what, handoff('agy', 'Antigravity'));
    item('if-codex', '⬡ Codex (beta)…', what, handoff('codex', 'Codex'));
    // A lane: back to the session that opened it, with this lane's result.
    item('if-lane', '↩ Back to the main session…', 'Send what this lane came back with to the session that opened it (the "main" tab beside this one), with your note on what to do with it.',
      () => document.dispatchEvent(new CustomEvent('send-to', { detail: { view: this, back: true, name: 'main session', text: t.value } })));
    item('if-grokbot', '⚡ Grok Bot…', 'For work that should repeat, run on a schedule or carry on without this computer. Opens a form: pick the bot and write a short brief. None of this session goes along.',
      () => document.dispatchEvent(new CustomEvent('grokbot-form', { detail: { view: this, text: t.value } })));
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      if (menu.hidden) return;
      // Placed against the window, not the terminal pane: a short pane would cut the menu off.
      const r = b.getBoundingClientRect();
      menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
      menu.style.bottom = `${window.innerHeight - r.top + 6}px`;
    });
    window.addEventListener('resize', () => { menu.hidden = true; });
    document.addEventListener('click', () => { menu.hidden = true; });
    // The menu lives on the page itself: inside the terminal pane it is cut off at the pane's top edge.
    g.append(b);
    document.body.append(menu);
    // Dictation (dictate.js): click to start and stop, or hold Space in the box.
    const mic = this.micBtn = el('button', 'mic-btn');
    mic.type = 'button';
    mic.title = 'Dictate: click, speak, click again. Or hold Space in the text box and let go when you are done. Your voice is turned into text on this computer (whisper.cpp), not sent anywhere.';
    mic.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><rect x="5.6" y="1.5" width="4.8" height="8" rx="2.4"/><path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2.1"/></svg>';
    mic.addEventListener('mousedown', (e) => e.preventDefault()); // the cursor stays in the box
    mic.addEventListener('click', () => { this.spaceHeld = false; void toggleDictation(this); });
    this.composerEl.append(t, mic, g);
    // A message the app is holding for this tab (a lane's task, a hand-off) until its agent is up and asking nothing.
    this.pendingEl = el('div', 'pending-note');
    this.pendingEl.hidden = true;
    this.pane?.termEl.append(this.composerEl, this.pendingEl);
    t.addEventListener('input', () => this.sizeComposer());
    t.addEventListener('keydown', (e) => this.composerKey(e));
    // Space let go (or the box left) ends a recording that holding Space began.
    const release = () => { this.spaceAt = null; if (this.spaceHeld) { this.spaceHeld = false; void stopDictation(); } };
    t.addEventListener('keyup', (e) => { if (e.key === ' ') release(); });
    t.addEventListener('blur', release);
  }

  /** Give the keyboard to wherever typing goes right now: the text box if it is showing, else the terminal. */
  focusInput() { if (this.composing) this.input.focus(); else this.term.focus(); }

  /** The server's reading of the agent's input box changed. */
  setSnap(m) {
    this.snap = { rows: m.rows ?? 0, blank: m.blank ?? 0, foot: m.foot ?? 0, empty: !!m.empty, hint: m.hint || '' };
    this.snapRows = this.snap.rows;
    clearTimeout(this.hideTimer);
    if (this.snap.empty) { this.updateComposer(); return; }
    this.rawHold = false; // its box has something in it now; when it empties, the text box comes back
    // A box that is full for a moment (our own message on its way through, a redraw) is not a reason to swap.
    const wait = Math.max(300, this.sentAt + 1500 - Date.now());
    if (this.composing) this.hideTimer = setTimeout(() => this.updateComposer(), wait); else this.updateComposer();
  }

  updateComposer() {
    const on = localStorage.getItem('composer') !== '0' && this.mode === 'claude' && this.snap.empty && !this.rawHold && !this.dialog;
    const cell = this.cellH();
    // Agents that draw from the top leave empty rows under their footer: push those below the pane's edge.
    this.host.style.bottom = (this.mode === 'claude' ? 4 - this.snap.blank * cell : 4) + 'px';
    if (on) {
      const slack = Math.max(0, this.host.clientHeight - this.term.rows * cell); // unused pixels under the last row
      this.composerEl.style.bottom = Math.round(4 + slack + this.snap.foot * cell) + 'px';
      this.composerEl.style.minHeight = Math.round((this.snap.rows - this.snap.foot) * cell) + 'px';
      // What the agent suggests in its own box (hidden under this one) shows here instead.
      this.input.placeholder = this.dictateNote ? this.dictateNote : this.snap.hint ? `${this.snap.hint}   (Tab to use it)` : `Message ${this.agentName}. Enter sends, Shift+Enter adds a line.`;
    }
    if (on !== this.composing) {
      const had = document.activeElement;
      const here = this.active && (had === this.input || this.host.contains(had) || had === document.body);
      this.composing = on;
      this.composerEl.hidden = !on || !this.active;
      if (here) this.focusInput();
    }
    if (on) this.sizeComposer(); else this.pane?.autoSnap();
  }

  sizeComposer() {
    const t = this.input;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, 260) + 'px';
    this.pane?.autoSnap();
  }

  /** Pixels of terminal pane the text box and the agent's footer need. */
  composerNeeds() {
    return this.composerEl.offsetHeight + (parseFloat(this.composerEl.style.bottom) || 0) + 2;
  }

  /** Hand a key to the terminal and type there until the agent's box is empty again. */
  toTerminal(data) {
    this.rawHold = true;
    this.updateComposer();
    this.term.focus();
    this.send({ type: 'input', data });
    // Nothing came of it (Up with no history): come back.
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => { if (this.rawHold) { this.rawHold = false; this.updateComposer(); } }, 1500);
  }

  /**
   * The Text box button was clicked while the agent's own box has something in it, which keeps the text
   * box away. Ask the server to move that text over; it answers with the text or with a note saying why not.
   */
  takeBox() {
    if (this.composing || this.mode !== 'claude') return;
    if (this.snap.empty && !this.dialog) { this.rawHold = false; this.updateComposer(); return; }
    this.send({ type: 'take-box' });
  }
  /** The agent's box was read and is being rubbed out: its text goes in the text box. `failed`: called if the box never empties. */
  boxTaken(text, failed) {
    const t = this.input;
    t.value = t.value ? `${text}\n${t.value}` : text;
    this.sizeComposer();
    clearTimeout(this.takeTimer);
    this.takeTimer = setTimeout(() => {
      if (this.composing) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); return; }
      failed(); // something is left in the agent's box. The text stays here too: a copy too many beats a lost one
    }, 2500);
  }

  /** Put text into the text box at the cursor (a dropped file's path, a paste from the host). */
  insertText(text) {
    const t = this.input;
    t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end');
    this.sizeComposer();
    t.focus();
  }

  /**
   * Words from dictation, at the cursor, set off from what is before them. Called again and again while a
   * recording runs: each call replaces what the last one wrote. `done`: the recording is over.
   */
  setSpoken(text, done) {
    const t = this.input;
    const s = this.spoken ??= { at: t.selectionStart, len: 0 };
    const before = t.value.slice(0, s.at);
    const put = text ? (before && !/\s$/.test(before) ? ' ' : '') + text : '';
    if (put !== t.value.slice(s.at, s.at + s.len)) t.setRangeText(put, s.at, s.at + s.len, 'end');
    s.len = put.length;
    if (done) this.spoken = null;
    this.sizeComposer();
    t.scrollTop = t.scrollHeight;
  }

  composerKey(e) {
    if (e.isComposing || e.metaKey) return;
    const t = this.input;
    // Hold Space to dictate. A tap is a space as always; once the key starts repeating it is a hold: the
    // space it typed is taken back and recording runs until the key is let go.
    if (e.key === ' ' && !e.ctrlKey && !e.altKey) {
      if (dictating(this)) { e.preventDefault(); return; }
      if (!e.repeat) { this.spaceAt = t.selectionStart; this.spaceHeld = false; return; }
      e.preventDefault();
      if (this.spaceAt == null) return;
      const at = this.spaceAt; this.spaceAt = null;
      if (t.value[at] === ' ') t.setRangeText('', at, at + 1, 'end');
      this.spaceHeld = true;
      void startDictation(this);
      return;
    }
    if (e.key === 'Escape' && dictating(this)) { e.preventDefault(); this.spaceHeld = false; void stopDictation(true); return; }
    // Enter while words are still coming in ends the recording; it does not send half a sentence.
    if (e.key === 'Enter' && !e.shiftKey && this.dictateNote) { e.preventDefault(); this.spaceHeld = false; void stopDictation(); return; }
    const empty = !t.value;
    const key = (data) => { if (data) this.send({ type: 'input', data }); e.preventDefault(); };
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (!t.value.trim()) { this.send({ type: 'input', data: '\r' }); return; }
      this.sentAt = Date.now();
      this.send({ type: 'compose', text: t.value });
      t.value = '';
      this.sizeComposer();
      return;
    }
    if (e.key === 'Escape') return key('\x1b');             // interrupt, as in the terminal
    if (e.key === 'Tab' && !e.shiftKey && empty && this.snap.hint) { // take the agent's suggestion into this box, to send or edit
      e.preventDefault(); t.value = this.snap.hint; this.sizeComposer(); return;
    }
    if (e.key === 'Tab') return key(e.shiftKey ? '\x1b[Z' : empty ? '\t' : ''); // Shift+Tab: the agent's mode switch
    if (e.ctrlKey && !e.altKey && /^[a-z]$/i.test(e.key)) {
      if (e.key.toLowerCase() === 'c' && !empty) { t.value = ''; this.sizeComposer(); e.preventDefault(); return; }
      if (empty) return key(String.fromCharCode(e.key.toLowerCase().charCodeAt(0) - 96));
      return; // with text in the box, Ctrl+A / Ctrl+E and friends move the cursor as in any Mac text field
    }
    if (!empty) return;
    // Things only the agent's own box can do: its "/" and "!" menus, and its history.
    if (e.key === '/' || e.key === '!') { e.preventDefault(); this.toTerminal(e.key); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.toTerminal('\x1b[A'); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); this.toTerminal('\x1b[B'); }
  }

  /** Shown in its pane or not. `focus`: also take the keyboard (false when shown in the other half of a split). */
  setActive(on, focus = true) {
    this.active = on;
    this.logEl.hidden = !on;
    this.host.hidden = !on;
    this.composerEl.hidden = !on || !this.composing;
    // The waiting-to-send note is this tab's too: a hidden tab's note must not sit over the tab shown in its place.
    if (this.pendingEl) this.pendingEl.hidden = !on || this.pending === null;
    this.updateJump();
    if (on) {
      // Step boxes filled while this tab was hidden couldn't scroll; show their newest step now.
      for (const l of this.logInner.querySelectorAll('.steps:not(.open) > .steps-list')) l.scrollTop = l.scrollHeight;
      this.attention = null;
      requestAnimationFrame(() => {
        this.layout();
        if (this.needsRedraw) this.redraw();
        if (this.pinned) this.scrollToBottom();
        this.updateComposer();
        if (focus) this.focusInput();
      });
    }
  }

  /** Repaint: xterm's own rows, plus a pty nudge so Claude Code redraws its whole screen. */
  redraw() {
    this.needsRedraw = false;
    this.term.refresh(0, this.term.rows - 1);
    this.send({ type: 'redraw' });
  }

  scrollToBottom() { if (this.active) this.logEl.scrollTop = this.showsWelcome ? 0 : this.logEl.scrollHeight; }
  get showsWelcome() { return !this.hasTranscript && this.mode === 'shell'; }
  atBottom() { return this.logEl.scrollHeight - this.logEl.scrollTop - this.logEl.clientHeight < 8; }

  setPinned(on) {
    if (on === this.pinned && !(on && this.unseen)) return;
    this.pinned = on;
    if (on) this.unseen = 0;
    this.updateJump();
  }

  /** "↓ 3 new messages" pill while you're scrolled up; "↓ Latest" if only tool steps came in. */
  updateJump() {
    const show = this.active && !this.pinned;
    this.jumpEl.hidden = !show;
    if (show) this.jumpEl.textContent = this.unseen ? `↓ ${this.unseen} new message${this.unseen === 1 ? '' : 's'}` : '↓ Latest';
  }

  cellH() { return this.term._core?._renderService?.dimensions?.css?.cell?.height || 17; }

  layout() {
    if (!this.active) return;
    const paneH = this.pane.termEl.clientHeight;
    const cell = this.cellH();
    const min = this.mode === 'claude' ? MIN_CLAUDE_ROWS : MIN_PTY_ROWS;
    this.host.style.height = Math.max(paneH - 4, min * cell) + 'px';
    try { this.fit.fit(); } catch { /* not ready */ }
    this.send({ type: 'resize', cols: this.term.cols, rows: this.term.rows });
    if (this.composing) this.updateComposer();
  }

  dispose() { if (dictating(this)) void stopDictation(true); clearTimeout(this.takeTimer); clearTimeout(this.hideTimer); clearTimeout(this.holdTimer); this.term.dispose(); this.logEl.remove(); this.jumpEl.remove(); this.host.remove(); this.composerEl.remove(); this.menuEl.remove(); }

  // ---------- transcript ----------
  reset(entries) {
    this.logInner.replaceChildren();
    this.liveEl.hidden = true;
    this.tools.clear();
    this.lastGroup = null;
    this.run = null;
    this.titles = { ai: '', custom: '', first: '' };
    this.hasTranscript = entries.length > 0;
    if (!entries.length) this.logInner.append(this.emptyState());
    this.setPinned(true);
    this.append(entries);
  }

  append(entries) {
    if (entries.length) { this.logInner.querySelector('.empty, .welcome')?.remove(); this.hasTranscript = true; }
    for (const e of entries) {
      const n = this.render(e);
      if (!n) continue;
      if (e.kind !== 'tool') this.lastGroup = null; // a message/other step ends a run of repeats
      if (e.kind === 'tool' || e.kind === 'thinking') this.appendStep(n);
      else { this.run = null; this.logInner.append(n); }
    }
    if (entries.length) this.setLive('');
    // Follow only if you're at the bottom. A message you just sent brings you down (you want the reply);
    // anything else arriving while you're scrolled up is counted on the "new messages" pill.
    if (entries.some((e) => e.kind === 'user')) { this.setPinned(true); this.term.scrollToBottom(); }
    if (this.pinned) this.scrollToBottom();
    else {
      this.unseen += entries.filter((e) => e.kind === 'assistant' || e.kind === 'command' || e.kind === 'recap').length;
      this.updateJump();
    }
  }

  /**
   * Tool calls and thinking with no text between them: past RUN_MAX in a row they move into one short
   * scrolling box that follows the newest, so a long stretch of work doesn't push the conversation away.
   */
  appendStep(n) {
    const run = (this.run ??= { nodes: [], box: null });
    run.nodes.push(n);
    if (!run.box) {
      this.logInner.append(n);
      if (run.nodes.length <= RUN_MAX) return;
      const box = el('div', 'steps');
      const head = el('button', 'steps-head');
      head.addEventListener('click', () => { box.classList.toggle('open'); head.blur(); this.fillSteps(run); });
      const list = el('div', 'steps-list');
      run.nodes[0].before(box);
      list.append(...run.nodes);
      box.append(head, list);
      run.box = box; run.head = head; run.list = list; run.follow = true;
      // Scrolling up inside the box stops it following; back at its bottom it follows again.
      list.addEventListener('scroll', () => { run.follow = list.scrollHeight - list.scrollTop - list.clientHeight < 12; });
    } else run.list.append(n);
    this.fillSteps(run);
  }
  fillSteps(run) {
    const open = run.box.classList.contains('open');
    run.head.textContent = `${run.nodes.length} steps · ${open ? 'collapse' : 'show all'}`;
    if (!open && run.follow) run.list.scrollTop = run.list.scrollHeight;
  }

  note(text, cls = 'note') {
    this.run = null;
    this.logInner.querySelector('.empty, .welcome')?.remove();
    this.logInner.append(el('div', `msg ${cls}`, text));
    this.lastGroup = null;
    if (this.pinned) this.scrollToBottom();
    else { this.unseen++; this.updateJump(); }
  }

  /**
   * Streaming preview mirrored from the terminal; replaced by the real entry when it lands.
   * Grows only: lines are updated in place or appended, never re-laid-out wholesale, and the
   * block never shrinks during a run. The spinner/status line lives in a fixed one-line footer.
   */
  setLive(text) {
    if (!text) {
      this.liveEl.hidden = true;
      this.liveEl.remove();
      this.liveLines = [];
      this.liveEl.style.minHeight = '';
      return;
    }
    if (!this.liveBody) {
      this.liveBody = el('div', 'live-body');
      this.liveStatus = el('div', 'live-status');
      this.liveEl.append(this.liveBody, this.liveStatus);
      this.liveLines = [];
    }
    const lines = text.split('\n');
    // Claude Code's spinner line ("✶ Symbioting… (10s · ↓ 317 tokens)") and anything under it = status.
    let cut = -1;
    for (let i = lines.length - 1; i >= 0; i--) if (SPINNER.test(lines[i])) { cut = i; break; }
    const body = (cut >= 0 ? lines.slice(0, cut) : lines);
    while (body.length && !body[body.length - 1].trim()) body.pop();
    const status = cut >= 0 ? lines.slice(cut).map((l) => l.trim()).filter(Boolean).join('   ·   ') : '';

    // Screen scrolled (fewer lines now): keep what we showed and append only what's new.
    let next = body;
    const prev = this.liveLines;
    if (body.length < prev.length) {
      let k = Math.min(prev.length, body.length);
      for (; k > 0; k--) if (prev.slice(-k).join('\n') === body.slice(0, k).join('\n')) break;
      next = k > 0 ? prev.concat(body.slice(k)) : prev.slice(0, prev.length - body.length).concat(body);
    }
    this.liveLines = next;

    const kids = this.liveBody.children;
    next.forEach((line, i) => {
      if (kids[i]) { if (kids[i].textContent !== line) kids[i].textContent = line; }
      else this.liveBody.append(el('div', 'live-line', line || ' '));
      kids[i].classList.toggle('box', BOX.test(line));
    });
    while (kids.length > next.length) kids[kids.length - 1].remove();
    if (this.liveStatus.textContent !== status) this.liveStatus.textContent = status;

    const wasShown = !this.liveEl.hidden && this.liveEl.isConnected;
    this.liveEl.hidden = false;
    if (!wasShown || this.logInner.lastElementChild !== this.liveEl) this.logInner.append(this.liveEl); // always last
    this.fitLive(next);
    // Never shrink mid-run: lock in the tallest height so far.
    const h = this.liveEl.offsetHeight;
    if (h > (parseFloat(this.liveEl.style.minHeight) || 0)) this.liveEl.style.minHeight = h + 'px';
    if (this.pinned) this.glideToBottom();
  }

  /**
   * Tables and other box drawings are laid out for the terminal's width, which is usually wider than
   * the reading column, so wrapping them scrambles them. Those lines never wrap; instead the block
   * grows to the right as far as the pane allows, then the type shrinks (to a floor), then it scrolls.
   * Prose lines keep wrapping to whatever width results.
   */
  fitLive(lines) {
    const st = this.liveEl.style;
    const widest = Math.max(0, ...lines.filter((l) => BOX.test(l)).map((l) => l.length));
    st.width = ''; st.fontSize = '';
    if (!widest) return;
    const PAD = 18, BASE = 13, FLOOR = 10.5;
    const need = widest * BASE * monoRatio() + PAD;
    if (need <= this.liveEl.clientWidth) return;
    const avail = this.logEl.clientWidth - (this.liveEl.getBoundingClientRect().left - this.logEl.getBoundingClientRect().left) - 16;
    if (avail <= this.liveEl.clientWidth) { /* no room to grow: shrink only */ }
    else st.width = Math.min(need, avail) + 'px';
    const room = Math.max(avail, this.liveEl.clientWidth);
    if (need > room) st.fontSize = Math.max(FLOOR, BASE * (room - PAD) / (need - PAD)).toFixed(2) + 'px';
  }

  /** The question Claude Code is showing (or null): a card with every option, answerable by click. */
  setDialog(d) {
    this.dialog = d;
    this.dialogEl.replaceChildren();
    this.dialogEl.hidden = !d;
    this.updateComposer();
    if (!d) return;
    this.dialogEl.append(dialogCard(d, {
      onPick: (index) => this.send({ type: 'dialog-pick', index, sig: d.sig }),
      onCancel: () => this.send({ type: 'dialog-cancel', sig: d.sig }),
      onType: () => this.focusInput(),
    }));
    if (this.pinned) this.glideToBottom();
  }

  /** Messages you typed while Claude was busy. Click one to interrupt and deliver them now. */
  setQueue(items) {
    this.queueEl.replaceChildren();
    this.queueEl.hidden = !items.length;
    if (!items.length) return;
    const head = el('div', 'queue-head', items.length > 1 ? `${items.length} queued messages` : 'Queued message');
    this.queueEl.append(head);
    for (const text of items) {
      const b = el('button', 'queued', text);
      b.title = items.length > 1 ? 'Send now (all queued messages go together)' : 'Send now instead of waiting for Claude to finish';
      b.addEventListener('click', () => {
        if (this.queueEl.classList.contains('sending')) return;
        this.queueEl.classList.add('sending');
        head.textContent = 'Sending…';
        this.send({ type: 'send-queued' });
      });
      this.queueEl.append(b);
    }
    this.queueEl.classList.remove('sending');
    if (this.pinned) this.glideToBottom();
  }

  /**
   * Follow growth smoothly when it's a small step; jump when it's far. The glide sets scrollTop itself,
   * frame by frame. The browser's own smooth scroll runs off the main thread, and in the Mac app's web
   * view it could end with the painted position and the real one a few lines apart, so a click or a
   * text selection landed above where you pointed.
   */
  glideToBottom() {
    if (!this.active) return;
    const gap = () => this.logEl.scrollHeight - this.logEl.clientHeight - this.logEl.scrollTop;
    const delta = gap();
    if (delta <= 1) return;
    if (delta >= 400) { this.logEl.scrollTop = this.logEl.scrollHeight; return; }
    if (this.gliding) return;
    this.gliding = true;
    const step = () => {
      const d = gap();
      if (!this.active || !this.pinned || d <= 1) { this.gliding = false; return; }
      this.logEl.scrollTop += Math.max(1, Math.ceil(d * 0.25));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** `agent`: which agent the tab runs or last ran ('claude', or 'agy' for Antigravity). */
  setMode(mode, cwd, agent, linked) {
    const changed = mode !== this.mode || cwd !== this.cwd;
    this.mode = mode; this.cwd = cwd; this.agent = agent || 'claude'; this.linked = !!linked;
    if (changed) this.refreshEmpty();
    this.updateComposer();
  }

  /** Redraw the start screen (folder changed, or setup info arrived) if that's what this tab shows. */
  refreshEmpty() {
    if (this.hasTranscript) return;
    this.logInner.replaceChildren(this.emptyState());
    if (this.mode === 'shell') this.logEl.scrollTop = 0;
  }

  emptyState() {
    if (this.mode === 'claude') return el('div', 'empty', 'Waiting for the first message…');
    return welcomeEl(this);
  }

  pendingTool() { return [...this.tools.values()].reverse().find((t) => !t.done) ?? null; }

  render(e) {
    switch (e.kind) {
      case 'title': this.titles[e.source] = e.text; return null;
      case 'user':
        if (!this.titles.first) this.titles.first = e.text.split('\n')[0].slice(0, 80);
        return el('div', 'msg user', e.text);
      case 'command': return el('div', 'msg command', `${e.name} ${e.args}`.trim());
      case 'note': return el('div', 'msg note', e.text);
      case 'recap': {
        const n = el('div', 'recap');
        n.append(el('span', 'recap-label', 'Recap'), el('span', null, e.text));
        return n;
      }
      case 'compact': {
        const d = el('details', 'compacted');
        d.append(el('summary', null, 'Conversation compacted'), el('div', 'body', e.text));
        return d;
      }
      case 'assistant': {
        const n = el('div', 'msg assistant');
        n.innerHTML = md(e.text);
        n.querySelectorAll('pre code').forEach(highlight);
        n.querySelectorAll('pre').forEach(copyable);
        this.showImages(n);
        this.markPaths(n);
        return n;
      }
      case 'thinking': {
        const d = el('details', 'thinking');
        d.append(el('summary', null, 'Thinking'), el('div', 'body', e.text));
        return d;
      }
      case 'tool': {
        // Consecutive identical calls (same tool + description) collapse into one row: "name ×N".
        const key = `${e.name}\u0000${e.summary}`;
        const call = el('div', 'call');
        call.append(el('pre', 'input', e.input));
        let g = this.lastGroup?.key === key ? this.lastGroup : null;
        const fresh = !g;
        if (!g) {
          const d = el('details', 'tool');
          const s = el('summary');
          const mark = el('span', 'mark wait');
          const count = el('span', 'count');
          s.append(el('span', 'name', e.name.replace(/^mcp__/, '')), document.createTextNode(e.summary ? `  ${e.summary}` : ''), count, mark);
          d.append(s);
          g = { key, el: d, mark, count, calls: [] };
          this.lastGroup = g;
        }
        g.calls.push({ done: false, error: false });
        g.el.append(call);
        this.tools.set(e.toolId, { group: g, idx: g.calls.length - 1, call, name: e.name, summary: e.summary, done: false });
        this.updateGroup(g);
        return fresh ? g.el : null;
      }
      case 'result': {
        const t = this.tools.get(e.toolId);
        if (!t) return null;
        t.done = true;
        Object.assign(t.group.calls[t.idx], { done: true, error: e.isError });
        if (e.text) t.call.append(el('pre', 'result', e.text));
        this.updateGroup(t.group);
        return null;
      }
    }
    return null;
  }

  updateGroup(g) {
    const n = g.calls.length;
    g.el.classList.toggle('grouped', n > 1);
    g.count.textContent = n > 1 ? ` ×${n}` : '';
    const pending = g.calls.some((c) => !c.done), failed = g.calls.filter((c) => c.error).length;
    g.mark.className = 'mark ' + (pending ? 'wait' : failed ? 'err' : 'ok');
    g.mark.textContent = pending ? '' : failed ? (n > 1 ? `✕ ${failed} failed` : '✕') : '✓';
  }
}
