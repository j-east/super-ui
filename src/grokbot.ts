// Handing a task to Grok Bot, a separate desktop app with its own window and its own cloud agents.
//
// Grok Bot takes links of the form grokbot://app/v1/prompt?text=…&id=<agent>. Opening one brings Grok Bot
// forward with the text typed into a new message to that agent (its main agent when no id is given). It is
// NOT sent: you read it there and send it, as with a lane's brief here. Grok Bot limits the text to 1000
// characters and the whole link to 2048, and refuses text it considers unsafe.
//
// This is the only way in that Grok Bot offers on this computer (it listens on no port). Nothing comes back
// to this app: what Grok Bot does with the task is read in Grok Bot. The link format is Grok Bot's own
// and can change with any update of it.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasGrokBot } from './installed.js';

const MAX_TEXT = 1000;
const MAX_URL = 2048;

/** Open Grok Bot with `text` typed in for you to send. `agent`: a Grok Bot agent id; none means its main agent. */
export function openInGrokBot(text: string, agent = ''): { text: string; isError?: boolean } {
  if (!hasGrokBot()) return { text: 'Grok Bot is not installed on this computer.', isError: true };
  const body = text.trim();
  if (!body) return { text: 'There is no text to hand to Grok Bot.', isError: true };
  if (body.length > MAX_TEXT) return { text: `Grok Bot takes at most ${MAX_TEXT} characters this way and this is ${body.length}. Shorten it, or put the detail in a file or page Grok Bot can reach and point to it.`, isError: true };
  const id = /^[A-Za-z0-9_-]{1,128}$/.test(agent) ? agent : '';
  const url = `grokbot://app/v1/prompt?text=${encodeURIComponent(body)}${id ? `&id=${id}` : ''}`;
  if (url.length > MAX_URL) return { text: `That text makes a link of ${url.length} characters and Grok Bot takes at most ${MAX_URL}. Shorten it (accents, symbols and line breaks count three times).`, isError: true };
  execFile('open', [url], () => { /* nothing to do if it fails: Grok Bot was there a moment ago */ });
  return { text: `Grok Bot is open with the text typed in for ${id ? 'that agent' : 'its main agent'}. It has NOT been sent: the user reads it there and sends it. Nothing comes back to this session from Grok Bot.` };
}

/** One of your Grok Bot bots, as Grok Bot last saw it. */
export interface GrokBot { id: string; name: string; about: string; waiting: boolean; unread: number; at: number; last: string }

const STATE = path.join(os.homedir(), 'Library', 'Application Support', 'Grok Bot', 'sand-client-persistence');
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** Grok Bot names its saved files by their key in base32. */
function unB32(s: string): string {
  let bits = 0, val = 0; const out: number[] = [];
  for (const c of s.toLowerCase()) {
    const i = B32.indexOf(c);
    if (i < 0) return '';
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((val >> bits) & 255); }
  }
  return Buffer.from(out).toString('utf8');
}

/**
 * Your bots and where each stands, read from the list Grok Bot keeps on this computer for its own
 * sidebar. Read only, and only that list: not the conversations. It is Grok Bot's own file, not a
 * published format, so anything unexpected gives an empty list. It is as fresh as Grok Bot's last run.
 */
export function grokBots(): GrokBot[] {
  if (!hasGrokBot()) return [];
  try {
    const files = fs.readdirSync(STATE).filter((f) => f.endsWith('.blob') && unB32(f.slice(0, -5)).endsWith('.roster.last-roster'))
      .map((f) => path.join(STATE, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (!files[0]) return [];
    const rows = JSON.parse(fs.readFileSync(files[0], 'utf8'))?.value?.rows;
    if (!Array.isArray(rows)) return [];
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
    return rows.filter((r) => r && /^[A-Za-z0-9_-]{1,128}$/.test(r.id) && !r.isGroup && !r.isRemovedFromSidebar && !r.isHiddenFromSidebar)
      .map((r): GrokBot => ({ id: r.id, name: str(r.name, 60) || 'Bot', about: str(r.description, 160), waiting: !!r.awaitingUserResponse,
        unread: Number(r.unreadCount) > 0 ? Number(r.unreadCount) : r.hasUnread ? 1 : 0, at: Number(r.lastActivityAt) || 0, last: str(r.lastEntry?.text, 200) }))
      .sort((a, b) => Number(b.waiting) - Number(a.waiting) || Math.sign(b.unread) - Math.sign(a.unread) || b.at - a.at);
  } catch { return []; }
}

/** Bring Grok Bot forward on one bot's conversation. */
export function showGrokBot(id: string): void {
  if (hasGrokBot() && /^[A-Za-z0-9_-]{1,128}$/.test(id)) execFile('open', [`grokbot://app/v1/agent?id=${id}`], () => { /* nothing to do */ });
}
