// session-map: the draw.io writer. Pure: builds the mxfile text, keeps the person's cells, and reads back their two editable cells.

import type { DrawioPage, Layout, LayoutEdge, LayoutNode, PersonShapes, UserCells } from '../types'
import { styleFor } from './palette'
import { childElements, diagramModel, diagramRootChildren, escapeAttr, stripHtml } from './xml'
import type { XmlElement } from './xml'

export const MAP_DIAGRAM_ID = 'cc-map'

const GOAL_ID = 'cc-user-goal'
const NOTE_ID = 'cc-user-note'
const EDGE_STYLE = 'edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;endFill=1;strokeColor=#9AA0A6;'

const HTML_ESCAPES = new Map<string, string>([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
])

/** Plain text → HTML label body: & < > " escaped, newlines → <br>. */
export function htmlText(text: string): string {
  return text.replace(/[&<>"]|\r\n|\r|\n/g, (m) => HTML_ESCAPES.get(m) ?? '<br>')
}

export function attr(name: string, value: string): string {
  return `${name}="${escapeAttr(value)}"`
}

function isUserCell(id: string): boolean {
  return id === GOAL_ID || id === NOTE_ID
}

function labelHtml(node: LayoutNode): string {
  let label = htmlText(node.label)
  // The person's cells carry only their own text, so what they edit is what is read back.
  if (isUserCell(node.id)) return label
  if (node.sublabel) {
    label += `<br><font style="font-size:11px" color="#5F6368">${htmlText(node.sublabel)}</font>`
  }
  if (node.hiddenChildren && node.hiddenChildren > 0) label += ` (+${node.hiddenChildren} hidden)`
  return label
}

function nodeStyle(node: LayoutNode): string {
  if (node.kind === 'header') {
    return `text;html=1;align=left;verticalAlign=middle;fontStyle=1;fontColor=${styleFor('header').font};strokeColor=none;fillColor=none;`
  }
  const s = styleFor(node.kind, node.status)
  return (
    `rounded=${s.rounded ? 1 : 0};whiteSpace=wrap;html=1;fillColor=${s.fill};strokeColor=${s.stroke};` +
    `strokeWidth=${s.strokeWidth};fontColor=${s.font};align=left;spacingLeft=10;verticalAlign=middle;arcSize=12;` +
    (s.bold ? 'fontStyle=1;' : '') +
    (s.dashed ? 'dashed=1;' : '') +
    (node.kind === 'goal' ? 'fontSize=15;' : '')
  )
}

export function nodeCellXml(node: LayoutNode): string {
  const attrs = [attr('id', node.id), attr('label', labelHtml(node)), attr('tooltip', node.tooltip)]
  if (node.link) attrs.push(attr('link', node.link))
  return (
    `<UserObject ${attrs.join(' ')}>` +
    `<mxCell ${attr('style', nodeStyle(node))} vertex="1" parent="1">` +
    `<mxGeometry x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" as="geometry"/>` +
    `</mxCell></UserObject>`
  )
}

export function edgeCellXml(edge: LayoutEdge): string {
  return (
    `<mxCell ${attr('id', edge.id)} ${attr('style', EDGE_STYLE)} edge="1" parent="1" ` +
    `${attr('source', edge.from)} ${attr('target', edge.to)}>` +
    `<mxGeometry relative="1" as="geometry"/></mxCell>`
  )
}

/** One diagram page with the mxGraphModel attributes every page of the file shares. */
function modelPage(id: string, name: string, width: number, height: number, cells: string[]): string {
  return (
    `<diagram ${attr('id', id)} ${attr('name', name)}>` +
    `<mxGraphModel dx="1000" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" ` +
    `page="0" pageScale="1" pageWidth="${width}" pageHeight="${height}" math="0" shadow="0">` +
    `<root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('\n')}</root>` +
    `</mxGraphModel></diagram>`
  )
}

function mapPage(layout: Layout, pageName: string, keptCells: string[]): string {
  return modelPage(MAP_DIAGRAM_ID, pageName, layout.width, layout.height, [
    ...layout.nodes.map(nodeCellXml),
    ...layout.edges.map(edgeCellXml),
    ...keptCells,
  ])
}

/** Index just past the '>' that closes a start tag, skipping '>' inside quoted attribute values. */
function startTagEnd(raw: string): number {
  let quote = ''
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charAt(i)
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === '>') {
      return i + 1
    }
  }
  return raw.length
}

/** The page verbatim, with its id changed from <id> to <id>-unread so it never collides with ours. */
function renameUnread(raw: string, id: string): string {
  const end = startTagEnd(raw)
  const tag = raw.slice(0, end).replace(new RegExp(`(\\sid\\s*=\\s*)(["'])${id}\\2`), `$1$2${id}-unread$2`)
  return tag + raw.slice(end)
}

/** Children of the page's root element, or null when the page does not decode to a model with a root. */
function rootCells(page: XmlElement): XmlElement[] | null {
  const direct = diagramRootChildren(page)
  if (direct !== undefined) return direct
  const model = diagramModel(page)
  if (model === null) return null
  const root = childElements(model, 'mxGraphModel').find((el) => el.name === 'root')
  return root ? childElements(root.raw, 'root') : null
}

/** Cells the person owns: anything not generated (no cc- prefix) and not the two root cells 0 and 1. */
function isPersonCell(el: XmlElement): boolean {
  const id = el.attrs.id ?? ''
  return !id.startsWith('cc-') && id !== '0' && id !== '1'
}

function cellText(el: XmlElement): string {
  return el.name === 'mxCell' ? (el.attrs.value ?? '') : (el.attrs.label ?? '')
}

/**
 * The slot one page id takes: the page as built, with the person cells of the old page with that id, then the old
 * copies we cannot use (not decodable, or a second page with that id), verbatim under <id>-unread.
 */
function pageSlot(oldPages: XmlElement[], id: string, build: (keptCells: string[]) => string): string[] {
  const old = oldPages.find((el) => el.attrs.id === id)
  const oldCells = old ? rootCells(old) : null
  const written = build(oldCells ? oldCells.filter(isPersonCell).map((el) => el.raw) : [])
  const unread = oldPages
    .filter((el) => el.attrs.id === id && (el !== old || oldCells === null))
    .map((el) => renameUnread(el.raw, id))
  return [written, ...unread]
}

export function buildDrawio(
  layout: Layout,
  opts: { pageName: string; existing?: string | null; pages?: readonly DrawioPage[] },
): string {
  const oldPages = opts.existing ? childElements(opts.existing, 'mxfile').filter((el) => el.name === 'diagram') : []
  const extras = opts.pages ?? []
  const ownIds = new Set([MAP_DIAGRAM_ID, ...extras.map((p) => p.id)])

  // The tree first, then the extra pages in the order given; all of them sit where the tree page sits.
  const head = [
    ...pageSlot(oldPages, MAP_DIAGRAM_ID, (kept) => mapPage(layout, opts.pageName, kept)),
    ...extras.flatMap((p) =>
      pageSlot(oldPages, p.id, (kept) => modelPage(p.id, p.name, p.width, p.height, [p.cells, ...kept])),
    ),
  ]
  const oldMap = oldPages.find((el) => el.attrs.id === MAP_DIAGRAM_ID)

  const pages: string[] = []
  if (!oldMap) pages.push(...head)
  for (const page of oldPages) {
    if (page === oldMap) pages.push(...head)
    else if (!ownIds.has(page.attrs.id ?? '')) pages.push(page.raw)
  }

  return `<mxfile host="session-map" agent="session-map" compressed="false">${pages.join('\n')}</mxfile>`
}

export function readUserCells(xml: string): UserCells {
  const page = childElements(xml, 'mxfile').find((el) => el.name === 'diagram' && el.attrs.id === MAP_DIAGRAM_ID)
  const cells = page ? rootCells(page) : null
  if (!cells) return { ok: false }

  const out: UserCells = { ok: true }
  const goal = cells.find((el) => el.attrs.id === GOAL_ID)
  const note = cells.find((el) => el.attrs.id === NOTE_ID)
  if (goal) out.goal = stripHtml(cellText(goal))
  if (note) out.note = stripHtml(cellText(note))
  return out
}

/** A person vertex that can be drawn: its own geometry and the id of its parent (undefined or '1' for the page root). */
type PersonVertex = {
  id: string
  parent: string | undefined
  x: number
  y: number
  w: number
  h: number
  label: string
  tooltip: string
  link: string | undefined
}

/** A finite number from an attribute, or the fallback when the attribute is absent or not a number. */
function geometryNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** The mxCell that carries style, parent, source and target: the element itself, or the one inside a UserObject wrapper. */
function innerCell(el: XmlElement): XmlElement | null {
  if (el.name === 'mxCell') return el
  return childElements(el.raw, el.name).find((c) => c.name === 'mxCell') ?? null
}

function cellGeometry(cell: XmlElement): XmlElement | undefined {
  return childElements(cell.raw, 'mxCell').find((c) => c.name === 'mxGeometry')
}

/** Absolute page position of a vertex, adding the positions of person-vertex parents. null when a parent is not a person vertex, or the parents form a cycle. */
function absolutePosition(
  v: PersonVertex,
  byId: Map<string, PersonVertex>,
  seen: Set<string>,
): { x: number; y: number } | null {
  if (v.parent === undefined || v.parent === '1') return { x: v.x, y: v.y }
  const parent = byId.get(v.parent)
  if (!parent || seen.has(v.id)) return null
  seen.add(v.id)
  const up = absolutePosition(parent, byId, seen)
  return up ? { x: up.x + v.x, y: up.y + v.y } : null
}

/** The shapes the person drew on the cc-map page: vertices as person nodes (absolute positions, document order), then edges with both ends. Never throws; empty when the page cannot be read. */
export function readPersonCells(xml: string): PersonShapes {
  const page = childElements(xml, 'mxfile').find((el) => el.name === 'diagram' && el.attrs.id === MAP_DIAGRAM_ID)
  const cells = page ? rootCells(page) : null
  if (!cells) return { nodes: [], edges: [] }

  const vertices: PersonVertex[] = []
  const byId = new Map<string, PersonVertex>()
  const edges: LayoutEdge[] = []
  for (const el of cells) {
    if (!isPersonCell(el)) continue
    const id = el.attrs.id ?? ''
    const cell = innerCell(el)
    if (!cell) continue

    if (cell.attrs.edge === '1') {
      const from = cell.attrs.source
      const to = cell.attrs.target
      if (from !== undefined && to !== undefined) edges.push({ id, from, to })
      continue
    }
    if (cell.attrs.vertex !== '1' || byId.has(id)) continue
    const g = cellGeometry(cell)
    if (!g) continue
    const w = geometryNumber(g.attrs.width, NaN)
    const h = geometryNumber(g.attrs.height, NaN)
    if (!(w > 0 && h > 0)) continue

    const full = stripHtml(el.attrs.label ?? el.attrs.value ?? '')
    const v: PersonVertex = {
      id,
      parent: cell.attrs.parent,
      x: geometryNumber(g.attrs.x, 0),
      y: geometryNumber(g.attrs.y, 0),
      w,
      h,
      label: full.split('\n')[0] ?? '',
      tooltip: el.attrs.tooltip ?? full,
      link: el.attrs.link,
    }
    vertices.push(v)
    byId.set(id, v)
  }

  const nodes: LayoutNode[] = []
  for (const v of vertices) {
    const pos = absolutePosition(v, byId, new Set())
    if (!pos) continue
    const node: LayoutNode = {
      id: v.id, kind: 'person', x: pos.x, y: pos.y, w: v.w, h: v.h, label: v.label, tooltip: v.tooltip,
    }
    if (v.link !== undefined) node.link = v.link
    nodes.push(node)
  }
  return { nodes, edges }
}
