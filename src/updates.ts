// Notices that the app's own files changed under it while it runs (you, the Steward or any session edited
// and rebuilt Super UI), so the windows can offer to apply it.
//   'app':  the server's code or the hosting app changed. Takes a restart.
//   'page': only what the windows load (public/) changed. Reloading the windows is enough.
// Compared by content, not by time: a rebuild that produces the same files is not an update, and going
// back to what is running takes the offer away again.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type UpdateKind = 'app' | 'page' | null;

const EVERY_MS = 4000;

function filesIn(dir: string): string[] {
  try { return fs.readdirSync(dir).filter((n) => !n.endsWith('.map') && !n.startsWith('.')).sort().map((n) => path.join(dir, n)); } catch { return []; }
}
/** Cheap: has anything been touched? */
function stamp(files: string[]): string {
  return files.map((f) => { try { const s = fs.statSync(f); return s.isFile() ? `${f}:${s.size}:${s.mtimeMs}` : ''; } catch { return `${f}:gone`; } }).join('|');
}
/** What the files hold. Null while one of them cannot be read (a build is replacing it). */
function digest(files: string[]): string | null {
  const h = crypto.createHash('sha1');
  for (const f of files) {
    try { if (!fs.statSync(f).isFile()) continue; h.update(f).update(fs.readFileSync(f)); } catch { return null; }
  }
  return h.digest('hex');
}

/**
 * `root`: where build/ and public/ are. `hostExe`: the hosting app's program file, once known.
 * `onChange` is called when what is on disk starts or stops differing from what is running.
 * `reloaded()`: the windows have just loaded the page files as they are now.
 */
export function watchUpdates(root: string, hostExe: () => string | null, onChange: (kind: UpdateKind) => void): { kind: () => UpdateKind; reloaded: () => void } {
  const server = path.join(root, 'build', 'server.js');
  const appFiles = () => [...filesIn(path.join(root, 'build')), ...(hostExe() ? [hostExe()!] : [])];
  const pageFiles = () => filesIn(path.join(root, 'public'));
  let exe = hostExe();
  let baseApp = digest(appFiles());
  let basePage = digest(pageFiles());
  let seen = stamp([...appFiles(), ...pageFiles()]); // the last look
  let settled = seen;                                // the last look that was compared by content
  let kind: UpdateKind = null;
  setInterval(() => {
    if (exe !== hostExe()) { exe = hostExe(); baseApp = digest(appFiles()); } // the host's file became known: it is part of what runs
    const now = stamp([...appFiles(), ...pageFiles()]);
    const still = now === seen;
    seen = now;
    // Wait until a build has stopped writing (two looks the same) and the server file is back.
    if (!still || now === settled || !fs.existsSync(server)) return;
    const app = digest(appFiles()), page = digest(pageFiles());
    if (app === null || page === null) return;
    settled = now;
    const next: UpdateKind = app !== baseApp ? 'app' : page !== basePage ? 'page' : null;
    if (next !== kind) { kind = next; onChange(kind); }
  }, EVERY_MS).unref();
  return {
    kind: () => kind,
    reloaded: () => { basePage = digest(pageFiles()) ?? basePage; if (kind === 'page') { kind = null; onChange(null); } },
  };
}
