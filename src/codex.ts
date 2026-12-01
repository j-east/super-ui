// OpenAI's Codex CLI (`codex`): which session log a running codex writes, and how its lines read.
// EXPERIMENTAL: written from Codex's published log format, not against a running Codex.
//
// What Codex keeps on disk, under $CODEX_HOME (default ~/.codex):
//   sessions/YYYY/MM/DD/rollout-<time>-<session id>.jsonl   one JSON line per item
// A line is { timestamp, type, payload }. `session_meta` opens the file (id, cwd). `response_item` lines
// are the conversation: message, reasoning, function_call, function_call_output and their variants.
// `event_msg` lines repeat the same things for Codex's own screen and are skipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Entry } from './transcript.js';

const HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const SESSIONS = path.join(HOME, 'sessions');
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RESULT_LIMIT = 6000;

/** The session a log file belongs to (the id its name ends in). */
export function codexIdOf(file: string): string | null {
  return path.basename(file).match(new RegExp(`(${ID})\\.jsonl$`))?.[1] ?? null;
}

/** Logs under sessions/, newest first (folder and file names sort by date). `days`: only the newest that many day folders. */
function logs(days = Infinity): string[] {
  const ls = (dir: string, ok: RegExp) => { try { return fs.readdirSync(dir).filter((n) => ok.test(n)).sort().reverse().map((n) => path.join(dir, n)); } catch { return []; } };
  const out: string[] = [];
  for (const y of ls(SESSIONS, /^\d+$/)) for (const m of ls(y, /^\d+$/)) for (const d of ls(m, /^\d+$/)) {
    if (days-- <= 0) return out;
    out.push(...ls(d, /^rollout-.*\.jsonl$/));
  }
  return out;
}

/** The log of one session, wherever its day folder is. */
export function codexTranscript(id: string): string | null {
  return logs().find((f) => f.endsWith(`${id}.jsonl`)) ?? null;
}

/** The folder a log's session was started in (its first line says). */
function cwdOf(file: string): string | null {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(16384);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const first = buf.toString('utf8', 0, n).split('\n')[0]!;
    const cwd = first.match(/"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/)?.[1];
    return cwd ? JSON.parse(cwd) : null;
  } catch { return null; }
}

const mtime = (f: string) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const claimed = new Set<string>(); // logs another tab's Codex is already following

/**
 * Follows one running codex to its log. Codex does not say which file a process writes, so: the session
 * its command line resumes (`codex resume <id>`), else the newest log for this folder written since this
 * codex started that no other tab has taken.
 */
export class CodexLocator {
  private file: string | null = null;
  private checkedAt = 0;

  constructor(private cwd: string, args: string, private since: number) {
    const id = args.match(new RegExp(`(?:^|\\s)(${ID})(?:\\s|$)`))?.[1];
    if (id) this.take(codexTranscript(id));
  }

  private take(f: string | null): void { if (f) { this.file = f; claimed.add(f); } }

  current(): string | null { return this.file ? codexIdOf(this.file) : null; }

  locate = (): { file: string | null } => {
    if (!this.file && Date.now() - this.checkedAt > 1500) {
      this.checkedAt = Date.now();
      this.take(logs(2).find((f) => !claimed.has(f) && mtime(f) >= this.since && cwdOf(f) === this.cwd) ?? null);
    }
    return { file: this.file };
  };

  /** This codex has quit: its log is free for a later resume in another tab. */
  release(): void { if (this.file) claimed.delete(this.file); }
}

const textOf = (content: unknown): string => (Array.isArray(content) ? content : [])
  .map((c: any) => (typeof c?.text === 'string' ? c.text : '')).filter(Boolean).join('\n');

function toolSummary(args: any): string {
  if (typeof args === 'string') return args.split('\n')[0]!.slice(0, 160);
  if (!args || typeof args !== 'object') return '';
  const cmd = args.command ?? args.cmd;
  if (Array.isArray(cmd)) return (cmd[0] === 'bash' && cmd[1] === '-lc' ? String(cmd[2] ?? '') : cmd.join(' ')).split('\n')[0]!.slice(0, 160);
  for (const v of [cmd, args.path, args.query, args.input, args.url, ...Object.values(args)]) if (typeof v === 'string' && v) return v.split('\n')[0]!.slice(0, 160);
  return '';
}

/** Reads Codex's log lines into display entries. One reader per file. */
export function codexParser(): (line: string) => Entry[] {
  let n = 0;
  return (line) => {
    let d: any;
    try { d = JSON.parse(line); } catch { return []; }
    // Current files wrap each item in { type: 'response_item', payload }; older ones are the bare item.
    const p = d?.type === 'response_item' ? d.payload : d?.payload === undefined ? d : null;
    if (!p || typeof p.type !== 'string') return [];
    const id = `cx${n++}`;
    if (p.type === 'message') {
      const text = textOf(p.content).trim();
      if (!text) return [];
      if (p.role === 'assistant') return [{ kind: 'assistant', id, text }];
      // What Codex itself puts in front of the model (the environment, your instruction files) comes as tagged blocks.
      if (p.role !== 'user' || /^<[a-z_]+>/i.test(text)) return [];
      return [{ kind: 'user', id, text }];
    }
    if (p.type === 'reasoning') {
      const text = textOf(p.summary).trim();
      return text ? [{ kind: 'thinking', id, text }] : [];
    }
    if (p.type === 'function_call' || p.type === 'custom_tool_call' || p.type === 'local_shell_call') {
      let args: any = p.arguments ?? p.input ?? p.action ?? {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { /* free text (a patch) */ } }
      const toolId = String(p.call_id ?? p.id ?? id);
      const input = (typeof args === 'string' ? args : JSON.stringify(args, null, 2)).slice(0, RESULT_LIMIT);
      return [{ kind: 'tool', id, toolId, name: String(p.name ?? 'shell'), summary: toolSummary(args), input }];
    }
    if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'local_shell_call_output') {
      let out: any = p.output;
      if (typeof out === 'string') { try { const j = JSON.parse(out); if (j && typeof j === 'object') out = j; } catch { /* plain text */ } }
      let text: string = typeof out === 'string' ? out : typeof out?.output === 'string' ? out.output : typeof out?.content === 'string' ? out.content : JSON.stringify(out ?? '');
      const code = typeof out === 'object' ? out?.metadata?.exit_code : undefined;
      if (text.length > RESULT_LIMIT) text = text.slice(0, RESULT_LIMIT) + `\n… (${text.length - RESULT_LIMIT} more chars)`;
      return [{ kind: 'result', id, toolId: String(p.call_id ?? ''), text, isError: (typeof code === 'number' && code !== 0) || out?.success === false }];
    }
    return [];
  };
}

/** Read a whole session's log (for a closed session). */
export function codexEntries(id: string): Entry[] {
  const f = codexTranscript(id);
  try { return f ? fs.readFileSync(f, 'utf8').split('\n').flatMap(codexParser()) : []; } catch { return []; }
}
