// Claude Code keeps one login per configuration directory (CLAUDE_CONFIG_DIR, default ~/.claude), along
// with that login's settings, session logs (projects/) and running-session records (sessions/).
// Everything in the app that reads those goes through here, so a tab on another account is read from
// that account's directory.
import os from 'node:os';
import path from 'node:path';

/** The default account's directory: what Claude Code uses when the app sets nothing for a tab. */
export const DEFAULT_DIR = process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), '.claude');

/** A tab's own directory ('' means the default account). */
export const dirOf = (configDir?: string | null) => configDir || DEFAULT_DIR;
export const projectsDir = (configDir?: string | null) => path.join(dirOf(configDir), 'projects');
export const sessionsDir = (configDir?: string | null) => path.join(dirOf(configDir), 'sessions');

/** Every configuration directory the app knows, the default first. */
export function configDirs(): string[] { return [DEFAULT_DIR]; }
