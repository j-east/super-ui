// What else is installed on this computer that the app can work with. Looked up when asked, so something
// you install while the app is open is found by the next tab. Nothing here is required: each one only
// switches on the buttons, tools and notes that go with it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WIN } from './platform.js';

const runnable = (places: string[]) => places.some((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });
const home = os.homedir();

/** Is Antigravity's CLI where its installer puts it? (Elsewhere on PATH still works: type `agy` in the terminal.) */
export const hasAgy = () => runnable(WIN
  ? [path.join(home, '.local', 'bin', 'agy.exe'), path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'Antigravity', 'bin', 'agy.exe')]
  : [`${home}/.local/bin/agy`, '/opt/homebrew/bin/agy', '/usr/local/bin/agy']);

/** Is OpenAI's Codex CLI in one of the usual places? (Elsewhere on PATH still works: type `codex` in the terminal.) */
export const hasCodex = () => runnable(WIN
  ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm', 'codex.cmd')]
  : [`${home}/.local/bin/codex`, '/opt/homebrew/bin/codex', '/usr/local/bin/codex', `${home}/.npm-global/bin/codex`]);

/** Is the Grok Bot desktop app installed? Mac only so far (see grokbot.ts). */
export const hasGrokBot = () => !WIN && process.platform === 'darwin'
  && ['/Applications/Grok Bot.app', `${home}/Applications/Grok Bot.app`].some((p) => fs.existsSync(p));
