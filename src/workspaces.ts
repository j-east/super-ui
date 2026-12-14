// Saved workspaces: a window's tabs (folder + Claude session id) stored as JSON so
// they can be reopened later with `claude --resume <id>` in each tab.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR } from './platform.js';
import { projectDirFor } from './transcript.js';
import { agyTranscript } from './agy.js';
import { codexTranscript } from './codex.js';

const DIR = path.join(DATA_DIR, 'workspaces');

/** `label`: the tab's written label when it was saved, so a reopened tab has its name before its session is back. */
export interface WorkspaceTab { cwd: string; sessionId: string | null; title: string; claude: boolean; label?: { label: string; summary: string } | null;
  /** Lanes: `id` is the tab's id when saved, `group` the id its row is keyed by, so a reopen can put lanes back under their tab. */
  id?: string; group?: string; lane?: string; charter?: string;
  /** 'steward' for the window's Steward session. */
  role?: string;
  /** 'steward' when the Steward opened the tab. */
  by?: string;
  /** The agent the session belongs to, when it is not Claude Code ('agy': Antigravity, 'codex': Codex). It decides how the session is resumed. */
  agent?: string;
  /** The Claude Code configuration directory (account) the session runs under, when it is not the default one. */
  configDir?: string }
/** `auto`: the app named it (from the project folder); it has not been renamed by you. */
export interface Workspace { name: string; savedAt: string; createdAt?: string; auto?: boolean; active: number; tabs: WorkspaceTab[] }
export interface WorkspaceInfo { name: string; savedAt: string; createdAt: string; auto: boolean; tabs: number; /** How many of the tabs hold a conversation. */ held: number; titles: string[]; folders: string[]; covered: boolean;
  /** Where this workspace is saved, and each tab's name with its Claude Code session log (if it has one). */
  file: string; sessions: { title: string; log: string }[] }

const fileFor = (name: string) => path.join(DIR, `${name.replace(/[^\w .-]+/g, '_').trim().slice(0, 80) || 'workspace'}.json`);

const HISTORY = path.join(DIR, 'history');
const VERSIONS = 8;
const sessionsOf = (tabs: WorkspaceTab[]) => tabs.map((t) => t.sessionId).filter(Boolean).sort().join();

/**
 * Earlier versions of a workspace, so a bad save can be undone: before a save that changes which
 * conversations it holds, the file as it was is copied to history/<name>/<time>.json. The newest
 * VERSIONS are kept. A save that only moves tabs about or renames them makes no copy.
 */
function keepVersion(name: string, prev: Workspace | null, next: WorkspaceTab[]): void {
  if (!prev || !sessionsOf(prev.tabs) || sessionsOf(prev.tabs) === sessionsOf(next)) return;
  try {
    const dir = historyDir(name);
    fs.mkdirSync(dir, { recursive: true });
    // Losing conversations is the case this is for; a tab added is the common one. Copies of growth are spaced out.
    const lost = prev.tabs.some((t) => t.sessionId && !next.some((n) => n.sessionId === t.sessionId));
    const have = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
    const newest = have.at(-1);
    if (!lost && newest && Date.now() - fs.statSync(path.join(dir, newest)).mtimeMs < 10 * 60_000) return;
    fs.copyFileSync(fileFor(name), path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    for (const f of have.slice(0, Math.max(0, have.length + 1 - VERSIONS))) fs.rmSync(path.join(dir, f), { force: true });
  } catch { /* the save itself still happens */ }
}

const historyDir = (name: string) => path.join(HISTORY, path.basename(fileFor(name), '.json'));
const readFile = (f: string): Workspace | null => { try { const w = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(w?.tabs) ? w : null; } catch { return null; } };
/** A workspace's kept versions, newest first. */
function versions(name: string): { id: string; ws: Workspace }[] {
  try {
    return fs.readdirSync(historyDir(name)).filter((f) => f.endsWith('.json')).sort().reverse()
      .flatMap((id) => { const ws = readFile(path.join(historyDir(name), id)); return ws ? [{ id, ws }] : []; });
  } catch { return []; }
}

/**
 * Does this workspace look damaged? Yes when its file cannot be read, or holds no conversation at all
 * while its last kept version held two or more. Gives that version, so opening can offer it back.
 * Tabs you close one by one never reach this: only a save that left nothing does.
 */
export function suspect(name: string): { version: string; savedAt: string; tabs: number; titles: string[]; unreadable: boolean } | null {
  const exists = fs.existsSync(fileFor(name));
  const cur = exists ? readFile(fileFor(name)) : null;
  if (!exists || (cur && sessionsOf(cur.tabs))) return null;
  const v = versions(name)[0];
  const held = v ? v.ws.tabs.filter((t) => t.sessionId) : [];
  if (!v || held.length < 2) return null;
  return { version: v.id, savedAt: v.ws.savedAt, tabs: held.length, titles: held.map((t) => t.label?.label || t.title), unreadable: !cur };
}

/** Put a kept version back as the workspace. What it replaces is kept as a version too, so this can be undone. */
export function restoreVersion(name: string, version: string): boolean {
  const from = path.join(historyDir(name), path.basename(version));
  const ws = readFile(from);
  if (!ws) return false;
  const stamp = new Date().toISOString();
  try { fs.copyFileSync(fileFor(name), path.join(historyDir(name), `${stamp.replace(/[:.]/g, '-')}.json`)); } catch { /* nothing readable to keep */ }
  fs.writeFileSync(fileFor(name), JSON.stringify({ ...ws, name, savedAt: stamp }, null, 2));
  try { fs.rmSync(from, { force: true }); } catch { /* stays as a version */ }
  return true;
}

/** You looked and the workspace is right as it is: note that, so opening it does not ask again. */
export function acceptAsIs(name: string): void {
  try { fs.mkdirSync(historyDir(name), { recursive: true }); fs.copyFileSync(fileFor(name), path.join(historyDir(name), `${new Date().toISOString().replace(/[:.]/g, '-')}.json`)); } catch { /* asks again next time */ }
}

/** Save under `ws.name`. When it was first created, and whether the app named it, carry over from the file. */
export function saveWorkspace(ws: Pick<Workspace, 'name' | 'active' | 'tabs'> & { auto?: boolean }): void {
  fs.mkdirSync(DIR, { recursive: true });
  const prev = loadWorkspace(ws.name);
  const now = new Date().toISOString();
  keepVersion(ws.name, prev, ws.tabs);
  fs.writeFileSync(fileFor(ws.name), JSON.stringify({ ...ws, auto: ws.auto ?? prev?.auto ?? false,
    createdAt: prev?.createdAt ?? prev?.savedAt ?? now, savedAt: now }, null, 2));
}

/** Give a workspace a name of your own. False if there is nothing to rename. */
export function renameWorkspace(from: string, to: string): boolean {
  const w = loadWorkspace(from);
  if (!w) return false;
  // Its kept versions go with it under the new name.
  try { fs.rmSync(historyDir(to), { recursive: true, force: true }); fs.renameSync(historyDir(from), historyDir(to)); } catch { /* none kept yet */ }
  deleteWorkspace(from);
  fs.writeFileSync(fileFor(to), JSON.stringify({ ...w, name: to, auto: false }, null, 2));
  return true;
}

/** Keep only the newest `keep` workspaces the app named itself, leaving alone any in `inUse`. */
/**
 * Drop the oldest of the workspaces the app named itself, past `keep`. One holding two or more conversations
 * is never dropped: a window you worked in for a day is not junk because single-tab windows came after it.
 */
export function pruneAutoWorkspaces(keep: number, inUse: Set<string>): void {
  for (const w of listWorkspaces().filter((x) => x.auto && !inUse.has(x.name)).slice(keep)) if (w.held < 2) deleteWorkspace(w.name);
}

export function loadWorkspace(name: string): Workspace | null {
  try { return JSON.parse(fs.readFileSync(fileFor(name), 'utf8')); } catch { return null; }
}

export function deleteWorkspace(name: string): void {
  try { fs.unlinkSync(fileFor(name)); } catch { /* already gone */ }
  try { fs.rmSync(historyDir(name), { recursive: true, force: true }); } catch { /* none kept */ }
}

/** Keep only the newest `keep` automatic "Closed window …" saves. */
export function pruneClosedWindowSaves(keep: number): void {
  for (const w of listWorkspaces().filter((x) => x.name.startsWith('Closed window ')).slice(keep)) deleteWorkspace(w.name);
}

/** Saves the app makes as a safety net (not workspaces you or a window own). */
export const SAFETY_NAME = /^(Last session$|Last closed window$|Closed window )/;

export function listWorkspaces(): WorkspaceInfo[] {
  if (!fs.existsSync(DIR)) return [];
  const all = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).flatMap((f) => {
    const w = readFile(path.join(DIR, f));
    if (w) return [w];
    // A file that cannot be read still shows, under its last kept version, so opening it can offer that back.
    const kept = versions(f.slice(0, -5))[0]?.ws;
    return kept && fileFor(kept.name) === path.join(DIR, f) ? [kept] : [];
  });
  // A safety-net save whose sessions are all in a real workspace is the same thing twice: mark it so lists can skip it.
  const owned = new Set(all.filter((w) => !SAFETY_NAME.test(w.name)).flatMap((w) => w.tabs.map((t) => t.sessionId).filter(Boolean)));
  return all.map((w) => ({ name: w.name, savedAt: w.savedAt, createdAt: w.createdAt ?? w.savedAt, auto: !!w.auto, tabs: w.tabs.length,
    held: w.tabs.filter((t) => t.sessionId).length,
    titles: w.tabs.map((t) => t.label?.label || t.title), folders: [...new Set(w.tabs.map((t) => t.cwd))],
    file: fileFor(w.name),
    sessions: w.tabs.map((t) => ({ title: t.label?.label || t.title, log: !t.sessionId ? '' : t.agent === 'agy' ? agyTranscript(t.sessionId) : t.agent === 'codex' ? codexTranscript(t.sessionId) ?? '' : path.join(projectDirFor(t.cwd, t.configDir), `${t.sessionId}.jsonl`) })),
    covered: SAFETY_NAME.test(w.name) && w.tabs.every((t) => !t.sessionId || owned.has(t.sessionId)) }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
