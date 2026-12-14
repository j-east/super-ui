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
  /** Flags that start it pure: nothing of yours on top (no skills, plugins, servers or instruction files); none if it cannot. */
  pure?: string;
}

export const AGENTS: Record<AgentKind, Agent> = {
  // Pure: safe mode turns off CLAUDE.md, skills, plugins, hooks, MCP servers and custom agents; --strict-mcp-config also
  // makes the tab's own `claude` wrapper stand aside, so the app's note and record tool are not added either.
  claude: { name: 'Claude', command: 'claude', continueCmd: 'claude -c', resume: (id) => `claude --resume ${id}`, pure: ' --safe-mode --strict-mcp-config' },
  agy: { name: 'Antigravity', command: 'agy', continueCmd: 'agy -c', resume: (id) => `agy --conversation ${id}` },
  // OpenAI's Codex CLI: see codex.ts for how its log is read.
  // Pure: no plugins, apps (connectors), hooks or MCP servers; its few built-in skills stay. --no-daemon, because the
  // shared background server holds one set of feature settings for every Codex session and would ask to restart.
  codex: { name: 'Codex', command: 'codex', continueCmd: 'codex resume --last', resume: (id) => `codex resume ${id}`,
    pure: ' --no-daemon --disable plugins --disable apps --disable hooks -c "mcp_servers={}"' },
};

/** A saved or requested agent name, as a kind. Anything unknown is Claude (files can be edited by hand). */
export const agentOf = (x: unknown): AgentKind => (x === 'agy' || x === 'antigravity' ? 'agy' : x === 'codex' ? 'codex' : 'claude');
