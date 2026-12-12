// session-map: the type contract. Every shape the mod keeps, writes or draws is declared here once.

export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export type MapTask = { id: string; subject: string; status: TaskStatus }
/** A moment on the timeline: a prompt or a tool call, with what it was. epoch ms. */
export type FlowTick = { at: number; text: string }
/** A stretch the session spent working (one turn); `to` is absent while it runs. epoch ms. */
export type BusySpan = { from: number; to?: number }

export type AgentRunStatus = 'running' | 'completed' | 'failed' | 'stopped'
export type MapAgent = {
  id: string
  /** absent: started by the main conversation */
  parentId?: string
  /** subagent type, e.g. Explore, code-worker */
  type: string
  /** the Agent tool's short description */
  description: string
  status: AgentRunStatus
  /** epoch ms */
  startedAt: number
  endedAt?: number
  /** e.g. "Bash: npm run verify" */
  lastTool?: string
  toolCount: number
  transcriptPath?: string
  /** the agent's final report, cut to 600 chars */
  report?: string
  /** its last tool calls, oldest first, at most 20 */
  ticks: FlowTick[]
}

export type MapSession = {
  id: string
  name: string
  cwd: string
  startedAt: number
  goal: string
  goalSource: 'none' | 'prompt' | 'user'
  note: string
  busy: boolean
  lastTool?: string
  toolCount: number
  /** prompts, oldest first, at most 50; text is the first line, at most 200 chars */
  prompts: FlowTick[]
  /** the session's turns, oldest first, at most 200 */
  busySpans: BusySpan[]
  /** the main conversation's last tool calls, oldest first, at most 40 */
  ticks: FlowTick[]
  /** https://github.com/owner/repo, for #N links */
  repoUrl?: string
}

export type SessionMap = {
  v: 1
  session: MapSession
  tasks: MapTask[]
  agents: MapAgent[]
  updatedAt: number
}

export type MapAction =
  | { type: 'session'; id: string; name: string; cwd: string; at: number; repoUrl?: string }
  | { type: 'rename'; name: string }
  | { type: 'prompt'; text: string; at: number }
  | { type: 'goal'; text: string }
  | { type: 'note'; text: string }
  | { type: 'busy'; busy: boolean; at: number }
  | { type: 'tool'; agentId?: string; summary: string; at: number }
  | { type: 'task.create'; id: string; subject: string }
  | { type: 'task.update'; id: string; status?: TaskStatus | 'deleted'; subject?: string }
  | { type: 'todos'; todos: { content: string; status: TaskStatus }[] }
  | { type: 'agent.start'; id: string; parentId?: string; agentType: string; description: string; at: number }
  | { type: 'agent.end'; id: string; status: Exclude<AgentRunStatus, 'running'>; at: number; transcriptPath?: string; report?: string }

export type MapView = { zoom: number; panX: number; panY: number; selected?: string; collapsed: string[]; mode: 'tree' | 'flow' }

export type NodeKind = 'goal' | 'note' | 'header' | 'task' | 'session' | 'agent' | 'peer' | 'person'
export type NodeStatus = TaskStatus | AgentRunStatus | 'busy' | 'idle'
export type LayoutNode = {
  /** generated ids start with "cc-"; cc-user-goal and cc-user-note are the person's editable cells */
  id: string
  kind: NodeKind
  x: number
  y: number
  w: number
  h: number
  /** first line shown in the box */
  label: string
  /** second line, dimmer */
  sublabel?: string
  /** full detail, plain text, may hold newlines */
  tooltip: string
  status?: NodeStatus
  /** URL opened on click in draw.io */
  link?: string
  /** more than 0 when the node is collapsed */
  hiddenChildren?: number
}
export type LayoutEdge = { id: string; from: string; to: string }
export type Layout = { width: number; height: number; nodes: LayoutNode[]; edges: LayoutEdge[] }

/** One live session on this machine, read from ~/.claude/sessions/<pid>.json, with its map when it runs this mod. */
export type PeerSession = {
  sessionId: string
  name: string
  status: string
  entrypoint: string
  cwd: string
  mapFile?: string
  map?: SessionMap
}

/** What the person wrote in the editable cells of the .drawio file. ok is false when the file could not be read. */
export type UserCells = { goal?: string; note?: string; ok: boolean }

/** Shapes the person drew in the .drawio file (cells whose id does not start with cc-), as the pane draws them. */
export type PersonShapes = { nodes: LayoutNode[]; edges: LayoutEdge[] }

/** Sizes for layoutFlow. Units are pixels for the picture and the file, character cells for the terminal. */
export type FlowOptions = {
  /** node ids whose descendants' lanes are folded */
  collapsed: readonly string[]
  /** width of the label column; the track starts there */
  labelWidth: number
  /** width of the time track */
  trackWidth: number
  laneHeight: number
  /** height of the time-axis row above the lanes */
  axisHeight: number
  /** width a folded idle stretch takes */
  gapWidth: number
  /** narrowest bar drawn */
  minBar: number
  /** idle stretches longer than this (ms) are folded */
  foldIdleMs: number
  /** the track never stands for less time than this (ms), so a young session does not stretch */
  minSpanMs: number
  /** the most agent lanes shown; older finished root subtrees fold into one summary lane. Number.POSITIVE_INFINITY shows all */
  laneBudget: number
}
/** One lane: the session or one agent. */
export type FlowLane = {
  /** 'cc-session' or the agent's tree node id (cc-agent-…): the same ids as the tree view */
  id: string
  /** session name, or agent type */
  label: string
  /** session goal, or the agent's description */
  sublabel: string
  /** 0 the session, 1 an agent it started, 2 an agent that one started, … */
  depth: number
  status: NodeStatus
  y: number
  h: number
  tooltip: string
  link?: string
  /** lanes folded under this one (collapsed), 0 when none */
  hidden: number
}
/** A span on a lane: one session turn, or one agent's run. */
export type FlowBar = {
  /** starts with cc-flow- */
  id: string
  /** a FlowLane id */
  lane: string
  x: number
  w: number
  /** 'busy' for a session turn; the agent's status for a run */
  status: NodeStatus
  /** still running: its right end is now */
  running: boolean
  tooltip: string
  /** an ended agent's report, first line, drawn after the bar */
  endLabel?: string
}
/** A point on a lane: a prompt (session lane) or a tool call. */
export type FlowMark = { id: string; lane: string; x: number; kind: 'prompt' | 'tool'; tooltip: string }
/** A link between two lanes at one moment: a spawn (parent → child, at the child's start) or a report (child → parent, at its end). */
export type FlowLink = {
  id: string
  kind: 'spawn' | 'report'
  /** a FlowLane id */
  from: string
  /** a FlowLane id */
  to: string
  x: number
  /** a spawn of an agent still running */
  running: boolean
}
/** A folded idle stretch, e.g. label '40m idle'. */
export type FlowGap = { x: number; w: number; label: string }
/** A label on the time axis: time since the session started, e.g. '5m', '1h20m'. */
export type FlowTime = { x: number; label: string }
/** The timeline, laid out once and drawn as the pane's SVG, the file's Flow page and the terminal's text. */
export type FlowLayout = {
  width: number
  height: number
  options: FlowOptions
  /** x where the track starts (= options.labelWidth) */
  trackX: number
  now: number
  nowX: number
  lanes: FlowLane[]
  bars: FlowBar[]
  marks: FlowMark[]
  links: FlowLink[]
  gaps: FlowGap[]
  times: FlowTime[]
}

/** A page of the .drawio file the mod owns besides the tree: its cells as mxCell XML (ids start with cc-). */
export type DrawioPage = { id: string; name: string; cells: string; width: number; height: number }

declare module 'claude-code' {
  interface PluginState {
    'session-map': { map: Shaped<SessionMap>; view: Shaped<MapView>; extras: Shaped<PersonShapes>; now: Shaped<number> }
  }
}
