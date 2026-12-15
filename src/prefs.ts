// The few things about you the app keeps for its agents, in prefs.json in the data folder.
// How you like time put on your calendar, in your own words, and the folders you have trusted. The app has no calendar
// connection of its own; the Steward is a Claude Code session, so it uses whatever calendar
// connector, MCP server or skill your Claude Code already has, and follows this note.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './platform.js';

const FILE = path.join(DATA_DIR, 'prefs.json');
export const DEFAULT_SCHEDULING = '30-minute blocks on weekdays during working hours, in the next free slots this week, on my main calendar.';
let prefs: { whisperCommand?: string; whisperModel?: string; scheduling?: string; trusted?: string[]; ownTrusted?: boolean; grokbotAgent?: string; phoneView?: boolean; remote?: boolean; remoteKey?: string; skipVersion?: string } = {};
try { prefs = JSON.parse(fs.readFileSync(FILE, 'utf8')) ?? {}; } catch { /* first run */ }

// Dictation (dictate.ts). "whisperCommand": the full path of the whisper.cpp program, if it is not where the app looks.
// "whisperModel": one of whisper.cpp's model names (base.en, small.en, small, large-v3-turbo…) or the full path of a model file.
export const whisperCommand = () => (typeof prefs.whisperCommand === 'string' ? prefs.whisperCommand.trim() : '');
export const whisperModel = () => (typeof prefs.whisperModel === 'string' ? prefs.whisperModel.trim() : '');
/** Which Grok Bot agent gets what you hand over ("grokbotAgent" in prefs.json, an id from a Grok Bot agent link). Empty: its main agent. */
export const grokbotAgent = () => (typeof prefs.grokbotAgent === 'string' ? prefs.grokbotAgent.trim() : '');
export const scheduling = () => (typeof prefs.scheduling === 'string' && prefs.scheduling.trim()) || DEFAULT_SCHEDULING;
const save = () => {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(prefs, null, 2), { mode: 0o600 }); } catch { /* ignore */ }
};
// The phone view (see remote.ts). Experimental, so it is not in the app at all (no button, no listener) unless
// prefs.json has "phoneView": true. With that, it is still off until you switch it on in the Phone dialog.
// Its key is made the first time it is needed.
export const phoneView = () => prefs.phoneView === true;
export const remoteOn = () => phoneView() && prefs.remote === true;
export function setRemoteOn(on: boolean): void { prefs.remote = on; save(); }
export function remoteKey(): string {
  if (typeof prefs.remoteKey !== 'string' || prefs.remoteKey.length < 32) { prefs.remoteKey = crypto.randomBytes(24).toString('base64url'); save(); }
  return prefs.remoteKey;
}
/** Any other stored value, by name (accounts.ts keeps its list here). */
export const getPref = (key: string): unknown => (prefs as Record<string, unknown>)[key];
export function setPref(key: string, value: unknown): void { (prefs as Record<string, unknown>)[key] = value; save(); }
/** A release you chose not to hear about again (the update bar's "Skip this version"). */
export const skipVersion = () => (typeof prefs.skipVersion === 'string' ? prefs.skipVersion : '');
export function setSkipVersion(v: string): void { prefs.skipVersion = v.slice(0, 20); save(); }
export function setScheduling(text: string): void {
  prefs.scheduling = text.replace(/\s+/g, ' ').trim().slice(0, 600);
  save();
}

// Folders where you answered Claude Code's "trust this folder?" with yes, in this app. Claude Code does not
// keep that answer for every folder (your home folder is asked again each time), so the app gives the
// same answer for you the next time. Exact folders only: a subfolder is asked about on its own.
//
// The app's own folders (the Steward works in one per workspace, under the data folder) are one answer for
// all of them: you are asked the first time, told so, and not again.
export const isOwnFolder = (cwd: string) => cwd === DATA_DIR || cwd.startsWith(DATA_DIR + path.sep);
export const isTrusted = (cwd: string) => (isOwnFolder(cwd) && prefs.ownTrusted === true) || (Array.isArray(prefs.trusted) && prefs.trusted.includes(cwd));
export function rememberTrust(cwd: string): void {
  if (!cwd || isTrusted(cwd)) return;
  if (isOwnFolder(cwd)) { prefs.ownTrusted = true; save(); return; }
  prefs.trusted = [...(Array.isArray(prefs.trusted) ? prefs.trusted : []), cwd].slice(-500);
  save();
}
