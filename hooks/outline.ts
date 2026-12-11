// session-map: the text outline the terminal pane draws. Pure: map in, lines out, no I/O.
import type { MapAgent, MapTask, PersonShapes, SessionMap } from '../types'
import { agentNodeId, taskNodeId } from './layout'

export type OutlineLine = { text: string; nodeId?: string; tone: 'normal' | 'dim' | 'active' | 'done' | 'failed' }

const MIN_COLUMNS = 10

/** A text the person may type over several lines: each newline run becomes ' / ' so the line stays one line. */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' / ')
}

function goalLine(map: SessionMap): OutlineLine {
  const goal = oneLine(map.session.goal.trim())
  if (goal === '') return { text: '◎ Goal: (none yet: /map goal <text>)', nodeId: 'cc-user-goal', tone: 'dim' }
  const suffix = map.session.goalSource === 'prompt' ? ' (from the first prompt)' : ''
  return { text: `◎ Goal: ${goal}${suffix}`, nodeId: 'cc-user-goal', tone: 'normal' }
}

function planLines(tasks: MapTask[]): OutlineLine[] {
  const done = tasks.filter((t) => t.status === 'completed').length
  const lines: OutlineLine[] = [{ text: `Plan  ${done}/${tasks.length} done`, nodeId: 'cc-plan', tone: 'normal' }]
  if (tasks.length === 0) return [...lines, { text: '  (no tasks yet)', tone: 'dim' }]
  for (const t of tasks) {
    const nodeId = taskNodeId(t.id)
    const subject = oneLine(t.subject)
    if (t.status === 'completed') lines.push({ text: `  ✓ ${subject}`, nodeId, tone: 'done' })
    else if (t.status === 'in_progress') lines.push({ text: `  ▶ ${subject}`, nodeId, tone: 'active' })
    else lines.push({ text: `  ○ ${subject}`, nodeId, tone: 'normal' })
  }
  return lines
}

function byStartThenId(a: MapAgent, b: MapAgent): number {
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** Count every agent below `agent`, following the same guard as the walk so a cycle cannot loop. */
function countDescendants(agent: MapAgent, children: Map<string, MapAgent[]>, seen: Set<MapAgent>): number {
  let n = 0
  for (const child of children.get(agent.id) ?? []) {
    if (seen.has(child)) continue
    seen.add(child)
    n += 1 + countDescendants(child, children, seen)
  }
  return n
}

function agentLines(agents: MapAgent[], collapsed: ReadonlySet<string>): OutlineLine[] {
  const running = agents.filter((a) => a.status === 'running').length
  const ended = agents.length - running
  const lines: OutlineLine[] = [{ text: `Agents  ${running} running · ${ended} done`, nodeId: 'cc-session', tone: 'normal' }]
  if (agents.length === 0) return [...lines, { text: '  (no subagents yet)', tone: 'dim' }]

  const known = new Map<string, MapAgent>()
  for (const a of agents) known.set(a.id, a)
  const children = new Map<string, MapAgent[]>()
  const roots: MapAgent[] = []
  for (const a of agents) {
    if (a.parentId !== undefined && known.has(a.parentId)) {
      const siblings = children.get(a.parentId) ?? []
      siblings.push(a)
      children.set(a.parentId, siblings)
    } else {
      roots.push(a)
    }
  }
  for (const siblings of children.values()) siblings.sort(byStartThenId)
  roots.sort(byStartThenId)

  const emitted = new Set<MapAgent>()
  const walk = (agent: MapAgent, depth: number): void => {
    if (emitted.has(agent)) return
    emitted.add(agent)
    const nodeId = agentNodeId(agent.id)
    const indent = ' '.repeat(2 + depth * 2)
    const { mark, tone } = agentMark(agent.status)
    let text = `${indent}${mark} ${agent.type} — ${oneLine(agent.description)}`
    if (agent.status === 'running' && agent.lastTool) text += ` · ${agent.lastTool}`
    const kids = children.get(agent.id) ?? []
    if (collapsed.has(nodeId) && kids.length > 0) {
      const hidden = countDescendants(agent, children, new Set<MapAgent>([agent]))
      lines.push({ text: `${text} (+${hidden} hidden)`, nodeId, tone })
      return
    }
    lines.push({ text, nodeId, tone })
    for (const child of kids) walk(child, depth + 1)
  }
  for (const root of roots) walk(root, 0)
  return lines
}

function agentMark(status: MapAgent['status']): { mark: string; tone: OutlineLine['tone'] } {
  if (status === 'running') return { mark: '▶', tone: 'active' }
  if (status === 'completed') return { mark: '✓', tone: 'done' }
  if (status === 'failed') return { mark: '✗', tone: 'failed' }
  return { mark: '■', tone: 'dim' }
}

function nowLine(map: SessionMap): OutlineLine {
  const last = map.session.lastTool || 'nothing yet'
  const state = map.session.busy ? 'working' : 'idle'
  return { text: `Now: ${last} · ${state}`, nodeId: 'cc-session', tone: map.session.busy ? 'active' : 'dim' }
}

function noteLine(map: SessionMap): OutlineLine {
  const note = oneLine(map.session.note.trim())
  if (note === '') return { text: 'Note: (none: /map note <text>)', nodeId: 'cc-user-note', tone: 'dim' }
  return { text: `Note: ${note}`, nodeId: 'cc-user-note', tone: 'normal' }
}

/** Put the selection marker on every line of the selected node: replaces two leading spaces, else prefixes. */
function markSelected(line: OutlineLine, selected: string | undefined): OutlineLine {
  if (selected === undefined || line.nodeId !== selected) return line
  const text = line.text.startsWith('  ') ? `› ${line.text.slice(2)}` : `› ${line.text}`
  return { ...line, text }
}

function fit(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text
}

/** The shapes the person drew in the file, one line each, after everything the mod draws. */
function shapeLines(extras: PersonShapes): OutlineLine[] {
  if (extras.nodes.length === 0) return []
  const lines: OutlineLine[] = [{ text: 'Your shapes', tone: 'dim' }]
  for (const node of extras.nodes) {
    const label = oneLine(node.label.trim())
    lines.push({ text: `  □ ${label === '' ? '(no label)' : label}`, nodeId: node.id, tone: 'normal' })
  }
  return lines
}

export function outline(
  map: SessionMap,
  opts: { columns: number; selected?: string; collapsed?: readonly string[]; extras?: PersonShapes },
): OutlineLine[] {
  const collapsed = new Set(opts.collapsed ?? [])
  const width = Math.max(MIN_COLUMNS, opts.columns)
  const lines = [
    goalLine(map),
    ...planLines(map.tasks),
    ...agentLines(map.agents, collapsed),
    nowLine(map),
    noteLine(map),
    ...shapeLines(opts.extras ?? { nodes: [], edges: [] }),
  ]
  return lines.map((line) => {
    const marked = markSelected(line, opts.selected)
    return { ...marked, text: fit(marked.text, width) }
  })
}
