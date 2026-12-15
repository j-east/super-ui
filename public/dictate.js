// Dictation into a tab's text box: hold Space, or click the microphone. The page records, the server
// turns the recording into words with whisper.cpp on this computer (src/dictate.ts), and the words go in
// at the cursor, live while you talk and once more, in full, when you stop. One recording at a time, across every tab.
const RATE = 16000;
const token = new URLSearchParams(location.search).get('t') ?? '';
const api = (q, body) => fetch(`/api/dictate?t=${token}${q}`, { method: 'POST', body }).then((r) => r.json());
const say = (text) => document.dispatchEvent(new CustomEvent('app-toast', { detail: text }));

let rec = null;      // the recording under way: { view, stream, ctx, node, chunks, cancelled }
let starting = null; // the view a recording is being set up for (asking the server, opening the microphone)
let wanted = false;  // false once stop was asked for while still starting
let isReady = false; // the server said the program and the model are there

export const dictating = (view) => rec?.view === view || starting === view;

function mark(view, state) {
  view.micBtn?.classList.toggle('rec', state === 'rec');
  view.micBtn?.classList.toggle('busy', state === 'busy');
  view.dictateNote = state === 'rec' ? 'Listening… let go of Space, or click the microphone, when you are done. Esc cancels.'
    : state === 'busy' ? 'Writing out what you said…' : '';
  view.updateComposer();
}

/** Start recording for this tab's text box. Resolves once it is recording (or could not). */
export async function startDictation(view) {
  if (rec || starting) return;
  starting = view; wanted = true;
  try {
    if (!isReady) {
      const r = await api('&check=1');
      if (!r.ready) { say(r.why); return; }
      isReady = true;
    }
    if (!navigator.mediaDevices?.getUserMedia) { say('This window cannot use the microphone.'); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch { say('Super UI has no access to the microphone. Allow it in System Settings, under Privacy & Security, Microphone.'); return; }
    if (!wanted) { stream.getTracks().forEach((t) => t.stop()); return; } // let go before it began
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx;
    try { ctx = new Ctx({ sampleRate: RATE }); } catch { ctx = new Ctx(); }
    await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    const mute = ctx.createGain(); mute.gain.value = 0; // the node only runs when it leads somewhere
    src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    const r = rec = { view, stream, ctx, node, chunks, sent: 0, pending: false };
    // Live words: every half second or so, what has been said so far is written out again and shown in
    // the box. Whisper hears a whole recording at a time, so each pass may reword the one before it.
    r.timer = setInterval(() => {
      if (rec !== r || r.pending) return;
      let n = 0; for (const c of chunks) n += c.length;
      if (n < ctx.sampleRate * 0.8 || n - r.sent < ctx.sampleRate * 0.4) return;
      r.pending = true; r.sent = n;
      api('&partial=1', wav(resample(chunks, n, ctx.sampleRate)))
        .then((out) => { if (rec === r && out.text) view.setSpoken(out.text, false); }, () => { /* the last pass will say */ })
        .finally(() => { r.pending = false; });
    }, 250);
    mark(view, 'rec');
    if (!wanted) void stopDictation();
  } finally { starting = null; }
}

/** Stop and write out what was said. `cancel`: throw the recording away. */
export async function stopDictation(cancel = false) {
  wanted = false;
  const r = rec;
  if (!r) return;
  rec = null;
  clearInterval(r.timer);
  r.node.disconnect(); r.node.onaudioprocess = null;
  r.stream.getTracks().forEach((t) => t.stop());
  const rate = r.ctx.sampleRate;
  void r.ctx.close();
  const view = r.view;
  let n = 0; for (const c of r.chunks) n += c.length;
  if (cancel || n < rate * 0.3) { view.setSpoken('', true); mark(view, ''); return; } // thrown away, or a tap, not speech
  mark(view, 'busy');
  try {
    const out = await api('', wav(resample(r.chunks, n, rate)));
    view.setSpoken(out.text || '', true);
    if (out.error) say(out.error);
    else if (!out.text) say('No words were heard.');
  } catch { view.setSpoken('', true); say('Dictation could not reach the app.'); }
  mark(view, '');
}

export function toggleDictation(view) {
  if (rec?.view === view || starting === view) return stopDictation();
  if (rec || starting) return; // another tab is recording
  return startDictation(view);
}

/** One Float32Array at 16 kHz (straight-line resampling: speech has nothing up where that matters). */
function resample(chunks, n, rate) {
  const all = new Float32Array(n);
  let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
  if (rate === RATE) return all;
  const out = new Float32Array(Math.floor(n * RATE / rate));
  const step = rate / RATE;
  for (let i = 0; i < out.length; i++) {
    const x = i * step, a = Math.floor(x), b = Math.min(a + 1, n - 1);
    out[i] = all[a] + (all[b] - all[a]) * (x - a);
  }
  return out;
}

/** 16-bit mono WAV. */
function wav(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
