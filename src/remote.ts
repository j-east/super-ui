// The phone view: a second, much narrower way into the app, for your own devices on your Tailscale network.
//
// Experimental: absent from the app unless prefs.json has "phoneView": true. With that, a Phone button
// appears, and it is still off until you switch it on there. When on, a separate listener
// opens on this computer's Tailscale address only: never on Wi-Fi or the public internet, and not at all
// when Tailscale is not running. It is not the app's own address and cannot do what the app's page can.
// Through it a phone can:
//   - list the sessions open in every window, and read their conversations
//   - answer a question a session is asking
//   - send a message to a session that is already running
// It cannot type into a terminal, open or close tabs, start an agent, or change a setting.
//
// Every request must carry the key kept in prefs.json (the phone gets it once, in the link the app shows
// you). Twenty wrong keys close the listener until you switch it off and on again. Tailscale encrypts the
// connection and limits it to devices signed in to your network; the key is there so that being on that
// network is not enough by itself.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Entry } from './transcript.js';
import { remoteKey, remoteOn, setRemoteOn } from './prefs.js';

const PORT = Number(process.env.CLAUDE_PANE_REMOTE_PORT) || 47830;
const MAX_BAD = 20;
const TEXT_LIMIT = 20_000;

export interface RemoteSession {
  tab: string; name: string; folder: string; agent: string; state: 'waiting' | 'working' | 'idle'; since: number;
  dialog: { text: string; note?: string; multi: boolean; sig: string; options: { label: string; desc: string }[] } | null;
}
export interface RemoteDeps {
  sessions(): RemoteSession[];
  entries(tab: string): Entry[] | null;
  /** False when the session cannot take a message right now. */
  message(tab: string, text: string): boolean;
  answer(tab: string, index: number, sig: string): boolean;
  /** A file of the app's own page (the phone page and the two libraries it uses). */
  file(urlPath: string): string | null;
}

let deps: RemoteDeps | null = null;
let server: http.Server | null = null;
let address = '';
let bad = 0;
let problem = '';

/** This computer's address on Tailscale (100.64.0.0/10), if Tailscale is up. */
function tailscaleAddress(): string {
  if (process.env.CLAUDE_PANE_REMOTE_ADDR === '127.0.0.1') return '127.0.0.1'; // the test run: this computer only
  for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const [x, y] = a.address.split('.').map(Number);
    if (x === 100 && y! >= 64 && y! <= 127) return a.address;
  }
  return '';
}

const sameKey = (given: unknown) => {
  const a = Buffer.from(String(given ?? '')), b = Buffer.from(remoteKey());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
};

/** What the phone shows of a conversation: what was said, and one line per thing the agent did. */
function slim(entries: Entry[]): { kind: string; text: string }[] {
  const out: { kind: string; text: string }[] = [];
  for (const e of entries) {
    if (e.kind === 'user' || e.kind === 'assistant' || e.kind === 'note' || e.kind === 'recap') out.push({ kind: e.kind, text: e.text.slice(0, TEXT_LIMIT) });
    else if (e.kind === 'tool') out.push({ kind: 'tool', text: `${e.name}${e.summary ? `: ${e.summary}` : ''}`.slice(0, 200) });
  }
  return out.slice(-80);
}

function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://x');
  const d = deps!;
  // The page and its two libraries hold nothing of yours, so they are served without the key (the page
  // has to load before it can send one).
  if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
    const name = url.pathname === '/' ? '/phone.html' : url.pathname;
    const file = ['/phone.html', '/vendor/marked.js', '/vendor/purify.js'].includes(name) ? d.file(name) : null;
    if (!file || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': path.extname(file) === '.html' ? 'text/html; charset=utf-8' : 'text/javascript', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src data:", 'referrer-policy': 'no-referrer' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  if (!sameKey(req.headers['x-key'])) {
    if (++bad >= MAX_BAD) { problem = 'Closed after too many wrong keys. Switch it off and on again to reopen it.'; stop(); }
    json(res, 403, { error: 'wrong key' });
    return;
  }
  const m = url.pathname.match(/^\/api\/sessions(?:\/(\w+)(?:\/(message|answer))?)?$/);
  if (!m) { json(res, 404, { error: 'not found' }); return; }
  const [, tab, act] = m;
  if (req.method === 'GET' && !tab) { json(res, 200, { computer: os.hostname().replace(/\.local$/, ''), sessions: d.sessions() }); return; }
  if (req.method === 'GET' && tab && !act) {
    const entries = d.entries(tab);
    const s = d.sessions().find((x) => x.tab === tab);
    if (!entries || !s) { json(res, 404, { error: 'That session is no longer open.' }); return; }
    json(res, 200, { session: s, entries: slim(entries) });
    return;
  }
  if (req.method !== 'POST' || !tab || !act) { json(res, 405, { error: 'not allowed' }); return; }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > TEXT_LIMIT * 4) req.destroy(); });
  req.on('end', () => {
    let b: any = {};
    try { b = JSON.parse(body); } catch { /* handled below */ }
    if (act === 'message') {
      const text = typeof b.text === 'string' ? b.text.trim().slice(0, TEXT_LIMIT) : '';
      if (!text) { json(res, 400, { error: 'Nothing to send.' }); return; }
      json(res, d.message(tab, text) ? 200 : 409, {});
    } else {
      json(res, typeof b.sig === 'string' && d.answer(tab, b.index | 0, b.sig) ? 200 : 409, {});
    }
  });
}

function stop(): void {
  server?.close();
  server?.closeAllConnections();
  server = null;
  address = '';
}

/** Open or close the listener to match the setting and whether Tailscale is up. Safe to call often. */
function sync(): void {
  if (!deps) return;
  const want = remoteOn() ? tailscaleAddress() : '';
  if (!remoteOn()) { problem = ''; bad = 0; }
  if (server && want === address) return;
  if (server) stop();
  if (problem.startsWith('Closed after')) return; // stays shut until switched off and on
  if (!want) { problem = remoteOn() ? 'Tailscale is not running on this computer, so there is nothing to listen on.' : ''; return; }
  const s = http.createServer(handle);
  s.on('error', (e) => { if (server === s) { server = null; address = ''; } problem = `Could not listen on ${want}:${PORT} (${(e as NodeJS.ErrnoException).code ?? e.message}).`; });
  s.listen(PORT, want, () => { problem = ''; });
  server = s; address = want;
}

export function initRemote(d: RemoteDeps): void {
  deps = d;
  sync();
  setInterval(sync, 30_000).unref(); // Tailscale coming up or going down
}

export function setRemote(on: boolean): void { setRemoteOn(on); sync(); }

/** For the Phone dialog in the app. The link carries the key after a "#", which browsers do not send to servers. */
export function remoteStatus(): { on: boolean; listening: boolean; problem: string; link: string } {
  sync();
  const listening = !!server && !!address;
  return { on: remoteOn(), listening, problem, link: listening ? `http://${address}:${PORT}/#k=${remoteKey()}` : '' };
}
