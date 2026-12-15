// One tab = one login shell in a pty, plus agent detection (Claude Code, or Antigravity's `agy`),
// transcript following, attention alerts, and optional lunatic mode (auto-pick option 1 on prompts).
// Names here say "claude" from when it was the only agent: `claudeRunning` means an agent is running.
import path from 'node:path';
import { PtySession } from './session.js';
import { spawn } from 'node:child_process';
import { WIN, CLEAR_LINE, shellCommand } from './platform.js';
import { ProcWatch, type AgentKind } from './procwatch.js';
import { AGENTS } from './agents.js';
import { AgyLocator, agyParser, agyIdOf } from './agy.js';
import { CodexLocator, codexParser, codexIdOf } from './codex.js';
import { agyConnected, agyRefresh } from './agyplugin.js';
import { projectRoot } from './registrar.js';
import { Screen, type Bottom, type Dialog } from './screen.js';
import { isOwnFolder, isTrusted, rememberTrust } from './prefs.js';
import { cachedLabel, maybeLabel, type Label } from './labeler.js';
import { startedUnder, loginExpiredOf, accountOfLog } from './accounts.js';
import { TranscriptFollower, projectDirFor, resumedSessionId, sessionIdForPid, findTranscript, type Entry } from './transcript.js';

export type Emit = (msg: Record<string, unknown>) => void;

const OWN_FOLDER_NOTE = 'This folder was made by the app for its Steward. It holds only the Steward\'s own notes, not your project. ' +
  'Say yes this once and the app will answer this question for its own folders from now on.';
const BUSY_WINDOW = 1200;     // output within this many ms = "working"
const MIN_BUSY_FOR_ALERT = 1500;
const LUNATIC_QUIET = 800;     // screen must be still this long before auto-answering
const LUNATIC_USER_IDLE = 3000; // ...and you must not have typed for this long
const ECHO_MS = 350;           // output this soon after a keypress/resize is echo/redraw, not work
const LIVE_EVERY = 400;        // live preview refresh while working
const PENDING_LIFE = 10 * 60_000; // a message waits this long for its agent to come up before it is handed back to you
const PENDING_SETTLE = 1500;      // the screen must be still this long before a waiting message is typed
const PENDING_CONFIRM = 8000;     // a sent message should be in the conversation log within this long

/**
 * A message on its way into the agent's input box (see Tab.deliver): typed only when the agent is up and
 * asking nothing, and typed again if a question (trust this folder?) swallowed it on the way in.
 */
interface Pending {
  text: string | (() => string | null);
  send: boolean;      // press Enter after typing it
  paste: boolean;     // bracketed paste, so line breaks stay (else typed on one line)
  since: number;      // when it was handed in
  readyAt: number;    // when the agent was first seen ready for it (0: not yet)
  typedAt: number;    // when it was last typed (0: not typed, or to be typed again)
  key: string;        // how it is recognised in the conversation log
  heardBefore: number;
  tries: number;
  done?: (ok: boolean) => void;
}

/**
 * Text made safe to paste into an agent: line breaks as \n, and no control characters. Session text is
 * pasted too (a hand-off's summary), and an escape or Ctrl+C in it must not act as a key press.
 */
const pasteable = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim();
/**
 * Output that changes nothing on screen: a terminal-title update and nothing else. Codex sends one every
 * second while it waits on you ("Action Required" blinking in the title), which must not count as work.
 */
const titleOnly = (data: string) => !data.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').length;

export class Tab {
  private shell: PtySession;
  private watch: ProcWatch;
  private screen = new Screen(120, 30);
  private follower: TranscriptFollower | null = null;
  private agy: AgyLocator | null = null;   // set while this tab's agent is Antigravity
  private screenQueue: string[] = []; // an Antigravity tab's queued messages, read off its screen
  private codex: CodexLocator | null = null; // set while this tab's agent is Codex
  /** The agent this tab runs, or last ran: it says how to read the transcript and how to resume. */
  agent: AgentKind = 'claude';
  private shellCwd: string;
  private timer: NodeJS.Timeout;
  private lastInputAt = 0;
  private busy = false;
  private busyStart = 0;
  private pendingIdle = false;
  private lastSig = '';
  private disposed = false;
  private promptAt = -1;
  private promptCache: ReturnType<Screen['prompt']> | undefined;
  lunatic = false;
  /** Tabs with the same `group` are one row in the tab list: a session and the lanes it opened. Default: its own id. */
  group = '';
  /** The lane this tab runs, if a session opened it as one; `charter` is that lane's scope, told to Claude at launch. */
  lane = '';
  charter = '';
  /** The Claude Code configuration directory this tab's sessions run under (its account); '' for the main one. */
  configDir = '';
  /** The account an Antigravity or Codex session here runs under ('' is the main one): set when the app starts it, and corrected from where its log turns out to be. */
  agentDir = '';
  /** Started pure: no skills, plugins, MCP servers or instruction files, and nothing from the app either (no note, tools, charter or preamble). */
  pure = false;
  /** A lane a session opened and asked to hear back from: that session's tab id. Each time this lane's turn ends, it is told. */
  reportTo = '';
  /** How many times it has been told since you last typed to either of them yourself (see LANE_REPORTS in server.ts). */
  reports = 0;
  private pending: Pending | null = null; // a message waiting to go into the agent's input box
  private dialog: Dialog | null = null; // the question Claude Code is showing, if any
  private dialogAt = -1;
  private dialogChecked = 0;
  private trustAsked = '';   // folder whose "trust this folder?" question is showing, or was just answered
  private trustGoneAt = 0;
  private trustSig = '';
  private idleSince = Date.now();       // when Claude last stopped working (for the inbox)
  private label: Label | null = null; // a few words + a sentence about the session, for the tab

  private lastOutputAt = 0;    // last output that drew something (not a title-only update)
  private lastWorkAt = 0;      // last output that wasn't just echo of your typing
  private ignoreUntil = 0;
  private snapAt = 0; private lastSnapCheck = 0; snap: Bottom = { rows: 0, blank: 0, foot: 0, empty: false }; // the agent's input box on screen
  private liveBaseline: string[] = []; // screen lines already covered by the transcript
  private lastLive = '';
  private liveArmed = false;   // no live preview until you send something or the transcript grows
  private lastLiveAt = 0;
  private cols = 120;
  private rows = 30;

  constructor(readonly id: string, public windowId: string, cwd: string, private emit: Emit, env: Record<string, string> = {}) {
    this.shellCwd = cwd;
    const sh = shellCommand();
    this.shell = new PtySession(sh.file, sh.args, cwd, { ...sh.env, ...env });
    this.shell.onData((data) => {
      if (!titleOnly(data)) {
        this.lastOutputAt = Date.now();
        if (Date.now() > this.ignoreUntil) this.lastWorkAt = Date.now();
      }
      this.screen.write(data);
      this.watch?.feed(data);
      this.emit({ type: 'output', data });
    });
    this.watch = new ProcWatch(this.shell.pid, {
      shellCwd: (c) => { this.shellCwd = c; this.emit(this.modeMsg()); },
      claudeStart: (p) => {
        if (this.disposed) return;
        this.follower?.stop();
        this.agent = p.kind;
        this.agy = p.kind === 'agy' ? new AgyLocator(p.pid, p.cwd, p.args, p.startedAt - 3000) : null;
        this.codex?.release();
        this.codex = p.kind === 'codex' ? new CodexLocator(p.cwd, p.args, p.startedAt - 3000) : null;
        if (this.agy) agyRefresh(projectRoot(p.cwd)); // a project you connected: keep its plugin current
        const home = this.configDir;
        const dir = projectDirFor(p.cwd, home);
        const events = {
          reset: (file: string, entries: Entry[]) => {
            if (p.kind !== 'claude') { const d = accountOfLog(p.kind, file); if (d !== this.agentDir) { this.agentDir = d; this.emit(this.modeMsg()); } }
            this.emit({ type: 'transcript-reset', file: path.basename(file), entries });
            setTimeout(() => this.relabel(), 1500); // after the session id settles
          },
          append: (entries: Entry[]) => {
            this.emit({ type: 'transcript-append', entries });
            // What's on screen now is (about to be) in the transcript; only show what comes after it.
            this.liveBaseline = this.screen.liveLines();
            this.lastLive = '';
            this.liveArmed = true;
          },
          queue: (items: string[]) => this.emit({ type: 'queue', items }),
          limit: (hit: { at: number; text: string }) => this.emit({ type: 'limit', ...hit }), // a usage limit on this tab's account
          login: (hit: { at: number; text: string }) => this.emit({ type: 'login-expired', ...hit }), // its account needs /login
          // Only said when it is news: the account was marked as needing a login, and this reply is later than that.
          replied: (at: number) => { const out = loginExpiredOf(this.configDir); if (out && at > out.at) this.emit({ type: 'login-back' }); },
        };
        this.follower = this.agy ? new TranscriptFollower('', p.startedAt - 3000, events, null, this.agy.locate, agyParser)
          : this.codex ? new TranscriptFollower('', p.startedAt - 3000, events, null, this.codex.locate, codexParser)
          : new TranscriptFollower(dir, p.startedAt - 3000, events, resumedSessionId(dir, p.args), () => {
            let id = sessionIdForPid(p.pid, this.configDir);
            if (!id) {
              // Started under another account by hand (an alias that sets CLAUDE_CONFIG_DIR): the account whose
              // record names this very process is the one it runs under, and the tab follows it.
              const real = startedUnder(p.pid, p.startedAt);
              if (real !== null && real !== this.configDir) { this.configDir = real; id = sessionIdForPid(p.pid, real); this.emit(this.modeMsg()); }
            }
            const at = this.configDir === home ? dir : projectDirFor(p.cwd, this.configDir);
            return id ? { file: findTranscript(id, at, this.configDir) } : null;
          });
        this.emit({ type: 'transcript-reset', file: null, entries: [] });
        this.setLabel(null);
        this.liveArmed = false; // Claude Code's startup banner isn't work in progress
        this.dialogAt = -1; // re-read the screen: a dialog may already be showing
        this.liveBaseline = this.screen.liveLines(); // shell output before claude isn't "live"
        this.lastLive = '';
        this.follower.start();
        this.emit(this.modeMsg());
      },
      claudeStop: () => { this.follower?.stop(); this.dialogAt = -1; this.emit(this.modeMsg()); },
    }, () => this.shell.lastOutputAt, () => this.configDir);
    this.watch.start();
    this.timer = setInterval(() => this.tick(), 300);
  }

  get exitCode(): number | null { return this.shell.exitCode; }
  onExit(f: (code: number) => void): void { this.shell.onExit(f); }

  snapshot(): Record<string, unknown> {
    const snap = this.follower?.snapshot();
    return { type: 'tab-open', screen: this.screen.snapshot(), file: snap?.file ? path.basename(snap.file) : null,
      entries: snap?.entries ?? [], queue: this.agent === 'agy' ? this.screenQueue : snap?.queue ?? [], lunatic: this.lunatic, busy: this.busy, snap: this.snap, label: this.label, dialog: this.dialog, pending: this.pendingText,
      group: this.group || this.id, lane: this.lane, role: this.role, by: this.by, ...this.modeFields() };
  }

  input(data: string): void {
    this.lastInputAt = Date.now();
    if (data.includes('\r')) this.liveArmed = true; // you sent something: what follows is worth previewing
    this.ignoreUntil = this.lastInputAt + ECHO_MS;
    this.shell.write(data);
  }
  resize(cols: number, rows: number): void {
    cols = Math.min(cols, 1000); rows = Math.min(rows, 500);
    if (cols > 0 && rows > 0 && !this.disposed) { this.ignoreUntil = Date.now() + ECHO_MS; this.cols = cols; this.rows = rows; this.shell.resize(cols, rows); this.screen.resize(cols, rows); }
  }
  /** Nudge the pty size so the program inside (Claude Code) repaints the whole screen. */
  redraw(): void {
    if (this.rows < 3) return;
    this.ignoreUntil = Date.now() + ECHO_MS + 60;
    this.shell.resize(this.cols, this.rows - 1);
    setTimeout(() => { if (!this.disposed) this.shell.resize(this.cols, this.rows); }, 60);
  }
  setLunatic(on: boolean): void { this.lunatic = on; this.lastSig = ''; this.emit({ type: 'lunatic', on }); }
  /** Deliver queued messages now instead of at Claude's next break (Claude Code's own ctrl+x ctrl+s). */
  sendQueuedNow(): void {
    if (this.watch.current()?.kind === 'claude' && this.follower?.snapshot().queue.length) this.input('\x18\x13');
    else if (this.watch.current()?.kind === 'agy' && this.screenQueue.length) this.input('\x1bm'); // its own alt+m
  }

  /** Type a command at the shell prompt (clearing anything half-typed first). Only when claude isn't running. */
  /**
   * Type a command at the shell prompt (clearing anything half-typed first). Only when the shell
   * itself is in the foreground: never into claude, vim, ssh, a REPL or a dev server.
   */
  /**
   * Type a command at the shell prompt, but only when the shell itself is idle at its prompt (never into
   * ssh, vim, a dev server, or a running claude). `waitMs`: a fresh tab's login shell takes a while to
   * start (conda, nvm, compinit…), so keep checking until it's ready and has stopped printing.
   */
  async typeCommand(cmd: string, waitMs = 0): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      if (this.disposed) return false;
      const ready = !this.watch.current() && Date.now() - this.shell.lastOutputAt >= (waitMs ? 400 : 0)
        && this.shell.lastOutputAt > 0 && (await this.watch.shellIdle());
      if (this.disposed) return false;
      if (ready) {
        this.shell.write(CLEAR_LINE);
        // PowerShell clears the line with Esc; typed straight after, the first letter would read as Alt+letter.
        if (WIN) await new Promise((r) => setTimeout(r, 120));
        this.shell.write(`${cmd}\r`);
        return true;
      }
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    this.emit({ type: 'toast', text: 'Something is running in this tab’s terminal, so nothing was typed.' });
    return false;
  }
  debug(): Promise<Record<string, unknown>> { return this.watch.debug(); }
  get cwd(): string { return this.shellCwd; }
  get claudeRunning(): boolean { return !!this.watch.current(); }
  /** The process id of the agent running in this tab, if one is. */
  get agentPid(): number | null { return this.watch.current()?.pid ?? null; }
  /** Claude is mid-task (printing), as opposed to waiting at its prompt. */
  get working(): boolean { return this.busy; }
  get labelText(): string | null { return this.label?.label ?? null; }
  get savedLabel(): Label | null { return this.label; }
  /** A reopened tab: show the label it was saved with right away; the session takes a few seconds to come back. */
  seedLabel(l: Label): void {
    if (this.label || typeof l?.label !== 'string') return;
    this.label = { label: l.label.slice(0, 80), summary: String(l.summary ?? '').slice(0, 400) };
    this.emit({ type: 'label', label: this.label, seeded: true });
  }
  /** Session id of the transcript this tab is showing (its file name), if any. */
  get sessionId(): string | null {
    // Claude Code's own record for the running process is authoritative, once it has a transcript
    // (a session with no messages yet can't be resumed).
    const c = this.watch.current();
    const f = this.follower?.snapshot().file;
    if (this.agent === 'agy') return (c ? this.agy?.current() : null) ?? (f ? agyIdOf(f) : null);
    if (this.agent === 'codex') return (c ? this.codex?.current() : null) ?? (f ? codexIdOf(f) : null);
    const live = c ? sessionIdForPid(c.pid, this.configDir) : null;
    if (live && findTranscript(live, undefined, this.configDir)) return live;
    return f ? path.basename(f, '.jsonl') : null;
  }
  /** Same summary line the UI shows: AI title, else one you set, else your first message. */
  get title(): string {
    const es = this.follower?.snapshot().entries ?? [];
    const t = (src: 'ai' | 'custom') => es.filter((e) => e.kind === 'title' && e.source === src).at(-1);
    const first = es.find((e) => e.kind === 'user');
    const pick = t('ai') ?? t('custom');
    if (pick && pick.kind === 'title') return pick.text;
    if (first && first.kind === 'user') return first.text.split('\n')[0]!.slice(0, 80);
    return path.basename(this.cwd) || '/';
  }

  private setDialog(d: Dialog | null): void {
    if ((d?.sig ?? null) === (this.dialog?.sig ?? null)) return;
    // The first time Claude Code asks about one of the app's own folders: say what it is and that this is the only time.
    if (d && this.watch.current()?.kind === 'claude' && d.options.some((o) => /^Yes, I trust/i.test(o.label))) {
      const cwd = this.watch.current()!.cwd;
      if (isOwnFolder(cwd) && !isTrusted(cwd)) d.note = OWN_FOLDER_NOTE;
    }
    this.dialog = d;
    this.emit({ type: 'dialog', dialog: d });
    this.trust(d);
  }

  /**
   * "Trust this folder?": a folder you said yes to in this app before is answered yes for you. Otherwise
   * the question is watched: if it goes away and Claude is still running a moment later, you said yes
   * (no exits Claude), and tick() remembers the folder.
   */
  private trust(d: Dialog | null): void {
    // Claude Code only: Antigravity keeps its own list of trusted folders in its global settings, and
    // answering for you would add to that list. This app does not cause edits to global settings.
    const claude = this.watch.current()?.kind === 'claude';
    const yes = d && claude ? d.options.findIndex((o) => /^Yes, I trust/i.test(o.label)) : -1;
    const cwd = this.watch.current()?.cwd ?? '';
    if (d && yes >= 0 && cwd) {
      this.trustGoneAt = 0;
      if (!isTrusted(cwd)) { this.trustAsked = cwd; return; }
      this.trustAsked = '';
      if (d.sig === this.trustSig) return; // answered already; wait for it to go
      this.trustSig = d.sig;
      const keys = Screen.keysFor(d, yes);
      if (keys) { this.input(keys); this.emit({ type: 'trust-auto', cwd, own: isOwnFolder(cwd) }); }
    } else if (this.trustAsked && !this.trustGoneAt) this.trustGoneAt = Date.now();
  }

  /** Pick a row of the dialog on screen. `sig` must match what is showing now, so a stale click does nothing. */
  pickDialog(index: number, sig: string): void {
    const d = this.watch.current() ? this.readDialog() : null;
    if (!d || d.sig !== sig) { this.setDialog(d); return; }
    const keys = Screen.keysFor(d, index);
    if (keys) this.input(keys);
  }
  private readDialog(): Dialog | null { return this.screen.dialog(this.watch.current()?.kind ?? 'claude'); }
  /** Esc: dismiss the dialog. */
  cancelDialog(sig: string): void { if (this.dialog?.sig === sig) this.input('\x1b'); }

  /** This tab as the inbox lists it; null for a plain shell. */
  inboxItem(): Record<string, unknown> | null {
    if (!this.watch.current()) return null;
    return { tab: this.id, window: this.windowId, title: this.title, label: this.label, cwd: this.watch.current()!.cwd,
      state: this.dialog ? 'waiting' : this.busy ? 'working' : 'idle', since: this.idleSince, dialog: this.dialog };
  }

  /** What the registrar reads: this session's id, label, folder and transcript. Null for a plain shell. */
  registrarInput(): { session: string; tab: string; label: string; cwd: string; entries: Entry[] } | null {
    const c = this.watch.current();
    const sid = this.sessionId;
    if (!c || !sid || !this.follower) return null;
    return { session: sid, tab: this.id, label: this.label?.label ?? this.title, cwd: c.cwd, entries: this.follower.snapshot().entries };
  }
  get hasDialog(): boolean { return !!this.dialog; }
  /** Ask the running Claude to quit (it saves and exits as it does on a closed terminal). False if none is running. */
  endClaude(): boolean {
    const c = this.watch.current();
    if (!c) return false;
    try { process.kill(c.pid, 'SIGTERM'); return true; } catch { return false; }
  }
  /** 'steward' for the window's Steward session (see steward.ts); '' for an ordinary tab. */
  role = '';
  /** 'steward' when the Steward opened this tab (shown as a mark on it); '' when you did. */
  by = '';
  /** What Clean up reads to judge whether this tab can be closed. Null for a plain shell. */
  cleanupInput(): { tab: string; label: string; cwd: string; state: 'working' | 'waiting' | 'idle'; idleMin: number; entries: Entry[] } | null {
    const c = this.watch.current();
    if (!c || !this.sessionId || !this.follower) return null;
    return { tab: this.id, label: this.label?.label ?? this.title, cwd: c.cwd, state: this.dialog ? 'waiting' : this.busy ? 'working' : 'idle',
      idleMin: Math.round((Date.now() - this.idleSince) / 60_000), entries: this.follower.snapshot().entries };
  }
  /** How many of your messages containing `text` are in this session's conversation log (in the log means it was sent). */
  heard(text: string): number {
    return this.follower?.snapshot().entries.filter((e) => e.kind === 'user' && e.text.includes(text)).length ?? 0;
  }
  /**
   * Send a message written in the app's text box: pasted into the agent's input box, then Enter. Bracketed,
   * so its line breaks stay line breaks; an agent that has not asked for bracketed pastes gets them as spaces.
   */
  compose(text: string): void {
    if (!this.watch.current()) return;
    const body = pasteable(text);
    if (!body) return;
    this.input(this.screen.bracketed ? `\x1b[200~${body.replace(/\n/g, '\r')}\x1b[201~` : body.replace(/\n+/g, ' '));
    // Enter after the agent has taken the paste in (a long one takes it a moment).
    setTimeout(() => { if (!this.disposed && this.watch.current()) this.input('\r'); }, 250 + Math.min(500, body.length / 10));
  }
  /**
   * Move what is typed in the agent's own input box into the app's text box: read it off the screen, then
   * rub it out there (to the end of the line, then backspaces). `text`: what was taken. `why`: it was left
   * alone, and the reason in words for the person who asked.
   */
  takeBox(): { text: string } | { why: string } {
    const name = AGENTS[this.agent].name;
    if (!this.watch.current()) return { why: 'No agent is running in this tab.' };
    if (this.dialog) return { why: `${name} is asking a question. Answer it first; the text box comes back after.` };
    const text = this.screen.boxText();
    const later = `The text box comes back when ${name}'s own box is empty.`;
    if (text === null) return { why: `${name} is showing something other than its input box. ${later}` };
    if (!text.trim()) return { why: `${name}'s box does not read as empty, but there is no text in it to move. ${later}` };
    if (/^\s*[\/!]/.test(text)) return { why: `${name}'s box holds a command, which only its own box can run. ${later}` };
    if (/\[(pasted|image)\b/i.test(text)) return { why: `${name}'s box holds a paste or a picture, which cannot be read back off the screen. Send it or clear it there. ${later}` };
    if (text.length > 4000) return { why: `There is too much in ${name}'s box to move safely. ${later}` };
    this.input('\x05' + '\x7f'.repeat(text.length + 4));
    return { text };
  }
  /** Like draft, but line breaks stay line breaks where the agent takes pastes. Not sent. */
  paste(text: string): void {
    if (!this.watch.current()) return;
    const body = pasteable(text);
    if (!body) return;
    this.input(this.screen.bracketed ? `\x1b[200~${body.replace(/\n/g, '\r')}\x1b[201~` : body.replace(/\n+/g, ' '));
  }
  /** Put text in Claude's input box without sending it (you read it and press Enter). */
  draft(text: string): void { if (this.watch.current()) this.input(text.replace(/[\r\n]+/g, ' ')); }

  /**
   * Put `text` into the agent's input box once the agent is up and asking nothing, and press Enter if
   * `send`. This is how a lane gets its first message, a hand-off its brief, a restart its `then`: the
   * message is held here, not typed blind. Startup time and any question on screen (trust this folder?)
   * do not count against it; a message that a question swallowed is typed again once the question is gone;
   * one that cannot be delivered within ten minutes is handed back (`pending-lost`) so it is not lost.
   * `text` as a function is made only when the agent is there to receive it; null from it means nothing to type.
   * A new message replaces one still waiting.
   */
  deliver(text: string | (() => string | null), o: { send?: boolean; paste?: boolean; done?: (ok: boolean) => void } = {}): void {
    this.pending?.done?.(false);
    this.pending = { text, send: !!o.send, paste: !!o.paste, since: Date.now(), readyAt: 0, typedAt: 0, key: '', heardBefore: 0, tries: 0, done: o.done };
    this.emit({ type: 'pending', text: typeof text === 'string' ? text.slice(0, 200) : '', send: !!o.send });
  }
  /** What is waiting to go into this tab's input box, if anything (for the page, and for a tab being reopened). */
  get pendingText(): string | null { const p = this.pending; return p ? (typeof p.text === 'string' ? p.text : '') : null; }
  private finishPending(ok: boolean): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this.emit({ type: 'pending', text: null });
    if (!ok) this.emit({ type: 'pending-lost', text: typeof p.text === 'string' ? p.text : '' });
    p.done?.(ok);
  }
  private deliverTick(now: number, claude: boolean, quietFor: number): void {
    const p = this.pending;
    if (!p) return;
    // A question on screen is waiting on you, for as long as you take: that time is not counted.
    if (!this.dialog && now - p.since > PENDING_LIFE + (p.typedAt ? PENDING_CONFIRM : 0)) { this.finishPending(false); return; }
    if (!claude || this.dialog) {
      // Not up, or asking something. Anything typed but not yet heard is taken as lost: it goes in again after.
      if (p.typedAt && (!p.send || this.heard(p.key) <= p.heardBefore)) p.typedAt = 0;
      p.readyAt = 0;
      return;
    }
    if (p.typedAt) {
      if (!p.send) { if (now - p.typedAt >= PENDING_SETTLE) this.finishPending(true); return; } // a draft: it sits in the box for you
      if (this.heard(p.key) > p.heardBefore) { this.finishPending(true); return; } // in the conversation log
      // Being worked on (an agent whose log does not carry your message). Not right after typing: output then may be a question coming up.
      if (this.busy && now - p.typedAt >= 2000) { this.finishPending(true); return; }
      if (now - p.typedAt < PENDING_CONFIRM) return;
      // Not heard, agent idle: an empty box means it was swallowed (a question came and went). Type it again, up to three times.
      if (this.snap.empty && p.tries < 3) { p.typedAt = 0; return; }
      if (now - p.typedAt > 60_000) this.finishPending(!this.snap.empty); // it is in the box for you to send, or gone
      return;
    }
    if (quietFor < PENDING_SETTLE) return; // still drawing (startup banner, a redraw)
    p.readyAt ||= now;
    // The box holds something (your own typing, an earlier draft): wait for it to clear, a while.
    if (this.snap.rows && !this.snap.empty && now - p.readyAt < 30_000) return;
    const text = typeof p.text === 'string' ? p.text : p.text();
    if (!text) { this.finishPending(true); return; }
    p.key = pasteable(text).split('\n')[0]!.trim().slice(0, 80);
    p.heardBefore = this.heard(p.key);
    p.typedAt = now; p.tries++;
    if (p.paste) this.paste(text); else this.draft(text);
    if (p.send) setTimeout(() => { if (!this.disposed && this.pending === p && this.watch.current() && !this.dialog) this.input('\r'); }, 600 + Math.min(500, text.length / 10));
  }

  private setLabel(l: Label | null): void {
    if (JSON.stringify(l) === JSON.stringify(this.label)) return;
    this.label = l;
    this.emit({ type: 'label', label: l });
  }

  /** Show the cached label for this session, and ask for a fresh one if the session has moved on. */
  private relabel(): void {
    if (this.disposed || !this.follower) return;
    const sid = this.sessionId;
    const c = cachedLabel(sid);
    if (c) this.setLabel(c);
    maybeLabel(sid, this.watch.current()?.cwd ?? this.cwd, this.follower.snapshot().entries, (l) => { if (!this.disposed && this.sessionId === sid) this.setLabel(l); });
  }

  /**
   * `quitting`: the whole app is going down. On Windows, closing a pseudo-console can wait on the programs
   * inside it and hold up everything else (the app then never quits), so there the shell and what it runs
   * are ended by the system's own taskkill, which does not wait, and the console goes with the process.
   */
  dispose(quitting = false): void {
    this.disposed = true;
    this.pending?.done?.(false); this.pending = null;
    clearInterval(this.timer);
    this.watch.stop();
    this.follower?.stop();
    if (quitting && WIN) {
      try { spawn('taskkill', ['/pid', String(this.shell.pid), '/T', '/F'], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* it dies with us */ }
      return;
    }
    try { this.shell.kill(); } catch { /* already gone */ }
    this.screen.dispose();
  }

  /**
   * What Claude is doing right now: the screen above its input box, starting after your latest message
   * (Claude Code echoes it as "❯ …"), so the last answer, "Worked for…" and the recap above it don't
   * repeat what the transcript shows. Then minus whatever was on screen when the transcript last grew.
   */
  private liveText(): string {
    let cur = this.screen.liveLines(200);
    let p = -1;
    const echo = this.agent === 'agy' ? /^\s*>\s\S/ : this.agent === 'codex' ? /^\s*[›▌]\s\S/ : /^\s*❯\s\S/; // how the agent shows your message back
    for (let i = cur.length - 1; i >= 0; i--) if (echo.test(cur[i]!)) { p = i; break; }
    if (p >= 0) {
      let j = p + 1;
      while (j < cur.length && /^\s{2,}\S/.test(cur[j]!)) j++; // the message's wrapped lines
      cur = cur.slice(j);
      while (cur.length && !cur[0]!.trim()) cur.shift();
    }
    const base = this.liveBaseline;
    let k = Math.min(base.length, cur.length);
    // Content scrolls up: find the longest tail of the baseline that is the head of the current screen.
    for (; k > 0; k--) if (base.slice(-k).join('\n') === cur.slice(0, k).join('\n')) break;
    if (k === 0 && base.length && cur.join('\n') === base.join('\n')) return '';
    const out = cur.slice(k).slice(-24);
    return out.join('\n').trim() ? out.join('\n') : '';
  }

  private setLive(text: string): void {
    if (text === this.lastLive) return;
    this.lastLive = text;
    this.emit({ type: 'live', text });
  }

  private modeFields() {
    const c = this.watch.current();
    // `mode: 'claude'` is "an agent is running"; `agent` says which.
    // `linked`: an Antigravity tab whose project has the Registrar plugin (see agyplugin.ts).
    const linked = this.agent === 'agy' && agyConnected(projectRoot(c?.cwd ?? this.shellCwd));
    return c ? { mode: 'claude', agent: c.kind, linked, cwd: c.cwd, configDir: this.configDir, agentDir: this.agentDir } : { mode: 'shell', agent: this.agent, linked, cwd: this.shellCwd, configDir: this.configDir, agentDir: this.agentDir };
  }
  /** Tell the page again what this tab runs (after its project was connected or disconnected). */
  refreshMode(): void { this.emit(this.modeMsg()); }
  private modeMsg() { return { type: 'mode', ...this.modeFields() }; }

  private tick(): void {
    const now = Date.now();
    const claude = !!this.watch.current();
    const quietFor = now - this.lastOutputAt;                // any output that drew (for prompt stability)
    const busy = claude && now - this.lastWorkAt < BUSY_WINDOW; // output that wasn't your typing
    if (busy !== this.busy) { this.busy = busy; if (!busy) this.idleSince = now; this.emit({ type: 'activity', busy }); }
    // The dialog on screen, re-read once the screen has settled after new output.
    if (this.lastOutputAt !== this.dialogAt && quietFor >= 250) {
      this.dialogAt = this.lastOutputAt;
      this.setDialog(claude ? this.readDialog() : null);
    } else if (this.dialog && quietFor < 250 && now - this.dialogChecked >= 400) {
      // Answered, and Claude went straight back to work: its spinner keeps the screen from ever
      // settling, so look anyway. Only to take a gone dialog away; a new one waits for a settled screen.
      this.dialogChecked = now;
      if (!claude || !this.readDialog()) this.setDialog(null);
    }
    if (this.trustAsked && (!claude || (this.trustGoneAt && now - this.trustGoneAt >= 3000))) {
      if (claude && this.watch.current()!.cwd === this.trustAsked) rememberTrust(this.trustAsked);
      this.trustAsked = ''; this.trustGoneAt = 0;
    }
    this.deliverTick(now, claude, quietFor);
    if (!claude) { if (this.screenQueue.length) { this.screenQueue = []; this.emit({ type: 'queue', items: [] }); } this.snap = { rows: 0, blank: 0, foot: 0, empty: false }; this.busyStart = 0; this.pendingIdle = false; this.setLive(''); return; }

    if (busy && !this.busyStart) this.busyStart = now;
    if (!busy && this.busyStart) {
      if (this.lastWorkAt - this.busyStart >= MIN_BUSY_FOR_ALERT) this.pendingIdle = true;
      setTimeout(() => this.relabel(), 3000); // a turn ended: the transcript has its last messages by then
      this.busyStart = 0;
    }
    if (this.lastOutputAt !== this.snapAt && now - this.lastSnapCheck >= LIVE_EVERY) {
      this.snapAt = this.lastOutputAt; this.lastSnapCheck = now;
      // Nothing recognizable (a menu, a redraw in between): the pane keeps its size, but the text box steps aside.
      // Antigravity's queued messages are only on its screen (see Screen.agyQueue).
      if (this.agent === 'agy') {
        const q = this.screen.agyQueue();
        if (q.join('\n') !== this.screenQueue.join('\n')) { this.screenQueue = q; this.emit({ type: 'queue', items: q }); }
      }
      const b = this.screen.bottom() ?? { ...this.snap, empty: false };
      if (b.rows && JSON.stringify(b) !== JSON.stringify(this.snap)) { this.snap = b; this.emit({ type: 'snap', ...b }); }
    }
    if (busy && this.liveArmed && now - this.lastLiveAt >= LIVE_EVERY) { this.lastLiveAt = now; this.setLive(this.liveText()); }
    else if (!busy || !this.liveArmed) this.setLive('');

    // Re-scan the screen for a prompt only when something new was printed.
    if (this.lastOutputAt !== this.promptAt) { this.promptAt = this.lastOutputAt; this.promptCache = undefined; }
    if (quietFor >= LUNATIC_QUIET && this.promptCache === undefined) this.promptCache = this.screen.prompt();
    const prompt = quietFor >= LUNATIC_QUIET ? this.promptCache ?? null : null;
    if (!prompt && quietFor >= LUNATIC_QUIET) this.lastSig = ''; // prompt gone: a new one may be answered
    // Answer each prompt once; the same prompt only again after it has disappeared.
    if (prompt && this.lunatic && now - this.lastInputAt >= LUNATIC_USER_IDLE && prompt.sig !== this.lastSig) {
      this.lastSig = prompt.sig;
      this.pendingIdle = false;
      this.shell.write('\r'); // Enter = the highlighted option 1
      this.emit({ type: 'auto-answer', label: prompt.label });
      return;
    }

    if (this.pendingIdle && quietFor >= BUSY_WINDOW) {
      this.pendingIdle = false;
      // A question on screen (a numbered prompt, or any dialog: Antigravity's are read only as dialogs) is "needs you".
      const asking = prompt?.label ?? this.dialog?.options.find((o) => o.current)?.label ?? null;
      this.emit({ type: 'attention', reason: prompt || this.dialog ? 'input' : 'finished', label: asking });
    }
  }
}
