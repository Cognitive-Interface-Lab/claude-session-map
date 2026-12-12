// session-map: the timeline's draw.io cells. Pure: the Flow page of the .drawio file, drawn from the same FlowLayout as the pane.

import type { FlowLane, FlowLayout, NodeStatus } from '../types'
import { attr, htmlText } from './drawio'
import { styleFor } from './palette'

export const FLOW_DIAGRAM_ID = 'cc-flow'

const PROMPT_FILL = '#1A73E8'
const TOOL_FILL = '#5F6368'
const SPAWN_STROKE = '#9AA0A6'
const REPORT_STROKE = '#43A047'
const FAILED_STROKE = '#E53935'
const NOW_STROKE = '#F29900'
const GREY_TEXT = '#5F6368'
const GAP_TEXT = '#80868B'
const TEXT = '#333333'
const BAND_FILLS = ['#FFFFFF', '#F8F9FA']
const GAP_FILL = '#E8EAED'

/** Status marks in front of a lane label; a status without one has no mark. */
const MARKS: Partial<Record<NodeStatus, string>> = {
  running: '▶',
  completed: '✓',
  failed: '✗',
  stopped: '■',
  busy: '●',
  idle: '○',
}

type Box = { x: number; y: number; w: number; h: number }
type Point = { x: number; y: number }
type CellProps = { label?: string; tooltip?: string; link?: string }

/** Layout ids already start with cc-flow-; any other id gets the prefix so every cell is ours. */
function flowId(id: string): string {
  return id.startsWith('cc-flow-') ? id : `cc-flow-${id}`
}

function geometry(box: Box): string {
  return `<mxGeometry x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" as="geometry"/>`
}

/** A vertex wrapped in a UserObject, so its label, tooltip and link are attributes. */
function vertexXml(id: string, style: string, box: Box, props: CellProps = {}): string {
  const attrs = [attr('id', id)]
  if (props.label !== undefined) attrs.push(attr('label', props.label))
  if (props.tooltip !== undefined) attrs.push(attr('tooltip', props.tooltip))
  if (props.link !== undefined) attrs.push(attr('link', props.link))
  return `<UserObject ${attrs.join(' ')}><mxCell ${attr('style', style)} vertex="1" parent="1">${geometry(box)}</mxCell></UserObject>`
}

/** An edge with no source or target: both ends are explicit points on the page. */
function edgeXml(id: string, style: string, from: Point, to: Point, value?: string): string {
  const valueAttr = value === undefined ? '' : ` ${attr('value', value)}`
  return (
    `<mxCell ${attr('id', id)}${valueAttr} ${attr('style', style)} edge="1" parent="1">` +
    `<mxGeometry relative="1" as="geometry">` +
    `<mxPoint x="${from.x}" y="${from.y}" as="sourcePoint"/>` +
    `<mxPoint x="${to.x}" y="${to.y}" as="targetPoint"/>` +
    `</mxGeometry></mxCell>`
  )
}

function laneCentre(lane: FlowLane): number {
  return lane.y + lane.h / 2
}

/** Approximate draw.io width of one label character, used to cut a lane label to its cell. */
const LABEL_CHAR_PX = 7

/** A time label this close to the now line is not drawn: 'now' wins. */
const NOW_CLEAR_PX = 40

/** One piece of a lane label: its plain text, and how to draw whatever part of it is shown. */
type LabelPiece = { text: string; wrap: (text: string) => string }

const keepText = (text: string): string => text
const keepSpaces = (text: string): string => text.replace(/ /g, '&nbsp;')

/** Lane label pieces: status mark, bold label, '+N' when lanes are folded under it, grey sublabel after two spaces. */
function lanePieces(lane: FlowLane): LabelPiece[] {
  const kind = lane.id === 'cc-session' ? 'session' : 'agent'
  const mark = MARKS[lane.status]
  const pieces: LabelPiece[] = []
  if (mark !== undefined) {
    pieces.push({ text: mark, wrap: (text) => `<font color="${styleFor(kind, lane.status).stroke}">${text}</font>` })
    pieces.push({ text: ' ', wrap: keepText })
  }
  pieces.push({ text: lane.label, wrap: (text) => `<b>${htmlText(text)}</b>` })
  if (lane.hidden > 0) pieces.push({ text: ` +${lane.hidden}`, wrap: htmlText })
  if (lane.sublabel) {
    pieces.push({ text: '  ', wrap: keepSpaces })
    pieces.push({ text: lane.sublabel, wrap: (text) => `<font style="font-size:11px" color="${GREY_TEXT}">${htmlText(text)}</font>` })
  }
  return pieces
}

/** Cuts the pieces to maxChars plain characters, ending in '…' when cut, and draws what is left as one html line. */
function fitLabel(pieces: LabelPiece[], maxChars: number): string {
  const total = pieces.reduce((n, piece) => n + piece.text.length, 0)
  if (total <= maxChars) return pieces.map((piece) => piece.wrap(piece.text)).join('')
  if (maxChars <= 0) return ''
  let left = maxChars - 1
  let html = ''
  for (const piece of pieces) {
    if (left <= 0) break
    const text = piece.text.slice(0, left)
    left -= text.length
    html += piece.wrap(text)
  }
  return `${html}…`
}

/** Lane label body for a cell maxChars wide: one html line, cut to fit; the full text stays in the tooltip. */
function laneLabel(lane: FlowLane, maxChars: number): string {
  return fitLabel(lanePieces(lane), maxChars)
}

/** The draw.io cells of the timeline, in paint order: bands, gaps, axis, lane labels, bars, end labels, marks, links, now line and its label. */
export function flowCells(flow: FlowLayout): string {
  const laneById = new Map(flow.lanes.map((lane) => [lane.id, lane] as const))
  const cells: string[] = []
  const textStyle = `text;html=1;whiteSpace=wrap;strokeColor=none;fillColor=none;`
  const trackEnd = flow.width + 200

  flow.lanes.forEach((lane, i) => {
    const fill = BAND_FILLS[i % BAND_FILLS.length] ?? '#FFFFFF'
    cells.push(
      vertexXml(`cc-flow-lane-${i}`, `rounded=0;whiteSpace=wrap;html=1;fillColor=${fill};strokeColor=none;locked=1;`, {
        x: 0, y: lane.y, w: trackEnd, h: lane.h,
      }),
    )
  })

  flow.gaps.forEach((gap, i) => {
    cells.push(
      vertexXml(
        `cc-flow-gap-${i}`,
        `rounded=0;whiteSpace=wrap;html=1;fillStyle=hatch;fillColor=${GAP_FILL};strokeColor=none;` +
          `horizontal=0;align=center;verticalAlign=middle;fontColor=${GAP_TEXT};fontSize=10;`,
        { x: gap.x, y: flow.options.axisHeight, w: gap.w, h: flow.height - flow.options.axisHeight },
        { label: htmlText(gap.label) },
      ),
    )
  })

  flow.times.forEach((time, i) => {
    if (Math.abs(time.x - flow.nowX) < NOW_CLEAR_PX) return
    cells.push(
      vertexXml(
        `cc-flow-time-${i}`,
        `${textStyle}align=center;verticalAlign=middle;fontColor=${TEXT};`,
        { x: time.x - 30, y: 0, w: 60, h: flow.options.axisHeight },
        { label: htmlText(time.label) },
      ),
    )
  })

  flow.lanes.forEach((lane, i) => {
    const w = flow.trackX - 8 - lane.depth * 14
    cells.push(
      vertexXml(
        `cc-flow-label-${i}`,
        `text;html=1;whiteSpace=nowrap;overflow=hidden;strokeColor=none;fillColor=none;align=left;verticalAlign=middle;fontColor=${TEXT};`,
        { x: 6 + lane.depth * 14, y: lane.y, w, h: lane.h },
        { label: laneLabel(lane, Math.floor(w / LABEL_CHAR_PX)), tooltip: lane.tooltip, link: lane.link },
      ),
    )
  })

  for (const bar of flow.bars) {
    const lane = laneById.get(bar.lane)
    if (!lane) continue
    const s = bar.status === 'busy' ? styleFor('session', 'busy') : styleFor('agent', bar.status)
    const style =
      `rounded=1;whiteSpace=wrap;html=1;arcSize=20;fillColor=${s.fill};strokeColor=${s.stroke};` +
      `strokeWidth=${s.strokeWidth};fontColor=${s.font};` +
      (s.dashed ? 'dashed=1;' : '')
    const id = flowId(bar.id)
    cells.push(vertexXml(id, style, { x: bar.x, y: lane.y + 5, w: bar.w, h: lane.h - 10 }, { tooltip: bar.tooltip }))
    if (bar.endLabel !== undefined) {
      const x = bar.x + bar.w + 4
      cells.push(
        vertexXml(
          `${id}-label`,
          `${textStyle}align=left;verticalAlign=middle;fontColor=${GREY_TEXT};`,
          { x, y: lane.y, w: trackEnd - x, h: lane.h },
          { label: htmlText(bar.endLabel) },
        ),
      )
    }
  }

  for (const mark of flow.marks) {
    const lane = laneById.get(mark.lane)
    if (!lane) continue
    const cy = laneCentre(lane)
    const id = flowId(mark.id)
    const cell =
      mark.kind === 'prompt'
        ? { style: `ellipse;whiteSpace=wrap;html=1;fillColor=${PROMPT_FILL};strokeColor=none;`, box: { x: mark.x - 5, y: cy - 5, w: 10, h: 10 } }
        : { style: `rounded=0;whiteSpace=wrap;html=1;fillColor=${TOOL_FILL};strokeColor=none;`, box: { x: mark.x - 1, y: cy - 5, w: 2, h: 10 } }
    cells.push(vertexXml(id, cell.style, cell.box, { tooltip: mark.tooltip }))
  }

  for (const link of flow.links) {
    const from = laneById.get(link.from)
    const to = laneById.get(link.to)
    if (!from || !to) continue
    const a = { x: link.x, y: laneCentre(from) }
    const b = { x: link.x, y: laneCentre(to) }
    const id = flowId(link.id)
    if (link.kind === 'spawn') {
      const style =
        `edgeStyle=none;html=1;dashed=1;strokeColor=${SPAWN_STROKE};endArrow=block;endFill=1;` +
        (link.running ? 'flowAnimation=1;' : '')
      cells.push(edgeXml(id, style, a, b))
    } else {
      // A report runs from the child lane (from) to its parent (to); red when the child failed.
      const stroke = from.status === 'failed' ? FAILED_STROKE : REPORT_STROKE
      cells.push(edgeXml(id, `edgeStyle=none;html=1;strokeColor=${stroke};endArrow=block;endFill=1;`, a, b))
    }
  }

  cells.push(
    edgeXml(
      'cc-flow-now',
      `edgeStyle=none;html=1;dashed=1;strokeColor=${NOW_STROKE};endArrow=none;`,
      { x: flow.nowX, y: flow.options.axisHeight },
      { x: flow.nowX, y: flow.height },
    ),
  )
  cells.push(
    vertexXml(
      'cc-flow-now-label',
      `${textStyle}align=center;verticalAlign=middle;fontColor=${NOW_STROKE};fontSize=11;`,
      { x: flow.nowX - 30, y: 0, w: 60, h: flow.options.axisHeight },
      { label: 'now' },
    ),
  )

  return cells.join('\n')
}
