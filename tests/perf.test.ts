import { expect, test } from 'claude-code/testing'
import { layoutFlow, pictureFlowOptions, textFlowOptions } from '../hooks/flow'
import { flowText } from '../hooks/flowtext'
import { flowSvg } from '../hooks/flowsvg'
import { FLOW_DIAGRAM_ID, flowCells } from '../hooks/flowdrawio'
import { buildDrawio } from '../hooks/drawio'
import { layoutSession } from '../hooks/layout'
import { toSvg } from '../hooks/svg'
import { emptyMap } from '../hooks/model'
import type { AgentRunStatus, BusySpan, FlowTick, MapAgent, MapView, SessionMap } from '../types'

// Speed of the drawing paths on a map at every history cap. Limits are hard: a slow path is a finding, not a reason to loosen one.

// The mod's tsconfig has no console typing; the runtime has it.
declare const console: { log: (...args: unknown[]) => void }

const SEC = 1000
const MIN = 60 * SEC
const T0 = 1_700_000_000_000
const LIMIT_MS = 300
const FILE_LIMIT_MS = 500
const TOTAL_LIMIT_MS = 500
const TEXT_200 = 'x'.repeat(200)
const VIEW: MapView = { zoom: 1, panX: 0, panY: 0, collapsed: [], mode: 'flow' }

const ticks = (n: number, from: number, step: number): FlowTick[] =>
  Array.from({ length: n }, (_, i) => ({ at: from + i * step, text: `${i}`.padEnd(3, ' ') + TEXT_200.slice(3) }))

// 200 spans: ~40 s busy, ~30 s idle, plus two 30-minute idle stretches.
function spans(): { spans: BusySpan[]; end: number } {
  const out: BusySpan[] = []
  let t = T0
  for (let i = 0; i < 200; i++) {
    if (i === 60 || i === 140) t += 30 * MIN
    out.push({ from: t, to: t + 40 * SEC })
    t += 70 * SEC
  }
  return { spans: out, end: t }
}

function fixture(): { map: SessionMap; now: number } {
  const { spans: busySpans, end } = spans()
  const now = end
  const span = now - T0
  const m = emptyMap()
  const agents: MapAgent[] = []
  for (let g = 0; g < 8; g++) {
    const last = g === 7
    for (let k = 0; k < 5; k++) {
      const n = g * 5 + k
      // group of 5: root, child, grandchild (2 deep), second child of the root, second child of the first child
      const parentId = [undefined, `a${g * 5}`, `a${g * 5 + 1}`, `a${g * 5}`, `a${g * 5 + 1}`][k]
      const startedAt = T0 + Math.floor((span * n) / 41)
      const status: AgentRunStatus = last ? 'running' : n % 7 === 3 ? 'failed' : n % 11 === 5 ? 'stopped' : 'completed'
      agents.push({
        id: `a${n}`,
        ...(parentId ? { parentId } : {}),
        type: k === 0 ? 'code-worker' : 'Explore',
        description: TEXT_200,
        status,
        startedAt,
        ...(last ? {} : { endedAt: startedAt + 5 * MIN }),
        lastTool: 'Bash: ' + TEXT_200.slice(0, 60),
        toolCount: 20,
        report: TEXT_200.repeat(3),
        ticks: ticks(20, startedAt, 15 * SEC),
      })
    }
  }
  m.session = {
    ...m.session,
    id: 's1',
    name: TEXT_200,
    goal: TEXT_200,
    goalSource: 'user',
    startedAt: T0,
    busy: false,
    toolCount: 400,
    prompts: ticks(50, T0, 4 * MIN),
    busySpans,
    ticks: ticks(40, T0 + 10 * MIN, 5 * MIN),
  }
  m.tasks = Array.from({ length: 40 }, (_, i) => ({
    id: `t${i}`,
    subject: TEXT_200,
    status: i < 30 ? 'completed' : i < 35 ? 'in_progress' : 'pending',
  }))
  m.agents = agents
  m.updatedAt = now
  return { map: m, now }
}

function timed<T>(label: string, fn: () => T): { value: T; ms: number } {
  const t = Date.now()
  const value = fn()
  const ms = Date.now() - t
  console.log(`PERF ${label}: ${ms} ms`)
  return { value, ms }
}

const FX = fixture()

test('fixture sits at the caps', () => {
  expect(FX.map.agents.length).toBe(40)
  expect(FX.map.agents.every((a) => a.ticks.length === 20)).toBe(true)
  expect(FX.map.session.prompts.length).toBe(50)
  expect(FX.map.session.busySpans.length).toBe(200)
  expect(FX.map.session.ticks.length).toBe(40)
  expect(FX.map.tasks.length).toBe(40)
})

test('perf: pane desktop path (layoutFlow + flowSvg) stays under 300 ms and within the size cap', () => {
  const total = timed('pane desktop layoutFlow+flowSvg', () => {
    const layout = layoutFlow(FX.map, FX.now, pictureFlowOptions([]))
    return flowSvg(layout, VIEW, { maxChars: 131072, title: 'Session map' })
  })
  expect(total.value.length).toBeLessThanOrEqual(131072)
  expect(total.ms).toBeLessThan(LIMIT_MS)
})

test('perf: pane terminal path (layoutFlow + flowText at 100 columns) stays under 300 ms', () => {
  const r = timed('pane terminal layoutFlow+flowText', () => flowText(layoutFlow(FX.map, FX.now, textFlowOptions([], 100)), 100))
  expect(r.value.length).toBeGreaterThan(0)
  expect(r.ms).toBeLessThan(LIMIT_MS)
})

test('perf: pane builds picture and alt text together in under 500 ms', () => {
  const first = timed('pane desktop (again)', () =>
    flowSvg(layoutFlow(FX.map, FX.now, pictureFlowOptions([])), VIEW, { maxChars: 131072, title: 'Session map' }),
  )
  const alt = timed('pane alt text layoutFlow+flowText', () => flowText(layoutFlow(FX.map, FX.now, textFlowOptions([], 100)), 100))
  expect(first.value.length).toBeGreaterThan(0)
  expect(alt.value.length).toBeGreaterThan(0)
  const sum = first.ms + alt.ms
  console.log(`PERF pane 1+3 total: ${sum} ms`)
  expect(sum).toBeLessThan(TOTAL_LIMIT_MS)
})

test('perf: tree path (layoutSession + toSvg) stays under 300 ms', () => {
  const r = timed('tree layoutSession+toSvg', () =>
    toSvg(layoutSession(FX.map, []), { ...VIEW, mode: 'tree' }, { maxChars: 131072, title: 'Session map' }),
  )
  expect(r.value.length).toBeGreaterThan(0)
  expect(r.ms).toBeLessThan(LIMIT_MS)
})

test('perf: file path builds the .drawio fresh and as a rewrite, each under 500 ms', () => {
  let existing: string | null = null
  const build = (): string => {
    const layout = layoutFlow(FX.map, FX.now, { ...pictureFlowOptions([]), laneBudget: Number.POSITIVE_INFINITY })
    const cells = flowCells(layout)
    return buildDrawio(layoutSession(FX.map, []), {
      pageName: 'S',
      ...(existing === null ? {} : { existing }),
      pages: [{ id: FLOW_DIAGRAM_ID, name: 'Flow', cells, width: layout.width + 200, height: layout.height + 8 }],
    })
  }
  const fresh = timed('file build fresh', build)
  expect(fresh.value).toContain(FLOW_DIAGRAM_ID)
  existing = fresh.value
  const rewrite = timed('file build rewrite (existing = first output)', build)
  expect(rewrite.value).toContain(FLOW_DIAGRAM_ID)
  expect(fresh.ms).toBeLessThan(FILE_LIMIT_MS)
  expect(rewrite.ms).toBeLessThan(FILE_LIMIT_MS)
})
