// session-map: the timeline (flow) layout. Pure: a SessionMap, a clock reading and sizes in, positioned lanes, bars,
// marks, links, folded idle stretches and time labels out. No clock, no DOM, no I/O.
// Units are whatever the options say: pixels for the picture, character cells for the terminal.
import { agentNodeId } from './layout';
const SESSION_LANE = 'cc-session';
const MINUTE = 60000;
const TIME_STEPS_MIN = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480];
const LINK_MAX_LABEL = 80;
export function pictureFlowOptions(collapsed) {
    return {
        collapsed,
        labelWidth: 240,
        trackWidth: 900,
        laneHeight: 30,
        axisHeight: 28,
        gapWidth: 28,
        minBar: 3,
        foldIdleMs: 120000,
        minSpanMs: 60000,
        laneBudget: 16,
    };
}
export function textFlowOptions(collapsed, columns) {
    const labelWidth = Math.min(Math.max(Math.round(columns * 0.3), 14), 28);
    // Right margin where an agent's end label (its report line) can run past the track's end.
    const endRoom = Math.min(Math.max(Math.round(columns * 0.2), 8), 24);
    return {
        collapsed,
        labelWidth,
        trackWidth: Math.max(10, columns - labelWidth - 1 - endRoom),
        laneHeight: 1,
        axisHeight: 1,
        gapWidth: 1,
        minBar: 1,
        foldIdleMs: 120000,
        minSpanMs: 60000,
        laneBudget: 16,
    };
}
function pad2(n) {
    return n < 10 ? `0${n}` : `${n}`;
}
/** Elapsed time as a short label: '5m' under an hour, then '1h20m' or '2h'. */
export function formatElapsed(ms) {
    const minutes = Math.floor(Math.max(0, ms) / MINUTE);
    if (minutes < 60)
        return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h${pad2(rest)}m`;
}
function byStartThenId(a, b) {
    if (a.startedAt !== b.startedAt)
        return a.startedAt - b.startedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
/** Sorted, merged union of spans; touching spans become one. */
function mergeSpans(spans) {
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    const out = [];
    for (const s of sorted) {
        const last = out[out.length - 1];
        if (last !== undefined && s.start <= last.end)
            last.end = Math.max(last.end, s.end);
        else
            out.push({ start: s.start, end: s.end });
    }
    return out;
}
/** The report's first non-empty line, cut to 80 chars (79 + an ellipsis). */
function firstReportLine(report) {
    const line = report
        .split('\n')
        .map((s) => s.trim())
        .find((s) => s !== '');
    if (line === undefined)
        return undefined;
    return line.length > LINK_MAX_LABEL ? `${line.slice(0, LINK_MAX_LABEL - 1)}…` : line;
}
/** Issue link when the description holds '#N' and the session has a repo; else the transcript file. */
function agentLink(agent, repoUrl) {
    const issue = /#(\d+)/.exec(agent.description)?.[1];
    if (issue !== undefined && repoUrl !== undefined)
        return `${repoUrl}/issues/${issue}`;
    return agent.transcriptPath !== undefined ? `file://${agent.transcriptPath}` : undefined;
}
export function layoutFlow(map, now, opts) {
    const session = map.session;
    const t0 = session.startedAt;
    const tEnd = Math.max(now, t0);
    const collapsed = new Set(opts.collapsed);
    const clamp = (t) => Math.min(Math.max(t, t0), tEnd);
    const spanOf = (start, end) => {
        const s = clamp(start);
        return { start: s, end: Math.max(s, clamp(end ?? tEnd)) };
    };
    const elapsed = (t) => formatElapsed(clamp(t) - t0);
    // The tree: roots are agents with no parent in the map; children sit under their parent.
    const known = new Set(map.agents.map((a) => a.id));
    const kids = new Map();
    const roots = [];
    for (const a of map.agents) {
        if (a.parentId !== undefined && known.has(a.parentId)) {
            const list = kids.get(a.parentId);
            if (list !== undefined)
                list.push(a);
            else
                kids.set(a.parentId, [a]);
        }
        else {
            roots.push(a);
        }
    }
    for (const list of kids.values())
        list.sort(byStartThenId);
    roots.sort(byStartThenId);
    const childrenOf = (id) => kids.get(id) ?? [];
    const countDescendants = (id) => childrenOf(id).reduce((n, c) => n + 1 + countDescendants(c.id), 0);
    // Fold: when more agent lanes would show than laneBudget, whole finished root subtrees fold into one
    // summary lane, oldest first (by the subtree's latest end, then the root's start and id).
    const sessionCollapsed = collapsed.has(SESSION_LANE);
    const subtreeOf = (agent) => [agent, ...childrenOf(agent.id).flatMap(subtreeOf)];
    const visibleLanesOf = (agent) => 1 + (collapsed.has(agentNodeId(agent.id)) ? 0 : childrenOf(agent.id).reduce((n, c) => n + visibleLanesOf(c), 0));
    const latestEnd = (root) => subtreeOf(root).reduce((m, a) => Math.max(m, a.endedAt ?? a.startedAt), -Infinity);
    const foldable = roots
        .filter((r) => subtreeOf(r).every((a) => a.status !== 'running'))
        .sort((a, b) => latestEnd(a) - latestEnd(b) || byStartThenId(a, b));
    const folded = [];
    const foldedRootIds = new Set();
    let shown = sessionCollapsed ? 0 : roots.reduce((n, r) => n + visibleLanesOf(r), 0);
    for (const root of foldable) {
        if (shown <= opts.laneBudget)
            break;
        shown -= visibleLanesOf(root);
        foldedRootIds.add(root.id);
        folded.push(...subtreeOf(root));
    }
    // Lanes: the session first, then the summary of folded agents, then agents depth-first.
    const EARLIER_LANE = 'cc-flow-earlier';
    const lanes = [];
    const visible = [];
    const turnCount = session.busySpans.length;
    const sessionLabel = session.name.trim() === '' ? 'Session' : session.name;
    const sessionTooltip = [
        sessionLabel,
        ...(session.goal ? [session.goal] : []),
        `${turnCount} turns`,
        `${session.toolCount} tool calls`,
        ...(session.lastTool ? [`last tool: ${session.lastTool}`] : []),
        `started ${formatElapsed(tEnd - t0)} ago`,
    ].join('\n');
    lanes.push({
        id: SESSION_LANE,
        label: sessionLabel,
        sublabel: session.goal,
        depth: 0,
        status: session.busy ? 'busy' : 'idle',
        y: 0,
        h: 0,
        tooltip: sessionTooltip,
        hidden: sessionCollapsed ? map.agents.length : 0,
    });
    if (folded.length > 0) {
        const tally = [
            { mark: '✓', n: folded.filter((a) => a.status === 'completed').length },
            { mark: '✗', n: folded.filter((a) => a.status === 'failed').length },
            { mark: '■', n: folded.filter((a) => a.status === 'stopped').length },
        ].filter((t) => t.n > 0);
        const counts = tally.map((t) => `${t.mark} ${t.n}`).join(' ');
        const n = folded.length;
        lanes.push({
            id: EARLIER_LANE,
            label: `${n} earlier ${n === 1 ? 'agent' : 'agents'}`,
            sublabel: counts,
            depth: 1,
            status: 'completed',
            y: 0,
            h: 0,
            tooltip: `${n} earlier agents folded to keep the timeline short: ${counts}. The tree view lists them all.`,
            hidden: 0,
        });
    }
    const walk = (agent, depth, parentLane) => {
        const laneId = agentNodeId(agent.id);
        const isCollapsed = collapsed.has(laneId);
        const run = spanOf(agent.startedAt, agent.endedAt);
        const tooltip = [
            agent.type,
            agent.description,
            agent.status,
            `ran for ${formatElapsed(run.end - run.start)}`,
            `${agent.toolCount} tool calls`,
            ...(agent.lastTool ? [`last tool: ${agent.lastTool}`] : []),
            ...(agent.report ? ['', `report: ${agent.report}`] : []),
        ].join('\n');
        const link = agentLink(agent, session.repoUrl);
        lanes.push({
            id: laneId,
            label: agent.type,
            sublabel: agent.description,
            depth,
            status: agent.status,
            y: 0,
            h: 0,
            tooltip,
            ...(link !== undefined ? { link } : {}),
            hidden: isCollapsed ? countDescendants(agent.id) : 0,
        });
        visible.push({ agent, laneId, parentLane });
        if (!isCollapsed)
            for (const child of childrenOf(agent.id))
                walk(child, depth + 1, laneId);
    };
    if (!sessionCollapsed)
        for (const root of roots)
            if (!foldedRootIds.has(root.id))
                walk(root, 1, SESSION_LANE);
    const placedLanes = lanes.map((lane, i) => ({
        ...lane,
        y: opts.axisHeight + i * opts.laneHeight,
        h: opts.laneHeight,
    }));
    // Time scale: fold long idle stretches; every agent counts, hidden ones too.
    const active = mergeSpans([
        ...session.busySpans.map((b) => spanOf(b.from, b.to)),
        ...map.agents.map((a) => spanOf(a.startedAt, a.endedAt)),
    ]);
    const folds = [];
    const foldIfLong = (start, end) => {
        if (end - start > opts.foldIdleMs)
            folds.push({ start, end });
    };
    let cursor = t0;
    for (const iv of active) {
        if (iv.start > cursor)
            foldIfLong(cursor, iv.start);
        cursor = Math.max(cursor, iv.end);
    }
    if (tEnd > cursor)
        foldIfLong(cursor, tEnd);
    const foldedMs = folds.reduce((sum, f) => sum + (f.end - f.start), 0);
    const unfoldedMs = tEnd - t0 - foldedMs;
    const trackX = opts.labelWidth;
    const scale = Math.max(0, opts.trackWidth - folds.length * opts.gapWidth) / Math.max(unfoldedMs, opts.minSpanMs);
    // x(t): linear over unfolded time, one gapWidth per fold, proportional inside a fold.
    const xAt = (t) => {
        const tc = clamp(t);
        let x = trackX;
        let pos = t0;
        for (const f of folds) {
            if (tc <= f.start)
                break;
            x += (f.start - pos) * scale;
            pos = f.start;
            if (tc < f.end)
                return x + ((tc - f.start) / (f.end - f.start)) * opts.gapWidth;
            x += opts.gapWidth;
            pos = f.end;
        }
        return x + (tc - pos) * scale;
    };
    // Bars: session turns, then the visible agents' runs.
    const bars = [];
    const addBar = (bar) => {
        bars.push({ id: `cc-flow-bar-${bars.length}`, ...bar });
    };
    for (const b of session.busySpans) {
        const span = spanOf(b.from, b.to);
        const running = b.to === undefined;
        const range = running ? `from ${elapsed(span.start)}, running` : `from ${elapsed(span.start)} to ${elapsed(span.end)}`;
        addBar({
            lane: SESSION_LANE,
            x: xAt(span.start),
            w: Math.max(opts.minBar, xAt(span.end) - xAt(span.start)),
            status: 'busy',
            running,
            tooltip: `${sessionLabel}\n${range}\nfor ${formatElapsed(span.end - span.start)}`,
        });
    }
    for (const v of visible) {
        const a = v.agent;
        const span = spanOf(a.startedAt, a.endedAt);
        const running = a.status === 'running';
        const ended = a.endedAt !== undefined;
        const range = running ? `from ${elapsed(span.start)}, running` : `from ${elapsed(span.start)} to ${elapsed(span.end)}`;
        const endLabel = ended && a.report ? firstReportLine(a.report) : undefined;
        addBar({
            lane: v.laneId,
            x: xAt(span.start),
            w: Math.max(opts.minBar, xAt(span.end) - xAt(span.start)),
            status: a.status,
            running,
            tooltip: `${a.type}\n${range}\nfor ${formatElapsed(span.end - span.start)}`,
            ...(endLabel !== undefined ? { endLabel } : {}),
        });
    }
    // One bar per folded agent on the summary lane: its own status, no end label.
    for (const a of folded) {
        const span = spanOf(a.startedAt, a.endedAt);
        const range = `from ${elapsed(span.start)} to ${elapsed(span.end)}`;
        addBar({
            lane: EARLIER_LANE,
            x: xAt(span.start),
            w: Math.max(opts.minBar, xAt(span.end) - xAt(span.start)),
            status: a.status,
            running: false,
            tooltip: `${a.type}\n${range}\nfor ${formatElapsed(span.end - span.start)}`,
        });
    }
    // Marks: prompts and tool calls on the session lane; tool calls on each visible agent's lane.
    const marks = [];
    const addMark = (lane, at, kind, text) => {
        marks.push({ id: `cc-flow-mark-${marks.length}`, lane, x: xAt(at), kind, tooltip: `${elapsed(at)}: ${text}` });
    };
    for (const p of session.prompts)
        addMark(SESSION_LANE, p.at, 'prompt', p.text);
    for (const t of session.ticks)
        addMark(SESSION_LANE, t.at, 'tool', t.text);
    for (const v of visible) {
        for (const t of v.agent.ticks)
            addMark(v.laneId, t.at, 'tool', t.text);
    }
    // Links: spawn at the child's start; report at the child's end when it has ended.
    const links = [];
    for (const v of visible) {
        const a = v.agent;
        links.push({
            id: `cc-flow-link-${links.length}`,
            kind: 'spawn',
            from: v.parentLane,
            to: v.laneId,
            x: xAt(a.startedAt),
            running: a.status === 'running',
        });
        if (a.endedAt !== undefined) {
            links.push({
                id: `cc-flow-link-${links.length}`,
                kind: 'report',
                from: v.laneId,
                to: v.parentLane,
                x: xAt(a.endedAt),
                running: false,
            });
        }
    }
    // Time axis: the smallest step whose labels sit far enough apart on the unfolded scale.
    const spacing = Math.max(7, opts.trackWidth / 10);
    const stepMin = TIME_STEPS_MIN.find((m) => m * MINUTE * scale >= spacing) ?? TIME_STEPS_MIN[TIME_STEPS_MIN.length - 1] ?? 480;
    const stepMs = stepMin * MINUTE;
    const times = [];
    let prevX = -Infinity;
    // The end of the fold holding t (or t itself when t is not folded). A fold can span decades,
    // so a step inside it jumps straight past it instead of visiting every step: the same steps
    // are skipped, only the iteration count changes.
    const endOfFoldAt = (t) => folds.reduce((end, f) => (t > f.start && t < f.end ? Math.max(end, f.end) : end), t);
    let at = 0;
    while (at <= tEnd - t0) {
        const t = t0 + at;
        const foldEnd = endOfFoldAt(t);
        if (foldEnd > t) {
            // First step at or after the fold's end, counted from t0 as above.
            const gap = foldEnd - t0;
            const rem = gap % stepMs;
            at = rem === 0 ? gap : gap - rem + stepMs;
            continue;
        }
        const x = xAt(t);
        if (x - prevX >= spacing) {
            times.push({ x, label: formatElapsed(at) });
            prevX = x;
        }
        at += stepMs;
    }
    const gaps = folds.map((f) => ({
        x: xAt(f.start),
        w: opts.gapWidth,
        label: `${formatElapsed(f.end - f.start)} idle`,
    }));
    return {
        width: opts.labelWidth + opts.trackWidth,
        height: opts.axisHeight + placedLanes.length * opts.laneHeight,
        options: opts,
        trackX,
        now: tEnd,
        nowX: xAt(tEnd),
        lanes: placedLanes,
        bars,
        marks,
        links,
        gaps,
        times,
    };
}
