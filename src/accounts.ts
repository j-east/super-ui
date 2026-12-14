// Accounts. Claude Code keeps one login per configuration directory (CLAUDE_CONFIG_DIR, default
// ~/.claude), along with that login's settings, plugins, session logs (projects/) and running-session
// records (sessions/). An account here is a name plus such a directory. The main account is ~/.claude
// with no variable set; the others live in ~/.claude-accounts/<name> and a tab on one of them has
// CLAUDE_CONFIG_DIR set in its shell. The app never logs in and never reads a credential: the first
// `claude` started in a new directory asks for the login in the tab, as Claude Code does anywhere.
// Everything in the app that reads Claude Code's files goes through here, so a tab on another account
// is read from that account's directory. The list is in prefs.json.
//
// The other agents have accounts too, each in its own way (the second half of this file):
//   Codex        a folder used as CODEX_HOME (default ~/.codex), under ~/.codex-accounts/<name>.
//   Antigravity  has no setting for where its login lives: it is always ~/.gemini under the home folder.
//                So an account is a home folder of its own, ~/.agy-accounts/<name>, and `agy` alone is
//                started with HOME pointing there. Everything else in your real home folder is linked
//                into it, so what the agent runs (git, ssh, your tools) finds its files as usual.
// Their session logs are found by searching every account's folder (ids are unique), so the reading
// side needs no account; a tab learns which one it is on from where its log turned out to be.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPref, setPref } from './prefs.js';
import type { AgentKind } from './procwatch.js';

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
export interface Account { name: string; configDir: string; agent: AgentKind }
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

const kindOf = (x: unknown): AgentKind => (x === 'agy' || x === 'codex' ? x : 'claude');
/** Every added account, of every agent. */
function allExtras(): Account[] {
  const raw = getPref('accounts');
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  // prefs.json can be edited by hand: keep only entries with a name and an absolute directory, once each
  // (a name once per agent: Claude and Antigravity can both have a "work").
  return raw.flatMap((a: { name?: unknown; dir?: unknown; agent?: unknown }) => {
    const name = clean(a?.name), dir = typeof a?.dir === 'string' ? a.dir : '', agent = kindOf(a?.agent);
    const key = `${agent}:${name.toLowerCase()}`;
    if (!name || !path.isAbsolute(dir) || dir === DEFAULT_DIR || dir === os.homedir() || seen.has(dir) || seen.has(key)) return [];
    seen.add(dir); seen.add(key);
    return [{ name, configDir: dir, agent }];
  });
}
/** The added Claude accounts. */
const extras = () => allExtras().filter((a) => a.agent === 'claude');
const mainName = () => clean(getPref('mainAccountName')) || MAIN_NAME;
const storeAll = (list: Account[]) => setPref('accounts', list.map((a) => ({ name: a.name, dir: a.configDir, ...(a.agent !== 'claude' ? { agent: a.agent } : {}) })));
/** Replace the Claude accounts, leaving the other agents' as they are. */
const store = (list: Account[]) => storeAll([...list, ...allExtras().filter((a) => a.agent !== 'claude')]);

/** Every Claude account, the main one first. */
export function accounts(): Account[] { return [{ name: mainName(), configDir: '', agent: 'claude' }, ...extras()]; }
/** Whether any account besides the main one is set up (when not, nothing about accounts shows anywhere). */
export const hasAccounts = () => extras().length > 0;
/** Whether any agent has an added account: the page shows its account parts only then. */
export const anyAccounts = () => allExtras().length > 0;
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
  store([...extras(), { name, configDir: dir, agent: 'claude' }]);
  return null;
}
/** Rename an account. Its folder stays where it is, so its login and its tabs are untouched. */
export function renameAccount(configDir: string, rawName: string): string | null {
  const name = clean(rawName);
  if (!name) return 'Give the account a name (letters, numbers, spaces, dots and dashes).';
  const other = allExtras().find((a) => a.configDir === configDir && a.agent !== 'claude');
  if (!other && accounts().some((a) => a.configDir !== configDir && same(a.name, name))) return `There is already an account called "${name}".`;
  if (!configDir) { setPref('mainAccountName', name); return null; }
  const list = allExtras();
  const a = list.find((x) => x.configDir === configDir);
  if (!a) return 'That account is no longer in the list.';
  if (list.some((x) => x !== a && x.agent === a.agent && same(x.name, name))) return `There is already an account called "${name}".`;
  const wasDefault = defaultConfigDir() === configDir;
  a.name = name;
  storeAll(list);
  if (wasDefault) setPref('defaultAccount', name);
  return null;
}
/** Forget an account. Its folder, with its login and session logs, is left exactly as it is. */
export function removeAccount(configDir: string): string | null {
  if (!configDir) return 'The main account is the agent\'s own and cannot be removed.';
  if (defaultConfigDir() === configDir) setPref('defaultAccount', '');
  storeAll(allExtras().filter((a) => a.configDir !== configDir));
  return null;
}
export function setDefaultAccount(configDir: string): void {
  setPref('defaultAccount', extras().find((a) => a.configDir === configDir)?.name ?? '');
}

// ---------- Antigravity and Codex accounts ----------
const WIN = process.platform === 'win32';
const OTHER_ROOT: Record<'agy' | 'codex', string> = { agy: path.join(os.homedir(), '.agy-accounts'), codex: path.join(os.homedir(), '.codex-accounts') };
const AGENT_NAME: Record<AgentKind, string> = { claude: 'Claude', agy: 'Antigravity', codex: 'Codex' };
const CODEX_MAIN = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');

/** One agent's accounts, its main one first ('' as the directory). For Claude this is `accounts()`. */
export function agentAccounts(agent: AgentKind): Account[] {
  if (agent === 'claude') return accounts();
  return [{ name: MAIN_NAME, configDir: '', agent }, ...allExtras().filter((a) => a.agent === agent)];
}
/** Where an account of Antigravity or Codex keeps its sessions: Antigravity's own folder inside the account's home, or the Codex home itself. */
export function dataDir(agent: 'agy' | 'codex', dir: string): string {
  return agent === 'agy' ? path.join(dir || os.homedir(), '.gemini', 'antigravity-cli') : dir || CODEX_MAIN;
}
/** Every folder that agent's sessions can be in, the main account's first. */
export const dataDirs = (agent: 'agy' | 'codex') => agentAccounts(agent).map((a) => dataDir(agent, a.configDir));
/** The account ('' for the main one) whose folder a session log is in. */
export function accountOfLog(agent: 'agy' | 'codex', file: string): string {
  return agentAccounts(agent).find((a) => a.configDir && file.startsWith(dataDir(agent, a.configDir) + path.sep))?.configDir ?? '';
}
/** A saved or requested account directory, only if it is still on that agent's list. */
export const knownAgentDir = (agent: AgentKind, dir: unknown): string =>
  (agent !== 'claude' && typeof dir === 'string' && dir && allExtras().some((a) => a.agent === agent && a.configDir === dir) ? dir : '');

function otherLoggedIn(agent: 'agy' | 'codex', dir: string): boolean {
  const d = dataDir(agent, dir);
  // Only whether the files exist: none is read.
  if (agent === 'codex') return fs.existsSync(path.join(d, 'auth.json')) || fs.existsSync(path.join(d, 'sessions'));
  return ['antigravity-oauth-token', 'antigravity-oauth-token-unified', 'brain'].some((n) => fs.existsSync(path.join(d, n)));
}

/** The list for Antigravity or Codex, as the Accounts dialog shows it. `open`: the account of each of that agent's open tabs. */
export function otherAccountList(agent: 'agy' | 'codex', open: string[]): AccountInfo[] {
  return agentAccounts(agent).map((a) => ({ ...a, dir: a.configDir || (agent === 'agy' ? os.homedir() : CODEX_MAIN), main: !a.configDir, isDefault: !a.configDir,
    loggedIn: otherLoggedIn(agent, a.configDir), tabs: open.filter((d) => d === a.configDir).length, limit: null, expired: null }));
}
/** "Auto" for Antigravity or Codex: the logged-in account with the fewest open tabs; ties go to the main one, then list order. */
export function pickOtherAccount(agent: 'agy' | 'codex', open: string[]): string {
  const list = otherAccountList(agent, open);
  const pool = list.some((a) => a.loggedIn) ? list.filter((a) => a.loggedIn) : list;
  return pool.map((a, i) => ({ a, i })).sort((x, y) => x.a.tabs - y.a.tabs || x.i - y.i)[0]?.a.configDir ?? '';
}

/** Add an Antigravity or Codex account: a name and a folder of its own. Returns what went wrong, or null. */
export function addOtherAccount(agent: 'agy' | 'codex', rawName: string): string | null {
  const name = clean(rawName);
  if (!name) return 'Give the account a name (letters, numbers, spaces, dots and dashes).';
  if (agent === 'agy' && WIN) return 'Antigravity accounts are not available on Windows yet: they rely on a home folder per account, which is untested there.';
  if (agentAccounts(agent).some((a) => same(a.name, name))) return `There is already ${agent === 'agy' ? 'an Antigravity' : 'a Codex'} account called "${name}".`;
  const slug = name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'account';
  let dir = path.join(OTHER_ROOT[agent], slug);
  for (let i = 2; allExtras().some((a) => a.configDir === dir); i++) dir = path.join(OTHER_ROOT[agent], `${slug}-${i}`);
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return `Could not make ${dir}: ${e instanceof Error ? e.message : String(e)}`; }
  storeAll([...allExtras(), { name, configDir: dir, agent }]);
  return null;
}
/** What an account is called, whichever agent's it is. */
export const anyAccountName = (agent: AgentKind, dir: string) => (agent === 'claude' ? accountName(dir)
  : agentAccounts(agent).find((a) => a.configDir === dir)?.name ?? path.basename(dir));
export const agentLabel = (agent: AgentKind) => AGENT_NAME[agent];

// What of your real home folder is not linked into an Antigravity account's: Antigravity's own folder
// (the point of the account), and Library, so macOS finds no keychain there and agy keeps the login in
// a file inside the account instead of in the one keychain entry every account would share.
const NOT_LINKED = new Set(['.gemini', 'Library', '.Trash', '.DS_Store', '.CFUserTextEncoding', path.basename(OTHER_ROOT.agy)]);
/**
 * Bring an Antigravity account's home folder up to date before `agy` starts in it: a link for each thing
 * in your real home folder that it does not have yet. Nothing already there is replaced.
 */
function linkHome(dir: string): void {
  const home = os.homedir();
  let names: string[];
  try { names = fs.readdirSync(home); } catch { return; }
  for (const n of names) {
    if (NOT_LINKED.has(n)) continue;
    const to = path.join(dir, n);
    try { fs.lstatSync(to); } catch { try { fs.symlinkSync(path.join(home, n), to); } catch { /* it does without */ } }
  }
}
/**
 * The variables that put a newly started Antigravity or Codex on an account ('' is the main one: none).
 * They go on the command alone, never in the tab's shell.
 */
export function agentEnv(agent: AgentKind, dir: string): Record<string, string> {
  if (agent === 'claude' || !dir) return {};
  if (agent === 'codex') return { CODEX_HOME: dir };
  linkHome(dir);
  return { HOME: dir };
}
