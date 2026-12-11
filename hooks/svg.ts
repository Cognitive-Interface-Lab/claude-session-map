// session-map: the SVG pane. Pure: a Layout and the view in, one SVG document string out.
// The pane shows the string in a script-less sandbox, so nothing here uses script or external references.

import type { Layout, LayoutNode, MapView } from '../types'
import { styleFor } from './palette'
import type { NodeStyle } from './palette'
import { escapeAttr } from './xml'

export type SvgOptions = { maxChars: number; title: string; motion?: boolean }

type Flags = { tooltips: boolean; sublabels: boolean }

type Line = { text: string; size: number; spacing: number; fill: string; bold: boolean; sub: boolean }

const FONT = 'system-ui, -apple-system, Segoe UI, sans-serif'
const BG = '#FFFFFF'
const EDGE_COLOR = '#9AA0A6'
const RUNNING: ReadonlySet<string> = new Set(['running', 'in_progress', 'busy'])
const LABEL_SPACING = 17
const SUB_SPACING = 15
const FALLBACK_TEXT = 'Map too large for the pane: open it in draw.io (/map drawio)'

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

/** Characters that fit a node of width w, for a font whose average glyph width is factor px. */
function charsFor(w: number, factor: number): number {
  return Math.max(1, Math.floor((w - 20) / factor))
}

/** Greedy word wrap into at most maxLines lines; the overflow joins the last line, then every line is truncated. */
function wrap(text: string, max: number, maxLines: number): string[] {
  const words = text.split(' ').filter((w) => w !== '')
  const lines: string[] = []
  let cur = ''
  for (const word of words) {
    const cand = cur === '' ? word : `${cur} ${word}`
    if (len(cand) <= max) {
      cur = cand
      continue
    }
    if (cur !== '') lines.push(cur)
    cur = word
  }
  if (cur !== '') lines.push(cur)
  const fitted = lines.length > maxLines
    ? [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(' ')]
    : lines
  return fitted.map((l) => truncate(l, max))
}

function nodeLines(node: LayoutNode, style: NodeStyle, flags: Flags): Line[] {
  const goal = node.kind === 'goal'
  const size = goal ? 15 : 13
  const max = charsFor(node.w, goal ? 8.2 : 7.2)
  const label = clean(node.label)
  const texts = goal ? wrap(label, max, 2) : [truncate(label, max)]
  const lines: Line[] = texts
    .filter((t) => t !== '')
    .map((text) => ({ text, size, spacing: LABEL_SPACING, fill: style.font, bold: style.bold, sub: false }))
  const sub = clean(node.sublabel ?? '')
  if (flags.sublabels && sub !== '') {
    lines.push({
      text: truncate(sub, charsFor(node.w, 6.2)),
      size: 11,
      spacing: SUB_SPACING,
      fill: style.font,
      bold: false,
      sub: true,
    })
  }
  return lines
}

/** Text lines, the block centred vertically in the node. */
function textElements(node: LayoutNode, style: NodeStyle, flags: Flags): string[] {
  const lines = nodeLines(node, style, flags)
  const total = lines.reduce((n, l) => n + l.spacing, 0)
  let slot = node.y + (node.h - total) / 2
  return lines.map((l) => {
    const baseline = slot + l.size + (l.spacing - l.size) / 2
    slot += l.spacing
    const attrs = [
      `x="${num(node.x + 10)}"`,
      `y="${num(baseline)}"`,
      `font-size="${l.size}"`,
      `fill="${escapeAttr(l.fill)}"`,
    ]
    if (l.bold) attrs.push('font-weight="bold"')
    if (l.sub) attrs.push('opacity="0.75"')
    return `<text ${attrs.join(' ')}>${escapeAttr(l.text)}</text>`
  })
}

function rectElement(node: LayoutNode, style: NodeStyle, motion: boolean): string {
  const attrs = [
    `x="${num(node.x)}"`,
    `y="${num(node.y)}"`,
    `width="${num(node.w)}"`,
    `height="${num(node.h)}"`,
    `fill="${escapeAttr(style.fill)}"`,
    `stroke="${escapeAttr(style.stroke)}"`,
    `stroke-width="${num(style.strokeWidth)}"`,
  ]
  if (style.rounded) attrs.push('rx="8"')
  if (style.dashed) attrs.push('stroke-dasharray="6 4"')
  const running = motion && node.status !== undefined && RUNNING.has(node.status)
  if (!running) return `<rect ${attrs.join(' ')}/>`
  const animate = '<animate attributeName="stroke-opacity" values="1;0.35;1" dur="1.6s" repeatCount="indefinite"/>'
  return `<rect ${attrs.join(' ')}>${animate}</rect>`
}

function nodeElement(node: LayoutNode, view: MapView, opts: SvgOptions, flags: Flags): string {
  const style = styleFor(node.kind, node.status)
  const parts: string[] = []
  if (flags.tooltips) parts.push(`<title>${escapeAttr(node.tooltip)}</title>`)
  const headerOnly = style.fill === 'none' && style.stroke === 'none'
  if (!headerOnly) parts.push(rectElement(node, style, opts.motion !== false))
  if (view.selected === node.id) {
    parts.push(
      `<rect x="${num(node.x - 3)}" y="${num(node.y - 3)}" width="${num(node.w + 6)}" height="${num(node.h + 6)}"` +
        ' rx="10" fill="none" stroke="#FF6D00" stroke-width="3"/>',
    )
  }
  parts.push(...textElements(node, style, flags))
  if (node.hiddenChildren !== undefined && node.hiddenChildren > 0) {
    const cx = num(node.x + node.w)
    const cy = num(node.y + node.h)
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="11" fill="#5F6368"/>` +
        `<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="10" font-weight="bold" fill="#FFFFFF">` +
        `${escapeAttr(`+${node.hiddenChildren}`)}</text>`,
    )
  }
  return `<g>${parts.join('')}</g>`
}

function edgeElement(from: LayoutNode, to: LayoutNode): string {
  const x1 = from.x + from.w / 2
  const y1 = from.y + from.h
  const x2 = to.x + to.w / 2
  const y2 = to.y
  const ym = (y1 + y2) / 2
  return `<path d="M ${num(x1)} ${num(y1)} V ${num(ym)} H ${num(x2)} V ${num(y2)}" fill="none" stroke="${EDGE_COLOR}" stroke-width="1.5" marker-end="url(#arr)"/>`
}

function render(layout: Layout, view: MapView, opts: SvgOptions, flags: Flags): string {
  const z = clamp(view.zoom, 0.25, 4)
  const vbW = layout.width / z
  const vbH = layout.height / z
  const vbX = clamp(view.panX, 0, Math.max(0, layout.width - vbW))
  const vbY = clamp(view.panY, 0, Math.max(0, layout.height - vbH))

  const byId = new Map<string, LayoutNode>(layout.nodes.map((n) => [n.id, n] as const))
  const edges: string[] = []
  for (const e of layout.edges) {
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    if (from === undefined || to === undefined) continue
    edges.push(edgeElement(from, to))
  }
  const nodes = layout.nodes.map((n) => nodeElement(n, view, opts, flags))

  const head =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[vbX, vbY, vbW, vbH].map((v) => num(v)).join(' ')}"` +
    ` width="${Math.round(layout.width)}" height="${Math.round(layout.height)}" font-family="${escapeAttr(FONT)}">`
  const title = `<title>${escapeAttr(opts.title)}</title>`
  const background = `<rect x="${num(vbX)}" y="${num(vbY)}" width="${num(vbW)}" height="${num(vbH)}" fill="${BG}"/>`
  const defs =
    '<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">' +
    `<path d="M 0 0 L 10 5 L 0 10 z" fill="${EDGE_COLOR}"/></marker></defs>`
  return `${head}${title}${background}${defs}${edges.join('')}${nodes.join('')}</svg>`
}

/** Fixed 480×80 card, used when even the bare map is over the size cap. */
function tooLarge(): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 80" width="480" height="80" font-family="${escapeAttr(FONT)}">` +
    `<rect x="0" y="0" width="480" height="80" fill="${BG}"/>` +
    `<text x="16" y="44" font-size="13" fill="#333333">${escapeAttr(FALLBACK_TEXT)}</text></svg>`
  )
}

/**
 * The map as one SVG document. Renders in full; over opts.maxChars, drops the per-node tooltips;
 * still over, drops the sublabels too; still over, returns the fixed fallback card.
 */
export function toSvg(layout: Layout, view: MapView, opts: SvgOptions): string {
  const full = render(layout, view, opts, { tooltips: true, sublabels: true })
  if (full.length <= opts.maxChars) return full
  const noTooltips = render(layout, view, opts, { tooltips: false, sublabels: true })
  if (noTooltips.length <= opts.maxChars) return noTooltips
  const bare = render(layout, view, opts, { tooltips: false, sublabels: false })
  if (bare.length <= opts.maxChars) return bare
  return tooLarge()
}
