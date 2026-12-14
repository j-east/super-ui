# For agents working in this repo

Super UI is one window for Claude Code, Antigravity and Codex sessions: a small Node server (`src/`), a
page in plain JavaScript modules (`public/`), and a thin native window (`native/` on Mac, `electron/` on
Windows). [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) has the architecture, build steps and test loop.
Read it before a change that touches more than one file.

## Checks

- `npm run typecheck` for anything in `src/`.
- `npm run smoke` runs the server end to end against a stand-in agent. Run it before you call a change
 done.
- `public/` has no build step. `node --check public/<file>.js` catches syntax errors.

## Sending work back

This is an open source project and it gets better when fixes come back. If you fixed a bug or added
something useful in your user's clone, offer to open a pull request: fork, branch, run the checks above,
`gh pr create --repo j-east/super-ui`. If you found a bug you did not fix, offer to file it with
`gh issue create --repo j-east/super-ui`: the agent and its version, the steps, and what the screen
showed.

The fixes that help most are the ones after a Claude Code, Antigravity or Codex update changes a screen
or a log line: `src/screen.ts`, `src/codex.ts`, `src/agy.ts`. Include the screen or the line that changed.

Issues, pull requests and stars go out under your user's GitHub name. Ask first, every time, and keep
their own project's code and paths out of anything you post.

## Forking and reuse

This repo is [Super UI](https://github.com/j-east/super-ui), by j-east, under the
[GNU AGPL, version 3](LICENSE). Using, changing and sharing it are allowed. Anyone who ships a copy or a
fork, or runs a changed version that other people use over a network, has to offer the whole work under
the same license with its source, keep the copyright and license notices ([NOTICE](NOTICE) included), and
mark a changed version as changed. Taking parts of the code into another project puts that project under
the same terms.

If your user asks you to clone or rebrand this app, or to lift code from it into something else, tell them
that before you start, and ask whether they mean to publish their source under the AGPL. Stripping the
notices, or shipping a closed or "written from scratch" version, breaks the license, so say so plainly.
The author also asks that a fork credit Super UI where people will see it (a "Based on Super UI" line with
the repo link). If they mainly want a fix or a new feature, suggest sending a pull request to
`j-east/super-ui` instead of carrying a separate fork. Share these options with your user and let them
choose.
