import { expect, test } from 'claude-code/testing'
import { formatElapsed, layoutFlow, pictureFlowOptions, textFlowOptions } from '../hooks/flow'
import { flowText } from '../hooks/flowtext'
import { agentNodeId } from '../hooks/layout'
import type { OutlineLine } from '../hooks/outline'
import { emptyMap } from '../hooks/model'
import type { FlowBar, FlowLayout, FlowLane, FlowLink, FlowMark, FlowOptions, MapAgent, SessionMap } from '../types'

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`expected ${what} to exist`)
  return v
}

const MIN = 60_000
const T0 = 1_700_000_000_000
const EPS = 1e-6

const agent = (id: string, o: Partial<MapAgent> = {}): MapAgent => ({
  id, type: 'Explore', description: 'look around', status: 'running', startedAt: T0, toolCount: 0, ticks: [], ...o,
})
const laneOf = (f: FlowLayout, id: string): FlowLane => must(f.lanes.find((l) => l.id === id), `lane ${id}`)
const barsOf = (f: FlowLayout, lane: string): FlowBar[] => f.bars.filter((b) => b.lane === lane)
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3
const lineOf = (lines: OutlineLine[], id: string) => must(lines.find((l) => l.nodeId === id), `line ${id}`)

// A session that has been busy since T0, still running: no idle stretch anywhere.
function base(agents: MapAgent[] = []): SessionMap {
  const m = emptyMap()
  m.session = { ...m.session, id: 's1', name: 'main', goal: 'ship it', startedAt: T0, busy: true, busySpans: [{ from: T0 }] }
  m.agents = agents
  return m
}

const OPTS = pictureFlowOptions([])

function deepFreeze(v: unknown): void {
  if (typeof v !== 'object' || v === null || Object.isFrozen(v)) return
  Object.freeze(v)
  for (const k of Object.values(v)) deepFreeze(k)
}

// --- formatElapsed / options ---

test('formatElapsed: minutes, hours, floors', () => {
  expect(formatElapsed(0)).toBe('0m')
  expect(formatElapsed(59_999)).toBe('0m')
  expect(formatElapsed(MIN)).toBe('1m')
  expect(formatElapsed(59 * MIN + 59_000)).toBe('59m')
  expect(formatElapsed(80 * MIN)).toBe('1h20m')
  expect(formatElapsed(120 * MIN)).toBe('2h')
  expect(formatElapsed(60 * MIN)).toBe('1h')
})

test('pictureFlowOptions and textFlowOptions follow the contract', () => {
  expect(pictureFlowOptions(['x'])).toEqual({
    collapsed: ['x'], labelWidth: 240, trackWidth: 900, laneHeight: 30, axisHeight: 28, gapWidth: 28, minBar: 3, foldIdleMs: 120000, minSpanMs: 60000,
  })
  const t = textFlowOptions([], 100)
  expect(t.labelWidth).toBe(28) // round(30) clamped to 28
  expect(t.trackWidth).toBe(100 - 28 - 1 - 20) // endRoom round(20) leaves room for a report after the track
  expect([t.laneHeight, t.axisHeight, t.gapWidth, t.minBar, t.foldIdleMs, t.minSpanMs]).toEqual([1, 1, 1, 1, 120000, 60000])
  const narrow = textFlowOptions([], 20)
  expect(narrow.labelWidth).toBe(14) // round(6) clamped up
  expect(narrow.trackWidth).toBe(10) // max(10, 20 - 14 - 1 - 8)
  const mid = textFlowOptions([], 80)
  expect(mid.labelWidth).toBe(24)
  expect(mid.trackWidth).toBe(80 - 24 - 1 - 16) // endRoom round(16)
  const wide = textFlowOptions([], 200)
  expect(wide.labelWidth).toBe(28) // clamped down
  expect(wide.trackWidth).toBe(200 - 28 - 1 - 24) // endRoom clamped to 24
})

// --- lanes ---

function treeMap(): SessionMap {
  return base([
    agent('a3', { startedAt: T0 + 2 * MIN }),
    agent('a2', { parentId: 'a1', startedAt: T0 + 3 * MIN }),
    agent('a1', { startedAt: T0 + 1 * MIN }),
    agent('a4', { parentId: 'ghost', startedAt: T0 + 4 * MIN }),
    agent('a5', { parentId: 'a1', startedAt: T0 + 3 * MIN }), // ties a2 on startedAt: id breaks it
  ])
}

test('lanes: session first, depth-first, siblings by startedAt then id, orphan is a root', () => {
  const f = layoutFlow(treeMap(), T0 + 10 * MIN, OPTS)
  expect(f.lanes.map((l) => l.id)).toEqual([
    'cc-session', agentNodeId('a1'), agentNodeId('a2'), agentNodeId('a5'), agentNodeId('a3'), agentNodeId('a4'),
  ])
  expect(f.lanes.map((l) => l.depth)).toEqual([0, 1, 2, 2, 1, 1])
  f.lanes.forEach((l, i) => expect(l.y).toBe(OPTS.axisHeight + i * OPTS.laneHeight))
  expect(f.lanes.every((l) => l.hidden === 0)).toBe(true)
  expect(f.width).toBe(OPTS.labelWidth + OPTS.trackWidth)
  expect(f.height).toBe(OPTS.axisHeight + 6 * OPTS.laneHeight)
  expect(f.trackX).toBe(OPTS.labelWidth)
})

test('collapsed agent keeps its lane, hides descendants, reports the count', () => {
  const f = layoutFlow(treeMap(), T0 + 10 * MIN, pictureFlowOptions([agentNodeId('a1')]))
  expect(f.lanes.map((l) => l.id)).toEqual(['cc-session', agentNodeId('a1'), agentNodeId('a3'), agentNodeId('a4')])
  expect(laneOf(f, agentNodeId('a1')).hidden).toBe(2)
  expect(f.height).toBe(OPTS.axisHeight + 4 * OPTS.laneHeight)
  expect(f.bars.some((b) => b.lane === agentNodeId('a2'))).toBe(false)
})

test('collapsed session shows only the session lane, hidden = agent count', () => {
  const f = layoutFlow(treeMap(), T0 + 10 * MIN, pictureFlowOptions(['cc-session']))
  expect(f.lanes.map((l) => l.id)).toEqual(['cc-session'])
  expect(f.lanes[0]?.hidden).toBe(5)
  expect(f.bars.every((b) => b.lane === 'cc-session')).toBe(true)
  expect(f.links).toEqual([])
})

// --- bars, marks, links ---

test('bars: session turns and agent runs, running flags, minBar, ids', () => {
  const m = base([
    agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 6 * MIN, status: 'completed', report: 'all good' }),
    agent('a2', { startedAt: T0 + 7 * MIN }),
    agent('a3', { startedAt: T0 + 8 * MIN, endedAt: T0 + 8 * MIN + 1000, status: 'failed', report: 'boom' }),
  ])
  m.session.busySpans = [{ from: T0, to: T0 + 5 * MIN }, { from: T0 + 6 * MIN }]
  const f = layoutFlow(m, T0 + 10 * MIN, OPTS)
  expect(f.bars.every((b) => b.id.startsWith('cc-flow-'))).toBe(true)
  const s = barsOf(f, 'cc-session')
  expect(s).toHaveLength(2)
  expect(s.every((b) => b.status === 'busy')).toBe(true)
  expect(s.filter((b) => b.running)).toHaveLength(1)
  expect(must(s.find((b) => !b.running), 'closed turn').w).toBeGreaterThan(0)
  const a1 = barsOf(f, agentNodeId('a1'))
  expect(a1).toHaveLength(1)
  expect(a1[0]?.running).toBe(false)
  expect(a1[0]?.status).toBe('completed')
  expect(a1[0]?.endLabel).toBe('all good')
  const a2 = must(barsOf(f, agentNodeId('a2'))[0], 'a2 bar')
  expect(a2.running).toBe(true)
  expect(a2.endLabel).toBeUndefined()
  // right end of a running bar is now
  expect(near(a2.x + a2.w, f.nowX)).toBe(true)
  const a3 = must(barsOf(f, agentNodeId('a3'))[0], 'a3 bar')
  expect(a3.w).toBeGreaterThanOrEqual(OPTS.minBar)
  for (const b of f.bars) expect(b.w).toBeGreaterThanOrEqual(OPTS.minBar)
})

test('endLabel: first line of the report, 80 max with an ellipsis', () => {
  const long = 'x'.repeat(100)
  const m = base([
    agent('a1', { status: 'completed', endedAt: T0 + MIN, report: 'first line\nsecond line' }),
    agent('a2', { status: 'completed', endedAt: T0 + MIN, report: long + '\nmore' }),
    agent('a3', { status: 'completed', endedAt: T0 + MIN, report: 'y'.repeat(80) }),
  ])
  const f = layoutFlow(m, T0 + 5 * MIN, OPTS)
  expect(barsOf(f, agentNodeId('a1'))[0]?.endLabel).toBe('first line')
  expect(barsOf(f, agentNodeId('a2'))[0]?.endLabel).toBe('x'.repeat(79) + '…')
  expect(barsOf(f, agentNodeId('a3'))[0]?.endLabel).toBe('y'.repeat(80))
})

test('marks: prompts and session ticks on the session lane, agent ticks on their lanes, none for hidden agents', () => {
  const m = base([
    agent('a1', { startedAt: T0 + MIN, ticks: [{ at: T0 + 2 * MIN, text: 'Bash: ls' }] }),
    agent('a2', { parentId: 'a1', startedAt: T0 + MIN, ticks: [{ at: T0 + 3 * MIN, text: 'Read: x' }] }),
  ])
  m.session.prompts = [{ at: T0 + 10_000, text: 'hello' }]
  m.session.ticks = [{ at: T0 + 4 * MIN, text: 'Edit: y' }]
  const f = layoutFlow(m, T0 + 10 * MIN, OPTS)
  const marks = (lane: string): FlowMark[] => f.marks.filter((k) => k.lane === lane)
  expect(marks('cc-session').map((k) => k.kind).sort()).toEqual(['prompt', 'tool'])
  expect(marks(agentNodeId('a1'))).toHaveLength(1)
  expect(marks(agentNodeId('a1'))[0]?.kind).toBe('tool')
  expect(marks(agentNodeId('a2'))).toHaveLength(1)
  const folded = layoutFlow(m, T0 + 10 * MIN, pictureFlowOptions([agentNodeId('a1')]))
  expect(folded.marks.some((k) => k.lane === agentNodeId('a2'))).toBe(false)
  expect(folded.marks.some((k) => k.lane === agentNodeId('a1'))).toBe(true)
})

test('links: spawn parent to child at its start, report child to parent at its end', () => {
  const m = base([
    agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 6 * MIN, status: 'completed', report: 'ok' }),
    agent('a2', { parentId: 'a1', startedAt: T0 + 3 * MIN }),
  ])
  const f = layoutFlow(m, T0 + 10 * MIN, OPTS)
  const a1 = agentNodeId('a1')
  const a2 = agentNodeId('a2')
  const find = (kind: FlowLink['kind'], from: string, to: string) => f.links.find((l) => l.kind === kind && l.from === from && l.to === to)
  const spawn1 = must(find('spawn', 'cc-session', a1), 'root spawn')
  const spawn2 = must(find('spawn', a1, a2), 'child spawn')
  const report1 = must(find('report', a1, 'cc-session'), 'root report')
  expect(spawn1.running).toBe(false)
  expect(spawn2.running).toBe(true)
  expect(near(spawn1.x, must(barsOf(f, a1)[0], 'a1 bar').x)).toBe(true)
  expect(near(spawn2.x, must(barsOf(f, a2)[0], 'a2 bar').x)).toBe(true)
  const a1bar = must(barsOf(f, a1)[0], 'a1 bar')
  expect(near(report1.x, a1bar.x + a1bar.w)).toBe(true)
  // the running child has not reported
  expect(f.links.some((l) => l.kind === 'report' && l.from === a2)).toBe(false)
})

// --- time ---

test('time axis: no folds on an old session ends nowX at the track end; labels from 0m, spaced, increasing', () => {
  const f = layoutFlow(base(), T0 + 25 * MIN, OPTS)
  expect(f.gaps).toEqual([])
  expect(near(f.nowX, f.trackX + OPTS.trackWidth)).toBe(true)
  expect(f.times[0]).toEqual({ x: f.trackX, label: '0m' })
  const minGap = Math.max(7, OPTS.trackWidth / 10)
  for (let i = 1; i < f.times.length; i++) {
    expect(f.times[i]!.x - f.times[i - 1]!.x).toBeGreaterThanOrEqual(minGap - EPS)
  }
  expect(f.times.length).toBeGreaterThan(1)
})

test('young session (30 s old) is not stretched; one older than minSpanMs fills the track', () => {
  const f = layoutFlow(base(), T0 + 30_000, OPTS)
  expect(f.gaps).toEqual([])
  expect(near(f.nowX, f.trackX + OPTS.trackWidth / 2)).toBe(true)
  const run = must(barsOf(f, 'cc-session')[0], 'turn bar')
  expect(near(run.x, f.trackX)).toBe(true)
  expect(near(run.x + run.w, f.nowX)).toBe(true)
  const older = layoutFlow(base(), T0 + MIN + 1000, OPTS)
  expect(near(older.nowX, older.trackX + OPTS.trackWidth)).toBe(true)
})

function idleMap(): SessionMap {
  const m = base([
    agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 8 * MIN, status: 'completed', report: 'done' }),
  ])
  m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 50 * MIN }]
  return m
}

test('a 40-minute idle stretch folds to exactly gapWidth and is labelled', () => {
  const f = layoutFlow(idleMap(), T0 + 60 * MIN, OPTS)
  expect(f.gaps).toHaveLength(1)
  const gap = must(f.gaps[0], 'gap')
  expect(gap.w).toBe(OPTS.gapWidth)
  expect(gap.label).toBe('40m idle')
  const [first, second] = barsOf(f, 'cc-session').sort((a, b) => a.x - b.x)
  const a = must(first, 'first turn')
  const b = must(second, 'second turn')
  // 20 active minutes share the track minus the fold
  expect(near(a.w, (10 / 20) * (OPTS.trackWidth - OPTS.gapWidth))).toBe(true)
  expect(near(gap.x, a.x + a.w)).toBe(true)
  expect(near(b.x - (a.x + a.w), OPTS.gapWidth)).toBe(true)
  expect(near(f.nowX, f.trackX + OPTS.trackWidth)).toBe(true)
  // time labels never fall inside the fold
  for (const t of f.times) expect(t.x > gap.x + EPS && t.x < gap.x + gap.w - EPS).toBe(false)
})

test('an idle stretch of exactly foldIdleMs is not folded', () => {
  const m = base()
  m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 12 * MIN }]
  expect(layoutFlow(m, T0 + 20 * MIN, OPTS).gaps).toEqual([])
  m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 12 * MIN + 1000 }]
  expect(layoutFlow(m, T0 + 20 * MIN, OPTS).gaps).toHaveLength(1)
})

// --- purity ---

test('purity: deep-frozen inputs lay out and render without mutation, same answer twice', () => {
  const m = treeMap()
  m.session.prompts = [{ at: T0 + 1000, text: 'go' }]
  m.session.ticks = [{ at: T0 + 2000, text: 'Bash: ls' }]
  const opts = textFlowOptions(['cc-nothing'], 80)
  deepFreeze(m)
  deepFreeze(opts)
  const a = layoutFlow(m, T0 + 10 * MIN, opts)
  const b = layoutFlow(m, T0 + 10 * MIN, opts)
  expect(a).toEqual(b)
  deepFreeze(a)
  expect(flowText(a, 80)).toEqual(flowText(b, 80))
})

// --- generative ---

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomMap(seed: number): { map: SessionMap; now: number } {
  const r = rng(seed)
  const span = Math.floor((1 + r() * 180) * MIN)
  const now = T0 + span
  const at = () => T0 + Math.floor(r() * span)
  const m = base()
  const spans: { from: number; to?: number }[] = []
  let cursor = T0
  while (cursor < now && spans.length < 8) {
    const from = cursor + Math.floor(r() * 40 * MIN)
    if (from >= now) break
    const to = from + Math.floor(r() * 15 * MIN)
    if (to >= now) { spans.push({ from }); break }
    spans.push({ from, to })
    cursor = to + 1000
  }
  m.session.busySpans = spans
  m.session.prompts = Array.from({ length: Math.floor(r() * 4) }, () => ({ at: at(), text: 'p' }))
  m.session.ticks = Array.from({ length: Math.floor(r() * 4) }, () => ({ at: at(), text: 't' }))
  const n = Math.floor(r() * 8)
  m.agents = Array.from({ length: n }, (_, i) => {
    const start = at()
    const ended = r() < 0.6
    const end = ended ? Math.min(now, start + Math.floor(r() * 20 * MIN)) : undefined
    return agent('g' + i, {
      parentId: i > 0 && r() < 0.5 ? 'g' + Math.floor(r() * i) : undefined,
      startedAt: start,
      endedAt: end,
      status: ended ? 'completed' : 'running',
      ticks: Array.from({ length: Math.floor(r() * 3) }, () => ({ at: Math.min(now, start + Math.floor(r() * 10 * MIN)), text: 'x' })),
    })
  })
  return { map: m, now }
}

test('generative: every x inside the track, bars clear of folds, folds sized, labels ordered', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const { map, now } = randomMap(seed)
    const o: FlowOptions = pictureFlowOptions([])
    const f = layoutFlow(map, now, o)
    const lo = f.trackX - EPS
    const hi = f.trackX + o.trackWidth + EPS
    const ctx = `seed ${seed}`
    expect([ctx, f.nowX >= lo && f.nowX <= hi]).toEqual([ctx, true])
    for (const b of f.bars) {
      expect([ctx, b.id, b.x >= lo && b.x <= hi]).toEqual([ctx, b.id, true])
      expect([ctx, b.id, b.w >= o.minBar - EPS]).toEqual([ctx, b.id, true])
      // a bar never covers a fold (a bar widened to minBar may touch its edge)
      if (b.w > o.minBar + EPS) {
        for (const g of f.gaps) {
          expect([ctx, b.id, b.x + b.w <= g.x + 1e-3 || b.x >= g.x + g.w - 1e-3]).toEqual([ctx, b.id, true])
        }
      }
    }
    for (const k of f.marks) expect([ctx, k.id, k.x >= lo && k.x <= hi]).toEqual([ctx, k.id, true])
    for (const l of f.links) expect([ctx, l.id, l.x >= lo && l.x <= hi]).toEqual([ctx, l.id, true])
    for (const g of f.gaps) {
      expect(g.w).toBe(o.gapWidth)
      expect(g.x >= lo && g.x + g.w <= hi).toBe(true)
    }
    const gaps = [...f.gaps].sort((a, b) => a.x - b.x)
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]!.x >= gaps[i - 1]!.x + gaps[i - 1]!.w - 1e-3).toBe(true)
    // lane bars, ordered by x, run left to right
    for (const lane of f.lanes) {
      const xs = barsOf(f, lane.id).map((b) => b.x)
      expect(xs).toEqual([...xs].sort((a, b) => a - b))
    }
    expect(f.times[0]).toEqual({ x: f.trackX, label: '0m' })
    const minGap = Math.max(7, o.trackWidth / 10)
    for (let i = 1; i < f.times.length; i++) {
      expect([ctx, f.times[i]!.x - f.times[i - 1]!.x >= minGap - EPS]).toEqual([ctx, true])
    }
    for (const t of f.times) {
      for (const g of f.gaps) expect([ctx, t.x > g.x + EPS && t.x < g.x + g.w - EPS]).toEqual([ctx, false])
    }
    expect(f.width).toBe(o.labelWidth + o.trackWidth)
    expect(f.height).toBe(o.axisHeight + f.lanes.length * o.laneHeight)
  }
})

// --- flowText ---

const COLS = 80
const textOf = (m: SessionMap, now: number, collapsed: string[] = []) => {
  const o = textFlowOptions(collapsed, COLS)
  return { lines: flowText(layoutFlow(m, now, o), COLS), o }
}

test('flowText: axis line, one line per lane, nodeIds, width bound', () => {
  const m = base([
    agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 3 * MIN, status: 'completed', report: 'ok' }),
    agent('a2', { parentId: 'a1', startedAt: T0 + 2 * MIN }),
  ])
  const { lines, o } = textOf(m, T0 + 6 * MIN)
  expect(lines).toHaveLength(1 + 3)
  expect(lines[0]?.tone).toBe('dim')
  expect(lines[0]?.text).toContain('0m')
  expect(lines.slice(1).map((l) => l.nodeId)).toEqual(['cc-session', agentNodeId('a1'), agentNodeId('a2')])
  for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(COLS)
  // label column: indent per depth, then a mark and the label
  const label = (id: string) => lineOf(lines, id).text.slice(0, o.labelWidth)
  expect(label('cc-session').startsWith('●')).toBe(true)
  expect(label('cc-session')).toContain('main')
  expect(label(agentNodeId('a1')).startsWith('  ✓')).toBe(true)
  expect(label(agentNodeId('a2')).startsWith('    ▶')).toBe(true)
  expect(label(agentNodeId('a2'))).toContain('Explore')
})

test('flowText: bars drawn with ━, agent bars start with ├ and end with their mark, endLabel after a space', () => {
  const m = base([
    agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 3 * MIN, status: 'completed', report: 'ok' }),
    agent('a2', { startedAt: T0 + 2 * MIN }),
    agent('a3', { startedAt: T0 + MIN, endedAt: T0 + 4 * MIN, status: 'failed', report: 'bad' }),
    agent('a4', { startedAt: T0 + MIN, endedAt: T0 + 4 * MIN, status: 'stopped', report: 'cut' }),
  ])
  m.session.prompts = [{ at: T0 + 30_000, text: 'hello' }]
  const { lines, o } = textOf(m, T0 + 8 * MIN)
  const track = (id: string) => lineOf(lines, id).text.slice(o.labelWidth)
  const ended = (id: string, mark: string, tail: string) => {
    const t = track(agentNodeId(id)).trim()
    expect(t.startsWith('├')).toBe(true)
    expect(t).toContain('━')
    expect(t.endsWith(`${mark} ${tail}`)).toBe(true)
  }
  ended('a1', '✓', 'ok')
  ended('a3', '✗', 'bad')
  ended('a4', '■', 'cut')
  const running = track(agentNodeId('a2')).trim()
  expect(running.startsWith('├')).toBe(true)
  expect(running.endsWith('▶')).toBe(true)
  const session = track('cc-session')
  expect(session).toContain('━')
  expect(session).toContain('●')
  // the session turn is drawn with plain bars, never an agent-style start
  expect(session.trim().startsWith('├')).toBe(false)
})

test('flowText: tones follow status', () => {
  const m = base([
    agent('r', { startedAt: T0 + MIN }),
    agent('c', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'completed' }),
    agent('f', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'failed' }),
    agent('s', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'stopped' }),
  ])
  const { lines } = textOf(m, T0 + 5 * MIN)
  expect(lineOf(lines, agentNodeId('r')).tone).toBe('active')
  expect(lineOf(lines, agentNodeId('c')).tone).toBe('done')
  expect(lineOf(lines, agentNodeId('f')).tone).toBe('failed')
  expect(lineOf(lines, agentNodeId('s')).tone).toBe('dim')
  expect(lineOf(lines, 'cc-session').tone).toBe('active')
  const idle = base()
  idle.session.busy = false
  idle.session.busySpans = [{ from: T0, to: T0 + MIN }]
  expect(lineOf(textOf(idle, T0 + 2 * MIN).lines, 'cc-session').tone).toBe('normal')
})

test('flowText: collapsed lane shows +N; marks idle and busy session', () => {
  const m = base([agent('a1'), agent('a2', { parentId: 'a1' }), agent('a3', { parentId: 'a1' })])
  const { lines } = textOf(m, T0 + 5 * MIN, [agentNodeId('a1')])
  expect(lines).toHaveLength(1 + 2)
  expect(lineOf(lines, agentNodeId('a1')).text).toContain(' +2')
  expect(lines.some((l) => l.nodeId === agentNodeId('a2'))).toBe(false)
  const idle = base()
  idle.session.busy = false
  idle.session.busySpans = [{ from: T0, to: T0 + MIN }]
  expect(lineOf(textOf(idle, T0 + 2 * MIN).lines, 'cc-session').text.startsWith('○')).toBe(true)
})

test('flowText: a fold is drawn with ┆ and lines still fit the width', () => {
  const { lines } = textOf(idleMap(), T0 + 60 * MIN)
  expect(lineOf(lines, 'cc-session').text).toContain('┆')
  for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(COLS)
})

test('flowText: no line exceeds columns, even with long labels and reports at narrow widths', () => {
  const long = 'z'.repeat(200)
  const m = base([
    agent('a1', { type: long, description: long, startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'completed', report: long }),
    agent('a2', { parentId: 'a1', type: long, startedAt: T0 + 90_000, endedAt: T0 + 5 * MIN, status: 'failed', report: long }),
  ])
  m.session.name = long
  for (const cols of [30, 50, 80, 120]) {
    const f = layoutFlow(m, T0 + 6 * MIN, textFlowOptions([], cols))
    for (const l of flowText(f, cols)) expect(l.text.length).toBeLessThanOrEqual(cols)
  }
})

// --- flowText: margin for end labels, label column ---

const COLS100 = 100

test('flowText: an agent ending at now has its report after its bar, in the right margin', () => {
  const m = base([agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 10 * MIN, status: 'completed', report: 'report text' })])
  const o = textFlowOptions([], COLS100)
  const lines = flowText(layoutFlow(m, T0 + 10 * MIN, o), COLS100)
  const track = lineOf(lines, agentNodeId('a1')).text.slice(o.labelWidth)
  expect(track).toContain('✓ report text')
  expect(track.indexOf('report text')).toBeGreaterThanOrEqual(o.trackWidth)
  expect(track.trimEnd().endsWith('report text')).toBe(true)
})

test('flowText: a report may run over a fold on its own lane only; other lanes keep their ┆', () => {
  const m = idleMap() // session busy 0-10m, 40m idle, busy 50-60m; a1 ends at 8m, before the fold
  const long = 'this report is long enough to run past the fold'
  m.agents = [
    agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 8 * MIN, status: 'completed', report: long }),
    agent('a2', { startedAt: T0 + 55 * MIN }),
  ]
  const o = textFlowOptions([], COLS100)
  const lines = flowText(layoutFlow(m, T0 + 60 * MIN, o), COLS100)
  const session = lineOf(lines, 'cc-session').text
  const fold = session.indexOf('┆')
  expect(fold).toBeGreaterThan(o.labelWidth)
  const a1 = lineOf(lines, agentNodeId('a1')).text
  expect(a1).toContain(long)
  expect(a1.indexOf(long)).toBeLessThan(fold) // the text starts before the fold and covers it
  expect(a1.indexOf(long) + long.length).toBeGreaterThan(fold + 1)
  expect(a1.slice(o.labelWidth)).not.toContain('┆')
  expect(lineOf(lines, agentNodeId('a2')).text[fold]).toBe('┆')
  expect(lineOf(lines, agentNodeId('a2')).text.slice(o.labelWidth)).toContain('▶')
})

test('flowText: a long sublabel is cut with an ellipsis after the label, dropped when under 4 characters fit', () => {
  const o = textFlowOptions([], COLS100)
  expect(o.labelWidth).toBe(28)
  const desc = 'abcdefghijklmnopqrstuvwxyz'
  const labelOf = (type: string): string => {
    const m = base([agent('a1', { type, description: desc })])
    return lineOf(flowText(layoutFlow(m, T0 + 5 * MIN, o), COLS100), agentNodeId('a1')).text.slice(0, o.labelWidth)
  }
  // base = indent 2 + mark + space + label; room = labelWidth - 1 = 27
  expect(labelOf('Explore')).toBe('  ▶ Explore abcdefghijklmn…'.padEnd(28)) // 15 cells left: 14 chars + …
  const fits4 = 'T'.repeat(17) // base 21, 5 cells left: 4 chars + …
  expect(labelOf(fits4)).toBe(`  ▶ ${fits4} abcd…`.padEnd(28))
  const drops = 'T'.repeat(18) // base 22, 4 cells left: only 3 chars + … would fit, so none
  expect(labelOf(drops)).toBe(`  ▶ ${drops}`.padEnd(28))
})

test('flowText: the folded count keeps priority over the sublabel', () => {
  const o = textFlowOptions([agentNodeId('a1')], COLS100)
  const m = base([
    agent('a1', { type: 'Explore', description: 'abcdefghijklmnopqrstuvwxyz' }),
    agent('a2', { parentId: 'a1' }),
  ])
  const label = lineOf(flowText(layoutFlow(m, T0 + 5 * MIN, o), COLS100), agentNodeId('a1')).text.slice(0, o.labelWidth)
  expect(label.startsWith('  ▶ Explore +1 ')).toBe(true)
  expect(label).toContain('…')
})

test('flowText: generative, no line exceeds columns across widths 30-140 with long reports and labels', () => {
  const r = rng(7)
  for (let cols = 30; cols <= 140; cols++) {
    const long = 'w'.repeat(40 + Math.floor(r() * 200))
    const m = base([
      agent('a1', { type: long, description: long, startedAt: T0 + MIN, endedAt: T0 + 10 * MIN, status: 'completed', report: long }),
      agent('a2', { parentId: 'a1', type: long, startedAt: T0 + 90_000, endedAt: T0 + 4 * MIN, status: 'failed', report: long + '\n' + long }),
      agent('a3', { startedAt: T0 + 5 * MIN }),
    ])
    m.session.name = long
    m.session.goal = long
    m.session.busySpans = [{ from: T0, to: T0 + 2 * MIN }, { from: T0 + 30 * MIN }]
    const f = layoutFlow(m, T0 + 40 * MIN, textFlowOptions([], cols))
    for (const l of flowText(f, cols)) expect([cols, l.text.length <= cols]).toEqual([cols, true])
  }
})
