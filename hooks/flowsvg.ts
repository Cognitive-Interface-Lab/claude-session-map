// session-map: the timeline's SVG pane. Pure: a FlowLayout and the view in, one SVG document string out.
// Same conventions as svg.ts: no script, no external references (the pattern and markers are local ids),
// a size cap that drops detail in a fixed order, and a fixed fallback card.

import type { FlowBar, FlowLane, FlowLayout, FlowLink, FlowMark, MapView, NodeStatus } from '../types'
import { styleFor } from './palette'
import type { SvgOptions } from './svg'
import { escapeAttr } from './xml'

/** What the size cap may drop; flowSvg drops it in the order of STEPS. */
type Flags = {
  /** lane, bar and prompt <title> tooltips */
  titles: boolean
  /** tool ticks' <title> tooltips */
  toolTitles: boolean
  /** tool ticks */
  toolMarks: boolean
  /** end labels and sublabels */
  labels: boolean
}

const FONT = 'system-ui, -apple-system, Segoe UI, sans-serif'
const BG = '#FFFFFF'
const BAND = '#F8F9FA'
const SELECTED_BAND = '#FFF4E5'
const GRID = '#E8EAED'
const TEXT = '#202124'
const GREY = '#5F6368'
const GAP_TEXT = '#80868B'
const PROMPT = '#1A73E8'
const SPAWN = '#9AA0A6'
const REPORT = '#34A853'
const FAILED = '#D93025'
const SELECTED = '#F29900'
const NOW = '#F29900'
const FALLBACK_TEXT = 'Timeline too large for the pane: open the Flow page in draw.io (/map drawio)'
/** A time label this close to the now line is not drawn: 'now' wins. */
const NOW_CLEAR_PX = 40

const MARKS: Readonly<Record<string, string>> = {
  running: '▶',
  completed: '✓',
  failed: '✗',
  stopped: '■',
  busy: '●',
  idle: '○',
}

const ARROWS: readonly { id: string; colour: string }[] = [
  { id: 'arr-spawn', colour: SPAWN },
  { id: 'arr-report', colour: REPORT },
  { id: 'arr-failed', colour: FAILED },
]

/** Drop order for the size cap: full, tool titles, tool marks, every other title, end labels and sublabels. */
const STEPS: readonly Flags[] = [
  { titles: true, toolTitles: true, toolMarks: true, labels: true },
  { titles: true, toolTitles: false, toolMarks: true, labels: true },
  { titles: true, toolTitles: false, toolMarks: false, labels: true },
  { titles: false, toolTitles: false, toolMarks: false, labels: true },
  { titles: false, toolTitles: false, toolMarks: false, labels: false },
]

const len = (s: string): number => Array.from(s).length

/** Numbers print with at most one decimal place; -0 prints as 0. */
function num(n: number): string {
  const r = Math.round(n * 10) / 10
  return r === 0 ? '0' : String(r)
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Cuts to max characters, ending the cut with an ellipsis. */
function truncate(s: string, max: number): string {
  const chars = Array.from(s)
  if (chars.length <= max) return s
  return chars.slice(0, Math.max(0, max - 1)).join('') + '…'
}

/** The content width: the track plus room for the end labels. */
function contentWidth(flow: FlowLayout): number {
  return flow.width + 200
}

/** The colour rule of the bars and of the lane status marks: a session turn reads as a busy session, any other status as an agent run. */
function barStyle(status: NodeStatus) {
  return status === 'busy' ? styleFor('session', 'busy') : styleFor('agent', status)
}

function centre(lane: FlowLane): number {
  return lane.y + lane.h / 2
}

function withTitle(text: string, inner: string): string {
  return `<g><title>${escapeAttr(text)}</title>${inner}</g>`
}

/** The label column: status mark, bold label, grey sublabel and '+N' on one line, cut to trackX - 8. */
function laneLabel(lane: FlowLane, trackX: number): string {
  const indent = 8 + lane.depth * 14
  const budget = Math.max(1, Math.floor((trackX - 8 - indent) / 7))
  const mark = MARKS[lane.status] ?? ''
  const head = mark === '' ? '' : `${mark} `
  const suffix = lane.hidden > 0 ? ` +${lane.hidden}` : ''
  const room = Math.max(1, budget - len(head) - len(suffix))
  const label = clean(lane.label)
  const shownLabel = truncate(label, room)
  const sub = clean(lane.sublabel)
  const subRoom = room - len(shownLabel) - 1
  const shownSub = sub !== '' && shownLabel === label && subRoom > 0 ? truncate(sub, subRoom) : ''
  const parts = [
    head === '' ? '' : `<tspan fill="${barStyle(lane.status).stroke}">${escapeAttr(head)}</tspan>`,
    `<tspan font-weight="bold" fill="${TEXT}">${escapeAttr(shownLabel)}</tspan>`,
    shownSub === '' ? '' : `<tspan fill="${GREY}"> ${escapeAttr(shownSub)}</tspan>`,
    suffix === '' ? '' : `<tspan fill="${GREY}">${escapeAttr(suffix)}</tspan>`,
  ]
  return `<text x="${num(8 + lane.depth * 14)}" y="${num(centre(lane) + 4)}" font-size="12">${parts.join('')}</text>`
}

/** One lane: a full-width band and its label column, in one group carrying the lane tooltip. */
function laneElement(lane: FlowLane, index: number, view: MapView, flow: FlowLayout, flags: Flags): string {
  const fill = view.selected === lane.id ? SELECTED_BAND : index % 2 === 0 ? BG : BAND
  const band = `<rect x="0" y="${num(lane.y)}" width="${num(contentWidth(flow))}" height="${num(lane.h)}" fill="${fill}"/>`
  const title = flags.titles ? `<title>${escapeAttr(lane.tooltip)}</title>` : ''
  return `<g>${title}${band}${laneLabel(lane, flow.trackX)}</g>`
}

/** One session turn or agent run: a rounded bar in its lane, with its end label. */
function barElement(bar: FlowBar, lane: FlowLane, view: MapView, motion: boolean, flags: Flags): string {
  const style = barStyle(bar.status)
  const selected = view.selected === lane.id
  const h = lane.h - 10
  const y = lane.y + (lane.h - h) / 2
  const attrs =
    `x="${num(bar.x)}" y="${num(y)}" width="${num(bar.w)}" height="${num(h)}" rx="4"` +
    ` fill="${style.fill}" stroke="${selected ? SELECTED : style.stroke}"` +
    ` stroke-width="${num(selected ? 2 : style.strokeWidth)}"`
  const pulse = motion && bar.running
    ? '<animate attributeName="opacity" values="1;0.55;1" dur="2s" repeatCount="indefinite"/>'
    : ''
  const rect = pulse === '' ? `<rect ${attrs}/>` : `<rect ${attrs}>${pulse}</rect>`
  const hasEnd = flags.labels && bar.endLabel !== undefined && bar.endLabel !== ''
  const end = hasEnd
    ? `<text x="${num(bar.x + bar.w + 4)}" y="${num(centre(lane) + 4)}" font-size="11" fill="${GREY}">${escapeAttr(bar.endLabel ?? '')}</text>`
    : ''
  const title = flags.titles ? `<title>${escapeAttr(bar.tooltip)}</title>` : ''
  return `<g>${title}${rect}${end}</g>`
}

function markElement(mark: FlowMark, lanes: ReadonlyMap<string, FlowLane>, flags: Flags): string {
  const lane = lanes.get(mark.lane)
  if (lane === undefined) return ''
  const cy = centre(lane)
  if (mark.kind === 'prompt') {
    const dot = `<circle cx="${num(mark.x)}" cy="${num(cy)}" r="5" fill="${PROMPT}"/>`
    return flags.titles ? withTitle(mark.tooltip, dot) : dot
  }
  if (!flags.toolMarks) return ''
  const tick =
    `<line x1="${num(mark.x)}" y1="${num(cy - 5)}" x2="${num(mark.x)}" y2="${num(cy + 5)}"` +
    ` stroke="${GREY}" stroke-width="1.5"/>`
  return flags.toolTitles ? withTitle(mark.tooltip, tick) : tick
}

/** A spawn (grey, dashed, arrow at the child) or a report (green, arrow at the parent; red when the child failed), between lane centres. */
function linkElement(link: FlowLink, lanes: ReadonlyMap<string, FlowLane>, motion: boolean): string {
  const from = lanes.get(link.from)
  const to = lanes.get(link.to)
  if (from === undefined || to === undefined) return ''
  const common =
    `x1="${num(link.x)}" y1="${num(centre(from))}" x2="${num(link.x)}" y2="${num(centre(to))}" stroke-width="1.5"`
  if (link.kind === 'spawn') {
    const flow = motion && link.running
      ? '<animate attributeName="stroke-dashoffset" from="0" to="-7" dur="1s" repeatCount="indefinite"/>'
      : ''
    const line = `<line ${common} stroke="${SPAWN}" stroke-dasharray="4 3" marker-end="url(#arr-spawn)"`
    return flow === '' ? `${line}/>` : `${line}>${flow}</line>`
  }
  const failed = from.status === 'failed'
  const colour = failed ? FAILED : REPORT
  const marker = failed ? 'arr-failed' : 'arr-report'
  return `<line ${common} stroke="${colour}" marker-end="url(#${marker})"/>`
}

function render(flow: FlowLayout, view: MapView, opts: SvgOptions, flags: Flags): string {
  const width = contentWidth(flow)
  const height = flow.height + 8
  const z = clamp(view.zoom, 0.25, 4)
  const vbW = width / z
  const vbH = height / z
  const vbX = clamp(view.panX, 0, Math.max(0, width - vbW))
  const vbY = clamp(view.panY, 0, Math.max(0, height - vbH))
  const motion = opts.motion !== false

  const lanes = new Map<string, FlowLane>(flow.lanes.map((l) => [l.id, l] as const))
  const top = flow.options.axisHeight
  const bottom = flow.height

  const bands = flow.lanes.map((lane, i) => laneElement(lane, i, view, flow, flags)).join('')
  const grid = flow.times
    .map((t) => `<line x1="${num(t.x)}" y1="${num(top)}" x2="${num(t.x)}" y2="${num(bottom)}" stroke="${GRID}" stroke-width="1"/>`)
    .join('')
  const axis = flow.times
    .filter((t) => Math.abs(t.x - flow.nowX) >= NOW_CLEAR_PX)
    .map((t) => `<text x="${num(t.x)}" y="${num(top - 9)}" font-size="10" fill="${GREY}">${escapeAttr(t.label)}</text>`)
    .join('')
  const gaps = flow.gaps
    .map((g) => {
      const cx = g.x + g.w / 2
      const cy = (top + bottom) / 2
      const rect = `<rect x="${num(g.x)}" y="${num(top)}" width="${num(g.w)}" height="${num(bottom - top)}" fill="url(#hatch)"/>`
      const label =
        `<text transform="rotate(-90 ${num(cx)} ${num(cy)})" x="${num(cx)}" y="${num(cy)}"` +
        ` text-anchor="middle" dominant-baseline="middle" font-size="10" fill="${GAP_TEXT}">${escapeAttr(g.label)}</text>`
      return flags.titles ? withTitle(g.label, rect + label) : rect + label
    })
    .join('')
  const bars = flow.bars
    .map((bar) => {
      const lane = lanes.get(bar.lane)
      return lane === undefined ? '' : barElement(bar, lane, view, motion, flags)
    })
    .join('')
  const marks = flow.marks.map((m) => markElement(m, lanes, flags)).join('')
  const links = flow.links.map((l) => linkElement(l, lanes, motion)).join('')
  const now =
    `<line x1="${num(flow.nowX)}" y1="${num(top)}" x2="${num(flow.nowX)}" y2="${num(bottom)}"` +
    ` stroke="${NOW}" stroke-width="1.5" stroke-dasharray="4 3"/>` +
    `<text x="${num(flow.nowX + 3)}" y="${num(top - 9)}" font-size="10" fill="${NOW}">now</text>`

  const head =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[vbX, vbY, vbW, vbH].map((v) => num(v)).join(' ')}"` +
    ` width="${Math.round(width)}" height="${Math.round(height)}" font-family="${escapeAttr(FONT)}">`
  const title = `<title>${escapeAttr(opts.title)}</title>`
  const background = `<rect x="${num(vbX)}" y="${num(vbY)}" width="${num(vbW)}" height="${num(vbH)}" fill="${BG}"/>`
  const markers = ARROWS
    .map((a) =>
      `<marker id="${a.id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">` +
      `<path d="M 0 0 L 10 5 L 0 10 z" fill="${a.colour}"/></marker>`,
    )
    .join('')
  const hatch =
    '<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
    `<rect width="6" height="6" fill="${GRID}"/><line x1="0" y1="0" x2="0" y2="6" stroke="${BG}" stroke-width="2"/></pattern>`
  const defs = `<defs>${hatch}${markers}</defs>`
  return `${head}${title}${background}${defs}${bands}${grid}${axis}${gaps}${bars}${marks}${links}${now}</svg>`
}

/** Fixed 480×80 card, used when even the bare timeline is over the size cap. */
function tooLarge(): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 80" width="480" height="80" font-family="${escapeAttr(FONT)}">` +
    `<rect x="0" y="0" width="480" height="80" fill="${BG}"/>` +
    `<text x="16" y="44" font-size="13" fill="#333333">${escapeAttr(FALLBACK_TEXT)}</text></svg>`
  )
}

/**
 * The timeline as one SVG document. Renders in full; over opts.maxChars, drops in order: tool ticks' titles,
 * tool ticks, every other title, then end labels and sublabels; still over, returns the fixed fallback card.
 */
export function flowSvg(flow: FlowLayout, view: MapView, opts: SvgOptions): string {
  for (const flags of STEPS) {
    const svg = render(flow, view, opts, flags)
    if (svg.length <= opts.maxChars) return svg
  }
  return tooLarge()
}
