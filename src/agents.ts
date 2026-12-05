// The agent harnesses a tab can run, and the commands the app types for each.
// Claude Code is the full citizen (the Registrar's tool and heads-ups, lanes, the Steward, session tools).
// Antigravity's CLI is followed and resumed like any session, but is started plain: the app adds
// nothing to its settings, so it has no Registrar tool. See agy.ts for how its log is read.
import type { AgentKind } from './procwatch.js';

export interface Agent {
  /** What people call it. */
  name: string;
  /** The command that starts a new session. */
  command: string;
  /** Carry on with the latest session in this folder. */
  continueCmd: string;
  /** Resume the session with this id. */
  resume(id: string): string;
}

export const AGENTS: Record<AgentKind, Agent> = {
  claude: { name: 'Claude', command: 'claude', continueCmd: 'claude -c', resume: (id) => `claude --resume ${id}` },
  agy: { name: 'Antigravity', command: 'agy', continueCmd: 'agy -c', resume: (id) => `agy --conversation ${id}` },
  // OpenAI's Codex CLI: see codex.ts for how its log is read.
  codex: { name: 'Codex', command: 'codex', continueCmd: 'codex resume --last', resume: (id) => `codex resume ${id}` },
};

/** A saved or requested agent name, as a kind. Anything unknown is Claude (files can be edited by hand). */
export const agentOf = (x: unknown): AgentKind => (x === 'agy' || x === 'antigravity' ? 'agy' : x === 'codex' ? 'codex' : 'claude');
