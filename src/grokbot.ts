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
