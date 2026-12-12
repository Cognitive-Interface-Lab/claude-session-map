# session-map

A live map of each Claude Code session: its goal, its plan (tasks), and every
subagent it started, shown in a pane beside the chat and kept as a real
draw.io file you can open, edit and keep, offline.

## Use

| You want | Do |
| --- | --- |
| See the map | it opens by itself: at start in the terminal, when the desktop app connects there; `/map` reopens it |
| See the flow over time | the pane opens on the timeline; **Show tree** / **Show flow** switches views; in draw.io, the file's **Flow** page |
| Open the file in draw.io | `/map drawio` or the pane's **Open in draw.io** button |
| Set the goal | `/map goal <text>`, the pane's goal box, or edit the Goal box in the .drawio file |
| Leave a note for the session | `/map note <text>`, the pane's note box, or edit the Note box in the file |
| Every live session at once | `/map machine`, the pane's **All sessions** button, or open `~/Documents/claude-maps/machine.drawio` |
| Where the file is | `/map file` |
| Draw your own boxes | draw them in the .drawio file with draw.io: they show in the pane within ~5 s (as labelled boxes, under **Your shapes** in the terminal) and the mod never touches them |

Files:

- `~/Documents/claude-maps/<project>/<date>-<session>-<id8>.drawio`: one per session.
- `~/Documents/claude-maps/machine.drawio`: all live sessions, side by side.
- `~/.claude/session-map/state/<sessionId>.json`: each session's state, read to build the machine map.

Load it in every session (CLI and desktop) through `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/home/<you>/.claude/mods/session-map" } }
```

A session started before that line was added needs a restart to pick it up. Remove the line to turn the mod off.
Only real sessions write maps: the terminal app, background sessions and the desktop app. One-off `claude -p` runs and SDK scripts load the mod but write nothing.

## Develop and release

Two folders, one history:

| Folder | What it is |
|---|---|
| `~/Documents/session-map` | the repo: edit, test and commit here (branch `master`) |
| `~/.claude/mods/session-map` | the live folder Claude Code loads: a clone whose remote `dev` is the repo above; never edited by hand |

Why: open sessions reload the live folder whenever a file in it changes. Edited in place, they load half-finished code (a session crashed that way on 2026-12-12). The live folder only moves to finished, checked commits, and only through the release script:

```bash
~/Documents/session-map/scripts/release.sh           # dry run: typecheck, validate, tests, then the commits live would take
~/Documents/session-map/scripts/release.sh --apply   # the same, then fast-forward the live folder
```

It refuses when the repo has uncommitted work, when the live folder was edited or has commits the repo lacks, or when a check fails. Open sessions pick up a release when they next reload the mod; restart one to be sure.

Checks on their own, in the repo:

```bash
cd ~/Documents/session-map
claude plugin validate .
claude plugin test .
tsc -p .     # extends .claude-plugin/types/tsconfig.json: the engine writes it only in the folder it loads, so release.sh copies it from the live folder
```

Before releasing, try a change with the tests and `scripts/preview.ts`. A real session always loads the live folder (the settings line applies to every session), so a `--plugin-dir` copy of the repo would load beside it under the same name: untested.

See the look without a live session (the desktop picture included) with `scripts/preview.ts`: it renders a sample session, or a saved state file, through the same code. It writes `flow.svg`, `tree.svg` and `map.drawio` and prints the terminal timeline at 100 and 60 columns:

```bash
T=tsx    # any tsx works: on PATH, a project's node_modules/.bin/tsx, or npx tsx
$T ~/Documents/session-map/scripts/preview.ts /tmp/map-preview                 # sample session (25 min, 10 agents)
$T ~/Documents/session-map/scripts/preview.ts /tmp/map-preview --long          # long sample (4 h, ~40 agents)
$T ~/Documents/session-map/scripts/preview.ts /tmp/map-preview ~/.claude/session-map/state/<id>.json   # a live session's state
```

Open the SVGs in a browser, the `.drawio` in draw.io. State files from older versions render too.

## What it shows

Two views of the same state. The **timeline** (the default) has one lane per actor, the session first and then each subagent under whoever started it, with time running left to right:

- the session's lane: a bar for each turn it was busy, a ● for each prompt, ticks for its tool calls;
- an agent's lane: a bar from its start to its end (or to now, pulsing, while it runs), ticks for its last tool calls, its mark at the end (✓ done, ✗ failed, ■ stopped) and the first line of its report after it;
- dashed links where an agent was started and green links (red when it failed) where it reported back;
- the time axis counts from the session's start (`5m`, `1h20m`); idle stretches over 2 minutes fold into a narrow `40m idle` break, so a long session stays readable;
- a dashed orange line at now;
- past 16 agent lanes, the oldest finished groups (an agent the session started, with everything under it) fold into one `24 earlier agents ✓ 23 ✗ 1` lane, their bars kept as a strip; a group with anything still running never folds. The tree view and the draw.io file keep every agent.

The terminal draws the same timeline in text. The **tree** shows:


- **Goal**: set by `/map goal`, the pane or the file; until then, the first line of the session's first prompt.
- **Plan**: the session's tasks (`TaskCreate`/`TaskUpdate`, or `TodoWrite`), coloured pending, in progress or done.
- **Agents**: every subagent, nested under whoever started it, with its type, task, status, last tool call and, once it ends, its report (in the node's tooltip and details).
- **Now**: the session's last tool call, and whether it is busy.
- **Note**: your note to the session.
- **Your shapes**: anything you drew in the file yourself.

## Decisions and why

- **A mod, not a page.** Claude Code's function-hook plugins hear every subagent start (`agent.spawn`), report (`agent.report`; workflow agents, which raise none, are caught ending by a 5 s check of `$.agent.list()`) and tool call (`tool.call`, which names the agent making it), and can draw a pane beside the chat. A claude.ai artifact would not work offline and would send session data off the machine.
- **The pane cannot be the draw.io editor.** Panes have no web embed: the desktop app draws an SVG picture, the terminal draws text. So the pane shows the map, with hover tooltips; selecting a node, zooming and panning go through buttons beside the picture, since a picture in a pane takes no clicks of its own. Shape editing happens in the draw.io app, on the same file.
- **The draw.io desktop app is not the live view.** It notices a changed file only every ~5 s and asks you to click to synchronize (checked in its code, `ElectronApp.js` `handleFileChange`). The live view is the pane; the file is for draw.io, offline, at any time.
- **Files live in `~/Documents/claude-maps`**, not under `~/.claude`: the draw.io snap has only the `home` interface, which hides dot-folders from it.
- **One model, two outputs.** The mod keeps one state, lays it out once, and writes the same layout as the pane's SVG and the file's draw.io XML. No draw.io process runs per update.
- **Who owns which cell.** Cells whose id starts with `cc-` are the mod's and are rewritten on each save. Every other cell is yours and is kept as it is. `cc-user-goal` and `cc-user-note` are yours too: the mod reads them back. Moving a generated box in draw.io lasts only until the next save.
- **Uncompressed XML.** The file is written with `compressed="false"`, which draw.io honours on save. A compressed page is still read, through a small built-in inflate, since the runtime has no `DecompressionStream`.
- **The timeline is laid out once, in abstract units** (`hooks/flow.ts`): pixels for the picture and the file, character cells for the terminal, so the three outputs cannot disagree. Times are shown as time since the session started, since the mod's sandbox may not know the local time zone.
- **Stored state is read defensively.** A map saved by an earlier build may lack the history fields; every read fills them in (`normalizeMap`), so a session that reloads onto new code keeps working instead of failing each turn.
- **History is capped.** The map keeps the last 50 prompts, 200 turns, 40 of the session's tool calls and 20 per agent; older ticks drop off the timeline, the bars stay.
- **Writes are batched** every 2 s and skipped when nothing changed. The file is polled every 5 s for your edits.
- **Your save always wins.** Each write names the file version the mod last read (`$.fs.write` `ifVersion`); if draw.io saved in between, the write is dropped, your save is read on the next tick and the map is written again around it.
- **Resuming picks the map back up.** A session finds its file again by its id (the file name ends in the id's first 8 characters), so `claude -c` / `--resume` reuses it and reads the Goal and Note back in, without adding a row to the conversation. `/clear` starts the map over.
- **Only real sessions write.** A session writes maps when it starts interactive or its record in `~/.claude/sessions/` says entrypoint `cli` or `claude-desktop`. The record's `kind` cannot tell: a `claude -p` run's record says `kind: interactive`, `entrypoint: sdk-cli` (seen 2026-12-11).
- **Text is redacted first.** Prompts, tool summaries, agent tasks and reports pass through `$.session.redact` before they reach the pane or a file, since the files sit in `~/Documents`.
- **No `classic.SubagentStop`.** The engine's built-in security plugin takes `classic.*` events first and never passes that one on to mods; listening for it only printed a "hook was skipped" line in the transcript (seen 2026-12-11).
- **Notes reach the session** as a row in the conversation (`$.session.append`), read on its next turn; a note to a running subagent goes through `$.session.send`. A row from an edit of the file reads "The session map's goal/note now reads: …", not as the person's words: anything that can write the file can change those cells.
- **Opening draw.io** runs `setsid -f drawio <file>`, so the window outlives the session.

## Limits

- The terminal shows a text outline, not the picture.
- Cloud and remote sessions do not appear. Sessions that do not run the mod appear on the machine map with their name and status only.
- Clicking a shape inside the pane's picture does nothing: use the node buttons under it.
- The pane lists at most 40 node buttons; on a very large map your own shapes, listed last, may have none.
- Plan-mode text (an approved plan) is not shown; the plan is the session's tasks.
- The desktop app's look of the pane has not been seen yet: the terminal pane was checked in a real session (2026-12-11), the desktop one only under the test kit.

## Files

| File | Holds |
| --- | --- |
| `types/index.d.ts` | the type contract: every shape the mod keeps or draws |
| `hooks/model.ts` | the reducer: events into state (pure) |
| `hooks/controller.ts` | the session's state (its four atoms live here alone: the engine wants every state read in the file that declares it), which sessions write, saving the file, reading your edits and shapes back, the machine map, commands |
| `hooks/layout.ts`, `hooks/palette.ts` | state into boxes and edges; colours per status (pure) |
| `hooks/svg.ts` | layout into the pane's SVG (pure) |
| `hooks/drawio.ts`, `hooks/xml.ts`, `hooks/inflate.ts` | layout into draw.io XML, merge with your cells, read your edits back (pure) |
| `hooks/outline.ts` | state into the terminal's text outline (pure) |
| `hooks/flow.ts` | state into the timeline layout: lanes, folded idle time, bars, marks, links (pure) |
| `hooks/flowsvg.ts`, `hooks/flowdrawio.ts`, `hooks/flowtext.ts` | the timeline as the pane's SVG, the file's Flow page, the terminal's text (pure) |
| `hooks/machine.ts` | every live session into one layout (pure) |
| `hooks/io.ts` | paths, file writes, peer sessions, launching draw.io |
| `hooks/pane.tsx` | the pane |
| `hooks/register.tsx` | event wiring only: each hook calls the controller |
| `tests/` | `claude plugin test` suites |
| `scripts/release.sh` | moves the live folder to this repo's master after the checks pass |
| `scripts/preview.ts` | renders a sample or saved session to SVG, `.drawio` and text, to check the look (dev only, not loaded by the engine) |
