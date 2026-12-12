// Renders a sample session (or a saved state file) the way the mod draws it, to check the look without a live session.
// Run: tsx scripts/preview.ts [outDir] [stateFile]   (tsx from any install, e.g. npx tsx)
// Writes <outDir>/flow.svg, tree.svg, map.drawio and prints the terminal timeline at 100 and 60 columns.
// outDir defaults to the current directory (created if missing). stateFile, when given, is a JSON file {v: 1, map, mapFile}
// as the mod writes in ~/.claude/session-map/state/; its map is rendered instead of the sample.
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
  return raw['map'] as SessionMap
}

// The sample: one session, 25 minutes old and busy now, with a five-minute idle stretch from 15 to 21 min.
function sampleMap(now: number): SessionMap {
  const t0 = now - 25 * MIN
  const at = (minutes: number): number => t0 + minutes * MIN
  const base = emptyMap()

  const busySpans: BusySpan[] = [{ from: at(0), to: at(4) }, { from: at(9), to: at(15) }, { from: at(21) }]

  const sessionTicks: FlowTick[] = []
  for (const span of busySpans) {
    const end = span.to ?? now
    let k = 0
    for (let t = span.from + TICK_EVERY; t < end; t += TICK_EVERY) {
      sessionTicks.push({ at: t, text: pick(SESSION_TEXTS, k) })
      k += 1
    }
  }

  const prompts: FlowTick[] = [
    { at: at(0), text: 'Split the invoice service into read and write paths' },
    { at: at(9), text: 'Start with the read model; the write side waits' },
    { at: at(21), text: 'Wire the write side and get the tests green' },
  ]

  const agentFrom = (spec: AgentSpec): MapAgent => {
    const start = at(spec.start)
    const stop = at(spec.end ?? 25)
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
  const agents = specs.map(agentFrom)

  const tasks: MapTask[] = [
    { id: 't1', subject: 'Map the invoice read paths', status: 'completed' },
    { id: 't2', subject: 'Split the write side', status: 'in_progress' },
    { id: 't3', subject: 'Wire the API routes', status: 'pending' },
  ]

  const lastSession = sessionTicks[sessionTicks.length - 1]
  const session: SessionMap['session'] = {
    id: 'sample-session',
    name: 'Refactor billing',
    cwd: '/home/dev/projects/billing',
    startedAt: t0,
    goal: 'Split the invoice service into read and write paths',
    goalSource: 'prompt',
    note: '',
    busy: true,
    ...(lastSession === undefined ? {} : { lastTool: lastSession.text }),
    toolCount: sessionTicks.length,
    prompts,
    busySpans,
    ticks: sessionTicks,
  }

  return { ...base, session, tasks, agents, updatedAt: now }
}

function main(): void {
  const args = process.argv.slice(2)
  const outDir = resolve(args[0] ?? '.')
  const stateFile = args[1]
  const now = Date.now()
  const map = stateFile === undefined ? sampleMap(now) : loadState(stateFile)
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
