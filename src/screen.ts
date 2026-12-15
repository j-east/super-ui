// Server-side copy of a tab's terminal screen (headless xterm), used to detect
// Claude Code's numbered choice prompts without depending on the browser.
import headless from '@xterm/headless';
import serialize from '@xterm/addon-serialize';
import type { AgentKind } from './procwatch.js';

// A queued message line above the input box, and the hint that ends the list. Claude Code: "❯ text" lines,
// then "ctrl+x ctrl+s to send now". Antigravity: "▸ text (alt+m to send immediately)".
const QUEUED = /^\s*[❯▸]\s/;
const SEND_NOW_HINT = /ctrl\+x ctrl\+s to send now|\(alt\+m to send immediately\)/;
const AGY_HINT = /\s*\(alt\+m to send immediately\)\s*$/;

export interface Prompt { sig: string; label: string }

/** One selectable row of a dialog. `n`: its digit hotkey, if it has one. `checked`: multi-select state. */
export interface DialogOption { n: number | null; label: string; desc: string; checked: boolean | null; current: boolean }
/** A question Claude Code is showing instead of its input box (permission prompt, AskUserQuestion, trust…). */
export interface Dialog {
  steps: { name: string; done: boolean }[]; // multi-question dialogs: the tabs across the top
  text: string;                             // what is being asked (everything above the options)
  options: DialogOption[];
  multi: boolean;
  sig: string;                              // identifies this exact dialog state (stale clicks are ignored)
  note?: string;                            // a line from the app, shown with the question
  arrows?: boolean;                         // pick rows with the arrow keys, never a digit (Antigravity)
}

/** See Screen.bottom. */
export interface Bottom { rows: number; blank: number; foot: number; empty: boolean; hint?: string }

const OPTION_1 = /^\s*[❯›]\s*1\.\s+(\S.*)$/; // highlighted first option (Claude Code's ❯, Codex's ›)
// The key hints Codex prints under a question ("Press enter to confirm or esc to cancel", "enter continue · esc back").
const CODEX_HINT = /press enter|enter continue|enter to confirm|esc to cancel|esc back/i;
// A line of the conversation above a Codex question (its echo of your message, a reply, a running command).
const CODEX_CELL = /^\s*[›•▸]\s/;
const OPTION_2 = /^\s*2\.\s+\S/;
const OPTION_N = /^\s*(?:❯\s*)?\d+\.\s+\S/;
const MAX_LINES_BELOW = 4;
const RULE = /^\s*[╭╰─━]─{9,}/; // Claude Code's input-box borders / horizontal rules // hint/status lines Claude Code shows under a live prompt

export class Screen {
  private term: InstanceType<typeof headless.Terminal>;
  private ser = new serialize.SerializeAddon();

  constructor(cols: number, rows: number) {
    this.term = new headless.Terminal({ cols, rows, allowProposedApi: true, scrollback: 1000 });
    this.term.loadAddon(this.ser);
  }

  /** Exact current screen (plus some scrollback) as escape sequences, for a fresh client terminal. */
  snapshot(): { data: string; cols: number; rows: number } {
    return { data: this.ser.serialize({ scrollback: 1000 }), cols: this.term.cols, rows: this.term.rows };
  }

  write(data: string): void { this.term.write(data); }
  resize(cols: number, rows: number): void { this.term.resize(cols, rows); }
  dispose(): void { this.term.dispose(); }

  /**
   * Messages you sent while Antigravity was busy, which it lists above its input box until it takes them:
   *   ▸ how's it going? (alt+m to send immediately)
   * Its log has no line for a message until it is taken, so the screen is the only place they are.
   */
  agyQueue(): string[] {
    const b = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < this.term.rows; y++) lines.push((b.getLine(b.baseY + y)?.translateToString(true) ?? '').replace(/\s+$/, ''));
    let h = lines.length - 1;
    while (h >= 0 && !AGY_HINT.test(lines[h]!)) h--;
    if (h < 0) return [];
    // Only the list right above the input box: the same words further up are part of the conversation.
    if (!lines.slice(h + 1, h + 4).some((l) => RULE.test(l))) return [];
    let q = h;
    while (q > 0 && h - q < 10 && !/^\s*▸\s/.test(lines[q]!)) q--;
    if (!/^\s*▸\s/.test(lines[q]!)) return [];
    while (q > 0 && /^\s*▸\s/.test(lines[q - 1]!)) q--;
    const items: string[] = [];
    for (const l of lines.slice(q, h + 1)) {
      const m = l.match(/^\s*▸\s+(.*)$/);
      if (m) items.push(m[1]!); else if (items.length) items[items.length - 1] += ' ' + l.trim(); // a long one wraps
    }
    return items.map((t) => t.replace(AGY_HINT, '').trim()).filter(Boolean);
  }

  /**
   * What Claude is producing right now: the screen above Claude Code's input box
   * (its rule/border lines), last few dozen lines, trailing blanks trimmed.
   */
  liveLines(max = 24): string[] {
    const b = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < this.term.rows; y++) lines.push((b.getLine(b.baseY + y)?.translateToString(true) ?? '').replace(/\s+$/, ''));
    // Bottom cluster: status line(s), input box between two rule lines. Cut at the upper rule.
    let last = lines.length - 1;
    while (last >= 0 && !lines[last]!.trim()) last--; // content may sit at the top with blank rows below
    let cut = last + 1;
    let rules = 0;
    for (let i = last; i >= Math.max(0, last - 14); i--) {
      if (RULE.test(lines[i]!)) { cut = i; if (++rules === 2) break; }
    }
    if (!rules) cut = Math.max(0, last + 1 - 4);
    const out = lines.slice(0, cut);
    // Queued messages Claude Code lists above its input box ("❯ text" … "ctrl+x ctrl+s to send now"):
    // the app shows those itself, so cut them out of the preview.
    let hint = out.length - 1;
    while (hint >= 0 && !SEND_NOW_HINT.test(out[hint]!)) hint--;
    if (hint >= 0) {
      // Nearest "❯ " line above the hint (a long message wraps), then any earlier queued ones right above it.
      let q = hint;
      while (q > 0 && hint - q < 10 && !QUEUED.test(out[q]!)) q--;
      if (QUEUED.test(out[q]!)) while (q > 0 && QUEUED.test(out[q - 1]!)) q--;
      else q = hint;
      out.splice(q, hint - q + 1);
    }
    while (out.length && !out[out.length - 1]!.trim()) out.pop();
    return out.slice(-max);
  }

  /** Is the program inside asking for pastes to be bracketed (so a pasted newline is not taken as Enter)? */
  get bracketed(): boolean { return this.term.modes.bracketedPasteMode; }

  /**
   * What you have typed on a row: its text without the cells an agent draws itself. Those are an inverse
   * cell (a drawn cursor) and placeholder text, which Claude Code draws dim and Antigravity in a grey.
   */
  /** Does this row have a background colour from edge to edge (Codex's input box, drawn as a shaded block)? */
  private shaded(y: number): boolean {
    const line = this.term.buffer.active.getLine(this.term.buffer.active.baseY + y);
    if (!line) return false;
    return [1, this.term.cols >> 1, this.term.cols - 2].every((x) => { const c = line.getCell(x); return !!c && !c.isBgDefault() && !c.isInverse(); });
  }

  private typed(y: number): string {
    const line = this.term.buffer.active.getLine(this.term.buffer.active.baseY + y);
    if (!line) return '';
    let out = '';
    for (let x = 0; x < line.length; x++) {
      const c = line.getCell(x);
      if (!c || c.isDim() || c.isInverse()) continue;
      const fg = c.getFgColor();
      const grey = c.isFgRGB() ? Math.max(fg >> 16, (fg >> 8) & 255, fg & 255) - Math.min(fg >> 16, (fg >> 8) & 255, fg & 255) <= 24
        : c.isFgPalette() && (fg === 8 || fg >= 232);
      if (!grey) out += c.getChars() || ' ';
    }
    return out;
  }

  private boxAt: { cut: number; low: number } | null = null; // rows of the input box's edges, as bottom() last found them

  /**
   * What is typed in the agent's input box, read off the screen, so the app's text box can take it over.
   * A row that ran out of room is joined to the next with a space; a row that ended early is a line break.
   * Null: no input box on screen. The screen cannot tell everything (a collapsed paste shows as a label,
   * not its text), so the caller decides whether what comes back is safe to retype.
   */
  boxText(): string | null {
    if (!this.bottom() || !this.boxAt) return null;
    const { cut, low } = this.boxAt;
    const rows: string[] = [];
    for (let y = cut + 1; y < low; y++) rows.push(this.typed(y).replace(/[█▌▏\u2800-\u28ff]/g, '').replace(/\s+$/, ''));
    while (rows.length && !rows[rows.length - 1]!.trim()) rows.pop();
    let out = '';
    rows.forEach((row, i) => {
      const text = i ? row.trimStart() : row.replace(/^\s*[❯>›]\s?/, '');
      if (i) {
        const first = text.split(/\s/)[0] ?? '';
        const wrapped = rows[i - 1]!.length + 1 + first.length > this.term.cols - 4; // the next word would not have fitted
        out += wrapped && text ? ' ' : '\n';
      }
      out += text;
    });
    return out;
  }

  /**
   * The part of the screen the transcript view doesn't already show: the agent's input box and footer, or
   * a whole choice dialog (its question and options). The app sizes the terminal pane to it.
   * `rows`: how many rows that is. `blank`: empty rows under it (an agent that draws from the top leaves
   * some). `foot`: rows under the input box (status line, hints). `empty`: it is an input box with nothing
   * typed in it, so the app's own text box can stand in for it. `hint`: what the agent draws in its empty box
   * (a suggested next message, an example), which the app's text box would otherwise cover. Null: nothing
   * recognizable on screen.
   */
  bottom(): Bottom | null {
    this.boxAt = null;
    const b = this.term.buffer.active;
    const rows = this.term.rows;
    const lines: string[] = [];
    for (let y = 0; y < rows; y++) lines.push(b.getLine(b.baseY + y)?.translateToString(true) ?? '');
    let last = rows - 1;
    while (last >= 0 && !lines[last]!.trim()) last--;
    if (last < 0) return null;
    const blank = rows - 1 - last;
    // A choice dialog: from the rule above its question down. It can be tall (a long command to approve).
    let opt = last;
    while (opt >= Math.max(0, last - 12) && !OPTION_1.test(lines[opt]!)) opt--;
    if (opt >= Math.max(0, last - 12) && lines.slice(opt + 1, opt + 6).some((l) => OPTION_2.test(l))) {
      let cut = -1;
      for (let i = opt - 1; i >= Math.max(0, opt - 40); i--) if (RULE.test(lines[i]!)) { cut = i; break; }
      // Codex draws no rule: its question is the indented block above the options, down from the conversation.
      if (cut < 0 && lines[opt]!.trimStart().startsWith('›')) {
        let top = opt - 1;
        while (top >= 0 && opt - top <= 40 && !CODEX_CELL.test(lines[top]!) && (!lines[top]!.trim() || /^\s/.test(lines[top]!))) top--;
        cut = top + 1;
        while (cut < opt && !lines[cut]!.trim()) cut++;
      }
      if (cut < 0) cut = Math.max(0, opt - 6);
      return { rows: last - cut + 1, blank, foot: 0, empty: false };
    }
    let low = -1, cut = -1;
    // Codex, in a terminal that tells it its colours, draws no rules: its box is a shaded block, with one
    // empty shaded row above the text and one below, which stand where the rules would. Looked for first:
    // rules in what the agent printed above it (a table, a divider) must not be taken for the box.
    for (let i = last; i >= Math.max(0, last - 14) && low < 0; i--) if (this.shaded(i)) low = i;
    if (low >= 0) {
      cut = low;
      while (cut > 0 && low - cut < 40 && this.shaded(cut - 1)) cut--;
      if (low - cut < 2 || !lines[cut + 1]!.startsWith('›')) low = cut = -1; // shaded, but not an input box
    }
    // The input box: between the two rules nearest the bottom.
    if (cut < 0) {
      low = -1;
      for (let i = last; i >= Math.max(0, last - 14); i--) {
        if (!RULE.test(lines[i]!)) continue;
        if (low < 0) low = i; else { cut = i; break; }
      }
    }
    if (cut < 0) return null; // no recognizable box: leave the pane alone
    this.boxAt = { cut, low };
    let text = '';
    for (let y = cut + 1; y < low; y++) text += this.typed(y);
    const empty = low - cut === 2 && !text.replace(/^\s*[❯>›]/, '').replace(/[█▌▏│\u2800-\u28ff]/g, '').trim();
    // Down to the last row with anything on it, not the bottom of the screen: an agent that draws from the
    // top (Antigravity, or Claude Code in a fresh terminal) leaves empty rows under its footer.
    const hint = empty ? lines[cut + 1]!.replace(/^\s*[❯>›]/, '').replace(/[█▌▏│\u2800-\u28ff]/g, '').trim().slice(0, 300) : '';
    return { rows: last - cut + 1, blank, foot: last - low, empty, ...(hint ? { hint } : {}) };
  }

  /**
   * The dialog on screen, if any, as data: its question, options (with descriptions and checkboxes)
   * and which one the cursor is on. Layout, as Claude Code draws it:
   *   ─────────────── (rule)
   *   ←  ☐ Color  ☐ Toppings  ✔ Submit  →     (only with several questions)
   *   question text / command to approve
   *   ❯ 1. Option            or   ❯ 1. [ ] Option   or   ❯ Un-numbered option
   *        description
   *     Submit                                (multi-select)
   *   ─────────────── (rule)
   *     5. Chat about this
   *   Enter to select · … · Esc to cancel
   * `agent`: which agent is running. Antigravity's dialogs have the same shape with ">" for the cursor,
   * sometimes no rule above, and always a "↑/↓ Navigate" line below; that line is required, because ">"
   * also starts the echo of your own message, with the reply indented under it. Codex's have "›" for the
   * cursor, no rule above (the question is the indented block under the last line of the conversation),
   * and a key-hint line below ("Press enter to confirm or esc to cancel"), required for the same reason.
   */
  dialog(agent: AgentKind = 'claude'): Dialog | null {
    const agy = agent === 'agy', codex = agent === 'codex';
    const C = agy ? '>' : codex ? '›' : '❯';
    const b = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = 0; y < this.term.rows; y++) lines.push((b.getLine(b.baseY + y)?.translateToString(true) ?? '').replace(/\s+$/, ''));
    let last = lines.length - 1;
    while (last >= 0 && !lines[last]!.trim()) last--;
    // The cursor row: "❯ 1. Yes" or "❯ Yes, I trust this folder" (but not the input box's bare "❯").
    let cur = -1;
    for (let i = last; i >= Math.max(0, last - 45); i--) if (new RegExp(`^\\s*${C}\\s+\\S`).test(lines[i]!)) { cur = i; break; }
    if (cur < 0) return null;
    const indent = lines[cur]!.indexOf(C);
    const numbered = new RegExp(`^\\s*${C}\\s+\\d+\\.\\s`).test(lines[cur]!);
    const numberedRow = new RegExp(`^(${C} | {2})(\\d+)\\.\\s+(?:\\[(.)\\]\\s+)?(\\S.*)$`);
    const plainRow = new RegExp(`^(${C} | {2})()()(\\S.*)$`);
    const optAt = (i: number): RegExpMatchArray | null => {
      const l = lines[i] ?? '';
      if (l.search(/\S/) < indent) return null;
      if (agy && /↑\/↓ Navigate/.test(l)) return null; // the key hints under the options
      if (codex && CODEX_HINT.test(l)) return null;
      const body = l.slice(indent);
      return body.match(numbered ? numberedRow : plainRow);
    };
    // Top of the option block: walk up over options and their (deeper-indented) description lines.
    let first = cur;
    // Antigravity wraps a long option onto rows that start at the left edge; those belong to the option above.
    const wraps = agy && numbered;
    for (let i = cur - 1; i >= Math.max(0, cur - 40) && optAt(first)?.[2] !== '1'; i--) {
      const l = lines[i]!;
      if (optAt(i)) { first = i; continue; }
      if (l.trim() && l.search(/\S/) > indent + 2 && !RULE.test(l)) continue; // description
      if (wraps && l.trim() && !RULE.test(l)) continue; // the rest of a wrapped option (the walk stops at option 1)
      break;
    }
    // Header: from the rule above the block down to the first option. No rule or no text: not a dialog
    // (e.g. a numbered draft in the input box, which sits right under the box's border).
    let top = -1;
    if (codex) {
      // Up over the question's indented lines and blanks, to the conversation above it.
      top = first - 1;
      while (top >= 0 && first - top <= 40 && !CODEX_CELL.test(lines[top]!) && (!lines[top]!.trim() || /^\s/.test(lines[top]!))) top--;
    } else {
      for (let i = first - 1; i >= Math.max(0, first - 60); i--) if (RULE.test(lines[i]!)) { top = i; break; }
      if (top < 0 && agy) top = Math.max(-1, first - 16); // its trust question fills a cleared screen, with no rule
      else if (top < 0) return null;
    }
    const head = lines.slice(top + 1, first).map((l) => l.replace(codex ? /^ {1,2}/ : /^ /, ''));
    const steps: Dialog['steps'] = [];
    const tabs = head.findIndex((l) => /^\s*←.*→\s*$/.test(l));
    if (tabs >= 0) {
      for (const m of head[tabs]!.matchAll(/([☐☒✔])\s+(.+?)(?=\s{2,}|\s*→)/g)) if (m[1] !== '✔') steps.push({ name: m[2]!.trim(), done: m[1] === '☒' });
      head.splice(tabs, 1);
    }
    while (head.length && !head[0]!.trim()) head.shift();
    while (head.length && !head[head.length - 1]!.trim()) head.pop();
    if (!head.length) return null;
    // Options, top to bottom, in the order the arrow keys walk them.
    const options: DialogOption[] = [];
    let multi = false;
    let end = first;
    for (let i = first; i <= last; i++) {
      const l = lines[i]!;
      const m = optAt(i);
      if (m) {
        if (m[3] !== undefined && m[3] !== '') multi = true;
        options.push({ n: m[2] ? Number(m[2]) : null, label: m[4]!.trim(), desc: '', current: m[1] === `${C} `,
          checked: m[3] !== undefined && m[3] !== '' ? m[3] !== ' ' : null });
        end = i;
      } else if (RULE.test(l)) {
        if (!optAt(i + 1)) break; // the rule before "5. Chat about this" continues; any other ends the dialog
      } else if (!l.trim()) {
        if (!optAt(i + 1) && !(lines[i + 1] ?? '').trim()) break;
      } else if (/Esc to cancel|Enter to (select|confirm)|↑\/↓ Navigate/.test(l) || (codex && CODEX_HINT.test(l))) break;
      else if (multi && l.trim() === 'Submit') { options.push({ n: null, label: 'Submit', desc: '', current: false, checked: null }); end = i; }
      else if (options.length && l.search(/\S/) > indent + 2) { const o = options[options.length - 1]!; o.desc = o.desc ? `${o.desc} ${l.trim()}` : l.trim(); end = i; }
      else if (wraps && options.length) { options[options.length - 1]!.label += ` ${l.trim()}`; end = i; }
      else break;
    }
    if (options.length < 2 || !options.some((o) => o.current)) return null;
    // Claude Code's own input box below means this isn't a live dialog (a queued "❯ 1. …" message).
    if (lines.slice(end + 1, last + 1).some((l) => new RegExp(`^\\s*${C}(\\s|$)`).test(l))) return null;
    if (agy && !lines.slice(end + 1, last + 1).some((l) => /↑\/↓ Navigate/.test(l))) return null;
    if (codex && !lines.slice(end + 1, last + 1).some((l) => CODEX_HINT.test(l))) return null;
    const text = head.join('\n');
    const sig = JSON.stringify([text, steps, options.map((o) => [o.n, o.label, o.checked, o.current])]);
    return { steps, text, options, multi, sig, ...(agy || codex ? { arrows: true } : {}) };
  }

  /** Keys that pick row `index` of the dialog: its digit, or arrows from the cursor plus Enter. */
  static keysFor(d: Dialog, index: number): string | null {
    const o = d.options[index];
    if (!o) return null;
    if (!d.arrows && o.n !== null && o.n < 10) return String(o.n);
    const from = d.options.findIndex((x) => x.current);
    const delta = index - from;
    return (delta >= 0 ? '\x1b[B' : '\x1b[A').repeat(Math.abs(delta)) + '\r';
  }

  /** A choice prompt with option 1 highlighted near the bottom of the screen, if one is showing. */
  prompt(): Prompt | null {
    const b = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = Math.max(0, this.term.rows - 30); y < this.term.rows; y++) {
      lines.push(b.getLine(b.baseY + y)?.translateToString(true) ?? '');
    }
    let last = lines.length - 1;
    while (last >= 0 && !lines[last]!.trim()) last--;
    for (let i = last; i >= 0; i--) {
      const m = lines[i]!.match(OPTION_1);
      if (!m) continue;
      // Require a following "2." line so a typed "1. foo" in the input box doesn't count.
      if (!lines.slice(i + 1, i + 6).some((l) => OPTION_2.test(l))) return null;
      // Must be the live prompt at the bottom, not an old one scrolled up in the output.
      let j = i;
      while (j + 1 <= last && OPTION_N.test(lines[j + 1]!)) j++;
      const below = lines.slice(j + 1, last + 1).filter((l) => l.trim()).length;
      if (below > MAX_LINES_BELOW) return null;
      // Not a dialog but your own typing: a "1. …" draft sits right under the input box's top border,
      // and a queued "1. …" message has the whole input box (two borders) below it.
      const above = lines.slice(0, i).reverse().find((l) => l.trim());
      if (above && RULE.test(above)) return null;
      if (lines.slice(j + 1, last + 1).filter((l) => RULE.test(l)).length >= 2) return null;
      return { label: m[1]!.trim(), sig: lines.slice(Math.max(0, i - 6), i + 1).join('\n') };
    }
    return null;
  }
}
