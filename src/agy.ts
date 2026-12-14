// Google Antigravity's command-line agent (`agy`): which conversation a running agy is on, where that
// conversation's log is, and how its lines read. The counterpart of transcript.ts's Claude Code half.
//
// What agy keeps on disk (version 1.5), under ~/.gemini/antigravity-cli:
//   brain/<conversation>/.system_generated/logs/transcript_full.jsonl   one JSON line per finished step
//   presence/<conversation>.lock                                        held open by the agy on it
//   cache/last_conversations.json                                       folder -> its latest conversation
// None of this is a published format: like Claude Code's files, it can change with any update.
// An Antigravity account (accounts.ts) is a home folder of its own with the same layout inside it, so a
// conversation is looked for in every account's folder: its id says which one it is in.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Entry } from './transcript.js';
import { dataDirs } from './accounts.js';

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const LOCK = new RegExp(`presence[\\\\/](${ID})\\.lock`, 'g');
const RESULT_LIMIT = 6000;

/** The log of one conversation. */
export function agyTranscript(id: string): string {
  const known = found.get(id);
  if (known) return known;
  const all = dataDirs('agy').map((home) => path.join(home, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl'));
  const f = all.find((x) => fs.existsSync(x));
  if (f) found.set(id, f);
  return f ?? all[0]!; // not written yet: where the main account's would be
}
const found = new Map<string, string>(); // conversation -> its log, once seen (a log never moves)
/** The conversation a log file belongs to (its folder's name). */
export function agyIdOf(file: string): string | null {
  const m = file.match(new RegExp(`brain[\\\\/](${ID})[\\\\/]`));
  return m ? m[1]! : null;
}

/** The latest conversation agy had in a folder, by its own account. */
function lastIn(cwd: string): string | null {
  // Each account keeps its own answer: the one written to last is the one meant.
  const ids = dataDirs('agy').flatMap((home) => {
    try {
      const id = JSON.parse(fs.readFileSync(path.join(home, 'cache', 'last_conversations.json'), 'utf8'))[cwd];
      return typeof id === 'string' && new RegExp(`^${ID}$`).test(id) ? [id] : [];
    } catch { return []; }
  });
  return ids.sort((a, b) => mtime(agyTranscript(b)) - mtime(agyTranscript(a)))[0] ?? null;
}

/** Which conversation an agy command line resumes, if any (--conversation / --resume / -r <id>, or -c / --continue). */
function resumed(args: string, cwd: string): string | null {
  const r = args.match(new RegExp(`(?:^|\\s)(?:-r|--resume|--conversation)(?:\\s+|=)(${ID})`));
  if (r) return r[1]!;
  return /(?:^|\s)(?:-c|--continue)(?:\s|$)/.test(args) ? lastIn(cwd) : null;
}

const mtime = (f: string) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

/**
 * Follows one running agy to the conversation it is on. agy holds presence/<id>.lock open for its
 * conversation, so the list of its open files says exactly which one (two sessions in one folder are
 * never mixed up, and /clear is followed). Where open files can't be listed (Windows), it falls back to
 * agy's own "latest conversation in this folder", taken only if it was written since this agy started.
 */
export class AgyLocator {
  private id: string | null;
  private fromLock = false;
  private checkedAt = 0;
  private busy = false;

  constructor(private pid: number, private cwd: string, args: string, private since: number) {
    this.id = resumed(args, cwd);
  }

  /** The conversation, once it has a log (one with no message yet has none, and can't be resumed). */
  current(): string | null { return this.id && fs.existsSync(agyTranscript(this.id)) ? this.id : null; }

  /** For TranscriptFollower: always an answer, so it never guesses from a folder listing. */
  locate = (): { file: string | null } => {
    if (!this.busy && Date.now() - this.checkedAt > 1500) this.look();
    const id = this.current();
    return { file: id ? agyTranscript(id) : null };
  };

  private look(): void {
    this.busy = true;
    execFile('lsof', ['-p', String(this.pid), '-Fn'], { timeout: 5000 }, (err, out) => {
      this.busy = false;
      this.checkedAt = Date.now();
      // lsof exits non-zero when it could not read some entries but still lists the rest.
      const ids = [...new Set([...String(out ?? '').matchAll(LOCK)].map((m) => m[1]!))];
      if (ids.length) {
        // Several (sub-agents have conversations of their own): stay on ours; otherwise the newest.
        if (!this.id || !ids.includes(this.id)) this.id = ids.sort((a, b) => mtime(agyTranscript(b)) - mtime(agyTranscript(a)))[0]!;
        this.fromLock = true;
      } else if (this.fromLock) { this.id = null; this.fromLock = false; } // its conversation ended (/clear)
      else if (err && !String(out ?? '').trim()) {
        const last = lastIn(this.cwd);
        if (last && mtime(agyTranscript(last)) >= this.since) this.id = last;
      }
    });
  }
}

/** What you typed, out of the envelope agy records it in. */
function userText(content: string): string {
  const m = content.match(/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/);
  if (m) return m[1]!.trim();
  return content.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, '').trim();
}

function toolSummary(args: Record<string, unknown>): string {
  for (const k of ['toolSummary', 'CommandLine', 'Path', 'AbsolutePath', 'TargetFile', 'Query', 'Url', 'Prompt']) {
    const v = args[k];
    if (typeof v === 'string' && v) return v.split('\n')[0]!.slice(0, 160);
  }
  const first = Object.values(args).find((v) => typeof v === 'string' && v) as string | undefined;
  return first ? first.split('\n')[0]!.slice(0, 160) : '';
}

/**
 * Reads agy's log lines into display entries. A step is one line: your message (USER_INPUT), a model
 * turn (PLANNER_RESPONSE: thinking, text, tool calls) or a tool's result (one line per call, in the order
 * the calls were made; they carry no id, so the reader keeps the order). One reader per file.
 */
export function agyParser(): (line: string) => Entry[] {
  const pending: string[] = []; // tool calls still waiting for their result line
  const seen = new Set<number>();
  return (line) => {
    let d: any;
    try { d = JSON.parse(line); } catch { return []; }
    const n = d?.step_index;
    if (typeof n !== 'number' || seen.has(n)) return [];
    seen.add(n);
    const id = `agy${n}`;
    const content = typeof d.content === 'string' ? d.content : '';
    if (d.type === 'USER_INPUT') {
      pending.length = 0;
      const text = userText(content);
      return text ? [{ kind: 'user', id, text }] : [];
    }
    if (d.type === 'PLANNER_RESPONSE') {
      const out: Entry[] = [];
      if (typeof d.thinking === 'string' && d.thinking.trim()) out.push({ kind: 'thinking', id: `${id}:th`, text: d.thinking.trim() });
      if (content.trim()) out.push({ kind: 'assistant', id, text: content });
      (Array.isArray(d.tool_calls) ? d.tool_calls : []).forEach((c: any, i: number) => {
        if (typeof c?.name !== 'string') return;
        let args = c.args && typeof c.args === 'object' ? c.args as Record<string, unknown> : {};
        let name: string = c.name;
        // An MCP tool is called through one wrapper tool: show the tool it reached.
        if (name === 'call_mcp_tool' && typeof args.ToolName === 'string') {
          name = args.ToolName;
          args = args.Arguments && typeof args.Arguments === 'object' ? args.Arguments as Record<string, unknown> : {};
        }
        const toolId = `${id}:t${i}`;
        pending.push(toolId);
        out.push({ kind: 'tool', id: toolId, toolId, name, summary: toolSummary(args), input: JSON.stringify(args, null, 2).slice(0, RESULT_LIMIT) });
      });
      return out;
    }
    if (!content.trim()) return [];
    // Text a hook put in front of the model. Ours (agyplugin.ts) are the launch note, which is plumbing, and
    // the Registrar's heads-ups, which are shown the way a Claude session's are.
    if (d.type === 'SYSTEM_MESSAGE') {
      const said = (content.match(/injected by a \w+ hook:\s*([\s\S]*?)\s*<\/SYSTEM_MESSAGE>/)?.[1] ?? '').trim();
      if (!said.startsWith('Registrar heads-up')) return [];
      const lines = said.split('\n').slice(1).join('\n').trim();
      return lines ? [{ kind: 'note', id, text: `The Registrar told this session:\n${lines}` }] : [];
    }
    // agy stamps each result with when it started and finished; that is plumbing.
    let text = content.replace(/^(?:(?:Created|Completed) At: \S+\r?\n)+/, '').replace(/\r\n/g, '\n');
    const toolId = d.type === 'GENERIC' ? pending.shift() : undefined;
    if (toolId) {
      if (text.length > RESULT_LIMIT) text = text.slice(0, RESULT_LIMIT) + `\n… (${text.length - RESULT_LIMIT} more chars)`;
      return [{ kind: 'result', id, toolId, text, isError: d.status !== 'DONE' || /^Command exited with code [1-9]/.test(text) }];
    }
    // A kind of step this reader does not know: say what it was rather than drop it.
    if (d.type === 'GENERIC' || d.source !== 'MODEL') return [];
    return [{ kind: 'note', id, text: `${String(d.type).toLowerCase().replace(/_/g, ' ')}: ${text.length > 500 ? text.slice(0, 500) + '…' : text}` }];
  };
}

/** Read a whole conversation's log (for a closed session). */
export function agyEntries(id: string): Entry[] {
  try { return fs.readFileSync(agyTranscript(id), 'utf8').split('\n').flatMap(agyParser()); } catch { return []; }
}
