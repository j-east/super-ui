// Claude Code sessions running outside the app (in a Terminal window, an editor's terminal), from Claude
// Code's own ~/.claude/sessions/<pid>.json. A running process cannot be handed from one terminal to
// another, so "moving one here" means ending it where it is and resuming its conversation in a tab; the
// conversation itself is on disk and loses nothing. That is only ever done when you ask.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { WIN } from './platform.js';

const DIR = path.join(os.homedir(), '.claude', 'sessions');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Outside { pid: number; sessionId: string; cwd: string; name: string; busy: boolean }

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function read(pid: number): Outside | null {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(DIR, `${pid}.json`), 'utf8'));
    // Just started: it may be one of the app's own tabs that has not been noticed as running yet.
    if (Date.now() - Number(d.startedAt) < 20_000) return null;
    if (d.kind !== 'interactive' || typeof d.sessionId !== 'string' || !UUID.test(d.sessionId) || typeof d.cwd !== 'string') return null;
    return { pid, sessionId: d.sessionId, cwd: d.cwd, name: typeof d.name === 'string' ? d.name.slice(0, 80) : '', busy: d.status === 'busy' };
  } catch { return null; }
}

/** Interactive sessions that are running now and are not in one of the app's own tabs (`ours`: their pids). */
export function outsideSessions(ours: Set<number>): Outside[] {
  let names: string[];
  try { names = fs.readdirSync(DIR); } catch { return []; }
  return names.flatMap((n) => {
    const pid = Number(n.match(/^(\d+)\.json$/)?.[1]);
    if (!pid || ours.has(pid) || pid === process.pid || !alive(pid)) return [];
    return read(pid) ?? [];
  });
}

/** Is `pid` really a claude process (not another program that was given a finished claude's number)? */
function isClaude(pid: number): Promise<boolean> {
  if (WIN) return Promise.resolve(true);
  return new Promise((res) => execFile('ps', ['-o', 'command=', '-p', String(pid)], (err, out) => res(!err && /claude/i.test(String(out)))));
}

/**
 * End a session running outside the app so its conversation can be resumed in a tab. Resolves with the
 * session when it has stopped, null when it was not what `sessionId` says, or would not stop in 6 seconds.
 */
export async function endOutside(pid: number, sessionId: string, ours: Set<number>): Promise<Outside | null> {
  const s = ours.has(pid) || !alive(pid) ? null : read(pid);
  if (!s || s.sessionId !== sessionId || !(await isClaude(pid))) return null;
  try { process.kill(pid, 'SIGTERM'); } catch { return null; }
  for (let i = 0; i < 30; i++) {
    if (!alive(pid)) return s;
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}
