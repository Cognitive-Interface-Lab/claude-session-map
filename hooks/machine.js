// session-map: the machine layout. Pure: every live session on this computer in, one column per session out.
// No clock, no DOM. Each column is a session's header, then (when it runs the mod) its goal, plan and running agents.
const M = 20;
const COL_W = 260;
const COL_GAP = 30;
const COL_STEP = COL_W + COL_GAP;
const GAP = 8;
const HEADER_H = 60;
const MAX_AGENTS = 8;
const NO_MAP_TEXT = 'no map: restart this session to load the mod';
const NO_PEERS_TEXT = 'No live sessions';
/** Replace each code point outside [A-Za-z0-9_-] with '_'. */
function safe(s) {
    return s.replace(/[^A-Za-z0-9_-]/gu, '_');
}
/** Text after the last '/', ignoring trailing '/'. */
function basename(cwd) {
    const trimmed = cwd.replace(/\/+$/, '');
    return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}
function mark(status) {
    return status === 'completed' ? '✓' : status === 'in_progress' ? '▶' : '○';
}
function layoutPeer(peer, x) {
    const sid = safe(peer.sessionId);
    const id = `cc-peer-${sid}`;
    const headerStatus = peer.status === 'busy' ? 'busy' : 'idle';
    const headerTooltip = [
        peer.name,
        peer.cwd,
        `session ${peer.sessionId}`,
        peer.entrypoint,
        peer.status,
        ...(peer.mapFile ? [peer.mapFile] : []),
    ].join('\n');
    const header = {
        id,
        kind: 'peer',
        x,
        y: M,
        w: COL_W,
        h: HEADER_H,
        label: peer.name ? peer.name : peer.sessionId.slice(0, 8),
        sublabel: `${peer.entrypoint} · ${basename(peer.cwd)} · ${peer.status}`,
        tooltip: headerTooltip,
        status: headerStatus,
        ...(peer.mapFile ? { link: `file://${peer.mapFile}` } : {}),
    };
    const nodes = [header];
    const first = M + HEADER_H + 16;
    if (!peer.map) {
        nodes.push({
            id: `${id}-nomap`,
            kind: 'note',
            x,
            y: first,
            w: COL_W,
            h: 40,
            label: NO_MAP_TEXT,
            tooltip: NO_MAP_TEXT,
        });
        return nodes;
    }
    const map = peer.map;
    let y = first;
    const goalText = map.session.goal || '(no goal)';
    nodes.push({
        id: `${id}-goal`,
        kind: 'goal',
        x,
        y,
        w: COL_W,
        h: 56,
        label: goalText,
        tooltip: goalText,
    });
    y += 56 + GAP;
    const tasks = map.tasks;
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === 'completed').length;
    const active = tasks.find((t) => t.status === 'in_progress');
    const planStatus = active
        ? 'in_progress'
        : total > 0 && done === total
            ? 'completed'
            : 'pending';
    const planLabel = `Plan ${done}/${total} done`;
    nodes.push({
        id: `${id}-plan`,
        kind: 'task',
        x,
        y,
        w: COL_W,
        h: 48,
        label: planLabel,
        ...(active ? { sublabel: active.subject } : {}),
        tooltip: tasks.map((t) => `${mark(t.status)} ${t.subject}`).join('\n'),
        status: planStatus,
    });
    y += 48 + GAP;
    const running = map.agents
        .filter((a) => a.status === 'running')
        .sort((a, b) => a.startedAt - b.startedAt);
    for (const agent of running.slice(0, MAX_AGENTS)) {
        const tooltip = `${agent.type}: ${agent.description}` + (agent.lastTool ? `\nlast ${agent.lastTool}` : '');
        nodes.push({
            id: `${id}-a-${safe(agent.id)}`,
            kind: 'agent',
            x,
            y,
            w: COL_W,
            h: 48,
            label: agent.type,
            sublabel: agent.description,
            tooltip,
            status: 'running',
        });
        y += 48 + GAP;
    }
    if (running.length > MAX_AGENTS) {
        const more = `+${running.length - MAX_AGENTS} more running`;
        nodes.push({
            id: `${id}-more`,
            kind: 'agent',
            x,
            y,
            w: COL_W,
            h: 36,
            label: more,
            tooltip: more,
            status: 'running',
        });
    }
    return nodes;
}
export function layoutMachine(peers) {
    if (peers.length === 0) {
        const none = {
            id: 'cc-peer-none',
            kind: 'note',
            x: M,
            y: M,
            w: COL_W,
            h: 40,
            label: NO_PEERS_TEXT,
            tooltip: NO_PEERS_TEXT,
        };
        return { width: 300, height: M + 40 + M, nodes: [none], edges: [] };
    }
    const sorted = [...peers].sort((a, b) => {
        const an = a.name.toLowerCase();
        const bn = b.name.toLowerCase();
        if (an !== bn)
            return an < bn ? -1 : 1;
        if (a.sessionId === b.sessionId)
            return 0;
        return a.sessionId < b.sessionId ? -1 : 1;
    });
    const nodes = sorted.flatMap((peer, i) => layoutPeer(peer, M + i * COL_STEP));
    const lowest = nodes.reduce((max, n) => Math.max(max, n.y + n.h), 0);
    const width = Math.max(300, M + sorted.length * COL_STEP - COL_GAP + M);
    return { width, height: lowest + M, nodes, edges: [] };
}
