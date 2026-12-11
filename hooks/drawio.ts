// session-map: the draw.io writer. Pure: builds the mxfile text, keeps the person's cells, and reads back their two editable cells.

import type { Layout, LayoutEdge, LayoutNode, UserCells } from '../types'
import { styleFor } from './palette'
import { childElements, diagramModel, escapeAttr, stripHtml } from './xml'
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
function htmlText(text: string): string {
  return text.replace(/[&<>"]|\r\n|\r|\n/g, (m) => HTML_ESCAPES.get(m) ?? '<br>')
}

function attr(name: string, value: string): string {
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

function mapPage(layout: Layout, pageName: string, keptCells: string[]): string {
  const cells = [...layout.nodes.map(nodeCellXml), ...layout.edges.map(edgeCellXml), ...keptCells]
  return (
    `<diagram ${attr('id', MAP_DIAGRAM_ID)} ${attr('name', pageName)}>` +
    `<mxGraphModel dx="1000" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" ` +
    `page="0" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" math="0" shadow="0">` +
    `<root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join('\n')}</root>` +
    `</mxGraphModel></diagram>`
  )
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

/** The page verbatim, with its id changed from cc-map to cc-map-unread so it never collides with ours. */
function renameUnread(raw: string): string {
  const end = startTagEnd(raw)
  const tag = raw.slice(0, end).replace(/(\sid\s*=\s*)(["'])cc-map\2/, '$1$2cc-map-unread$2')
  return tag + raw.slice(end)
}

/** Children of the page's root element, or null when the page does not decode to a model with a root. */
function rootCells(page: XmlElement): XmlElement[] | null {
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

export function buildDrawio(layout: Layout, opts: { pageName: string; existing?: string | null }): string {
  const oldPages = opts.existing ? childElements(opts.existing, 'mxfile').filter((el) => el.name === 'diagram') : []
  const oldMap = oldPages.find((el) => el.attrs.id === MAP_DIAGRAM_ID)
  const oldCells = oldMap ? rootCells(oldMap) : null
  const ours = mapPage(layout, opts.pageName, oldCells ? oldCells.filter(isPersonCell).map((el) => el.raw) : [])

  // Old cc-map pages we cannot use are kept verbatim under another id, right after ours.
  const unreadMaps = oldPages
    .filter((el) => el.attrs.id === MAP_DIAGRAM_ID && (el !== oldMap || oldCells === null))
    .map((el) => renameUnread(el.raw))
  const mapSlot = [ours, ...unreadMaps]

  const pages: string[] = []
  if (!oldMap) pages.push(...mapSlot)
  for (const page of oldPages) {
    if (page === oldMap) pages.push(...mapSlot)
    else if (page.attrs.id !== MAP_DIAGRAM_ID) pages.push(page.raw)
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
