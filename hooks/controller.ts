// session-map: the logic behind the hooks and the pane. Module state lives here: it resets on a reload, and session.start runs again then.
// Every function that takes the engine interface `$` is a top-level declaration, so `$` is only passed to functions declared here or imported from this mod.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'
import type { MapAction, MapView, PersonShapes, SessionMap } from '../types'
import { buildDrawio, readPersonCells, readUserCells } from './drawio'
import { layoutFlow, pictureFlowOptions } from './flow'
import { FLOW_DIAGRAM_ID, flowCells } from './flowdrawio'
import { GOAL_PLACEHOLDER, NOTE_PLACEHOLDER, layoutSession } from './layout'
import {
  ACTIVE_ENTRYPOINTS,
  fileVersion,
  findMapFile,
  openInDrawio,
  readPeers,
  readText,
  removeState,
  repoUrl,
  resolvePaths,
  sessionRecords,
  writeState,
  writeText,
  writeTextIf,
} from './io'
import type { Paths } from './io'
import { layoutMachine } from './machine'
import { emptyMap, normalizeMap, reduce } from './model'

// Change a shape tag when the stored value's fields change: it declines what an earlier version stored.
const mapAtom = atom({ plugin: 'session-map', key: 'map' } as const, emptyMap(), { shape: 'map-2' })
const initialView: MapView = { zoom: 1, panX: 0, panY: 0, collapsed: [], mode: 'flow' }
const viewAtom = atom({ plugin: 'session-map', key: 'view' } as const, initialView, { shape: 'view-2' })
const extrasAtom = atom({ plugin: 'session-map', key: 'extras' } as const, { nodes: [], edges: [] } as PersonShapes, {
  shape: 'extras-1',
})
// The last time the map was touched, so running bars in the flow view can grow between events. 0 until the first dispatch.
const nowAtom = atom({ plugin: 'session-map', key: 'now' } as const, 0, { shape: 'now-1' })

let paths: Paths | undefined
let mapFile: string | undefined
let lastSeenVersion: number | null = null
let dirty = false
let flushing = false
let polling = false
let active = false
let timers: Timer[] = []

// The stored map, read through normalizeMap: an earlier build may have stored a map without fields this build reads.
async function readMap($: EngineInterface): Promise<SessionMap> {
  return normalizeMap(await read($, mapAtom))
}

// The pane reads and changes the atoms only through these.
export async function getMap($: EngineInterface): Promise<SessionMap> {
  return readMap($)
}

// The stored time, or the clock's time while nothing has been stored yet.
export async function getNow($: EngineInterface): Promise<number> {
  const stored: number = await read($, nowAtom)
  return stored === 0 ? await $.clock.now() : stored
}

export async function getView($: EngineInterface): Promise<MapView> {
  return read($, viewAtom)
}

export async function updateView($: EngineInterface, change: (view: MapView) => MapView): Promise<void> {
  await update($, viewAtom, change)
}

export async function getExtras($: EngineInterface): Promise<PersonShapes> {
  return read($, extrasAtom)
}

// Reads the person's shapes out of the map file's text. The atom changes only when the shapes differ.
async function setExtras($: EngineInterface, fileText: string): Promise<void> {
  const next = readPersonCells(fileText)
  const current: PersonShapes = await read($, extrasAtom)
  if (JSON.stringify(next) !== JSON.stringify(current)) await update($, extrasAtom, () => next)
}

export function currentMapFile(): string | undefined {
  return mapFile
}

export function errorText(err: unknown): string {
  return `session-map: ${err instanceof Error ? err.message : String(err)}`
}

export function report($: EngineInterface, err: unknown): void {
  $.ui.status(errorText(err))
}

function cancelTimers(): void {
  for (const timer of timers) timer.cancel()
  timers = []
}

export function startTimers($: EngineInterface): void {
  cancelTimers()
  timers = [
    $.clock.every(2000, () => void flush($)),
    $.clock.every(5000, () => void poll($)),
  ]
}

export async function dispatch($: EngineInterface, action: MapAction): Promise<void> {
  const now = await $.clock.now()
  await update($, mapAtom, m => ({ ...reduce(normalizeMap(m), action), updatedAt: now }))
  await update($, nowAtom, () => now)
  dirty = true
}

// A row the model reads on its next turn. A refusal or an error does not stop the caller.
async function tellSession($: EngineInterface, text: string): Promise<void> {
  await $.session
    .append({ message: { type: 'user', content: [{ type: 'text', text: `[session-map] ${text}` }] } })
    .catch(err => report($, err))
}

// What /map goal <text> does: dispatch the goal, then tell the session.
export async function setGoal($: EngineInterface, text: string): Promise<void> {
  await dispatch($, { type: 'goal', text })
  await tellSession($, `The session map's goal now reads: ${text}`)
}

// What /map note <text> does: dispatch the note, then tell the session.
export async function setNote($: EngineInterface, text: string): Promise<void> {
  await dispatch($, { type: 'note', text })
  await tellSession($, `The session map's note now reads: ${text}`)
}

// Takes in what the person typed into the map file. Only changes against the map are applied.
async function absorbEdits($: EngineInterface, fileText: string): Promise<void> {
  await setExtras($, fileText)
  const cells = readUserCells(fileText)
  if (!cells.ok) return

  if (cells.goal !== undefined) {
    const g = cells.goal.trim()
    const goal = g === GOAL_PLACEHOLDER ? '' : g
    const current: SessionMap = await readMap($)
    if (goal !== current.session.goal) {
      await dispatch($, { type: 'goal', text: goal })
      await tellSession(
        $,
        goal ? `The session map's goal now reads: ${goal}` : `The session map's goal was cleared.`,
      )
    }
  }

  if (cells.note !== undefined) {
    const t = cells.note.trim()
    const note = t === NOTE_PLACEHOLDER ? '' : t
    const current: SessionMap = await readMap($)
    if (note !== current.session.note) {
      await dispatch($, { type: 'note', text: note })
      if (note) await tellSession($, `The session map's note now reads: ${note}`)
    }
  }
}

// Writes the map file and the session's state file, when anything changed.
async function flush($: EngineInterface): Promise<void> {
  if (!active || !paths || !mapFile || flushing || !dirty) return
  const p = paths
  const file = mapFile
  flushing = true
  dirty = false
  try {
    const v0 = await fileVersion($, file)
    const existing = await readText($, file)
    if (existing !== null && v0 !== lastSeenVersion) {
      await absorbEdits($, existing)
    }
    const map: SessionMap = await readMap($)
    if (map.session.id === '') return
    const flow = layoutFlow(map, await $.clock.now(), { ...pictureFlowOptions([]), laneBudget: Number.POSITIVE_INFINITY })
    const pages = [
      { id: FLOW_DIAGRAM_ID, name: 'Flow', cells: flowCells(flow), width: flow.width + 200, height: flow.height + 8 },
    ]
    const xml = buildDrawio(layoutSession(map, []), { pageName: map.session.name || 'Session', existing, pages })
    if (xml !== existing) {
      const v = await writeTextIf($, file, xml, v0 ?? 0)
      if (v === null) dirty = true
      else lastSeenVersion = v
    }
    await writeState($, p, map, file)
  } catch (err) {
    report($, err)
  } finally {
    flushing = false
  }
}

// Reads the person's edits back, syncs the session's name and finished agents, and writes the machine map.
async function poll($: EngineInterface): Promise<void> {
  if (!paths || !mapFile || polling) return
  const p = paths
  const file = mapFile
  polling = true
  try {
    if (!active) {
      const id = await $.session.id()
      const record = (await sessionRecords($, p)).find(r => r.sessionId === id)
      if (!ACTIVE_ENTRYPOINTS.has(record?.entrypoint ?? '')) return
      active = true
      dirty = true
    }

    const v = await fileVersion($, file)
    if (v !== null && v !== lastSeenVersion) {
      const text = await readText($, file)
      if (text !== null) await absorbEdits($, text)
      lastSeenVersion = v
    }

    const map: SessionMap = await readMap($)
    const record = (await sessionRecords($, p)).find(r => r.sessionId === map.session.id)
    if (record && record.name !== '' && record.name !== map.session.name) {
      await dispatch($, { type: 'rename', name: record.name })
    }

    const running = map.agents.filter(a => a.status === 'running')
    if (map.session.busy || running.length > 0) {
      const tick = await $.clock.now()
      await update($, nowAtom, () => tick)
    }
    if (running.length > 0) {
      const infos = await $.agent.list()
      const at = await $.clock.now()
      for (const agent of running) {
        const info = infos.find(i => i.id === agent.id)
        if (!info) continue
        if (info.status === 'completed') await dispatch($, { type: 'agent.end', id: agent.id, status: 'completed', at })
        else if (info.status === 'failed') await dispatch($, { type: 'agent.end', id: agent.id, status: 'failed', at })
        else if (info.status === 'killed') await dispatch($, { type: 'agent.end', id: agent.id, status: 'stopped', at })
      }
    }

    const peers = await readPeers($, p)
    const existing = await readText($, p.machineFile)
    const xml = buildDrawio(layoutMachine(peers), { pageName: 'All sessions', existing })
    if (xml !== existing) await writeText($, p.machineFile, xml)
  } catch (err) {
    report($, err)
  } finally {
    polling = false
  }
}

// Works out the paths and the map file for this session, then records the session in the map.
// `restore` is true when the session resumes: a goal or note the map file already holds is put back, silently.
export async function start($: EngineInterface, cwd: string, isInteractive: boolean, restore = true): Promise<void> {
  const p = await resolvePaths($)
  paths = p
  const id = await $.session.id()
  const record = (await sessionRecords($, p)).find(r => r.sessionId === id)
  active = isInteractive || ACTIVE_ENTRYPOINTS.has(record?.entrypoint ?? '')
  const now = await $.clock.now()
  await dispatch($, {
    type: 'session',
    id,
    name: record?.name ?? '',
    cwd,
    at: now,
    repoUrl: await repoUrl($),
  })
  const map: SessionMap = await readMap($)
  mapFile = await findMapFile($, p, map)
  lastSeenVersion = await fileVersion($, mapFile)
  const existing = await readText($, mapFile)
  if (existing !== null) {
    await setExtras($, existing)
    if (restore) await restoreCells($, existing)
  }
  dirty = true
}

// Puts back the goal and note that the map file holds. No row is sent: the resumed conversation already holds the earlier ones.
async function restoreCells($: EngineInterface, fileText: string): Promise<void> {
  const cells = readUserCells(fileText)
  if (!cells.ok) return
  if (cells.goal !== undefined) {
    const g = cells.goal.trim()
    const goal = g === GOAL_PLACEHOLDER ? '' : g
    if (goal) await dispatch($, { type: 'goal', text: goal })
  }
  if (cells.note !== undefined) {
    const t = cells.note.trim()
    const note = t === NOTE_PLACEHOLDER ? '' : t
    if (note) await dispatch($, { type: 'note', text: note })
  }
}

// The session.end work. `clearing` is true when the session ends by /clear: the map starts again for the same cwd.
export async function endSession($: EngineInterface, clearing: boolean): Promise<void> {
  dirty = true
  await flush($)
  const map: SessionMap = await readMap($)
  if (clearing) {
    if (paths && active) await removeState($, paths, map.session.id)
    await update($, mapAtom, () => emptyMap())
    await start($, map.session.cwd, active, false)
  } else {
    cancelTimers()
    if (paths && active) await removeState($, paths, map.session.id)
  }
}

// Opens the map file in draw.io after saving it. Returns the error text, or undefined.
export async function openDrawio($: EngineInterface): Promise<string | undefined> {
  if (!mapFile) return 'session-map: no map file yet'
  dirty = true
  await flush($)
  return openInDrawio($, mapFile)
}

// Reads the machine map first, then opens it in draw.io. Returns the error text, or undefined.
export async function openMachine($: EngineInterface): Promise<string | undefined> {
  if (!paths) return 'session-map: not started'
  await poll($)
  return openInDrawio($, paths.machineFile)
}

// What the arguments of /map (not empty) do: the first word selects the subcommand, the rest is its text. Returns the text to show.
export async function mapCommand($: EngineInterface, arg: string): Promise<string> {
  const trimmed = arg.trim()
  const space = trimmed.search(/\s/)
  const word = space === -1 ? trimmed : trimmed.slice(0, space)
  const rest = space === -1 ? '' : trimmed.slice(space).trim()
  if (word === 'goal') return goalCommand($, rest)
  if (word === 'note') return noteCommand($, rest)
  if (word === 'drawio') {
    const err = await openDrawio($)
    return err ?? `Opened ${mapFile} in draw.io.`
  }
  if (word === 'machine') {
    const err = await openMachine($)
    return err ?? `Opened ${paths?.machineFile} in draw.io.`
  }
  if (word === 'file') {
    if (!paths) return 'session-map: not started'
    return [mapFile ?? '(no map file yet)', paths.machineFile, paths.stateDir].join('\n')
  }
  return 'Usage: /map | /map goal <text> | /map note <text> | /map drawio | /map machine | /map file'
}

// What /map goal does: with no text, shows the goal; otherwise sets it.
async function goalCommand($: EngineInterface, args: string): Promise<string> {
  const text = args.trim()
  if (text === '') {
    const map: SessionMap = await readMap($)
    return `Goal: ${map.session.goal || '(none)'}`
  }
  await setGoal($, text)
  return 'Goal set.'
}

// What /map note does: with no text, shows the note; otherwise leaves it.
async function noteCommand($: EngineInterface, args: string): Promise<string> {
  const text = args.trim()
  if (text === '') {
    const map: SessionMap = await readMap($)
    return `Note: ${map.session.note || '(none)'}`
  }
  await setNote($, text)
  return 'Note saved.'
}

// Sends a message to one agent of this session. Returns the error text, or undefined when delivered.
export async function messageAgent($: EngineInterface, agentId: string, text: string): Promise<string | undefined> {
  try {
    const r = await $.session.send({ to: { agentId }, text })
    return r.isDelivered ? undefined : `session-map: ${r.reason}`
  } catch (err) {
    return errorText(err)
  }
}
