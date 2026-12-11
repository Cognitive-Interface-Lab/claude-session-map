// session-map: the palette. One style per node kind and status, read by the drawio writer.

import type { NodeKind, NodeStatus } from '../types'

export type NodeStyle = {
  fill: string
  stroke: string
  strokeWidth: number
  font: string
  dashed: boolean
  rounded: boolean
  bold: boolean
}

const PENDING: NodeStyle = {
  fill: '#FFFFFF', stroke: '#9AA0A6', strokeWidth: 1, font: '#333333',
  dashed: false, rounded: true, bold: false,
}

/** Task and agent statuses. A missing status reads as pending. */
const RUN_STYLES: Record<string, NodeStyle> = {
  pending: PENDING,
  in_progress: {
    fill: '#E3F2FD', stroke: '#1E88E5', strokeWidth: 2, font: '#0D3C61',
    dashed: false, rounded: true, bold: true,
  },
  running: {
    fill: '#E3F2FD', stroke: '#1E88E5', strokeWidth: 2, font: '#0D3C61',
    dashed: false, rounded: true, bold: true,
  },
  completed: {
    fill: '#E8F5E9', stroke: '#43A047', strokeWidth: 1, font: '#2E4D30',
    dashed: false, rounded: true, bold: false,
  },
  failed: {
    fill: '#FDECEA', stroke: '#E53935', strokeWidth: 2, font: '#6B1512',
    dashed: false, rounded: true, bold: false,
  },
  stopped: {
    fill: '#F1F3F4', stroke: '#9AA0A6', strokeWidth: 1, font: '#5F6368',
    dashed: true, rounded: true, bold: false,
  },
}

const PEER_STYLE: NodeStyle = {
  fill: '#E8EEF9', stroke: '#3B5B9A', strokeWidth: 2, font: '#1C2B4A',
  dashed: false, rounded: true, bold: true,
}

export function styleFor(kind: NodeKind, status?: NodeStatus): NodeStyle {
  switch (kind) {
    case 'goal':
      return {
        fill: '#FFF4CC', stroke: '#D6A400', strokeWidth: 2, font: '#3D2E00',
        dashed: false, rounded: true, bold: true,
      }
    case 'note':
      return {
        fill: '#FFFDE7', stroke: '#BFA94A', strokeWidth: 1, font: '#4A3F00',
        dashed: true, rounded: true, bold: false,
      }
    case 'header':
      return {
        fill: 'none', stroke: 'none', strokeWidth: 0, font: '#333333',
        dashed: false, rounded: false, bold: true,
      }
    case 'person':
      return {
        fill: '#F8F9FA', stroke: '#5F6368', strokeWidth: 1, font: '#202124',
        dashed: false, rounded: true, bold: false,
      }
    case 'session':
    case 'peer':
      if (status === 'busy') return { ...PEER_STYLE, stroke: '#1E88E5', strokeWidth: 3 }
      return PEER_STYLE
    case 'task':
    case 'agent':
      return RUN_STYLES[status ?? 'pending'] ?? PENDING
  }
}
