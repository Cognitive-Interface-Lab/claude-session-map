import { agentNodeId, taskNodeId } from './layout';
const MIN_COLUMNS = 10;
/** A text the person may type over several lines: each newline run becomes ' / ' so the line stays one line. */
function oneLine(text) {
    return text.replace(/\s*\n\s*/g, ' / ');
}
function goalLine(map) {
    const goal = oneLine(map.session.goal.trim());
    if (goal === '')
        return { text: '◎ Goal: (none yet: /map goal <text>)', nodeId: 'cc-user-goal', tone: 'dim' };
    const suffix = map.session.goalSource === 'prompt' ? ' (from the first prompt)' : '';
    return { text: `◎ Goal: ${goal}${suffix}`, nodeId: 'cc-user-goal', tone: 'normal' };
}
function planLines(tasks) {
    const done = tasks.filter((t) => t.status === 'completed').length;
    const lines = [{ text: `Plan  ${done}/${tasks.length} done`, nodeId: 'cc-plan', tone: 'normal' }];
    if (tasks.length === 0)
        return [...lines, { text: '  (no tasks yet)', tone: 'dim' }];
    for (const t of tasks) {
        const nodeId = taskNodeId(t.id);
        const subject = oneLine(t.subject);
        if (t.status === 'completed')
            lines.push({ text: `  ✓ ${subject}`, nodeId, tone: 'done' });
        else if (t.status === 'in_progress')
            lines.push({ text: `  ▶ ${subject}`, nodeId, tone: 'active' });
        else
            lines.push({ text: `  ○ ${subject}`, nodeId, tone: 'normal' });
    }
    return lines;
}
function byStartThenId(a, b) {
    if (a.startedAt !== b.startedAt)
        return a.startedAt - b.startedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
/** Count every agent below `agent`, following the same guard as the walk so a cycle cannot loop. */
function countDescendants(agent, children, seen) {
    let n = 0;
    for (const child of children.get(agent.id) ?? []) {
        if (seen.has(child))
            continue;
        seen.add(child);
        n += 1 + countDescendants(child, children, seen);
    }
    return n;
}
function agentLines(agents, collapsed) {
    const running = agents.filter((a) => a.status === 'running').length;
    const ended = agents.length - running;
    const lines = [{ text: `Agents  ${running} running · ${ended} done`, nodeId: 'cc-session', tone: 'normal' }];
    if (agents.length === 0)
        return [...lines, { text: '  (no subagents yet)', tone: 'dim' }];
    const known = new Map();
    for (const a of agents)
        known.set(a.id, a);
    const children = new Map();
    const roots = [];
    for (const a of agents) {
        if (a.parentId !== undefined && known.has(a.parentId)) {
            const siblings = children.get(a.parentId) ?? [];
            siblings.push(a);
            children.set(a.parentId, siblings);
        }
        else {
            roots.push(a);
        }
    }
    for (const siblings of children.values())
        siblings.sort(byStartThenId);
    roots.sort(byStartThenId);
    const emitted = new Set();
    const walk = (agent, depth) => {
        if (emitted.has(agent))
            return;
        emitted.add(agent);
        const nodeId = agentNodeId(agent.id);
        const indent = ' '.repeat(2 + depth * 2);
        const { mark, tone } = agentMark(agent.status);
        let text = `${indent}${mark} ${agent.type} — ${oneLine(agent.description)}`;
        if (agent.status === 'running' && agent.lastTool)
            text += ` · ${agent.lastTool}`;
        const kids = children.get(agent.id) ?? [];
        if (collapsed.has(nodeId) && kids.length > 0) {
            const hidden = countDescendants(agent, children, new Set([agent]));
            lines.push({ text: `${text} (+${hidden} hidden)`, nodeId, tone });
            return;
        }
        lines.push({ text, nodeId, tone });
        for (const child of kids)
            walk(child, depth + 1);
    };
    for (const root of roots)
        walk(root, 0);
    return lines;
}
function agentMark(status) {
    if (status === 'running')
        return { mark: '▶', tone: 'active' };
    if (status === 'completed')
        return { mark: '✓', tone: 'done' };
    if (status === 'failed')
        return { mark: '✗', tone: 'failed' };
    return { mark: '■', tone: 'dim' };
}
function nowLine(map) {
    const last = map.session.lastTool || 'nothing yet';
    const state = map.session.busy ? 'working' : 'idle';
    return { text: `Now: ${last} · ${state}`, nodeId: 'cc-session', tone: map.session.busy ? 'active' : 'dim' };
}
function noteLine(map) {
    const note = oneLine(map.session.note.trim());
    if (note === '')
        return { text: 'Note: (none: /map note <text>)', nodeId: 'cc-user-note', tone: 'dim' };
    return { text: `Note: ${note}`, nodeId: 'cc-user-note', tone: 'normal' };
}
/** Put the selection marker on every line of the selected node: replaces two leading spaces, else prefixes. */
function markSelected(line, selected) {
    if (selected === undefined || line.nodeId !== selected)
        return line;
    const text = line.text.startsWith('  ') ? `› ${line.text.slice(2)}` : `› ${line.text}`;
    return { ...line, text };
}
function fit(text, width) {
    return text.length > width ? `${text.slice(0, width - 1)}…` : text;
}
/** The shapes the person drew in the file, one line each, after everything the mod draws. */
function shapeLines(extras) {
    if (extras.nodes.length === 0)
        return [];
    const lines = [{ text: 'Your shapes', tone: 'dim' }];
    for (const node of extras.nodes) {
        const label = oneLine(node.label.trim());
        lines.push({ text: `  □ ${label === '' ? '(no label)' : label}`, nodeId: node.id, tone: 'normal' });
    }
    return lines;
}
export function outline(map, opts) {
    const collapsed = new Set(opts.collapsed ?? []);
    const width = Math.max(MIN_COLUMNS, opts.columns);
    const lines = [
        goalLine(map),
        ...planLines(map.tasks),
        ...agentLines(map.agents, collapsed),
        nowLine(map),
        noteLine(map),
        ...shapeLines(opts.extras ?? { nodes: [], edges: [] }),
    ];
    return lines.map((line) => {
        const marked = markSelected(line, opts.selected);
        return { ...marked, text: fit(marked.text, width) };
    });
}
