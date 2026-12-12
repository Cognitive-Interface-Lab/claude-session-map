// session-map: the timeline as text, a time axis over one line per lane. Pure: layout in, lines out, no I/O.
import type { FlowBar, FlowLane, FlowLayout, FlowLink, FlowMark, NodeStatus } from '../types'
import type { OutlineLine } from './outline'

const GAP_CELL = '┆'
const BAR_CELL = '━'
const SPAWN_CELL = '├'
const PROMPT_CELL = '●'

/** A text that may hold newlines: each newline run becomes ' / ' so the line stays one line. */
function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' / ')
}

/** Cut to `width` cells, the last one '…' when cut. */
function fitCell(text: string, width: number): string {
  if (width <= 0) return ''
  if (text.length <= width) return text
  return width === 1 ? '…' : `${text.slice(0, width - 1)}…`
}

function blankTrack(width: number): string[] {
  return Array.from({ length: Math.max(0, width) }, () => ' ')
}

function setCell(cells: string[], index: number, char: string): void {
  if (index >= 0 && index < cells.length) cells[index] = char
}

/** Column in the track where an x (cells or pixels) lands. */
function cellOf(x: number, trackX: number): number {
  return Math.round(x - trackX)
}

/** First and last column a span covers, inclusive; a span always covers at least its first column. */
function spanCells(x: number, w: number, trackX: number): { first: number; last: number } {
  const first = cellOf(x, trackX)
  const last = Math.max(first, Math.round(x + w - trackX) - 1)
  return { first, last }
}

function fillSpan(cells: string[], first: number, last: number, char: string): void {
  for (let i = Math.max(0, first); i <= Math.min(cells.length - 1, last); i += 1) cells[i] = char
}

function writeText(cells: string[], start: number, text: string): void {
  let i = start
  for (const char of text) {
    setCell(cells, i, char)
    i += 1
  }
}

/** The time axis: the folded gaps as '┆', then each time label where it fits after the previous one. */
function axisText(flow: FlowLayout): string {
  const cells = blankTrack(flow.options.trackWidth)
  for (const gap of flow.gaps) {
    const { first, last } = spanCells(gap.x, gap.w, flow.trackX)
    fillSpan(cells, first, last, GAP_CELL)
  }
  let freeFrom = 0
  for (const time of flow.times) {
    const start = cellOf(time.x, flow.trackX)
    if (start < freeFrom || start + time.label.length > cells.length) continue
    writeText(cells, start, time.label)
    freeFrom = start + time.label.length
  }
  return ' '.repeat(flow.options.labelWidth) + cells.join('')
}

function laneMark(status: NodeStatus): string {
  switch (status) {
    case 'running':
      return '▶'
    case 'completed':
      return '✓'
    case 'failed':
      return '✗'
    case 'stopped':
      return '■'
    case 'busy':
      return '●'
    case 'idle':
      return '○'
    default:
      return ' '
  }
}

function laneTone(status: NodeStatus): OutlineLine['tone'] {
  switch (status) {
    case 'running':
    case 'busy':
      return 'active'
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'dim'
    default:
      return 'normal'
  }
}

/** The mark that ends an agent's bar: running '▶', completed '✓', failed '✗', stopped '■'. */
function endMark(bar: FlowBar): string | undefined {
  if (bar.running || bar.status === 'running') return '▶'
  switch (bar.status) {
    case 'completed':
      return '✓'
    case 'failed':
      return '✗'
    case 'stopped':
      return '■'
    default:
      return undefined
  }
}

/** The fewest sublabel characters worth showing cut: 4 characters and the '…'. */
const MIN_CUT_SUBLABEL = 5

/** The label column: indent, mark, label, folded count, then the sublabel whole or cut to the room left. Exactly labelWidth cells. */
function laneLabel(lane: FlowLane, labelWidth: number): string {
  const room = Math.max(0, labelWidth - 1)
  const hidden = lane.hidden > 0 ? ` +${lane.hidden}` : ''
  const base = `${'  '.repeat(lane.depth)}${laneMark(lane.status)} ${oneLine(lane.label)}${hidden}`
  const sub = oneLine(lane.sublabel.trim())
  const withSub = sub === '' ? base : `${base} ${sub}`
  if (withSub.length <= room) return withSub.padEnd(labelWidth)
  // The sublabel does not fit whole: cut it to the room left after the label and one space, if enough is left.
  const subRoom = room - base.length - 1
  if (sub !== '' && subRoom >= MIN_CUT_SUBLABEL) return `${base} ${fitCell(sub, subRoom)}`.padEnd(labelWidth)
  return fitCell(base, room).padEnd(labelWidth)
}

function laneTrack(
  flow: FlowLayout,
  lane: FlowLane,
  links: readonly FlowLink[],
  marks: readonly FlowMark[],
  bars: readonly FlowBar[],
  columns: number,
): string {
  const { trackX } = flow
  const cells = blankTrack(flow.options.trackWidth)
  for (const gap of flow.gaps) {
    const { first, last } = spanCells(gap.x, gap.w, trackX)
    fillSpan(cells, first, last, GAP_CELL)
  }
  const laneBars = bars.filter((bar) => bar.lane === lane.id)
  for (const bar of laneBars) {
    const { first, last } = spanCells(bar.x, bar.w, trackX)
    fillSpan(cells, first, last, BAR_CELL)
    if (lane.depth > 0) {
      const spawned = links.some((link) => link.kind === 'spawn' && link.to === lane.id && cellOf(link.x, trackX) === first)
      if (spawned) setCell(cells, first, SPAWN_CELL)
      const end = endMark(bar)
      if (end !== undefined) setCell(cells, last, end)
    }
  }
  for (const mark of marks) {
    if (mark.lane === lane.id && mark.kind === 'prompt') setCell(cells, cellOf(mark.x, trackX), PROMPT_CELL)
  }
  // End labels go last and only into cells still empty, so no bar or mark is written over.
  // They may run past the track's end into the margin after it, up to the line's `columns`.
  const row = [...cells, ...blankTrack(columns - flow.options.labelWidth - cells.length)]
  for (const bar of laneBars) {
    if (bar.running || bar.endLabel === undefined) continue
    const { last } = spanCells(bar.x, bar.w, trackX)
    const start = last + 2
    if (start < 0) continue
    let run = 0
    while (start + run < row.length && (row[start + run] === ' ' || row[start + run] === GAP_CELL)) run += 1
    writeText(row, start, fitCell(oneLine(bar.endLabel.trim()), run))
  }
  return row.join('')
}

export function flowText(flow: FlowLayout, columns: number): OutlineLine[] {
  const lines: OutlineLine[] = [{ text: axisText(flow), tone: 'dim' }]
  for (const lane of flow.lanes) {
    const label = laneLabel(lane, flow.options.labelWidth)
    const track = laneTrack(flow, lane, flow.links, flow.marks, flow.bars, columns)
    lines.push({ text: label + track, nodeId: lane.id, tone: laneTone(lane.status) })
  }
  return lines.map((line) => ({ ...line, text: fitCell(line.text, columns) }))
}
