// The windows that are open right now, kept in windows.json so the next start can put them back:
// by itself after "restart to apply an update", and as an offer after an ordinary quit.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './platform.js';
import type { WorkspaceTab } from './workspaces.js';

const FILE = path.join(DATA_DIR, 'windows.json');
const RESTART_FRESH_MS = 120_000;

/** `win`: the window's id when saved. `worth`: it holds a conversation (a lone shell tab is not worth offering back). */
export interface WindowRec { win: string; workspace: string | null; tabs: WorkspaceTab[]; worth: boolean; /** Which of `tabs` was showing. */ active?: number }

/** `restart`: the app is about to restart itself and should reopen these without asking. */
export function saveOpenWindows(windows: WindowRec[], restart = false): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ at: Date.now(), restart, windows }, null, 2), { mode: 0o600 });
  } catch { /* the next save tries again */ }
}

/** Read once at startup. A restart mark only counts for two minutes, and is used once. */
export function takeOpenWindows(): { windows: WindowRec[]; restart: boolean } | null {
  let d: any;
  try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; }
  if (!Array.isArray(d?.windows)) return null;
  const windows: WindowRec[] = d.windows.filter((w: any) => typeof w?.win === 'string' && Array.isArray(w.tabs) && w.tabs.length
    && w.tabs.every((t: any) => t && typeof t.cwd === 'string'))
    .map((w: any) => ({ win: w.win.slice(0, 64), workspace: typeof w.workspace === 'string' ? w.workspace : null, tabs: w.tabs, worth: !!w.worth, active: Number.isInteger(w.active) && w.active >= 0 ? w.active : 0 }));
  const restart = d.restart === true && Date.now() - Number(d.at) < RESTART_FRESH_MS;
  if (d.restart) saveOpenWindows(windows);
  return windows.length ? { windows, restart } : null;
}
