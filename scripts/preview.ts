// Renders a sample session (or a saved state file) the way the mod draws it, to check the look without a live session.
// Run: tsx scripts/preview.ts [outDir] [stateFile] [--long]   (tsx from any install, e.g. npx tsx)
// Writes <outDir>/flow.svg, tree.svg, map.drawio and prints the terminal timeline at 100 and 60 columns.
// outDir defaults to the current directory (created if missing). stateFile, when given, is a JSON file {v: 1, map, mapFile}
// as the mod writes in ~/.claude/session-map/state/; its map is rendered instead of the sample.
// --long (anywhere in argv) renders a 4-hour sample with about 40 agents in 8 waves instead of the 25-minute one; it is ignored when a stateFile is given.
// Dev script only: uses node:fs and node:path, is not mod code, and is outside the mod's tsconfig.

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BusySpan, FlowTick, MapAgent, MapTask, MapView, SessionMap } from '../types'
import { buildDrawio } from '../hooks/drawio'
import { layoutFlow, pictureFlowOptions, textFlowOptions } from '../hooks/flow'
import { FLOW_DIAGRAM_ID, flowCells } from '../hooks/flowdrawio'
import { flowSvg } from '../hooks/flowsvg'
import { flowText } from '../hooks/flowtext'
import { layoutSession } from '../hooks/layout'
import { emptyMap } from '../hooks/model'
import { toSvg } from '../hooks/svg'
import type { SvgOptions } from '../hooks/svg'

const MIN = 60_000
const TICK_EVERY = 40_000
const SESSION_TEXTS: readonly string[] = [
  'Read: service.ts',
  'Bash: npm test',
  'Edit: service.ts',
  'Grep: InvoiceReader',
  'Bash: npm run verify -- tsc services/invoice',
  'Read: repository.ts',
]

type AgentSpec = {
  id: string
  parent?: string
  type: string
  description: string
  status: MapAgent['status']
  /** minutes since the session started */
  start: number
  /** minutes since the session started; absent while the run is still going */
  end?: number
  report?: string
  texts: readonly string[]
}

function pick(list: readonly string[], k: number): string {
  return list[k % list.length] ?? ''
}

// Evenly spaced ticks between start and stop, one per text.
function spread(start: number, stop: number, texts: readonly string[]): FlowTick[] {
  const out: FlowTick[] = []
  texts.forEach((text, k) => {
    out.push({ at: start + ((stop - start) * (k + 1)) / (texts.length + 1), text })
  })
  return out
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function loadState(path: string): SessionMap {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!isRecord(raw) || raw['v'] !== 1 || !isRecord(raw['map'])) {
    throw new Error(`${path}: not a session-map state file (expected {v: 1, map, mapFile})`)
  }
  // The state file is the mod's own output; its shape is trusted here, not re-validated.
  // Older versions wrote no prompts, busySpans or ticks; missing ones are filled with [] on new objects.
  const map = raw['map'] as SessionMap
  return {
    ...map,
    session: {
      ...map.session,
      prompts: map.session.prompts ?? [],
      busySpans: map.session.busySpans ?? [],
      ticks: map.session.ticks ?? [],
    },
    agents: map.agents.map((agent) => ({ ...agent, ticks: agent.ticks ?? [] })),
  }
}

// Session ticks: one every TICK_EVERY inside each busy span; an open span runs to now.
function sessionTicksFor(busySpans: readonly BusySpan[], now: number): FlowTick[] {
  const out: FlowTick[] = []
  for (const span of busySpans) {
    const end = span.to ?? now
    let k = 0
    for (let t = span.from + TICK_EVERY; t < end; t += TICK_EVERY) {
      out.push({ at: t, text: pick(SESSION_TEXTS, k) })
      k += 1
    }
  }
  return out
}

// One agent from its spec; a spec without an end runs until nowMinutes.
function agentFrom(spec: AgentSpec, at: (minutes: number) => number, nowMinutes: number): MapAgent {
  const start = at(spec.start)
  const stop = at(spec.end ?? nowMinutes)
  const ticks = spread(start, stop, spec.texts)
  const last = ticks[ticks.length - 1]
  return {
    id: spec.id,
    ...(spec.parent === undefined ? {} : { parentId: spec.parent }),
    type: spec.type,
    description: spec.description,
    status: spec.status,
    startedAt: start,
    ...(spec.end === undefined ? {} : { endedAt: at(spec.end) }),
    ...(last === undefined ? {} : { lastTool: last.text }),
    toolCount: ticks.length,
    ...(spec.report === undefined ? {} : { report: spec.report }),
    ticks,
  }
}

type Scene = {
  id: string
  name: string
  goal: string
  now: number
  t0: number
  /** the minute the session is at now, relative to t0 */
  nowMinutes: number
  busySpans: BusySpan[]
  prompts: FlowTick[]
  specs: readonly AgentSpec[]
  tasks: MapTask[]
}

function assemble(scene: Scene): SessionMap {
  const at = (minutes: number): number => scene.t0 + minutes * MIN
  const base = emptyMap()
  const sessionTicks = sessionTicksFor(scene.busySpans, scene.now)
  const agents = scene.specs.map((spec) => agentFrom(spec, at, scene.nowMinutes))
  const lastSession = sessionTicks[sessionTicks.length - 1]
  const session: SessionMap['session'] = {
    id: scene.id,
    name: scene.name,
    cwd: '/home/dev/projects/billing',
    startedAt: scene.t0,
    goal: scene.goal,
    goalSource: 'prompt',
    note: '',
    busy: true,
    ...(lastSession === undefined ? {} : { lastTool: lastSession.text }),
    toolCount: sessionTicks.length,
    prompts: scene.prompts,
    busySpans: scene.busySpans,
    ticks: sessionTicks,
  }

  return { ...base, session, tasks: scene.tasks, agents, updatedAt: scene.now }
}

// The sample: one session, 25 minutes old and busy now, with a five-minute idle stretch from 15 to 21 min.
function sampleMap(now: number): SessionMap {
  const t0 = now - 25 * MIN
  const at = (minutes: number): number => t0 + minutes * MIN

  const busySpans: BusySpan[] = [{ from: at(0), to: at(4) }, { from: at(9), to: at(15) }, { from: at(21) }]

  const prompts: FlowTick[] = [
    { at: at(0), text: 'Split the invoice service into read and write paths' },
    { at: at(9), text: 'Start with the read model; the write side waits' },
    { at: at(21), text: 'Wire the write side and get the tests green' },
  ]

  const specs: AgentSpec[] = [
    // wave 1 at 1 min
    { id: 'a-w1', type: 'code-worker', description: 'W1 schema.ts', status: 'completed', start: 1, end: 3, report: 'Added the read model', texts: ['Read: schema.ts', 'Edit: schema.ts', 'Bash: npx tsc --noEmit'] },
    { id: 'a-w2', type: 'code-worker', description: 'W2 repo.ts', status: 'completed', start: 1, end: 3.5, report: 'Repository read methods added', texts: ['Read: repository.ts', 'Edit: repository.ts', 'Edit: repository.ts', 'Bash: npm run verify -- tsc services/invoice'] },
    { id: 'a-w3', type: 'code-worker', description: 'W3 api.ts', status: 'failed', start: 1, end: 2.5, report: 'BLOCKED: route owner unclear', texts: ['Read: route.ts', 'Grep: invoiceRoute', 'Read: README.md'] },
    // an Explore at 10 min, with two nested probes
    { id: 'a-ex', type: 'Explore', description: 'Map invoice call sites', status: 'completed', start: 10, end: 12, report: 'Three callers; the read path is pure', texts: ['Grep: createInvoice', 'Read: service.ts', 'Grep: InvoiceReader', 'Read: billing.ts', 'Bash: rg invoice services'] },
    { id: 'a-ex-1', parent: 'a-ex', type: 'Explore', description: 'probe: billing readers', status: 'completed', start: 10.5, end: 11.5, report: 'Readers: 2', texts: ['Grep: InvoiceReader', 'Read: billing.ts', 'Read: reports.ts'] },
    { id: 'a-ex-2', parent: 'a-ex', type: 'Explore', description: 'probe: write callers', status: 'completed', start: 10.5, end: 11.5, report: 'Writers: 1', texts: ['Grep: saveInvoice', 'Read: order.ts', 'Read: payments.ts'] },
    // wave 2 at 22 min
    { id: 'a-ta', type: 'test-author', description: 'Tests: read path', status: 'running', start: 22, texts: ['Read: read-model.ts', 'Edit: read.test.ts', 'Bash: npm test -- invoice', 'Read: read.test.ts'] },
    { id: 'a-tb', type: 'test-author', description: 'Tests: write path', status: 'running', start: 22, texts: ['Read: write-model.ts', 'Edit: write.test.ts', 'Bash: npm test -- invoice/write', 'Read: write.test.ts'] },
    { id: 'a-cw', type: 'code-worker', description: 'W4 api routes', status: 'stopped', start: 22, end: 23, texts: ['Read: route.ts', 'Edit: route.ts', 'Bash: npm run verify'] },
  ]

  const tasks: MapTask[] = [
    { id: 't1', subject: 'Map the invoice read paths', status: 'completed' },
    { id: 't2', subject: 'Split the write side', status: 'in_progress' },
    { id: 't3', subject: 'Wire the API routes', status: 'pending' },
  ]

  return assemble({
    id: 'sample-session',
    name: 'Refactor billing',
    goal: 'Split the invoice service into read and write paths',
    now,
    t0,
    nowMinutes: 25,
    busySpans,
    prompts,
    specs,
    tasks,
  })
}

// The long sample: four hours, eight waves of agents, one 20-minute idle stretch in the middle.
const LONG_MINUTES = 240
const LONG_BUSY: readonly (readonly [number, number])[] = [[0, 120], [140, 240]]
const LONG_WAVE_AT: readonly number[] = [2, 28, 52, 76, 100, 145, 170, 200]
const LONG_WAVE_SIZE: readonly number[] = [4, 5, 4, 6, 4, 5, 4, 4]
const LONG_TYPES: readonly string[] = ['code-worker', 'test-author', 'probe-worker', 'Explore']
const LONG_TOPICS: readonly string[] = [
  'schema',
  'repository read path',
  'service guard',
  'api routes',
  'unit tests',
  'integration tests',
  'docs',
  'lint sweep',
  'types',
  'backfill check',
]
const LONG_PROMPT_TEXTS: readonly string[] = [
  'Plan the read and write split in three waves',
  'Start with the schema; keep the old columns until the backfill is done',
  'Repository first, then the service guard',
  'Tests for both paths before the routes move',
  'Check the backfill numbers against the staging copy',
  'Wire the API routes and get the suite green',
]
const LONG_TASKS: MapTask[] = [
  { id: 'l1', subject: 'Read paths mapped', status: 'completed' },
  { id: 'l2', subject: 'Write side split', status: 'in_progress' },
  { id: 'l3', subject: 'API routes rewired', status: 'pending' },
]

// Busy in 20-minute chunks with a 1-minute gap between chunks (under 90 s, so nothing folds); the last chunk is open.
function longBusySpans(at: (minutes: number) => number): BusySpan[] {
  const chunks: { from: number; until: number }[] = []
  for (const [from, until] of LONG_BUSY) {
    for (let m = from; m < until; m += 21) {
      chunks.push({ from: m, until: Math.min(m + 20, until) })
    }
  }
  return chunks.map((chunk, i) => (i === chunks.length - 1 ? { from: at(chunk.from) } : { from: at(chunk.from), to: at(chunk.until) }))
}

// Waves of agents; wave 8 is running now. Two failures, two parents with nested probes, the rest completed.
function longSpecs(): AgentSpec[] {
  const specs: AgentSpec[] = []
  LONG_WAVE_AT.forEach((waveAt, w) => {
    const size = LONG_WAVE_SIZE[w] ?? 0
    const running = w === LONG_WAVE_AT.length - 1
    for (let k = 0; k < size; k += 1) {
      const id = `w${w + 1}-${k + 1}`
      const start = waveAt + k * 2
      const span = 4 + ((w + k * 3) % 8)
      const topic = pick(LONG_TOPICS, w * 5 + k)
      const failed = (w === 2 && k === 1) || (w === 5 && k === 2)
      const status: MapAgent['status'] = running ? 'running' : failed ? 'failed' : 'completed'
      const report = failed ? 'BLOCKED: owner of this file unclear' : running ? undefined : `Done: ${topic}`
      specs.push({
        id,
        type: pick(LONG_TYPES, w + k),
        description: `${topic} (wave ${w + 1})`,
        status,
        start,
        ...(running ? {} : { end: start + span }),
        ...(report === undefined ? {} : { report }),
        texts: [0, 1, 2].map((j) => pick(SESSION_TEXTS, w + k + j)),
      })
      const kids = (w === 3 && k === 0) || (w === 6 && k === 3) ? 2 : 0
      for (let j = 0; j < kids; j += 1) {
        specs.push({
          id: `${id}-${j + 1}`,
          parent: id,
          type: 'probe-worker',
          description: `probe: ${topic} ${j + 1}`,
          status: 'completed',
          start: start + 1,
          end: start + 3,
          report: 'Checked',
          texts: [pick(SESSION_TEXTS, j), pick(SESSION_TEXTS, j + 1)],
        })
      }
    }
  })
  return specs
}

function longMap(now: number): SessionMap {
  const t0 = now - LONG_MINUTES * MIN
  const at = (minutes: number): number => t0 + minutes * MIN

  // A prompt every 15 minutes across the four hours.
  const prompts: FlowTick[] = []
  for (let m = 0, k = 0; m < LONG_MINUTES; m += 15, k += 1) {
    prompts.push({ at: at(m), text: pick(LONG_PROMPT_TEXTS, k) })
  }

  return assemble({
    id: 'long-session',
    name: 'Long billing refactor',
    goal: 'Split the invoice service into read and write paths',
    now,
    t0,
    nowMinutes: LONG_MINUTES,
    busySpans: longBusySpans(at),
    prompts,
    specs: longSpecs(),
    tasks: LONG_TASKS,
  })
}

function main(): void {
  const argv = process.argv.slice(2)
  const long = argv.includes('--long')
  const args = argv.filter((arg) => arg !== '--long')
  const outDir = resolve(args[0] ?? '.')
  const stateFile = args[1]
  const now = Date.now()
  let map: SessionMap
  if (stateFile !== undefined) {
    map = loadState(stateFile)
  } else if (long) {
    map = longMap(now)
  } else {
    map = sampleMap(now)
  }
  mkdirSync(outDir, { recursive: true })

  // The same calls the mod makes: picture flow, tree, drawio with the flow page.
  const flow = layoutFlow(map, now, pictureFlowOptions([]))
  const view: MapView = { zoom: 1, panX: 0, panY: 0, collapsed: [], mode: 'flow' }
  const svgOpts: SvgOptions = { maxChars: 131072, title: 'Session map', motion: false }
  const tree = layoutSession(map, [])

  const files: { name: string; text: string }[] = [
    { name: 'flow.svg', text: flowSvg(flow, view, svgOpts) },
    { name: 'tree.svg', text: toSvg(tree, view, svgOpts) },
    {
      name: 'map.drawio',
      text: buildDrawio(tree, {
        pageName: map.session.name,
        pages: [{ id: FLOW_DIAGRAM_ID, name: 'Flow', cells: flowCells(flow), width: flow.width + 200, height: flow.height + 8 }],
      }),
    },
  ]
  for (const file of files) {
    const path = join(outDir, file.name)
    writeFileSync(path, file.text)
    console.log(`${path}  ${statSync(path).size} bytes`)
  }

  for (const columns of [100, 60]) {
    console.log(`\n--- terminal timeline, ${columns} columns ---`)
    for (const line of flowText(layoutFlow(map, now, textFlowOptions([], columns)), columns)) {
      console.log(line.text)
    }
  }
}

main()
