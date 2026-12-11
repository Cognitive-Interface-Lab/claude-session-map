// session-map: the layout. Pure: a SessionMap and the collapsed ids in, positioned boxes and edges out.
// No clock, no DOM. Times are formatted from the epoch numbers the map already holds.

import type {
  Layout,
  LayoutEdge,
  LayoutNode,
  MapAgent,
  MapTask,
  PersonShapes,
  SessionMap,
} from '../types'

const M = 20
const COL_W = 280
const HEADER_Y = 108
const HEADER_H = 28
const TASK_Y = 144
const TASK_H = 36
const TASK_GAP = 8
const NOTE_GAP = 24
const NOTE_H = 72
const TREE_X0 = 340
const TREE_Y0 = 108
const TREE_W = 220
const TREE_H = 60
const TREE_HGAP = 24
const TREE_VGAP = 48
const GOAL_H = 64
const GOAL_MIN_W = 600
export const GOAL_PLACEHOLDER = '(no goal yet: /map goal <text>)'
export const NOTE_PLACEHOLDER = '(note to the session: /map note <text>)'
const ROOT_ID = 'cc-session'

/** A node of the agent tree before placement. */
type TreeItem = { id: string; agent?: MapAgent; kids: TreeItem[] }

type Ctx = {
  map: SessionMap
  collapsed: ReadonlySet<string>
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  slot: number
}

function safe(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_')
}

/** The map node id of a task. The one place this scheme is written; outline.ts and pane.tsx import it. */
export function taskNodeId(taskId: string): string {
  return `cc-task-${safe(taskId)}`
}

/** The map node id of an agent. The one place this scheme is written; outline.ts and pane.tsx import it. */
export function agentNodeId(agentId: string): string {
  return `cc-agent-${safe(agentId)}`
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

function hms(ms: number): string {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/** The first #N in the text, as an issue link on the repo; undefined when there is none. */
function issueLink(text: string, repoUrl: string | undefined): string | undefined {
  if (repoUrl === undefined) return undefined
  const m = /#(\d+)/.exec(text)
  const digits = m?.[1]
  return digits === undefined ? undefined : `${repoUrl}/issues/${digits}`
}

function byStartThenId(a: MapAgent, b: MapAgent): number {
  if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function countAll(item: TreeItem): number {
  return item.kids.reduce((n, k) => n + 1 + countAll(k), 0)
}

function buildTree(map: SessionMap): TreeItem {
  const known = new Set(map.agents.map((a) => a.id))
  const rootKids: MapAgent[] = []
  const kidsOf = new Map<string, MapAgent[]>()
  for (const a of map.agents) {
    if (a.parentId !== undefined && known.has(a.parentId)) {
      const list = kidsOf.get(a.parentId) ?? []
      list.push(a)
      kidsOf.set(a.parentId, list)
    } else {
      rootKids.push(a)
    }
  }
  for (const list of kidsOf.values()) list.sort(byStartThenId)
  rootKids.sort(byStartThenId)

  // path holds the ancestors of the agent being expanded, so a parent cycle cannot recurse forever.
  const path = new Set<string>()
  const expand = (agent: MapAgent): TreeItem => {
    path.add(agent.id)
    const kids = (kidsOf.get(agent.id) ?? [])
      .filter((k) => !path.has(k.id))
      .map(expand)
    path.delete(agent.id)
    return { id: agentNodeId(agent.id), agent, kids }
  }
  return { id: ROOT_ID, kids: rootKids.map(expand) }
}

function agentTooltip(a: MapAgent): string {
  const lines = [`${a.type}: ${a.description}`, `status ${a.status}`, `started ${hms(a.startedAt)}`]
  if (a.endedAt !== undefined) lines.push(`ended ${hms(a.endedAt)}`)
  if (a.lastTool !== undefined) lines.push(`last ${a.lastTool}`)
  lines.push(`${a.toolCount} tool calls`)
  if (a.transcriptPath !== undefined) lines.push(a.transcriptPath)
  if (a.report !== undefined) lines.push('', `report: ${a.report}`)
  return lines.join('\n')
}

function treeNode(item: TreeItem, map: SessionMap): LayoutNode {
  if (item.agent === undefined) {
    const s = map.session
    return {
      id: item.id,
      kind: 'session',
      x: 0,
      y: 0,
      w: TREE_W,
      h: TREE_H,
      status: s.busy ? 'busy' : 'idle',
      label: s.name || 'Session',
      sublabel: s.lastTool !== undefined ? `now: ${s.lastTool}` : s.busy ? 'working' : 'idle',
      tooltip: [s.name, s.cwd, `session ${s.id}`, `${s.toolCount} tool calls`].join('\n'),
    }
  }
  const a = item.agent
  const node: LayoutNode = {
    id: item.id,
    kind: 'agent',
    x: 0,
    y: 0,
    w: TREE_W,
    h: TREE_H,
    status: a.status,
    label: a.type,
    sublabel: a.description,
    tooltip: agentTooltip(a),
  }
  const link = issueLink(a.description, map.session.repoUrl) ??
    (a.transcriptPath !== undefined ? `file://${a.transcriptPath}` : undefined)
  if (link !== undefined) node.link = link
  return node
}

function leafX(ctx: Ctx): number {
  const x = TREE_X0 + ctx.slot * (TREE_W + TREE_HGAP)
  ctx.slot += 1
  return x
}

/** Places one tree item and its visible descendants; returns the item's x. Pre-order into ctx.nodes. */
function place(item: TreeItem, depth: number, parentId: string | undefined, ctx: Ctx): number {
  const node = treeNode(item, ctx.map)
  node.y = TREE_Y0 + depth * (TREE_H + TREE_VGAP)
  ctx.nodes.push(node)
  if (parentId !== undefined) ctx.edges.push({ id: `cc-e-${item.id}`, from: parentId, to: item.id })

  const folded = ctx.collapsed.has(item.id) && item.kids.length > 0
  if (item.kids.length === 0 || folded) {
    if (folded) node.hiddenChildren = countAll(item)
    node.x = leafX(ctx)
    return node.x
  }
  // Children are placed left to right, so the first has the smallest x and the last the largest.
  const xs = item.kids.map((k) => place(k, depth + 1, item.id, ctx))
  node.x = (Math.min(...xs) + Math.max(...xs)) / 2
  return node.x
}

export function layoutSession(map: SessionMap, collapsed: readonly string[]): Layout {
  const tasks: MapTask[] = map.tasks
  const session = map.session

  // Agent tree, at the top right of the goal.
  const ctx: Ctx = { map, collapsed: new Set(collapsed), nodes: [], edges: [], slot: 0 }
  place(buildTree(map), 0, undefined, ctx)
  const treeNodes = ctx.nodes

  // Left column: plan header, tasks, then the person's note.
  const header: LayoutNode = {
    id: 'cc-plan',
    kind: 'header',
    x: M,
    y: HEADER_Y,
    w: COL_W,
    h: HEADER_H,
    label: `Plan  ${tasks.filter((t) => t.status === 'completed').length}/${tasks.length} done`,
    tooltip: '',
  }
  header.tooltip = header.label

  const taskNodes: LayoutNode[] = tasks.map((t, i) => {
    const node: LayoutNode = {
      id: taskNodeId(t.id),
      kind: 'task',
      x: M,
      y: TASK_Y + i * (TASK_H + TASK_GAP),
      w: COL_W,
      h: TASK_H,
      status: t.status,
      label: t.subject,
      tooltip: `${t.subject}\n${t.status}`,
    }
    const link = issueLink(t.subject, session.repoUrl)
    if (link !== undefined) node.link = link
    return node
  })

  const aboveNote = tasks.length > 0
    ? TASK_Y + (tasks.length - 1) * (TASK_H + TASK_GAP) + TASK_H
    : HEADER_Y + HEADER_H
  const noteText = session.note === '' ? NOTE_PLACEHOLDER : session.note
  const note: LayoutNode = {
    id: 'cc-user-note',
    kind: 'note',
    x: M,
    y: aboveNote + NOTE_GAP,
    w: COL_W,
    h: NOTE_H,
    label: noteText,
    tooltip: noteText,
  }

  // Goal across the top: as wide as everything to its right, and at least GOAL_MIN_W.
  const others = [header, ...taskNodes, note, ...treeNodes]
  const rightmost = Math.max(0, ...others.map((n) => n.x + n.w))
  const goalText = session.goal === '' ? GOAL_PLACEHOLDER : session.goal
  const goal: LayoutNode = {
    id: 'cc-user-goal',
    kind: 'goal',
    x: M,
    y: M,
    w: Math.max(GOAL_MIN_W, rightmost - M),
    h: GOAL_H,
    label: goalText,
    tooltip: goalText,
  }
  if (session.goalSource === 'prompt') goal.sublabel = 'from the first prompt'
  const goalLink = session.goal === '' ? undefined : issueLink(session.goal, session.repoUrl)
  if (goalLink !== undefined) goal.link = goalLink

  const nodes = [goal, header, ...taskNodes, note, ...treeNodes]
  const width = Math.max(0, ...nodes.map((n) => n.x + n.w)) + M
  const height = Math.max(0, ...nodes.map((n) => n.y + n.h)) + M

  return { width, height, nodes, edges: ctx.edges }
}

/**
 * The layout with the person's shapes added. Nodes: the layout's, then the extras whose id the layout does not hold.
 * Edges: the layout's, then the extras'. When a node lands left of or above the origin, every node moves by the same
 * amount on that axis, so the person's placement stays relative to the mod's nodes. Pure: nothing is mutated.
 */
export function withPersonShapes(layout: Layout, extras: PersonShapes): Layout {
  if (extras.nodes.length === 0 && extras.edges.length === 0) return layout
  const have = new Set(layout.nodes.map((n) => n.id))
  const all = [...layout.nodes, ...extras.nodes.filter((n) => !have.has(n.id))]
  const minX = Math.min(0, ...all.map((n) => n.x))
  const minY = Math.min(0, ...all.map((n) => n.y))
  const dx = minX < 0 ? M - minX : 0
  const dy = minY < 0 ? M - minY : 0
  const nodes = all.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }))
  const edges = [...layout.edges, ...extras.edges]
  const width = Math.max(0, ...nodes.map((n) => n.x + n.w)) + M
  const height = Math.max(0, ...nodes.map((n) => n.y + n.h)) + M
  return { width, height, nodes, edges }
}
