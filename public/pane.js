// One column of the window: launcher bar, transcript, status strip (divider) and terminal, showing one
// tab at a time. A window has one pane, two side by side (split) or four in a grid (quad).

const h = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const LUNATIC_WARNING = 'Lunatic mode for this tab:\n\nWhenever Claude shows a numbered prompt with option 1 highlighted, ' +
  'Enter is pressed for you after 3 seconds of you not typing. That approves every tool call ' +
  '(including commands that delete or overwrite) and picks the first answer to Claude\'s questions.\n\nTurn it on?';

// Terminal height is remembered across panes and windows; auto-fit (Claude tabs show just the input box) too.
let savedH = Number(localStorage.getItem('termH') ?? 260);
const autoFitOn = () => localStorage.getItem('termAuto') !== '0';
const setAutoFit = (on) => localStorage.setItem('termAuto', on ? '1' : '0');
// What a pane shows, stepped through by the View button on the status strip:
//   both      the transcript above, the terminal below at a height you set
//   terminal  the terminal alone, filling the pane
//   chat      the transcript, with just the text box (auto-fit: the terminal is only as tall as the agent's input box)
// "chat" and "both" are auto-fit on and off, so dragging the strip or double-clicking it still moves between them.
const termOnly = () => localStorage.getItem('termOnly') === '1';
const viewMode = () => (termOnly() ? 'terminal' : autoFitOn() ? 'chat' : 'both');
const VIEWS = { both: ['⬒ Both', 'Showing the transcript and the terminal. Click for the terminal alone.'],
  terminal: ['▣ Terminal', 'Showing the terminal alone. Click for the transcript with just the text box.'],
  chat: ['☰ Chat', 'Showing the transcript with just the text box. Click for the transcript and the terminal together.'] };

export class Pane {
  /** @param {{ send: (m: object) => void, onFocus: (p: Pane) => void }} deps */
  constructor(container, { send, onFocus }) {
    this.send = send;
    this.view = null;
    this.el = h('section', 'pane');
    this.el.innerHTML = `
      <header class="pane-head"><b class="ph-label"></b><span class="ph-sum"></span></header>
      <header class="launcher" hidden>
        <span>📁</span><span class="cwd"></span>
        <button data-act="choose">Choose folder…</button>
        <button data-act="continue">Continue last</button>
        <button data-act="new" class="primary">Launch Claude</button>
      </header>
      <main class="transcript"></main>
      <div class="divider" title="Drag to resize · double-click: auto-fit (Claude tabs) or collapse/restore">
        <span class="dot"></span><span class="status">connecting…</span><span class="where"></span>
        <button class="view-toggle compose-toggle"></button>
        <button class="compose-toggle compose-btn" title="A text box for writing your message: click to place the cursor, Shift+Enter for a new line. Off: type straight into the terminal.">✎ Text box</button>
        <button class="lunatic" title="Auto-pick option 1 on Claude's prompts in this tab">🌀 Lunatic</button>
      </div>
      <section class="term-pane"></section>`;
    container.append(this.el);
    const q = (s) => this.el.querySelector(s);
    this.transcriptEl = q('.transcript');
    this.termEl = q('.term-pane');
    this.dividerEl = q('.divider');
    this.statusEl = q('.status'); this.dotEl = q('.dot'); this.whereEl = q('.where');
    this.headLabel = q('.ph-label'); this.headSum = q('.ph-sum');
    this.lunaticBtn = q('.lunatic'); this.launchBtn = q('[data-act="new"]'); this.launcherEl = q('.launcher'); this.cwdEl = q('.cwd');

    // Clicking anywhere in a pane makes it the one the tab bar and keyboard act on.
    this.el.addEventListener('pointerdown', () => onFocus(this), true);

    this.launcherEl.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act || !this.view) return;
      if (act === 'choose') send({ type: 'choose-folder', tab: this.view.id });
      else send({ type: 'launch', tab: this.view.id, kind: act });
    });

    this.composeBtn = q('.compose-btn');
    this.viewBtn = q('.view-toggle');
    this.viewBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    this.viewBtn.addEventListener('dblclick', (e) => e.stopPropagation());
    this.viewBtn.onclick = () => {
      const next = { both: 'terminal', terminal: 'chat', chat: 'both' }[viewMode()];
      localStorage.setItem('termOnly', next === 'terminal' ? '1' : '0');
      if (next !== 'terminal') setAutoFit(next === 'chat');
      // Both: a terminal tall enough to read, if the last height was only the input box.
      if (next === 'both') this.setTermH(Math.max(this.restoreH, 260));
      document.dispatchEvent(new Event('pane-view'));
      this.view?.focusInput();
    };
    this.onView = () => { this.update(); requestAnimationFrame(() => this.view?.layout()); };
    document.addEventListener('pane-view', this.onView);
    this.composeBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    this.composeBtn.addEventListener('dblclick', (e) => e.stopPropagation());
    this.composeBtn.onclick = () => {
      const on = localStorage.getItem('composer') !== '0';
      // On, but the agent's own box has text in it, so the text box is not showing: a click asks for it, it does not turn it off.
      if (!on || this.view?.composing || this.view?.mode !== 'claude') {
        localStorage.setItem('composer', on ? '0' : '1');
        document.dispatchEvent(new Event('composer-pref'));
      }
      if (localStorage.getItem('composer') !== '0') this.view?.takeBox();
    };
    this.onPref = () => { this.view?.updateComposer(); if (this.view) this.update(); };
    document.addEventListener('composer-pref', this.onPref);
    this.lunaticBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    this.lunaticBtn.onclick = () => {
      if (!this.view) return;
      const on = !this.view.lunatic;
      if (on && !confirm(LUNATIC_WARNING)) return;
      send({ type: 'lunatic', tab: this.view.id, on });
    };

    // ---------- terminal height ----------
    this.termH = savedH;
    this.restoreH = savedH > 0 ? savedH : 260;
    this.setTermH(this.termH, false);
    this.dividerEl.addEventListener('mousedown', (e) => {
      if (e.target === this.lunaticBtn || e.target === this.composeBtn || e.target === this.viewBtn) return;
      e.preventDefault();
      const bottom = this.el.getBoundingClientRect().bottom;
      const move = (ev) => {
        setAutoFit(false);
        if (termOnly()) { localStorage.setItem('termOnly', '0'); document.dispatchEvent(new Event('pane-view')); } // dragging brings the transcript back
        this.setTermH(bottom - ev.clientY - this.dividerEl.offsetHeight / 2);
      };
      const up = () => {
        window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
        if (this.termH > 0) this.restoreH = this.termH;
        document.dispatchEvent(new Event('pane-view')); // the View button says "Both" now
        this.view?.focusInput();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
    this.dividerEl.addEventListener('dblclick', (e) => {
      if (e.target === this.lunaticBtn || e.target === this.composeBtn || e.target === this.viewBtn) return;
      if (termOnly()) return;
      if (this.view?.mode === 'claude' && !autoFitOn()) { setAutoFit(true); this.autoSnap(); this.view.focusInput(); document.dispatchEvent(new Event('pane-view')); return; }
      if (this.termH > 0) { this.restoreH = this.termH; this.setTermH(0); } else this.setTermH(this.restoreH);
      this.view?.focusInput();
    });
    this.ro = new ResizeObserver(() => requestAnimationFrame(() => this.view?.layout()));
    this.ro.observe(this.termEl);
  }

  setTermH(px, remember = true) {
    let t = Math.max(0, Math.min(px, this.el.clientHeight ? this.el.clientHeight - 160 : window.innerHeight - 160));
    if (t < 24) t = 0;
    this.termH = t;
    this.el.style.setProperty('--term-h', t + 'px');
    if (remember) { savedH = t; localStorage.setItem('termH', String(t)); }
  }

  /** Claude tab with auto-fit on: size the terminal to Claude Code's input box (or the dialog waiting on you). */
  autoSnap() {
    const v = this.view;
    if (!autoFitOn() || !v || v.mode !== 'claude' || !v.snapRows) return;
    const px = v.composing ? Math.ceil(v.composerNeeds()) : Math.ceil(v.snapRows * v.cellH()) + 10;
    if (Math.abs(px - this.termH) > 2) this.setTermH(px, false);
  }

  /** Show a tab here (hiding the one shown before). `focus`: give it the keyboard. */
  show(view, focus = true) {
    if (this.view && this.view !== view) this.view.setActive(false);
    view.mount(this);
    this.view = view;
    view.setActive(true, focus);
    this.update();
  }

  clear() { this.view = null; this.update(); }

  setFocused(on) { this.el.classList.toggle('focused', on); }

  /** Launcher bar and status strip for the tab shown here. */
  update() {
    const v = this.view;
    // The start screen has these buttons itself; the bar is for a shell tab that still shows an old transcript.
    this.launcherEl.hidden = !v || v.mode !== 'shell' || !v.hasTranscript;
    this.el.classList.toggle('lunatic', !!v?.lunatic);
    const mode = viewMode();
    // A new tab's start screen (folder, launch buttons) is in the transcript: it stays until something runs.
    this.el.classList.toggle('term-only', mode === 'terminal' && !(v && v.mode === 'shell' && !v.hasTranscript));
    [this.viewBtn.textContent, this.viewBtn.title] = VIEWS[mode];
    // Split view: a header saying which session this half is (the auto label and its sentence).
    const labelled = v && (v.mode === 'claude' || v.hasTranscript || v.seeded) ? v.label : null;
    this.headLabel.textContent = v ? (labelled?.label || v.title || v.name) : 'No tab';
    if (v) this.headLabel.prepend(v.markEl());
    const sum = !v ? '' : labelled?.summary || (v.title && v.title !== (labelled?.label || v.title || v.name) ? v.title : v.tilde(v.cwd));
    this.headSum.textContent = sum; this.headSum.title = sum;
    if (!v) { this.statusEl.textContent = 'No tab'; this.whereEl.textContent = ''; return; }
    this.cwdEl.textContent = v.tilde(v.cwd); this.cwdEl.title = v.cwd;
    this.whereEl.textContent = v.tilde(v.cwd);
    this.dotEl.className = 'dot' + (v.busy ? ' busy' : '');
    const pending = v.pendingTool();
    this.statusEl.textContent = v.mode === 'shell' ? 'Shell'
      : pending ? `${pending.name.replace(/^mcp__/, '')}${pending.summary ? ': ' + pending.summary : ''}`
      : v.busy ? 'Working…' : 'Ready';
    this.launchBtn.textContent = `Launch ${v.agentName}`;
    // Lunatic mode reads Claude Code's prompts; Antigravity has its own auto mode (shift+tab).
    this.lunaticBtn.hidden = v.mode === 'claude' && v.agent !== 'claude';
    this.composeBtn.hidden = v.mode !== 'claude';
    this.composeBtn.classList.toggle('on', localStorage.getItem('composer') !== '0');
    this.lunaticBtn.classList.toggle('on', v.lunatic);
    this.lunaticBtn.textContent = v.lunatic ? '🌀 Lunatic ON' : '🌀 Lunatic';
    // A shell needs its full 12-row terminal visible to navigate; shorter panes clip the prompt off the top.
    if (v.mode === 'shell' && this.termH < 220) this.setTermH(Math.max(this.restoreH, 260), false);
    this.autoSnap();
  }

  dispose() { this.ro.disconnect(); document.removeEventListener('composer-pref', this.onPref); document.removeEventListener('pane-view', this.onView); this.el.remove(); }
}
