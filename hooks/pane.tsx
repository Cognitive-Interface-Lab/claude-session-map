// session-map: the pane beside the chat. Draws the map read from the atoms: a picture on the desktop app,
// a text outline in a terminal. Every press and submit goes to the actions the controller module supplies;
// the render itself writes no state.

import type { On } from 'claude-code'

import type { LayoutNode, PersonShapes } from '../types'
import {
  currentMapFile,
  getExtras,
  getMap,
  getNow,
  getView,
  messageAgent,
  openDrawio,
  openMachine,
  setGoal,
  setNote,
  updateView,
} from './controller'
import { layoutFlow, pictureFlowOptions, textFlowOptions } from './flow'
import { flowSvg } from './flowsvg'
import { flowText } from './flowtext'
import { agentNodeId, layoutSession, withPersonShapes } from './layout'
import { outline } from './outline'
import type { OutlineLine } from './outline'
import { toSvg } from './svg'

export const PANE_ID = 'session-map'

const MAX_SELECT = 40
const LABEL_CHARS = 28
const PAN_SHARE = 0.15
const ZOOM_STEP = 1.25
const ZOOM_MIN = 0.25
const ZOOM_MAX = 4
const FLOW_ALT_COLUMNS = 100
const MAP_SVG = { maxChars: 131072, title: 'Session map', motion: true }
const AGENT_PREFIX = agentNodeId('')

function statusMark(status: LayoutNode['status']): string {
  if (status === 'running' || status === 'in_progress' || status === 'busy') return '▶'
  if (status === 'completed') return '✓'
  if (status === 'failed') return '✗'
  if (status === 'stopped') return '■'
  return '○'
}

function nodeMark(node: LayoutNode): string {
  return node.kind === 'person' ? '□' : statusMark(node.status)
}

function toneColor(tone: OutlineLine['tone']): string | undefined {
  if (tone === 'active') return 'suggestion'
  if (tone === 'done') return 'success'
  if (tone === 'failed') return 'error'
  return undefined
}

export function registerPane(on: On): void {
  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Input, Markdown } = els
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined

    const sessionMap = await getMap($)
    const view = await getView($)
    const extras = await getExtras($)
    const layout = withPersonShapes(layoutSession(sessionMap, view.collapsed), extras)
    const lines = outline(sessionMap, {
      columns: e.props.bodyColumns,
      selected: view.selected,
      collapsed: view.collapsed,
      extras,
    })
    const flowMode = view.mode === 'flow'
    const now = flowMode ? await getNow($) : 0
    const flowPicture = flowMode ? layoutFlow(sessionMap, now, pictureFlowOptions(view.collapsed)) : undefined
    const goalLine = lines.find((line) => line.text.startsWith('◎ Goal'))
    const planLine = lines.find((line) => line.text.startsWith('Plan'))
    const flowHead = [goalLine, planLine].filter((line): line is OutlineLine => line !== undefined)
    const terminalRows: OutlineLine[] = flowMode
      ? [
          ...flowHead,
          ...flowText(
            layoutFlow(sessionMap, now, textFlowOptions(view.collapsed, e.props.bodyColumns)),
            e.props.bodyColumns,
          ),
        ]
      : lines
    const selected = view.selected
    const selectedNode = layout.nodes.find((n) => n.id === selected)

    const panW = flowPicture === undefined ? layout.width : flowPicture.width + 200
    const panH = flowPicture === undefined ? layout.height : flowPicture.height + 8
    const panBy = async (dx: number, dy: number): Promise<void> => {
      await updateView($, (v) => ({
        ...v,
        panX: Math.max(0, v.panX + (dx * PAN_SHARE * panW) / v.zoom),
        panY: Math.max(0, v.panY + (dy * PAN_SHARE * panH) / v.zoom),
      }))
    }

    const mapView =
      Svg === undefined
        ? terminalRows.map((line, i) => (
            <Text key={`outline-${i}`} color={toneColor(line.tone)} dimColor={line.tone === 'dim'}>
              {line.text}
            </Text>
          ))
        : flowPicture !== undefined
          ? (
              <Svg
                source={flowSvg(flowPicture, view, MAP_SVG)}
                alt={flowText(layoutFlow(sessionMap, now, textFlowOptions(view.collapsed, FLOW_ALT_COLUMNS)), FLOW_ALT_COLUMNS)
                  .map((line) => line.text)
                  .join('\n')}
                isInteractive
              />
            )
          : (
              <Svg
                source={toSvg(layout, view, MAP_SVG)}
                alt={lines.map((line) => line.text).join('\n')}
                isInteractive
              />
            )

    const zoomButtons =
      Svg === undefined
        ? []
        : [
            <Button
              key="zoom-out"
              label="Zoom −"
              onPress={async () => {
                await updateView($, (v) => ({ ...v, zoom: Math.max(ZOOM_MIN, v.zoom / ZOOM_STEP) }))
              }}
            />,
            <Button
              key="zoom-in"
              label="Zoom +"
              onPress={async () => {
                await updateView($, (v) => ({ ...v, zoom: Math.min(ZOOM_MAX, v.zoom * ZOOM_STEP) }))
              }}
            />,
            <Button
              key="fit"
              label="Fit"
              onPress={async () => {
                await updateView($, (v) => ({ ...v, zoom: 1, panX: 0, panY: 0 }))
              }}
            />,
            <Button key="pan-left" label="◀" onPress={async () => { await panBy(-1, 0) }} />,
            <Button key="pan-right" label="▶" onPress={async () => { await panBy(1, 0) }} />,
            <Button key="pan-up" label="▲" onPress={async () => { await panBy(0, -1) }} />,
            <Button key="pan-down" label="▼" onPress={async () => { await panBy(0, 1) }} />,
          ]

    const canCollapse =
      selectedNode !== undefined &&
      (selectedNode.id === 'cc-session' || selectedNode.id.startsWith(AGENT_PREFIX))
    const collapseButton =
      selectedNode !== undefined && canCollapse ? (
        <Button
          key="collapse-toggle"
          label={view.collapsed.includes(selectedNode.id) ? 'Expand' : 'Collapse'}
          onPress={async () => {
            const id = selectedNode.id
            await updateView($, (v) => ({
              ...v,
              collapsed: v.collapsed.includes(id)
                ? v.collapsed.filter((c) => c !== id)
                : [...v.collapsed, id],
            }))
          }}
        />
      ) : null

    const selectButtons = layout.nodes
      .filter((n) => n.kind === 'session' || n.kind === 'agent' || n.kind === 'task' || n.kind === 'person')
      .slice(0, MAX_SELECT)
      .map((n) => (
        <Button
          key={`select-${n.id}`}
          label={`${nodeMark(n)} ${n.label.slice(0, LABEL_CHARS)}`}
          onPress={async () => {
            await updateView($, (v) => ({
              ...v,
              selected: v.selected === n.id ? undefined : n.id,
            }))
          }}
        />
      ))

    const detail =
      selectedNode === undefined ? null : (
        <Markdown
          key="detail"
          text={[
            `**${selectedNode.label}**`,
            selectedNode.tooltip,
            selectedNode.link === undefined ? '' : `[open](${selectedNode.link})`,
          ]
            .filter((part) => part !== '')
            .join('\n\n')}
        />
      )

    const agent =
      selectedNode !== undefined && selectedNode.kind === 'agent'
        ? sessionMap.agents.find((a) => agentNodeId(a.id) === selectedNode.id)
        : undefined

    const inputs = [
      <Input
        key="goal"
        label="Goal"
        onSubmit={async (value: string) => {
          if (value.trim() === '') return
          await setGoal($, value)
        }}
      />,
      <Input
        key="note"
        label="Note to the session"
        onSubmit={async (value: string) => {
          if (value.trim() === '') return
          await setNote($, value)
        }}
      />,
    ]
    if (agent !== undefined && agent.status === 'running') {
      inputs.push(
        <Input
          key="message-agent"
          label={`Message to ${agent.type}`}
          onSubmit={async (value: string) => {
            if (value.trim() === '') return
            const err = await messageAgent($, agent.id, value)
            if (err !== undefined) $.ui.toast(err)
          }}
        />,
      )
    }

    const mapFile = currentMapFile()
    const fileLine = mapFile === undefined ? null : <Text dimColor>{`File: ${mapFile}`}</Text>

    return (
      <Box flexDirection="column">
        <Text bold>{`${sessionMap.session.name || 'Session'} · ${sessionMap.session.busy ? 'working' : 'idle'}`}</Text>
        {mapView}
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          <Button
            key="mode-toggle"
            label={view.mode === 'flow' ? 'Show tree' : 'Show flow'}
            onPress={async () => {
              await updateView($, (v) => ({ ...v, mode: v.mode === 'flow' ? 'tree' : 'flow' }))
            }}
          />
          {zoomButtons}
          {collapseButton}
          <Button
            key="open-drawio"
            label="Open in draw.io"
            onPress={async () => {
              const err = await openDrawio($)
              if (err !== undefined) $.ui.toast(err)
            }}
          />
          <Button
            key="all-sessions"
            label="All sessions"
            onPress={async () => {
              const err = await openMachine($)
              if (err !== undefined) $.ui.toast(err)
            }}
          />
        </Box>
        <Text>Select:</Text>
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {selectButtons}
        </Box>
        {detail}
        {inputs}
        {fileLine}
      </Box>
    )
  })
}
