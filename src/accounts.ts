// Accounts. Claude Code keeps one login per configuration directory (CLAUDE_CONFIG_DIR, default
// ~/.claude), along with that login's settings, plugins, session logs (projects/) and running-session
// records (sessions/). An account here is a name plus such a directory. The main account is ~/.claude
// with no variable set; the others live in ~/.claude-accounts/<name> and a tab on one of them has
// CLAUDE_CONFIG_DIR set in its shell. The app never logs in and never reads a credential: the first
// `claude` started in a new directory asks for the login in the tab, as Claude Code does anywhere.
// Everything in the app that reads Claude Code's files goes through here, so a tab on another account
// is read from that account's directory. The list is in prefs.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPref, setPref } from './prefs.js';

/** The main account's directory: what Claude Code uses when the app sets nothing for a tab. */
export const DEFAULT_DIR = process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), '.claude');
/** Where the directories of added accounts are made. */
const ROOT = path.join(os.homedir(), '.claude-accounts');
const LIMIT_WINDOW = 60 * 60_000; // a usage limit seen this recently counts against an account

/** A tab's own directory ('' means the main account). */
export const dirOf = (configDir?: string | null) => configDir || DEFAULT_DIR;
export const projectsDir = (configDir?: string | null) => path.join(dirOf(configDir), 'projects');
export const sessionsDir = (configDir?: string | null) => path.join(dirOf(configDir), 'sessions');

/** `configDir` is '' for the main account: that is what tabs, workspaces and the page carry. */
export interface Account { name: string; configDir: string }
export interface AccountInfo extends Account {
  /** The directory as a path, for showing. */
  dir: string; main: boolean; isDefault: boolean;
  /** Whether Claude Code has ever been used there: a credentials file or a projects folder exists (neither is read). */
  loggedIn: boolean;
  tabs: number;
  /** The last usage limit seen on it within the hour: when, and what Claude Code said. */
  limit: { at: number; text: string } | null;
  /** Its login ran out and no session on it has answered since: when, and what Claude Code said. It needs /login. */
  expired: { at: number; text: string } | null;
}

const MAIN_NAME = 'Main';
const clean = (name: unknown) => String(name ?? '').replace(/[^\w .-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function extras(): Account[] {
  const raw = getPref('accounts');
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  // prefs.json can be edited by hand: keep only entries with a name and an absolute directory, once each.
  return raw.flatMap((a: { name?: unknown; dir?: unknown }) => {
    const name = clean(a?.name), dir = typeof a?.dir === 'string' ? a.dir : '';
    if (!name || !path.isAbsolute(dir) || dir === DEFAULT_DIR || seen.has(dir) || seen.has(name.toLowerCase())) return [];
    seen.add(dir); seen.add(name.toLowerCase());
    return [{ name, configDir: dir }];
  });
}
const mainName = () => clean(getPref('mainAccountName')) || MAIN_NAME;
const store = (list: Account[]) => setPref('accounts', list.map((a) => ({ name: a.name, dir: a.configDir })));

/** Every account, the main one first. */
export function accounts(): Account[] { return [{ name: mainName(), configDir: '' }, ...extras()]; }
/** Whether any account besides the main one is set up (when not, nothing about accounts shows anywhere). */
export const hasAccounts = () => extras().length > 0;
/** Every configuration directory the app knows, the main one first. */
export function configDirs(): string[] { return [DEFAULT_DIR, ...extras().map((a) => a.configDir)]; }
/** The account a directory belongs to; one the app no longer lists is named after its folder. */
export const accountName = (configDir: string) => accounts().find((a) => a.configDir === configDir)?.name ?? path.basename(configDir);
/** The account new tabs start under when nothing else is said ('' for the main one). */
export function defaultConfigDir(): string {
  const name = String(getPref('defaultAccount') ?? '');
  return extras().find((a) => a.name === name)?.configDir ?? '';
}
/** A directory as tabs carry it: '' for the main account's. */
export const asConfigDir = (dir: string | null | undefined) => (!dir || dir === DEFAULT_DIR ? '' : dir);
/** A saved or requested directory, only if it is still an account's or at least still there (files can be edited by hand). */
export function knownConfigDir(dir: unknown): string {
  if (typeof dir !== 'string' || !dir || dir === DEFAULT_DIR) return '';
  if (extras().some((a) => a.configDir === dir)) return dir;
  try { return path.isAbsolute(dir) && fs.statSync(dir).isDirectory() ? dir : ''; } catch { return ''; }
}

const loggedIn = (configDir: string) => fs.existsSync(path.join(dirOf(configDir), '.credentials.json')) || fs.existsSync(projectsDir(configDir));

/**
 * The account a running claude process is really under: the one whose sessions/<pid>.json was written
 * for this process (not for an older one that had the same number). Null when no account has one yet.
 */
export function startedUnder(pid: number, seenAt: number): string | null {
  for (const dir of configDirs()) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', `${pid}.json`), 'utf8'));
      if (Number(d.startedAt) >= seenAt - 120_000) return asConfigDir(dir);
    } catch { /* not this one */ }
  }
  return null;
}

// ---------- usage limits seen, per account ----------
const limits = new Map<string, { at: number; text: string }>();
{
  const saved = getPref('accountLimits');
  if (saved && typeof saved === 'object') {
    for (const [dir, v] of Object.entries(saved as Record<string, { at?: unknown; text?: unknown }>)) {
      if (typeof v?.at === 'number' && Date.now() - v.at < LIMIT_WINDOW) limits.set(dir, { at: v.at, text: String(v.text ?? '').slice(0, 200) });
    }
  }
}
/** A session on this account was told it is at a usage limit. True if that is news (not the same event again). */
export function noteLimit(configDir: string, at: number, text: string): boolean {
  const had = limits.get(configDir);
  if (Date.now() - at >= LIMIT_WINDOW || (had && had.at >= at)) return false;
  limits.set(configDir, { at, text: text.replace(/\s+/g, ' ').trim().slice(0, 200) });
  setPref('accountLimits', Object.fromEntries(limits));
  return true;
}
export function limitOf(configDir: string): { at: number; text: string } | null {
  const l = limits.get(configDir);
  return l && Date.now() - l.at < LIMIT_WINDOW ? l : null;
}

// ---------- logins that ran out, per account ----------
// Kept until a session on the account gets an answer from the model again (you ran /login there), however long that takes.
const expired = new Map<string, { at: number; text: string }>();
{
  const saved = getPref('accountLoginExpired');
  if (saved && typeof saved === 'object') {
    for (const [dir, v] of Object.entries(saved as Record<string, { at?: unknown; text?: unknown }>)) {
      if (typeof v?.at === 'number') expired.set(dir, { at: v.at, text: String(v.text ?? '').slice(0, 200) });
    }
  }
}
/** A session on this account was told its login has run out. */
export function noteLoginExpired(configDir: string, at: number, text: string): void {
  if ((expired.get(configDir)?.at ?? 0) >= at) return;
  expired.set(configDir, { at, text: text.replace(/\s+/g, ' ').trim().slice(0, 200) });
  setPref('accountLoginExpired', Object.fromEntries(expired));
}
/** A session on this account got an answer: it is logged in again. */
export function noteLoginBack(configDir: string): void {
  if (expired.delete(configDir)) setPref('accountLoginExpired', Object.fromEntries(expired));
}
export const loginExpiredOf = (configDir: string) => expired.get(configDir) ?? null;

/** The list as the Accounts dialog shows it. `open`: the directory ('' for main) of every open Claude tab. */
export function accountList(open: string[]): AccountInfo[] {
  const def = defaultConfigDir();
  return accounts().map((a) => ({ ...a, dir: dirOf(a.configDir), main: !a.configDir, isDefault: a.configDir === def,
    loggedIn: loggedIn(a.configDir), tabs: open.filter((d) => d === a.configDir).length, limit: limitOf(a.configDir), expired: loginExpiredOf(a.configDir) }));
}

/**
 * "Auto": the account with the most headroom for a new session. Fewest open tabs wins, and a usage limit
 * seen in the last hour counts as much as ten open tabs. An account nobody has logged in to is not chosen
 * (its first start would ask for a login in the middle of something else), and neither is one whose login
 * has run out, until a session on it answers again; unless that is the only kind there is.
 * Ties go to the default account, then to list order. `not`: a directory to leave out (the one being left).
 */
export function pickAccount(open: string[], not?: string): string {
  const list = accountList(open).filter((a) => a.configDir !== not);
  const ready = (a: AccountInfo) => a.loggedIn && !a.expired;
  const pool = list.some(ready) ? list.filter(ready) : list.some((a) => a.loggedIn) ? list.filter((a) => a.loggedIn) : list;
  const score = (a: AccountInfo) => a.tabs + (a.limit ? 10 : 0);
  const best = pool.map((a, i) => ({ a, i, s: score(a) })).sort((x, y) => x.s - y.s || Number(y.a.isDefault) - Number(x.a.isDefault) || x.i - y.i)[0];
  return best?.a.configDir ?? defaultConfigDir();
}

// ---------- editing the list ----------
/** Add an account: a name, and a new folder for it under ~/.claude-accounts. Returns what went wrong, or null. */
export function addAccount(rawName: string): string | null {
  const name = clean(rawName);
  if (!name) return 'Give the account a name (letters, numbers, spaces, dots and dashes).';
  if (accounts().some((a) => same(a.name, name))) return `There is already an account called "${name}".`;
  const slug = name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'account';
  let dir = path.join(ROOT, slug);
  // A folder left by an account you removed earlier is taken up again (its login is still there); one in use by another account is not.
  for (let i = 2; extras().some((a) => a.configDir === dir); i++) dir = path.join(ROOT, `${slug}-${i}`);
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return `Could not make ${dir}: ${e instanceof Error ? e.message : String(e)}`; }
  store([...extras(), { name, configDir: dir }]);
  return null;
}
/** Rename an account. Its folder stays where it is, so its login and its tabs are untouched. */
export function renameAccount(configDir: string, rawName: string): string | null {
  const name = clean(rawName);
  if (!name) return 'Give the account a name (letters, numbers, spaces, dots and dashes).';
  if (accounts().some((a) => a.configDir !== configDir && same(a.name, name))) return `There is already an account called "${name}".`;
  if (!configDir) { setPref('mainAccountName', name); return null; }
  const list = extras();
  const a = list.find((x) => x.configDir === configDir);
  if (!a) return 'That account is no longer in the list.';
  const wasDefault = defaultConfigDir() === configDir;
  a.name = name;
  store(list);
  if (wasDefault) setPref('defaultAccount', name);
  return null;
}
/** Forget an account. Its folder, with its login and session logs, is left exactly as it is. */
export function removeAccount(configDir: string): string | null {
  if (!configDir) return 'The main account is Claude Code\'s own (~/.claude) and cannot be removed.';
  if (defaultConfigDir() === configDir) setPref('defaultAccount', '');
  store(extras().filter((a) => a.configDir !== configDir));
  return null;
}
export function setDefaultAccount(configDir: string): void {
  setPref('defaultAccount', extras().find((a) => a.configDir === configDir)?.name ?? '');
}
