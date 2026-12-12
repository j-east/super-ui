// Is there a newer Super UI release than the one running? Asked of GitHub's releases API once soon after
// start and then twice a day, only in the installed app (a source checkout updates with git). Nothing about
// you goes along: an unauthenticated request for public data, with a generic client name. The answer is a
// bar under the toolbar, with how to update for the way this copy was installed (Homebrew, Scoop, or a
// download). Off with CLAUDE_PANE_NO_UPDATE_CHECK=1, and "Skip this version" is remembered in prefs.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WIN } from './platform.js';

export interface NewVersion {
  version: string;   // the release
  current: string;   // what is running
  url: string;       // the release page
  asset: string | null; // the file for this computer (Mac zip or Windows installer), if the release has one
  notes: string;     // the release notes (markdown, as GitHub has them)
  how: 'brew' | 'scoop' | 'download';
}

const REPO = 'j-east/super-ui';
const FIRST_MS = 20_000;
const EVERY_MS = 12 * 3600_000;
const SEMVER = /^\d+\.\d+\.\d+$/;

const nums = (v: string) => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
/** Is `a` a later version than `b`? */
export function newer(a: string, b: string): boolean {
  const x = nums(a), y = nums(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** How this copy was installed, as far as can be told: a Homebrew cask folder, a Scoop apps folder, or neither. */
export function installedHow(): NewVersion['how'] {
  if (WIN) {
    const exe = process.execPath.toLowerCase();
    const scoop = (process.env.SCOOP || path.join(os.homedir(), 'scoop')).toLowerCase();
    return exe.startsWith(path.join(scoop, 'apps', 'super-ui').toLowerCase()) ? 'scoop' : 'download';
  }
  for (const d of ['/opt/homebrew/Caskroom/super-ui', '/usr/local/Caskroom/super-ui']) if (fs.existsSync(d)) return 'brew';
  return 'download';
}

const github = (u: unknown) => (typeof u === 'string' && u.startsWith('https://github.com/') ? u : null);

/** The latest release, if it is newer than `current`. Null when it is not, or GitHub cannot be reached. */
export async function checkNewVersion(current: string): Promise<NewVersion | null> {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'super-ui-update-check' }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return null;
  const j = (await r.json()) as Record<string, unknown>;
  const version = String(j.tag_name ?? '').replace(/^v/, '');
  if (!SEMVER.test(version) || !newer(version, current)) return null;
  const assets = (Array.isArray(j.assets) ? j.assets : []) as { name?: unknown; browser_download_url?: unknown }[];
  const want = WIN ? /win-x64\.exe$/ : /arm64\.zip$/;
  const asset = assets.find((a) => want.test(String(a?.name ?? '')));
  return { version, current, url: github(j.html_url) ?? `https://github.com/${REPO}/releases/latest`,
    asset: github(asset?.browser_download_url), notes: String(j.body ?? '').slice(0, 6000), how: installedHow() };
}

/** Look now and then; `onFound` is called once per newer version seen, unless `skipped()` names it. */
export function watchNewVersion(current: string, skipped: () => string, onFound: (v: NewVersion) => void): void {
  if (process.env.CLAUDE_PANE_NO_UPDATE_CHECK || !SEMVER.test(current)) return;
  let told = '';
  const look = async () => {
    try {
      const v = await checkNewVersion(current);
      if (v && v.version !== told && v.version !== skipped()) { told = v.version; onFound(v); }
    } catch { /* offline, or GitHub is down: next time */ }
  };
  setTimeout(() => void look(), FIRST_MS).unref();
  setInterval(() => void look(), EVERY_MS).unref();
}
