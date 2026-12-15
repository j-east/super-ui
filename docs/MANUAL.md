# Super UI manual

The long version: every button, menu, card and shortcut, section by section. The [README](../README.md)
is the short one.

## What it feels like

**Write in a real text box.** Where the agent's input line would be, there is an ordinary text box:
click to place the cursor, select and edit as anywhere else, Shift+Enter for a new line, Enter to send.
It is the same box for Claude and for Antigravity. Type `/` or press the up arrow in an empty box and you
are in the agent's own input line, with its menus and history. The **✎ Text box** switch turns it off.

If the agent's own line already has text in it, clicking **✎ Text box** moves that text into the text box.
When it cannot (a `/` command, a collapsed paste, an open question), a note says why.

**Dictate.** Hold Space in the text box and talk; your words appear at the cursor as you speak, and are
tidied once more when you let go. Or click the microphone beside the box, speak, and click it again. Esc
throws a recording away. Your voice is turned into text on your own computer by
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) and goes nowhere else, so it works the same for every
agent. Install it once (`brew install whisper-cpp`, or `scoop install whisper-cpp` on Windows); the first
time you dictate, the app downloads the speech model (142 MB). To use another model, set `"whisperModel"` in
`prefs.json` in the app's data folder to one of whisper.cpp's names (`small.en`, `small`, `large-v3-turbo`)
or to the path of a model file. Models without `.en` work out the language themselves.

**Tabs that name themselves.** No more wall of tabs called `claude`. Each session writes its own label,
like "Pricing page redesign" or "Fix login bug", and keeps it current as the work moves on. They sit in a
tidy list down the left side, with a colored dot that tells you who's working, who's done, and who needs you.

**Questions come to you.** When Claude needs a decision, it shows up as a card with every option spelled
out. Click one. Done. No squinting at a terminal to find option 4.

**One inbox for everything.** Press `⌘I` and see every session at once: who's asking you something, who's
finished, who's still going. Answer questions right from the list.

**Side by side.** Split the window and watch two sessions at once, or four in a grid: the Split button steps from one pane to two to four and back.

**Back and forward.** The `‹` and `›` buttons by the tab list (`⌘[` and `⌘]`) walk the sessions you have
been in, like a browser's history: back to the one before this, forward to the one you came from. Going
somewhere else by any other means starts from there.

**Pick up where you left off.** Every window becomes a workspace as you use it: it names itself after
the project and saves itself as tabs come and go. Close it, reopen it tomorrow, and every conversation
resumes. The Workspaces list shows every one you have, open or not: one open in another window says so,
and **Show** brings that window to the front; the one you are in offers **Reopen** for any of its sessions
that are closed. A workspace the app named itself is dropped once eight newer ones exist, unless it holds
two or more conversations; rename it to keep it for good. Closed a tab by accident? `⌘Z` brings it back. And when Claude Code asks whether you trust a
folder you already said yes to in the app, the app answers for you and says so.

The app keeps the last few versions of each workspace. If one ever comes back empty or unreadable, opening it
offers the version before, with the conversations it held listed.

Open the app after quitting and it offers to reopen the windows you had, each conversation resumed. (Started
with `super-ui` from a terminal, it opens what you asked for and doesn't ask.) And if you change Super UI
itself while it runs, by hand or with the Steward, a card offers **Restart to apply**: the app restarts and
every window comes back where it was. A change to the page alone only reloads the windows.

If Claude Code is already running in a terminal window in a folder a Super UI window works in, a card says so
and offers to move it here: the session is ended in its terminal and its conversation resumed in a tab, after
which the terminal window is safe to close. Nothing is moved unless you click, and sessions in other folders
are left out of it.

**Lanes.** A piece of work that belongs in its own focused session gets a lane: a session opened beside
the one you are in, in the same folder. The tab on the left stays one row; its sessions line up across the
top, and clicking the row takes you back to the main one. A session can open a lane itself, or you open
one with the **+** on a tab (or on the strip, or Session → New lane) and write the task. The form lets you
pick which installed agent runs it (Claude, Antigravity or Codex) and its model. **Pure** starts Claude or
Codex with nothing on top: none of the skills, plugins, MCP servers and instruction files on your computer,
and nothing from Super UI either, no charter and no preamble, only the task you wrote. Leave the task empty
and the session opens with nothing said to it, for you to drive. It suits a focused job that needs only the
files in the folder, or a clean look at how the agent behaves on its own. A
Claude session can do the same when you ask it to ("use Codex to check this"), and can pass a larger
request to the Steward. A session that opens a lane is told each time that lane stops, with the end of its
reply, and can send it the next step, so it can keep a lane going until the task is done. After 20 reports
in a row the app stops waking it until you type to either one yourself. The lane starts on
its own: the agent is started and the task is sent as its first message, after any "trust this folder?"
question is answered, and the message is typed again if that question swallowed it. **Send to** another
agent (Antigravity, Codex, or another Claude) opens as a lane too, so the main session hears about it with
your next message there and treats it as a subtask in hand elsewhere; from the lane, **Send to → Back to the
main session** carries its result back and brings that tab to the front.

**Close tabs without leaving loose ends.** Closing a tab says "this is no longer in progress". The app
reads the session as it closes. If nothing was left open, the tab is simply gone. If it left loose ends
(something to send, check or decide), it waits in an **Unfinished** tray under your tabs until you
reopen it, dismiss it, or press **Consolidate**. That empties the tray into `todo/loose-ends.md` in
your project and hands the list to the Steward, which merges duplicates, strikes what is already done
and tells you what is left. Or press **Schedule time for these** and the
Steward puts blocks on your calendar to finish them, through whatever calendar connection your Claude
Code has (Google Calendar, another MCP server or a skill). It shows you the blocks first. When the tab list gets long,
**Tidy tabs** reads your open sessions and shows them with checkboxes. The ones that look finished come
ticked. You decide, then close them in one click. Sessions that are working or waiting on you are never
ticked for you.

**Session tools.** The **↻ Session** button holds the things that keep coming up. *Reload* restarts
Claude and resumes the same conversation, so a new skill, MCP server or setting is picked up without
losing your place. *Hand off and start fresh* has the session write a handoff document, then restarts
clean and reads it. *Split in two* opens a copy of the conversation beside it, so each can take one
direction. A session can also ask for its own reload when it has just installed something.

## The Registrar: no boss, perfect memory

Most multi-agent tools put an "orchestrator" in charge: one AI that hands out work to the others. We think
that's the wrong shape. A manager AI becomes a bottleneck, forgets things, and takes you out of the
driver's seat.

Super UI does the opposite. **You** start a session when you have something to do, and close it when it's
done. Nobody is in charge but you.

What the app adds is a **Registrar**: a quiet observer that reads what your sessions are doing and keeps
the record. Think of the records office at a great research lab. It doesn't tell anyone what to work on.
It just knows what everyone has done.

- **In flight:** one plain sentence on what each session is doing right now.
- **Decisions on record:** the lasting choices your sessions have made, kept per project, even after you
  close the tab. What got built, which tools were picked, where things live.
- **Prior art:** when a session starts redoing something that already exists, or doing it a different
  way, the Registrar raises a flag and drafts a note. One click drops the note into that session. You
  decide whether to send it.

Sessions can also check the record themselves. Every Claude you start in the app gets one extra,
read-only tool: before it builds something new, it can ask what has already been decided. Your request
always comes first; the lookup happens only when the session thinks it needs one.

And when one session learns something another should know (a meeting date, a changed plan, an answer
from a client), the Registrar passes it on as a **heads-up**. It never interrupts: the note waits and
arrives alongside your next message to that session, marked as background, once. The Registrar panel
lists every heads-up, and the session's page shows what it was told.

The result: your sessions stay independent and fast, and you stop paying twice for the same work.

## The Steward: someone to tidy the workshop

The Registrar watches. The **Steward** acts, but only on the workshop itself. Click **✦ Steward** and a
panel opens on the right of the window, beside whatever you are working on. In it is a Claude session
whose one subject is your workspace: which sessions exist, what each has left
open, what should be gathered, closed or started.

Ask it things like:

- "Gather the little business tasks from all these sessions into one to-do list, and start a session
  that works through it."
- "Close everything that's finished."
- "Start a session to draft the investor update, and tell it about the numbers we settled in the
  pricing session."
- "Add a line to this project's instructions so every session checks the to-do list first."

It writes lists and instruction files into your project folder, opens sessions that start on a brief it
wrote (their tabs carry a ✦ so you can tell which ones it opened), and closes finished tabs. What it does
not do is the work itself. That always goes to a session of its own, for a practical reason: the
Steward's memory stays about your workspace, and the session doing the work starts clean.

The Steward works from a small folder of its own that the app makes for each workspace. The first time,
Claude Code asks whether you trust that folder. Say yes once and the app answers that question for its
own folders from then on.

## More than one kind of agent

Claude Code is the full citizen here. Two other command-line agents can sit in the same window, and you
can pass work between all three.

**Send to another agent.** The text box has a **Send to ▾** menu. Pick Claude, Antigravity or Codex and a
short form asks two things: what the other agent should do (review it, give a second opinion, carry on, or
your own words) and what it gets to read (a summary of this session, only the last reply, or nothing). A
new tab then opens in the same folder running that agent with that typed in. Nothing is sent until you
press Enter there. Use it for a second opinion: one agent builds the pitch deck, another reviews it.
Whatever you chose to send along goes to whoever runs the agent you picked once you send it, so read it
first.

**Antigravity.** Start Google Antigravity's command-line agent (`agy`) in a tab and it gets the same
treatment as Claude: the conversation rendered above its terminal, the text box, a tab that names itself,
question cards, the inbox, the Registrar reading along, and its place in your workspace when you reopen
it. Antigravity tabs carry a ◆ where Claude tabs carry a ✳. If `agy` is installed, the start screen has a
**Launch Antigravity** button; typing `agy` in any tab's terminal works too.

To let Antigravity sessions in a project check the Registrar's record and receive its heads-ups, open
**↻ Session** in an Antigravity tab and choose **Connect Antigravity to the Registrar**. That puts one
small plugin folder in the project (`.agents/plugins/super-ui-registrar`, which hides itself from git),
because Antigravity has no way to add a tool for a single session. **Disconnect** removes it. Outside
the app the plugin does nothing. A new conversation's very first turn can come before Antigravity has
connected the tool; from the second turn it is there.

**Codex (beta).** Type `codex` in a tab and OpenAI's Codex CLI gets a ⬡ tab like the others: its
conversation rendered above the terminal with each tool call folded to a line, a label, the status dot,
its approval questions and other choices as cards, the text box, a terminal pane sized to its input box,
a place in your workspace and a resume when you reopen the window. **Send to Codex** from another tab
opens a Codex tab with the brief pasted in. Checked against Codex 0.174. Codex does not need a ChatGPT
plan to try this: `codex --oss` runs it against a local model through Ollama. Still Claude-only: the
Registrar tool, lanes and Split in two. If you run Codex every day, [say what breaks](../README.md#contributing).

**Grok Bot (Mac).** If the Grok Bot app is installed, a **⚡ Grok Bot** button lists your bots and shows
which ones are waiting on you. From there, or from the Send to menu, you can give a bot a new task: pick
the bot, write a short brief, and Grok Bot opens with it typed in for you to send. No part of your session
goes along. A session that sees work suited to Grok Bot (something that should repeat or run on a
schedule) can offer it: a card appears and you decide. The bot list is read from a file Grok Bot keeps on
your computer, so it is as fresh as Grok Bot's last run, and what a bot does with a task is read in Grok
Bot.

The app only mentions an agent, to you or to your sessions, when that agent is installed. Opening lanes from
inside a session, Hand off, Split in two, Lunatic mode and the Resume lists are Claude only for now. Labels, digests and the
Registrar itself run on your Claude account, so Claude Code needs to be installed either way.

## More than one Claude account

If you have two Claude logins (say a personal plan and a work one), the app can keep both signed in and
run each tab under one of them. Each login has its own usage limits, so when one runs out the other is
still there.

**Set it up.** Open **Accounts…** (in the Super UI menu on Mac, the File menu on Windows, or the link at
the bottom of a new tab's start screen). You start with one account, **Main**: the login Claude Code
already has. Type a name and press **Add account**. That makes an empty folder for it,
`~/.claude-accounts/<name>`, and nothing else. The first time Claude starts on a new account it asks you
to log in, in that tab, the way it does on a new computer. The app never logs in for you and never reads
a login.

**Pick one per tab.** Once a second account exists, the start screen and the **New lane** form have an
**Account** picker: **Auto**, then each account. A tab keeps its account. Saving a workspace, reopening
it, resuming a session, Reload and Split in two all stay on it. A lane a session opens for itself runs
under that session's account. Antigravity and Codex have accounts of their own, described at the end of
this section.

**Auto** gives a new session to the account with the most room: the one with the fewest open tabs, and
an account that hit a usage limit in the last hour is avoided unless everything else is busier still. An
account nobody has logged in to yet is never picked by Auto.

**When a limit is hit.** The app notices when Claude Code says a session has hit its limit, and notes the
time on that account (the Accounts list shows it for an hour). The tab gets a note with **Continue on
<another account>**: a new session opens beside it under that account, in the same folder, with a summary
of where the first one stands. The original conversation stays where it is and picks up again when its
limit resets.

Recognising a usage limit has not been checked against a real one yet: the wording is taken from Claude
Code's own program text, and no real limit line was on hand to compare with. If a session stops at a limit
and no note appears, that is the part to report.

**When a login runs out.** A login can expire ("Login reached its time limit · Please run /login"). That
is not a usage limit and is not counted as one. The tab gets a short note saying which account needs
`/login`, the Accounts list shows **login expired** on it, and Auto leaves that account alone until a tab
on it gets an answer from Claude again, which is how the app knows you logged back in.

**Which tab is on which.** A tab that is not on the default account carries the account's name as a small
mark, in the tab list and on the lane strip. **Make default** in the Accounts list chooses which account
new tabs start under and which one goes unmarked.

**The list.** For each account: its name, its folder, whether it has been logged in to before, how many
open tabs use it, and any usage limit seen in the last hour. **Rename** changes the name only. **Remove**
takes an account off the list and leaves its folder, login and sessions exactly as they are; add an
account with the same name later and you get the same folder back.

Three things to know. An account is a whole Claude Code setup of its own (it is Claude Code's
`CLAUDE_CONFIG_DIR`), so a new one starts without your settings, plugins, MCP servers and personal
`CLAUDE.md`; set those up there once, or copy them over yourself. Session history is per account too: the
Resume list and Find a session look through every account's, and resume each session under the account
it belongs to. And the app's own background work (tab labels, the Registrar, digests of closed tabs) always
runs on the Main account.

**Antigravity and Codex accounts.** The Add row in **Accounts…** has a choice of agent. An account for
Antigravity or Codex is added the same way and gets the same picker (Auto, then each account) once that
agent has a second one, and the same mark on its tabs. Auto for these is simpler: the logged-in account
with the fewest open tabs. Usage limits and expired logins are not noticed for them yet.

- **Codex**: the account is a folder under `~/.codex-accounts`, used as Codex's `CODEX_HOME` for the
  sessions started on it. Not tried with two real logins yet.
- **Antigravity** has no setting for where its login lives, so its account is a home folder of its own
  under `~/.agy-accounts`, and `agy` alone is started with that as its home folder. Everything in your
  real home folder is linked into it (so git, ssh and your tools work as usual for what the agent runs),
  except `Library` and Antigravity's own `.gemini`. That means the account has its own Antigravity
  settings, plugins and MCP servers, and anything that keeps its data in `~/Library` starts empty there.
  On a Mac, signing in on such an account shows a "Keychain Not Found" box: press **Cancel** (not Reset
  To Defaults), and `agy` keeps the login in the account's folder. Mac and Linux only.

A session of either is resumed under the account its log is in, so workspaces, Later and reopening a
closed tab need nothing extra.

## Get started in two minutes

You need [Claude Code](https://claude.com/claude-code) and a Claude subscription. If Claude Code isn't
installed yet, the app's start screen offers to install it for you.

**Mac (Apple Silicon)**

1. Download the `arm64.zip` from the [latest release](https://github.com/j-east/super-ui/releases/latest),
   unzip it, and drag the app to Applications.
2. Open it. The app is signed and notarized with Apple, so there is nothing to click through.

**Windows**

1. Download the `.exe` from the [latest release](https://github.com/j-east/super-ui/releases/latest) and run it.
2. Windows will warn that it doesn't recognize the app, because it isn't signed yet. Click **More info**, then
   **Run anyway**.

The Windows version is new and experimental. If something breaks, [tell us](https://github.com/j-east/super-ui/issues).

**From the terminal.** The app ships a small `super-ui` command (`sui` for short). On first launch the app
offers to put it on your PATH; later, it's **Install Terminal Command…** in the Super UI menu. It makes two
links in `/usr/local/bin`, so macOS may ask for your password. By hand:

```
ln -s "/Applications/Super UI.app/Contents/Resources/bin/super-ui" /usr/local/bin/super-ui
ln -s "/Applications/Super UI.app/Contents/Resources/bin/sui" /usr/local/bin/sui
```

Then `cd` into a project and type `super-ui` (or `sui`). If that folder belongs to a saved workspace, the workspace opens
in a window of its own with every conversation resumed; if the workspace is open already, its window comes
to the front; otherwise you get a new window with a tab in that folder. `super-ui --new` skips the workspace,
`super-ui --tab` opens a tab in the front window instead, and `super-ui ~/some/folder` names the folder. It starts
the app if it isn't running. Mac only so far.

Open the app and you land on a start screen: launch Claude, pick a folder, or jump back into something recent.
In a workspace, the start screen lists that workspace's past sessions, and a search box finds one from a
description in your own words ("the one where we fixed the login bug").

## Questions people ask

**Do I need to know how to code?**
No. You need to be comfortable with Claude Code, and that's it.

**Does it cost anything?**
The app is free. It runs on your own Claude subscription. The tab labels and the Registrar use a small
amount of extra usage on your account, and you can switch either off.

**Is my work private?**
The app runs on your computer and all data is sent through your normal AI providers.

On top of that, the app does two things you should know about:

- **It uses your own Claude account for its background help.** To name a tab, keep the Registrar's
  record, check a closing tab for loose ends or find an old session, it sends Claude a short excerpt of
  the session: your requests, the files changed and the latest replies. This is the same account and the
  same place your Claude sessions already go. The record itself stays on your computer. You can switch
  the Registrar off in its panel, and labels off in the settings described in the
  [developer notes](DEVELOPMENT.md).
- **It shares a session with another agent only when you ask.** **Send to** types your text, and as much
  of the current session as you chose, into the agent you picked, and waits. Nothing reaches that agent's
  maker until you press Enter. A task for Grok Bot carries only the brief you wrote.

**Is this made by Anthropic?**
No. This is an independent project. It is not made or endorsed by Anthropic, Google or OpenAI. "Claude" and
"Claude Code" are Anthropic's trademarks; "Antigravity" and "Gemini" are Google's; "Codex" is OpenAI's. Grok Bot is a separate product that belongs to its own maker.

**What happens to my Antigravity and Codex sessions' text?**
The same as with Claude sessions: short excerpts go to Claude on your own account for the tab label,
the Registrar and the close digest. If a project's text must not reach Anthropic, turn labels and the
Registrar off (see the [developer notes](DEVELOPMENT.md)) before you open it here.

**Does it change how Claude Code works?**
No. It runs the real Claude Code and reads the session history Claude Code already saves. It never
edits settings that apply to your whole computer: nothing under `~/.claude`, nothing under `~/.gemini`,
no shell profile. What it adds to a session, it passes on the command line for that session only. Into
your projects it writes only what you ask for: the loose-ends list, what the Steward writes, and the
Antigravity plugin folder if you connect one. Inside the app, Claude starts with one extra read-only
tool for checking the Registrar's record and a hook that brings in its heads-ups; outside the app,
nothing changes.

**What is Lunatic mode?**
A per-tab switch that answers Claude's prompts for you by pressing Enter on the first option. That means
it approves everything, including commands that delete or overwrite files. It is off by default, it asks
before turning on, and every automatic answer is noted. Use it only in a folder you could afford to lose.

## Shortcuts

On Windows, use `Ctrl+Shift` where the Mac uses `⌘` (so `Ctrl+Shift+T` for a new tab).

| | |
|---|---|
| `⌘T` | New tab |
| `⌘W` | Close tab |
| `⌘Z` | Reopen the tab you just closed |
| `⌘B` | Show or hide the tab list |
| `⌘[` / `⌘]` | Back to the session you were in, and forward again |
| `⌘I` | Inbox |
| `⌘J` | Jump to a session that is waiting on you |
| `⌘\` | Split view: two panes, then four, then one |
| `⌥⌘S` / `⌥⌘O` | Name this workspace / open a saved one |
