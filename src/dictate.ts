// Dictation for the app's text box: speech to text on this computer, with whisper.cpp.
// The page records (hold Space, or the microphone button) and posts a WAV; this runs the `whisper-cli`
// program on it and answers with the words. Nothing is sent anywhere. The program is the user's to
// install (brew install whisper-cpp); the model is fetched once, into the data folder, the first time
// dictation is used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type http from 'node:http';
import { DATA_DIR, WIN } from './platform.js';
import { whisperCommand, whisperModel } from './prefs.js';

const MODELS = path.join(DATA_DIR, 'models');
const MAX_WAV = 40 * 1024 * 1024; // about twenty minutes of 16 kHz mono
const SIZES: Record<string, number> = { 'tiny.en': 75, tiny: 75, 'base.en': 142, base: 142, 'small.en': 466, small: 466, 'medium.en': 1500, medium: 1500, 'large-v3-turbo': 1600 };

/** The whisper.cpp program: the one named in prefs.json ("whisperCommand"), else the first found in the usual places. */
function program(): string | null {
  const named = whisperCommand();
  if (named) return fs.existsSync(named) ? named : null;
  const dirs = [...(process.env.PATH || process.env.Path || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin',
    path.join(os.homedir(), 'scoop', 'shims')].filter(Boolean);
  for (const name of ['whisper-cli', 'whisper-cpp']) for (const dir of dirs) {
    const p = path.join(dir, WIN ? `${name}.exe` : name);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ }
  }
  return null;
}

/** The model: a file path in prefs.json ("whisperModel"), or one of whisper.cpp's names (base.en unless prefs says otherwise). */
function model(): { file: string; name: string; fetchable: boolean } {
  const m = whisperModel() || 'base.en';
  if (path.isAbsolute(m)) return { file: m, name: path.basename(m), fetchable: false };
  const name = /^[\w.-]+$/.test(m) ? m : 'base.en';
  return { file: path.join(MODELS, `ggml-${name}.bin`), name, fetchable: true };
}

let fetching: Promise<void> | null = null;
let fetchFailed = '';
/** Fetch the model once (from the whisper.cpp project's files on Hugging Face). `done`: told how it ended, in words. */
function fetchModel(done: (text: string) => void): void {
  const m = model();
  fetchFailed = '';
  fetching ??= (async () => {
    const part = `${m.file}.part`;
    try {
      fs.mkdirSync(MODELS, { recursive: true });
      const r = await fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${m.name}.bin`);
      if (!r.ok || !r.body) throw new Error(`the download answered ${r.status}`);
      await pipeline(Readable.fromWeb(r.body as any), fs.createWriteStream(part));
      fs.renameSync(part, m.file);
      done('The speech model is ready. Hold Space in the text box, or click the microphone, to dictate.');
    } catch (e) {
      try { fs.unlinkSync(part); } catch { /* none */ }
      fetchFailed = `The speech model could not be downloaded (${(e as Error).message}).`;
      done(`${fetchFailed} Click the microphone to try again.`);
    } finally { fetching = null; }
  })();
}

/** Can dictation run right now? If only the model is missing, its download starts. `why`: for the person, when not. */
function ready(done: (text: string) => void): { ready: true } | { ready: false; why: string } {
  if (!program()) {
    return { ready: false, why: WIN
      ? 'Dictation runs on this computer with whisper.cpp, which is not installed. Install it (scoop install whisper-cpp, or a build from github.com/ggml-org/whisper.cpp with whisper-cli.exe on your PATH), then try again.'
      : 'Dictation runs on this computer with whisper.cpp, which is not installed. In a terminal: brew install whisper-cpp. Then try again.' };
  }
  const m = model();
  if (fs.existsSync(m.file)) return { ready: true };
  if (!m.fetchable) return { ready: false, why: `The speech model named in prefs.json is not there: ${m.file}` };
  if (fetching) return { ready: false, why: 'The speech model is still downloading. You will be told when it is ready.' };
  fetchModel(done);
  const mb = SIZES[m.name];
  return { ready: false, why: `Downloading the speech model${mb ? ` (${mb} MB)` : ''}, one time. It stays on this computer. You will be told when it is ready.` };
}

/** Whisper's markers for no speech ("[BLANK_AUDIO]", "(silence)", "[Music]") are not words anyone said. */
const clean = (out: string) => out.split('\n').map((l) => l.trim()).filter(Boolean).join(' ')
  .replace(/\[[^\]]*\]|\((?:silence|music|inaudible|blank[ _]audio|wind[^)]*|background[^)]*|[a-z]+ (?:noise|sounds?|playing)[^)]*)\)/gi, ' ')
  .replace(/\s+/g, ' ').trim();

function transcribe(wav: Buffer): Promise<string> {
  const bin = program(); const m = model();
  if (!bin || !fs.existsSync(m.file)) return Promise.reject(new Error('Dictation is not set up.'));
  const file = path.join(os.tmpdir(), `super-ui-dictate-${crypto.randomBytes(8).toString('hex')}.wav`);
  fs.writeFileSync(file, wav, { mode: 0o600 });
  // An English-only model takes English; any other works out the language itself.
  const args = ['-m', m.file, '-f', file, '-nt', '-np', '-l', m.name.includes('.en') ? 'en' : 'auto'];
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      fs.unlink(file, () => { /* gone already */ });
      if (err) reject(new Error('whisper.cpp could not read that recording.')); else resolve(clean(stdout));
    });
  });
}

/**
 * POST /api/dictate?check=1  → { ready } or { ready: false, why }, asked before recording starts so no
 *                              words are lost to a missing program or model.
 * POST /api/dictate          → body: a 16 kHz mono WAV. Answers { text } or { error }.
 * The caller has checked the window's token. `tell`: a line for every open window (the download ending).
 */
export function handleDictate(req: http.IncomingMessage, res: http.ServerResponse, check: boolean, tell: (text: string) => void): void {
  const json = (o: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  if (check) { req.resume(); json(ready(tell)); return; }
  const parts: Buffer[] = []; let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_WAV) req.destroy(); else parts.push(c); });
  req.on('end', () => {
    const wav = Buffer.concat(parts);
    if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF') { json({ error: 'That was not a recording.' }); return; }
    transcribe(wav).then((text) => json({ text }), (e: Error) => json({ error: e.message }));
  });
}
