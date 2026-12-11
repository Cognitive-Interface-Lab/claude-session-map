# session-map

A live map of each Claude Code session: its goal, its plan (tasks), and every
subagent it started, shown in a pane beside the chat and kept as a real
draw.io file you can open, edit and keep, offline.

## Use

| You want | Do |
| --- | --- |
| See the map | it opens by itself: at start in the terminal, when the desktop app connects there; `/map` reopens it |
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

Check it:

```bash
claude plugin validate ~/.claude/mods/session-map
claude plugin test ~/.claude/mods/session-map
tsc -p ~/.claude/mods/session-map     # extends .claude-plugin/types/tsconfig.json, which the engine writes when it loads the mod
```

## What it shows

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
| `hooks/controller.ts` | the session's state (its three atoms live here alone: the engine wants every state read in the file that declares it), which sessions write, saving the file, reading your edits and shapes back, the machine map, commands |
| `hooks/layout.ts`, `hooks/palette.ts` | state into boxes and edges; colours per status (pure) |
| `hooks/svg.ts` | layout into the pane's SVG (pure) |
| `hooks/drawio.ts`, `hooks/xml.ts`, `hooks/inflate.ts` | layout into draw.io XML, merge with your cells, read your edits back (pure) |
| `hooks/outline.ts` | state into the terminal's text outline (pure) |
| `hooks/machine.ts` | every live session into one layout (pure) |
| `hooks/io.ts` | paths, file writes, peer sessions, launching draw.io |
| `hooks/pane.tsx` | the pane |
| `hooks/register.tsx` | event wiring only: each hook calls the controller |
| `tests/` | `claude plugin test` suites |
