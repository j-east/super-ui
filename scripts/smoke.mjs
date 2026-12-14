// End-to-end check of the server on this machine, with a stand-in for Claude Code: a tab's shell
// starts, its folder is tracked, a command can be typed into it, and a running `claude` is noticed
// and noticed again when it exits. Runs in CI on Windows, where nothing else tests those parts.
//   node scripts/smoke.mjs      (after `npm run build`)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
// .native: Windows hands out short names (RUNNER~1) for the temp folder; the shell reports the long one.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-smoke-')));
const home = path.join(tmp, 'home'), bin = path.join(tmp, 'bin'), work = path.join(tmp, 'my work');
for (const d of [home, bin, work]) fs.mkdirSync(d, { recursive: true });

// The stand-in: a process named claude that stays up until told to stop.
// It keeps a diary, printed if a step fails. Windows: a copy of node named claude.exe behind a
// claude.cmd, the shape of an npm install (shell -> cmd -> claude).
const diary = path.join(tmp, 'fake-claude.log');
const fake = path.join(bin, 'fake.js');
fs.writeFileSync(fake, `const fs = require('fs'); const log = (m) => fs.appendFileSync(${JSON.stringify(diary)}, m + '\\n');
log('started pid ' + process.pid + ' tty ' + !!process.stdin.isTTY);
log('argv ' + JSON.stringify(process.argv.slice(2)));
process.on('exit', (c) => log('exit ' + c));
// The app's own background calls (version check, labels) come without a terminal: answer and leave, or they pile up.
if (!process.stdin.isTTY) { console.log('fake claude up'); process.exit(0); }
setInterval(() => {}, 1000);
try { process.stdin.setRawMode(true); } catch {} // like a real agent: keys arrive as typed, not a line at a time
process.stdin.on('end', () => { log('stdin ended'); process.exit(0); }); // its terminal is gone
process.stdin.on('error', (e) => log('stdin error ' + e));
process.stdin.on('data', (d) => { log('data ' + JSON.stringify(String(d))); if (String(d).includes('.exit')) process.exit(0); });
console.log('fake claude up');
`);
if (WIN) {
  fs.mkdirSync(path.join(bin, 'real'));
  fs.copyFileSync(process.execPath, path.join(bin, 'real', 'claude.exe'));
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@"%~dp0real\\claude.exe" "%~dp0fake.js" %*\r\n');
} else fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\n` + fs.readFileSync(fake, 'utf8'), { mode: 0o755 });

const PORT = '47991';
// The phone view is switched on for this run, on this computer's own address only.
const RPORT = '47992', RKEY = 'smoke-key-0123456789abcdefghijklmnopqrstuv';
if (!WIN) {
  const data = path.join(home, 'Library', 'Application Support', 'claude-pane');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'prefs.json'), JSON.stringify({ phoneView: true, remote: true, remoteKey: RKEY }));
}
const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'),
  PATH: bin + path.delimiter + process.env.PATH, CLAUDE_PANE_PORT: PORT, CLAUDE_PANE_NO_LABELS: '1', CLAUDE_PANE_NO_OPEN: '1', CLAUDE_PANE_REMOTE_PORT: RPORT, CLAUDE_PANE_REMOTE_ADDR: '127.0.0.1' };
if (!WIN) env.SHELL = '/bin/zsh';
const srv = spawn(process.execPath, [path.join(ROOT, 'build', 'server.js')], { env, cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => { out += d; });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const msgs = [];
let screen = '';
let token = '';
async function until(what, test, ms = 30_000) {
  const t0 = Date.now();
  for (;;) {
    const r = test();
    if (r) { console.log(`ok   ${what} (${Date.now() - t0} ms)`); return r; }
    if (Date.now() - t0 > ms) {
      console.log(`FAIL ${what}`);
      console.log('--- messages:', JSON.stringify(msgs.filter((m) => m.type !== 'output').slice(-12), null, 1));
      console.log('--- terminal tail:', JSON.stringify(screen.slice(-1500)));
      console.log('--- server:', out.replace(/t=[0-9a-f]+/g, 't=…'));
      try { console.log('--- fake claude diary:', fs.readFileSync(diary, 'utf8')); } catch { console.log('--- fake claude never started'); }
      try { console.log('--- detection:', await (await fetch(`http://127.0.0.1:${PORT}/api/debug?t=${token}`, { signal: AbortSignal.timeout(15_000) })).text()); } catch (e) { console.log('--- detection: unavailable', String(e)); }
      srv.kill(); process.exit(1);
    }
    await wait(100);
  }
}

await until('server is listening', () => out.match(/t=([0-9a-f]+)/));
token = out.match(/t=([0-9a-f]+)/)[1];
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?t=${token}&w=smoke`, { origin: `http://127.0.0.1:${PORT}` });
ws.on('message', (raw) => { const m = JSON.parse(String(raw)); msgs.push(m); if (m.type === 'output') screen += m.data; });
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
const send = (m) => ws.send(JSON.stringify(m));
const same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const last = (type) => msgs.filter((m) => m.type === type).at(-1);

const hello = await until('hello names the platform', () => last('hello'));
if (hello.platform !== process.platform) throw new Error('wrong platform in hello');
const tab = (await until('first tab opens', () => last('tab-open'))).tab;
await until('shell printed a prompt', () => screen.length > 0);
const welcome = await until('setup info arrives', () => last('welcome'));
console.log(`     claude found at: ${welcome.claude?.path ?? '(none)'}; install command: ${welcome.install}`);

// Folder with a space in it: exercises quoting and (on Windows) the prompt's folder report.
send({ type: 'cd', tab, dir: work });
await until('cd is typed and the new folder is noticed', () => same(last('mode')?.cwd, work), 45_000);

send({ type: 'launch', tab, kind: 'new' });
const mode = await until('claude starting is noticed', () => (last('mode')?.mode === 'claude' ? last('mode') : null), 45_000);
if (!same(mode.cwd, work)) throw new Error(`claude's folder is ${mode.cwd}, expected ${work}`);

// Typing `claude` in a tab hands Claude the record tool: a config file for this tab and a note about it.
const argv = await until('claude was started with the record tool', () => {
  try { const m = fs.readFileSync(diary, 'utf8').match(/^argv (.*--mcp-config.*)$/m); const a = m && JSON.parse(m[1]); return a?.includes('--mcp-config') && a.includes('--append-system-prompt') ? a : null; } catch { return null; }
});
const rt = JSON.parse(fs.readFileSync(argv[argv.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.registrar;
if (!/check_record/.test(argv[argv.indexOf('--append-system-prompt') + 1])) throw new Error('the note about the tool did not arrive whole');
const rpc = (body, headers = rt.headers) => fetch(rt.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const listed = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
if (listed.result?.tools?.[0]?.name !== 'check_record') throw new Error('record tool is not listed');
const called = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_record', arguments: {} } })).json();
if (!/^Project record for /.test(called.result?.content?.[0]?.text ?? '')) throw new Error('record tool gave no record: ' + JSON.stringify(called));
if ((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, {})).status !== 403) throw new Error('record tool answered without its token');
const toolNames = (await (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/list' })).json()).result.tools.map((t) => t.name);
if (!toolNames.includes('open_lane')) throw new Error('open_lane tool is not offered');
const laned = await (await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'open_lane', arguments: { lane: 'Ops Lane', charter: 'Owns ops.', prompt: 'Audit the funnel.' } } })).json();
if (laned.result?.isError || !/Opened the "ops-lane" lane/.test(laned.result?.content?.[0]?.text ?? '')) throw new Error('open_lane did not open a lane: ' + JSON.stringify(laned));
// A lane with a model named: the model goes on the agent's command line.
if (!toolNames.includes('ask_steward')) throw new Error('ask_steward tool is not offered');
for (const t of ['message_lane', 'read_lane']) if (!toolNames.includes(t)) throw new Error(t + ' tool is not offered');
const read = await (await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_lane', arguments: { lane: 'ops-lane' } } })).json();
if (read.result?.isError || !/^Lane "ops-lane" \(Claude\)/.test(read.result?.content?.[0]?.text ?? '')) throw new Error('read_lane did not read the lane: ' + JSON.stringify(read));
const none = await (await rpc({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'message_lane', arguments: { lane: 'nope', text: 'hi' } } })).json();
if (!none.result?.isError || !/Open lanes: /.test(none.result?.content?.[0]?.text ?? '')) throw new Error('message_lane to a missing lane did not say which are open: ' + JSON.stringify(none));
const modelled = await (await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'open_lane', arguments: { lane: 'review', prompt: 'Check the work.', agent: 'claude', model: 'opus', pure: true } } })).json();
if (modelled.result?.isError || !/running Claude Code pure \(.*\) with the model "opus"/.test(modelled.result?.content?.[0]?.text ?? '')) throw new Error('open_lane did not take a model: ' + JSON.stringify(modelled));
{ const lt = msgs.find((m) => m.type === 'tab-open' && m.lane === 'ops-lane');
  if (!lt || lt.group !== msgs.find((m) => m.type === 'tab-open').group) throw new Error('the lane tab did not open under the asking tab'); }
// The heads-up hook: passed at launch, and its address answers only with the token.
if (!argv.includes('--settings')) throw new Error('claude was started without the heads-up hook');
const hookCmd = JSON.parse(fs.readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8')).hooks.UserPromptSubmit[0].hooks[0].command;
const notesUrl = hookCmd.match(/http:\S+/)[0];
if ((await fetch(notesUrl, { headers: rt.headers })).status !== 200) throw new Error('heads-up address did not answer');
if ((await fetch(notesUrl)).status !== 403) throw new Error('heads-up address answered without its token');
console.log('ok   the record tool answers this tab, and only with its token');

// The Steward: its own tab, started with its own note and leave to use its tools; ordinary tabs do not get them.
if (toolNames.includes('list_sessions')) throw new Error('an ordinary tab was offered the Steward tools');
const notMine = await (await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'close_sessions', arguments: { ids: ['T1'] } } })).json();
if (!notMine.result?.isError) throw new Error('an ordinary tab could call a Steward tool');
send({ type: 'steward' });
const st = await until('the Steward tab opens', () => msgs.find((m) => m.type === 'tab-open' && m.role === 'steward'), 45_000);
const sArgv = await until('the Steward was started with its note', () => {
  try { const all = [...fs.readFileSync(diary, 'utf8').matchAll(/^argv (.*)$/gm)].map((m) => JSON.parse(m[1])); return all.find((a) => /You are the Steward/.test(a[a.indexOf('--append-system-prompt') + 1] ?? '')) ?? null; } catch { return null; }
}, 45_000);
if (!/mcp__registrar__open_session/.test(sArgv[sArgv.indexOf('--allowedTools') + 1])) throw new Error('the Steward was not given leave to use its tools');
if (/close_sessions/.test(sArgv[sArgv.indexOf('--allowedTools') + 1])) throw new Error('closing tabs must still ask');
const sUrl = rt.url.replace(/\/mcp\/.*$/, `/mcp/${st.tab}`);
const sRpc = (body) => fetch(sUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...rt.headers }, body: JSON.stringify(body) });
const sList = await (await sRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_sessions', arguments: {} } })).json();
if (!/Open sessions \(\d+\):\nT/.test(sList.result?.content?.[0]?.text ?? '')) throw new Error('list_sessions gave no sessions: ' + JSON.stringify(sList));
const sOpen = await (await sRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'open_session', arguments: { name: 'Work the list', prompt: 'Read todo/list.md and work through it.' } } })).json();
if (sOpen.result?.isError || !/^Opened T\d+ "Work the list"/.test(sOpen.result?.content?.[0]?.text ?? '')) throw new Error('open_session failed: ' + JSON.stringify(sOpen));
console.log('ok   the Steward has its own note and tools, and other tabs do not');

// Send to: another agent is brought in on this tab's session. A new tab in the same folder gets your ask
// and a summary of the session typed in, with nothing in it that could act as a key press.
if (!WIN) {
  const proj = path.join(home, '.claude', 'projects', mode.cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(proj, { recursive: true });
  const line = (type, content, n) => JSON.stringify({ type, uuid: `u${n}`, sessionId: 'smoke', message: { role: type, content } });
  fs.writeFileSync(path.join(proj, '11111111-2222-3333-4444-555555555555.jsonl'),
    line('user', 'Build the pitch deck.', 1) + '\n' + line('assistant', [{ type: 'text', text: 'Deck is drafted.\u001b[201~\u0003 Slide 5 is cropped.' }], 2) + '\n');
  await until('the session log is followed', () => msgs.some((m) => m.tab === tab && /^transcript-/.test(m.type) && JSON.stringify(m).includes('Build the pitch deck')), 45_000);
  const tabsBefore = msgs.filter((m) => m.type === 'tab-open').length;
  send({ type: 'handoff', tab, agent: 'claude', text: 'Check the deck for weak claims.' });
  await until('a hand-off opens a new tab', () => msgs.filter((m) => m.type === 'tab-open').length > tabsBefore, 45_000);
  const got = await until('the other agent gets the ask and the summary', () => {
    try { const d = fs.readFileSync(diary, 'utf8').split('\n').filter((l) => l.startsWith('data ')).map((l) => JSON.parse(l.slice(5))).join(''); return /Check the deck for weak claims\..*Build the pitch deck\..*Slide 5 is cropped/s.test(d) ? d : null; } catch { return null; }
  }, 60_000);
  const brief = got.slice(got.indexOf('Check the deck'));
  if (/[\x00-\x08\x0b-\x1f]/.test(brief)) throw new Error('the hand-off carried a control character or pressed Enter: ' + JSON.stringify(brief));
  if (!msgs.some((m) => m.type === 'composer-sent' && m.tab === tab)) throw new Error('the text box was not cleared after the hand-off');
}

// The phone view: its own listener, which answers only with its key and offers only reading, answering and messaging.
if (!WIN) {
  const R = `http://127.0.0.1:${RPORT}`;
  const get = (p, k) => fetch(R + p, { headers: k ? { 'x-key': k } : {} });
  if ((await get('/')).status !== 200) throw new Error('the phone page is not served');
  for (const p of ['/app.js', '/index.html', '/api/quit', '/ws', '/mcp/1']) if ((await get(p, RKEY)).status !== 404) throw new Error(`the phone listener serves ${p}`);
  if ((await get('/api/sessions')).status !== 403 || (await get('/api/sessions', 'wrong')).status !== 403) throw new Error('the phone listener answered without its key');
  const list = await (await get('/api/sessions', RKEY)).json();
  const mine = list.sessions.find((x) => x.tab === tab);
  if (!mine || mine.name !== 'Build the pitch deck.') throw new Error('the phone does not list the session: ' + JSON.stringify(list));
  if (list.sessions.some((x) => /steward/i.test(x.folder) )) throw new Error('the phone lists the Steward');
  const one = await (await get(`/api/sessions/${tab}`, RKEY)).json();
  if (!one.entries.some((e) => e.kind === 'assistant' && e.text.includes('Slide 5 is cropped'))) throw new Error('the phone cannot read the session');
  const post = (p, body, k = RKEY) => fetch(R + p, { method: 'POST', headers: { 'x-key': k, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if ((await post(`/api/sessions/${tab}/message`, { text: 'no key' }, '')).status !== 403) throw new Error('a message was accepted without the key');
  if ((await post(`/api/sessions/${tab}/message`, { text: 'From the phone: tighten slide 2.' })).status !== 200) throw new Error('the phone could not send a message');
  await until('a message from the phone reaches the session', () => { try { return fs.readFileSync(diary, 'utf8').includes('From the phone: tighten slide 2.'); } catch { return false; } });
  if ((await post(`/api/sessions/${tab}/input`, { data: 'rm -rf x\r' })).status === 200) throw new Error('the phone can type into the terminal');
  console.log('ok   the phone view lists, reads and messages, only with its key, and offers nothing else');
}

// While "claude" runs, nothing may be typed for you.
const before = screen.length;
send({ type: 'cd', tab, dir: tmp });
await until('typing into a running claude is refused', () => msgs.some((m) => m.type === 'toast' && /running/.test(m.text)));
if (screen.slice(before).includes('cd ')) throw new Error('a command was typed into claude');

send({ type: 'input', tab, data: '.exit\r' });
await until('claude exiting is noticed', () => last('mode')?.mode === 'shell', 45_000);

// Workspaces land in the per-user data folder for this platform.
send({ type: 'save-workspace', name: 'Smoke' });
const dir = WIN ? path.join(home, 'AppData', 'Roaming', 'claude-pane', 'workspaces') : path.join(home, 'Library', 'Application Support', 'claude-pane', 'workspaces');
await until('workspace file is written', () => fs.existsSync(path.join(dir, 'Smoke.json')));

const quit = await fetch(`http://127.0.0.1:${PORT}/api/quit?t=${token}`, { method: 'POST' });
await until('server stops when asked', () => quit.ok && srv.exitCode !== null, 10_000);
console.log('all good');
process.exit(0);
