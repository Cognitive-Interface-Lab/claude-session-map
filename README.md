# session-map

A live map of each Claude Code session: its goal, its plan (tasks), and every
subagent it started, shown in a pane beside the chat and kept as a real
draw.io file you can open, edit and keep, offline.

## Use

| You want | Do |
| --- | --- |
| See the map | it opens by itself at session start; `/map` reopens the pane |
| Open the file in draw.io | `/map drawio` or the pane's **Open in draw.io** button |
| Set the goal | `/map goal <text>`, the pane's goal box, or edit the Goal box in the .drawio file |
| Leave a note for the session | `/map note <text>`, the pane's note box, or edit the Note box in the file |
| Every live session at once | open `~/Documents/claude-maps/machine.drawio` |

Files:

- `~/Documents/claude-maps/<project>/<date>-<session>-<id8>.drawio`: one per session.
- `~/Documents/claude-maps/machine.drawio`: all live sessions, side by side.
- `~/.claude/session-map/state/<sessionId>.json`: each session's state, read to build the machine map.

Load it in every session (CLI and desktop) through `~/.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_PLUGIN_DIRS": "/home/<you>/.claude/mods/session-map" } }
```

A session started before that line was added needs a restart to pick it up.

Check it:

```bash
claude plugin validate ~/.claude/mods/session-map
claude plugin test ~/.claude/mods/session-map
```

## What it shows

- **Goal**: set by `/map goal`, the pane or the file; until then, the first line of the session's first prompt.
- **Plan**: the session's tasks (`TaskCreate`/`TaskUpdate`, or `TodoWrite`), coloured pending, in progress or done.
- **Agents**: every subagent, nested under whoever started it, with its type, task, status and last tool call.
- **Now**: the session's last tool call, and whether it is busy.
- **Note**: your note to the session.

## Decisions and why

- **A mod, not a page.** Claude Code's function-hook plugins hear every subagent start (`agent.spawn`), report (`agent.report`, plus `classic.SubagentStop` for workflow agents, which raise no report) and tool call (`tool.call`, which names the agent making it), and can draw a pane beside the chat. A claude.ai artifact would not work offline and would send session data off the machine.
- **The pane cannot be the draw.io editor.** Panes have no web embed: the desktop app draws an SVG picture, the terminal draws text. So the pane shows the map, with hover tooltips; selecting a node, zooming and panning go through buttons beside the picture, since a picture in a pane takes no clicks of its own. Shape editing happens in the draw.io app, on the same file.
- **The draw.io desktop app is not the live view.** It notices a changed file only every ~5 s and asks you to click to synchronize (checked in its code, `ElectronApp.js` `handleFileChange`). The live view is the pane; the file is for draw.io, offline, at any time.
- **Files live in `~/Documents/claude-maps`**, not under `~/.claude`: the draw.io snap has only the `home` interface, which hides dot-folders from it.
- **One model, two outputs.** The mod keeps one state, lays it out once, and writes the same layout as the pane's SVG and the file's draw.io XML. No draw.io process runs per update.
- **Who owns which cell.** Cells whose id starts with `cc-` are the mod's and are rewritten on each save. Every other cell is yours and is kept as it is. `cc-user-goal` and `cc-user-note` are yours too: the mod reads them back. Moving a generated box in draw.io lasts only until the next save.
- **Uncompressed XML.** The file is written with `compressed="false"`, which draw.io honours on save. A compressed page is still read, through a small built-in inflate, since the runtime has no `DecompressionStream`.
- **Writes are batched** every 2 s and skipped when nothing changed. The file is polled every 5 s for your edits.
- **Notes reach the session** as a row in the conversation (`$.session.append`), read on its next turn; a note to a running subagent goes through `$.session.send`.
- **Opening draw.io** runs `setsid -f drawio <file>`, so the window outlives the session.

## Limits

- The terminal shows a text outline, not the picture.
- Cloud and remote sessions do not appear. Sessions that do not run the mod appear on the machine map with their name and status only.
- Clicking a shape inside the pane's picture does nothing: use the node buttons under it.

## Files

| File | Holds |
| --- | --- |
| `types/index.d.ts` | the type contract: every shape the mod keeps or draws |
| `hooks/model.ts` | the reducer: events into state (pure) |
| `hooks/controller.ts` | the session's state (its two atoms live here alone: the engine wants every state read in the file that declares it), saving the file, reading your edits back, the machine map, commands |
| `hooks/layout.ts`, `hooks/palette.ts` | state into boxes and edges; colours per status (pure) |
| `hooks/svg.ts` | layout into the pane's SVG (pure) |
| `hooks/drawio.ts`, `hooks/xml.ts`, `hooks/inflate.ts` | layout into draw.io XML, merge with your cells, read your edits back (pure) |
| `hooks/outline.ts` | state into the terminal's text outline (pure) |
| `hooks/machine.ts` | every live session into one layout (pure) |
| `hooks/io.ts` | paths, file writes, peer sessions, launching draw.io |
| `hooks/pane.tsx` | the pane |
| `hooks/register.tsx` | event wiring only: each hook calls the controller |
| `tests/` | `claude plugin test` suites |
