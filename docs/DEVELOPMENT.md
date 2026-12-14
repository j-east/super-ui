# Building and hacking on Super UI

Everything a developer needs: building from source, how the pieces fit, and the test loop. For what the app
does and how to install it, see the [README](../README.md).

## Build from source on macOS

Requirements: macOS 13 or later, [Node.js](https://nodejs.org) 20+, Xcode command line tools
(`xcode-select --install`), and [Claude Code](https://claude.com/claude-code).

```sh
git clone https://github.com/j-east/super-ui.git
cd super-ui
npm install
npm run build:app
```

That builds `Super UI.app`, installs it in `~/Applications` and registers it with Spotlight.
Open it like any other app.

To build a self-contained copy for another Mac (Node and everything else bundled, nothing to install):

```sh
npm run dist        # zip lands in dist.noindex/release/
```

Without a Developer ID the result is ad-hoc signed, so the other Mac will need right-click → Open the
first time. Set `SIGN_ID` (and `NOTARY_PROFILE`) to sign and notarize; see `scripts/build-app.sh`.

## Build the Windows version

To build it yourself, on Windows or macOS: `npm install && npm run dist:win`. The installer lands in
`dist.noindex/electron/`.

If the build stops on Windows with "Cannot create symbolic link: A required privilege is not held by the
client", turn on Developer Mode (Settings → System → For developers) or build from an administrator
shell, then run it again.

Each tab runs PowerShell (PowerShell 7 if you have it, otherwise the one that ships with Windows). Known
gaps: tab labels and the Registrar need the native `claude.exe` install (not the npm one), and WSL sessions
are not detected.

## How it works

```
┌──────────────────────────── Swift app (WKWebView windows, menus, notifications)
│
│   ┌──────────────────────── page: transcript, tabs, inbox, xterm.js
│   │        ▲ websocket (127.0.0.1, token + origin checked)
│   │        ▼
│   └── Node server ── one pty per tab ── your login shell ── claude
│            │
│            └── follows ~/.claude/projects/…/<session>.jsonl for the transcript
```

- **`electron/`** The Windows host (Electron). Same job as `native/`, and it runs on macOS too
  (`npm run electron`), which is how it gets tested without a PC.
- **`native/`** The macOS shell: windows, menus, notifications, quit warnings. It starts the server and
  stops it when the app quits.
- **`src/`** The server. `tab.ts` owns a shell in a pty and a headless copy of its screen. `procwatch.ts`
  notices when `claude` (or `agy`, or `codex`) starts in it, `transcript.ts` follows that session's log, `screen.ts` reads
  dialogs off the screen, `labeler.ts` writes tab labels, `registrar.ts` keeps the per-project record
  and `recordtool.ts` serves it to sessions.
- **`public/`** The page, in plain JavaScript modules with no build step.

Development loop: `npm run build:app` once, then `⌘R` picks up changes to `public/`. Changes to `src/` or
`native/` need `npm run build:app` again and an app restart. `npm run dev` runs the server alone and opens
it in a browser window.

`npm run smoke` runs the server end to end against a stand-in for Claude Code: a shell starts, its folder is
tracked, commands are typed, a running `claude` is noticed. GitHub Actions runs it on Windows on every push
and builds the installer; pushing a tag like `v0.3.0` publishes a Release.

## How a session reads the Registrar's record

The Registrar watches sessions; a session can also look things up for itself. In the app's tabs, `claude`
is a shell function (zsh and PowerShell) that starts Claude Code with three extra flags:

- `--mcp-config <file>`: a read-only tool, `check_record`, served by the app on 127.0.0.1. The file lives
  in the app's data folder, one per tab, and is deleted when the tab closes.
- `--append-system-prompt`: a few sentences saying the tool exists and when it is worth calling.
- `--allowedTools mcp__registrar__check_record`: that one tool runs without a permission prompt.

`check_record` returns the decisions on record for the project and one line per other open session. It is
a plain read of the stored record, with no model call. Nothing is written into the project or `~/.claude`.

The flags are added only when a session starts. `claude update`, `claude mcp list`, `claude -p` and
`--help` pass through untouched, and so does everything if you already have your own `claude` alias or
function. In bash, fish or any other shell, `claude` is plain Claude Code without the tool.

## How a heads-up reaches a session

The Registrar's pass can also return `notices`: something one session learned that another should know.
Each becomes a note in the project record, addressed to one session and marked waiting.

Delivery uses a Claude Code hook, not typing. Each tab gets a small settings file in the data folder
(`mcp/<tab>.settings.json`) holding one `UserPromptSubmit` hook, and the `claude` function passes it with
`--settings`. When you send a message, the hook runs `curl` against `/notes/<tab>` on our port with the
record tool's token; whatever comes back, Claude Code attaches to your message as context.

- At most two notes go out per message, newest first; taking them marks them told, so each goes once.
- A note not delivered within a day is dropped.
- The text starts with "Registrar heads-up", which is how `transcript.ts` finds it in the session log
  and shows "The Registrar told this session: ...".
- If you pass your own `--settings`, the function steps aside and the session gets no tool and no hook.

## Lanes: sessions under one tab

A tab has a `group` (its own id by default). Tabs that share a group are one row in the list on the
left, and the strip across the top lists them. A lane is a tab opened into another tab's group.

Sessions open lanes with a second tool on the record tool's endpoint, `open_lane {lane, charter, prompt}`;
you open one with the + on a tab row or on the strip (the page sends `new-lane`), which goes through the
same `openLane`:

- The server opens a tab in the asking tab's group and folder and types `claude`.
- The charter reaches the lane in its launch note (`CLAUDE_PANE_NOTE`), next to the note about the tools.
- The prompt is handed to `Tab.deliver`, which types it once Claude is up, the screen has settled and no
  dialog is showing, then presses Enter. Startup time and a dialog on screen do not count against it; a
  message typed and then not found in the conversation log (a trust question swallowed it) is typed again,
  up to three times; one that cannot be delivered in ten minutes comes back to the page as `pending-lost`
  and lands in the tab's text box. The page shows a "Waiting to send" note while it is held. Hand-offs,
  restarts (`then`) and the Steward's tray use the same path.
- Asking for a lane that is already open under that tab sends the prompt to the existing one.
- A lane you opened yourself is told to its parent as a heads-up (`headsUp` in server.ts, on the same
  `/notes/<tab>` hook the Registrar's notes use), with your next message there.
- Unlike `check_record`, `open_lane` is not pre-approved: Claude Code asks you the first time.

**Send to** (`sendTo` in server.ts) opens the other agent as a lane of the sending tab, named after the
ask (`review`, `second-opinion`, `carry-on`, else the agent), sends it the brief, and gives the parent the
same heads-up. From a lane, the Send to menu offers "Back to the main session" (`send-back`): the lane's
ask and what you chose of its conversation go into the group's main tab as a message, and that tab is
focused. In the tab list, clicking a row activates the main session; each lane under it has its own row.

Workspaces save each tab's `id`, `group`, `lane` and `charter`, so a reopened workspace puts lanes back
under their tab and gives each its charter again. Dragging a row to another window moves its lanes too.

## Closed tabs and Clean up

`src/later.ts` keeps `later.json` in the data folder: one entry per Claude tab you closed (session id,
folder, label, what was left, the workspace it was closed in). Each window is sent the entries for its
workspace. On close, one queued headless Sonnet call writes the entry's digest (`outcome`, up to three
`loose` ends). An entry whose digest finds no loose ends is removed at once, so the tray ("Unfinished" on the page) holds only sessions that left something open or are still being read. `later-wrap` (`wrapUp`) appends every loose end as a checkbox line to `todo/loose-ends.md` in the folder most of those sessions ran in, empties the tray, and sends the Steward a request to consolidate that file. `later-schedule` writes the same file, then drafts a request into the Steward to put time on the calendar; the app has no calendar code of its own, the Steward session uses whatever calendar tool Claude Code has. How you like time scheduled is free text in `prefs.json` (`src/prefs.ts`). Dismissing removes the entry; Reopen opens a tab with `claude --resume`. An entry
also drops off by itself when its session is open again by any route. Session logs are never touched.

Clean up (`cleanup-review`) sends one headless Sonnet call with an excerpt of every open Claude tab in
the window and gets back done / nearly / active plus one sentence on what is left. A row comes ticked
only when the answer is done or nearly and the tab is neither working nor waiting on a prompt. If the
call fails, or `CLAUDE_PANE_NO_LABELS` is set, the rows come back unticked. `cleanup-apply` closes the
ticked tabs and stores each one's sentence with its entry.

## Find a session

`src/findsession.ts`. The start screen's search box sends `find-session`; the server starts one
headless `claude -p --model sonnet` with only Grep, Glob and Read, in the folder holding the logs of
the workspace's project folders (all of `~/.claude/projects` for a window that is not a workspace).
It is given the candidate list (id, date, title) and replies with up to five ids; ids not on the list
are dropped. The same folders scope the "Resume a session" list (`workspaceFolders` in `server.ts`).

## The Steward

`src/steward.ts`. A Steward runs in its own folder (`steward/<workspace>` in the data folder, `stewardDir`), so its logs stay out of the project's; the workspace's folders are passed with `--add-dir`. On the page the Steward is a panel on the right (`#steward-dock` in `app.js`, a `Pane` of its own outside the `panes` list), not a row in the tab list. Underneath, a tab with `role: 'steward'` is an ordinary Claude Code session started with a
different launch note (`STEWARD_NOTE`, in place of the usual one) and offered five more tools on the
tab's MCP address: `list_sessions`, `read_session`, `open_session`, `close_sessions`,
`reopen_session`. The server implements them in `stewardTool` (`server.ts`) and answers them only for
a Steward tab. Handles are `T<tab id>` for open tabs and `C<id>` for the Closed list.

The shell function passes `--allowedTools "$CLAUDE_PANE_ALLOW"`, which for the Steward names every
tool except `close_sessions`, so closing tabs goes through Claude Code's own permission prompt.
`open_session` types its brief and sends it once the session is up, and the tab is marked
(`by: 'steward'`, saved with the workspace) so the tab list shows which ones the Steward opened. The Steward keeps Claude Code's normal tools (it
writes lists and edits instruction files); that it hands real work to other sessions is its brief,
not a tool restriction. One Steward per window, saved with the workspace; it is left out of the
Registrar, Clean up and the Closed list.

## Session tools

`queueRestart` in `server.ts` waits until the tab's Claude has been idle for three seconds, sends it
SIGTERM (Claude Code exits cleanly and the shell prompt returns), then types `claude --resume <id>`
(reload) or `claude` (fresh) and, if given, sends a first message. The Session menu's Reload calls it
directly; sessions reach it through the `restart_session` tool on the tab's MCP address, which is not
pre-approved, so Claude Code asks before a session restarts itself. Hand off types a prompt asking
for a handoff document followed by a `restart_session` call with mode `fresh`. Split opens a sub-tab
in the same group running `claude --resume <id> --fork-session`.

## Other agents: Antigravity and Codex

A tab's agent is whatever agent process is the child of its shell: `procwatch.ts` recognises `claude`,
`agy` and `codex` and reports which (`kind`). Everything past that point works on display entries, so a second
agent needs three things, all in `src/agy.ts` for Antigravity:

- **Which conversation.** `agy` holds `~/.gemini/antigravity-cli/presence/<id>.lock` open for the
  conversation it is on. `AgyLocator` lists the process's open files (`lsof`) every 1.5 s and takes the id
  from that, so two sessions in one folder are never mixed up and `/clear` is followed. Without `lsof`
  (Windows, untested) it falls back to `cache/last_conversations.json`.
- **Where the log is.** `brain/<id>/.system_generated/logs/transcript_full.jsonl`, one JSON line per
  finished step, appended as the session runs.
- **How lines read.** `agyParser()` turns `USER_INPUT`, `PLANNER_RESPONSE` and tool-result steps into
  the same entries `transcript.ts` makes. Results carry no id; they follow their calls in order.

`TranscriptFollower` takes the locator and the parser as arguments. `screen.ts` reads Antigravity's
dialogs with `dialog('agy')`: `>` for the cursor, a `↑/↓ Navigate` line required below, rows picked with
arrow keys. `agents.ts` holds the commands typed per agent (`agy`, `agy -c`, `agy --conversation <id>`).
A saved tab, and an Unfinished tray entry, records `agent: "agy"` so it is resumed with the right one.

**The Registrar in Antigravity** (`src/agyplugin.ts`). Antigravity has no `--mcp-config`: an MCP server
is either global (`~/.gemini/config/mcp_config.json`, which the app never edits) or part of a plugin,
and a project's `.agents/plugins.json` may not point outside the project ("escapes workspace root").
So the plugin goes in the project, and only when the user clicks Connect in the Session menu:
`.agents/plugins/super-ui-registrar/` with `plugin.json`, `mcp_config.json`, `hooks.json`, `bridge.mjs`,
`note.txt` and a `.gitignore` of `*`. `bridge.mjs` runs under the app's Node. As the MCP server it
passes each JSON-RPC line to the tab's own `/mcp/<tab>` address, which it reads from the file named in
`CLAUDE_PANE_MCP` (the tab's shell has it, agy and its children inherit it). As the hook it injects the
launch note at `SessionStart` and the tab's waiting heads-ups at `PreInvocation`. With no such variable
(agy run outside the app) it lists no tools and injects nothing. An Antigravity tab is offered
`check_record` and `restart_session`, not `open_lane`. Three things learned the hard way: agy sends
`server/discover` before `initialize` and drops a server that answers it with an error (the bridge
answers `{}`); it connects plugin MCP servers as the first message goes out, so the first turn's tool
list lacks them (waiting in the hook does not help); and the model reaches the tool through
`call_mcp_tool`, which the log reader unwraps. A connected project's copy is refreshed when agy starts
there, since a new build can move Node.

**No global edits.** The app writes to its own data folder and, on request, into the project. It does
not write under `~/.claude` or `~/.gemini` (one exception, off by default: see Accounts), and avoids causing such writes: the trust question is
answered automatically for Claude Code only, because Antigravity saves a yes in its global settings.

**Codex** (`src/codex.ts`). Codex writes `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`
(default `~/.codex`), one JSON line per item: `session_meta` first (id, cwd), then `response_item` lines
for the conversation and `event_msg` lines for its own screen, which are skipped along with its
bookkeeping lines. It does not say which file a process writes, so `CodexLocator` takes the id from a
`codex resume <id>` command line, else the newest log for the tab's folder written since codex started
that no other tab has claimed. `codexParser()` reads message, reasoning, function_call and
function_call_output items; `exec_command` results lose the Chunk ID / exit code header Codex puts in
front of them, and `apply_patch` calls are summarised by the files they touch. `screen.ts` reads Codex's
questions with `dialog('codex')`: `›` for the cursor, numbered rows, no rule above (the question is the
indented block under the last line of the conversation), a key-hint line below required ("Press enter
to confirm or esc to cancel"), rows picked with arrows. Its input box sits between two rules like Claude
Code's, with `›` and a dim placeholder, so the text box and auto-fit needed only that character. A tab
with a question showing counts as idle even while Codex keeps redrawing. Checked against Codex 0.174,
with a local model: `codex --oss --local-provider ollama -m <model>` needs no OpenAI account, or set
`model_provider = "ollama"` and `model` in `~/.codex/config.toml` so plain `codex` and `codex resume`
use it. Not done for Codex: the Registrar tool (Codex takes `-c mcp_servers...` overrides, so it is
possible), lanes, Split in two.

Antigravity and Codex sessions cannot open lanes themselves (no `open_lane`), but Send to opens either as a lane. Past Antigravity and Codex sessions are not in Resume or
Find a session. Names in the code still say "claude" where they mean "an agent" (`claudeRunning`,
`mode: 'claude'`).

## The `super-ui` / `sui` command

`bin/sui` (copied into the app as `Contents/Resources/bin/sui`, with `super-ui` as a link to it) opens the app on a folder. With the app
running it POSTs `/api/open` with `{cwd, mode: 'window', workspace}`; `launchAt` in `server.ts` finds the
folder's workspace (`workspaceFor`: a saved workspace with a tab in that folder, else one below it, else (only when the folder has no conversations of its own) one above it,
newest first, never ~) and either raises the window it is open in, or asks the host for a new window. In app
mode the server cannot open windows, so it prints `[host] new-window <id>` on stdout; `native/main.swift`
and `electron/main.cjs` watch for that line and open a window with that id, whose first connect finds its
workspace (or folder) waiting in `pendingWorkspace` / `pendingCwd`. With the app not running, `sui` writes
`launch.json` in the data folder and starts the app; `takeLaunch` (`instance.ts`) reads it once at startup,
ignoring anything older than a minute, and the first window to connect opens what it asked for instead of
the usual starter tab. `mode: 'tab'` (the default, used by a second `claude-pane` launch) is unchanged. The app offers to link the
command into `/usr/local/bin` on first launch (`offerCommand` in `main.swift`, remembered in UserDefaults) and
from the Super UI menu (`installCommand`): a plain symlink first, then `osascript … with administrator privileges`.

## Restart to apply, and reopening windows

`updates.ts` (app mode only) looks every 4 s at `build/`, `public/` and the hosting app's program file, and
compares them by content with what was there at startup. A difference in `build/` or the host is `'app'`, in
`public/` alone `'page'`; the windows get `update-ready` and show a card. `apply-update` for a page change
sends every window `reload`. For an app change the server writes `windows.json` (`openwindows.ts`: each
window's id, workspace and tab records) with `restart: true` and prints `[host] restart`. The host asks
first if a session is mid-task, then quits and starts again (`restart()` in `main.swift`, which also keeps
each window's frame by id in UserDefaults; `app.relaunch()` in `electron/main.cjs`).

`windows.json` is otherwise kept current by `autosave`. At startup `takeOpenWindows` reads it once. With a
fresh restart mark (two minutes) the first window to connect takes its own record (or the first) and the
rest are asked for with `[host] new-window <old id>`, restored from `pendingRestore` when they connect. With
no mark, the first window gets `reopen-offer` and a dialog; nothing is written to `windows.json` until it is
answered. Started by `sui` (`launch.json`), neither happens.

## Sessions running outside the app

`outside.ts` reads Claude Code's own `~/.claude/sessions/<pid>.json` (pid, session id, folder, idle or busy)
for interactive sessions that are alive and not in one of our tabs. `outsideFor` in `server.ts` keeps the
ones in or under a folder a window has a tab in (never the home folder), plus any whose conversation is
also open in a tab there (`also`). Windows get `outside-sessions` on connect and when it changes (15 s look).
`adopt-sessions` ends each named pid with SIGTERM after checking it is still that session and still a claude
process, then resumes the conversation with `restoreTab`. A live process cannot be moved between terminals,
which is why it is end-and-resume.

## Accounts

`src/accounts.ts`, and `public/accounts.js` for the picker, the dialog and the tab marks. An account is a
name and a Claude Code configuration directory (`CLAUDE_CONFIG_DIR`): one directory holds one login, its
settings and plugins, its session logs (`projects/`) and its running-session records (`sessions/`). The
main account is `~/.claude` (or whatever `CLAUDE_CONFIG_DIR` the app itself was started with) with
nothing set; the rest are in `prefs.json` (`accounts`, `defaultAccount`, `mainAccountName`,
`accountLimits`) and live in `~/.claude-accounts/<name>`, made on add and never deleted.

- A tab carries `configDir` ('' for main). A tab opened on an account has the variable in its shell's
  environment from the start; a tab whose shell is already up is switched by typing `export
  CLAUDE_CONFIG_DIR=…` (or `unset`) in front of the command (`launchUnder` in `server.ts`). Workspace
  records, the Closed list and `windows.json` save `configDir`, so a restore goes back to the same account.
- Every reader takes the directory: `projectDirFor`, `sessionIdForPid`, `findTranscript` (`transcript.ts`),
  `ProcWatch`, `outside.ts`, `setup.ts` (recents and past sessions span all accounts), `findsession.ts`.
  If a `claude` in a tab turns out to be running under another known account (an alias that sets the
  variable), the tab follows the account whose `sessions/<pid>.json` names that process (`startedUnder`).
- Headless calls (`labeler.ts`: labels, digests, the Registrar, Find a session) are started by the server
  with its own environment, so they run on the main account.
- Limits: `limitHit` in `transcript.ts` reads the line Claude Code writes into the session log when a
  usage limit stops a turn: an assistant line marked `isApiErrorMessage` (model `<synthetic>`), `error`
  `rate_limit`, with Claude Code's own sentence. The sentences were read out of the 2.1.346 program:
  "You've hit your limit", "You've hit your usage limit", "You've hit your session limit", "You've hit
  your monthly spend limit", "Usage limit reached", "spend limit reached", each followed by
  " · resets <when>". When an update rewords them, that function is the place to fix.
  `limitSeen` (`server.ts`) records it per account (`noteLimit`) and sends the tab `account-limit`.
  The line's shape (top-level `isApiErrorMessage: true` and `error`, the sentence in `message.content`)
  is confirmed from a real log; the `rate_limit` value and the sentences are not, no real one was to hand.
- A login that ran out is its own case: `loginExpired` matches `error` `authentication_failed` (the real
  line: "Login reached its time limit · Please run /login") and `limitHit` refuses it. `loginSeen` marks
  the account (`accountLoginExpired` in `prefs.json`, kept until cleared), the tab gets `account-login`,
  and `pickAccount` leaves the account out. It is cleared when a tab on that account logs a real assistant
  line dated after the expiry (`replied` in the follower, `login-back` from the tab).
- Antigravity and Codex accounts are the second half of `accounts.ts`, kept apart from Claude's: same
  prefs list with an `agent` on each entry, no limits, no default. Codex's folder is its `CODEX_HOME`
  (untested with two real logins). Antigravity has no such setting (`--gemini_dir` and `--app_data_dir`
  are accepted but the login ignores them, checked on agy 1.5.30), so its folder is a `HOME` for `agy`
  alone, with the real home folder linked in by `linkHome` except `Library` (no keychain is found, so
  agy stores the login in a file under the account) and `.gemini`. A second real login was verified this
  way on a Mac.
- For those two the variables go on the command (`startCmd` in server.ts, `withEnv`), never in the tab's
  shell, and the reading side takes no account: `agy.ts` and `codex.ts` look for a session in every
  account's folder. A tab's `agentDir` is set when the app starts the agent and corrected from where the
  log turns out to be (`accountOfLog`); a session is resumed under the account its log is in.
- `pickAccount` is Auto: open Claude tabs per account, plus ten for a limit in the last hour; accounts
  never logged in to are left out; ties go to the default account.
- "Continue on" (`continueOn`) is Send to with Claude as the agent and another account. Moving the
  conversation itself (`moveSession`: copy `<id>.jsonl` to the same project folder under the other
  account, end the session, `claude --resume <id>` there) is only offered when `prefs.json` has
  `"accountMove": true`. It is the one place the app writes inside a Claude Code directory, and it has
  only been run against the stand-in agent, not two real logins.

## Releasing, and how a copy hears about it

Two kinds of update notice, both in `src/`:

- `updates.ts` watches the app's own files under it. A rebuild while the app runs (you, or a session
  editing Super UI) shows the "Super UI was updated" card: reload the windows, or restart with every tab
  back. It is for people hacking on the app.
- `newversion.ts` asks GitHub's releases API, 20 seconds after start and then every 12 hours, in the
  installed app only (`CLAUDE_PANE_APP=1`), whether the latest release is newer than `package.json` says.
  If so, every window gets a `new-version` message and shows the bar under the toolbar, with the
  command for the way this copy was installed (a Homebrew Caskroom folder, a Scoop apps folder in the
  program path) or a download link, and the release notes. "Skip this version" goes in `prefs.json`;
  the × hides it until the next start. The request carries no account, no token and a generic client
  name.

To release a version:

1. Bump `version` in `package.json`, commit, tag `vX.Y.Z` and push the tag. GitHub Actions
   (`.github/workflows/windows.yml`) builds the Windows installer and portable zip, smoke-tests them,
   and creates the Release with them attached.
2. On the Mac, `SIGN_ID=… NOTARY_PROFILE=… npm run dist` and attach `dist.noindex/release/Super-UI-X.Y.Z-arm64.zip`
   to that Release (`gh release upload vX.Y.Z <zip>`).
3. `node scripts/packaging.mjs` writes the package-manager manifests under `packaging/` with the
   checksums of the released files: the Homebrew cask, the Scoop manifest and the winget manifests.
4. Copy `packaging/homebrew/Casks/super-ui.rb` into the tap repo (`j-east/homebrew-tap`, `Casks/`) and
   `packaging/scoop/super-ui.json` into the bucket repo (`j-east/scoop-bucket`, `bucket/`), commit and
   push. Users then get it with `brew upgrade --cask super-ui` and `scoop update super-ui`.
5. winget is a pull request to `microsoft/winget-pkgs` per version
   (`wingetcreate submit packaging/winget/manifests/j/j-east/SuperUI/X.Y.Z` does it); an unsigned
   installer is accepted, but SmartScreen still warns on install. Homebrew's own cask repo wants a
   project with about 75 stars or 30 forks first, so the tap is the way in until then.

## Environment switches

| | |
|---|---|
| `CLAUDE_PANE_NO_LABELS=1` | No tab labels and no Registrar (nothing is sent to `claude -p`) |
| `CLAUDE_PANE_NO_REGISTRAR=1` | No Registrar and no `check_record` tool; labels stay on |
| `CLAUDE_PANE_SHELL` | Shell to run in each tab instead of your login shell |
| `CLAUDE_PANE_NO_UPDATE_CHECK=1` | No check of GitHub for a newer release (no update bar) |
