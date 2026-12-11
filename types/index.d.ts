// session-map: the type contract. Every shape the mod keeps, writes or draws is declared here once.

export type TaskStatus = 'pending' | 'in_progress' | 'completed'
export type MapTask = { id: string; subject: string; status: TaskStatus }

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
  | { type: 'prompt'; text: string }
  | { type: 'goal'; text: string }
  | { type: 'note'; text: string }
  | { type: 'busy'; busy: boolean }
  | { type: 'tool'; agentId?: string; summary: string }
  | { type: 'task.create'; id: string; subject: string }
  | { type: 'task.update'; id: string; status?: TaskStatus | 'deleted'; subject?: string }
  | { type: 'todos'; todos: { content: string; status: TaskStatus }[] }
  | { type: 'agent.start'; id: string; parentId?: string; agentType: string; description: string; at: number }
  | { type: 'agent.end'; id: string; status: Exclude<AgentRunStatus, 'running'>; at: number; transcriptPath?: string; report?: string }

export type MapView = { zoom: number; panX: number; panY: number; selected?: string; collapsed: string[] }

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

declare module 'claude-code' {
  interface PluginState {
    'session-map': { map: Shaped<SessionMap>; view: Shaped<MapView>; extras: Shaped<PersonShapes> }
  }
}
