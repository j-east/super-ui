// The models each agent offers, for the New lane form's list. Read from what the agent itself keeps or
// prints, so the list follows the agent's own releases; nothing here is required, and the form always
// has "its default" and a free-text choice besides.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyPath, hasCodex } from './installed.js';

export interface Model { id: string; label: string }
export interface AgentModels { claude: Model[]; agy: Model[]; codex: Model[]; /** The model each agent starts on when none is named, where that can be read. */ defaults: { codex?: string } }

const SAFE = /^[\w.:/\-[\]]{1,80}$/;
/** Claude Code takes these aliases for its latest models; a full model name goes in by hand. */
const CLAUDE: Model[] = [{ id: 'fable', label: 'Fable' }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }];

/** Codex keeps the list it was last sent in ~/.codex/models_cache.json, and your default in config.toml. */
function codex(): { models: Model[]; def?: string } {
  if (!hasCodex()) return { models: [] };
  const dir = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  let models: Model[] = [], def: string | undefined;
  try {
    const list = JSON.parse(fs.readFileSync(path.join(dir, 'models_cache.json'), 'utf8')).models;
    models = (Array.isArray(list) ? list : []).filter((m) => m && m.visibility === 'list' && typeof m.slug === 'string' && SAFE.test(m.slug))
      .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999)).slice(0, 30)
      .map((m) => ({ id: m.slug, label: typeof m.display_name === 'string' ? m.display_name.slice(0, 60) : m.slug }));
  } catch { /* no cache yet */ }
  try { def = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8').match(/^model\s*=\s*"([^"\n]{1,80})"/m)?.[1]; } catch { /* no config */ }
  return { models, def };
}

/** Antigravity prints its list: `agy models`, one `id<TAB>name` per line. Asked for at most every ten minutes. */
let agyCache: { at: number; models: Model[] } | null = null;
function agy(): Promise<Model[]> {
  const bin = agyPath();
  if (!bin) return Promise.resolve([]);
  if (agyCache && Date.now() - agyCache.at < 600_000) return Promise.resolve(agyCache.models);
  return new Promise((done) => {
    execFile(bin, ['models'], { timeout: 10_000, windowsHide: true }, (err, out) => {
      const models = err ? [] : String(out).split('\n').map((l) => l.split('\t')).filter((p) => p.length >= 2 && SAFE.test(p[0]!.trim()))
        .slice(0, 40).map((p) => ({ id: p[0]!.trim(), label: p[1]!.trim().slice(0, 60) }));
      if (models.length) agyCache = { at: Date.now(), models };
      done(models);
    });
  });
}

export async function agentModels(): Promise<AgentModels> {
  const c = codex();
  return { claude: CLAUDE, agy: await agy(), codex: c.models, defaults: c.def ? { codex: c.def } : {} };
}
