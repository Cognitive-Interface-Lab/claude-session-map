// Pure functions over the map: no clock, no `$`, no I/O. Every change returns a new object.
const TASK_CAP = 100;
const AGENT_CAP = 200;
const GOAL_MAX = 140;
const SUMMARY_MAX = 80;
const REPORT_MAX = 600;
const MAX_PROMPTS = 50;
const MAX_BUSY_SPANS = 200;
const MAX_SESSION_TICKS = 40;
const MAX_AGENT_TICKS = 20;
const MAX_TICK_TEXT = 200;
export function emptyMap() {
    return {
        v: 1,
        session: {
            id: '',
            name: '',
            cwd: '',
            startedAt: 0,
            goal: '',
            goalSource: 'none',
            note: '',
            busy: false,
            toolCount: 0,
            prompts: [],
            busySpans: [],
            ticks: [],
        },
        tasks: [],
        agents: [],
        updatedAt: 0,
    };
}
// Values stored by earlier builds may lack fields this build reads (session.prompts, session.busySpans,
// session.ticks, each agent's ticks, agents). Every stored map is read through here so the reducer and the
// layout can rely on the arrays. Returns the same object when nothing was missing; never mutates its input.
export function normalizeMap(map) {
    const session = map.session;
    const prompts = Array.isArray(session.prompts) ? session.prompts : [];
    const busySpans = Array.isArray(session.busySpans) ? session.busySpans : [];
    const ticks = Array.isArray(session.ticks) ? session.ticks : [];
    const sessionChanged = prompts !== session.prompts || busySpans !== session.busySpans || ticks !== session.ticks;
    const agentsIn = Array.isArray(map.agents) ? map.agents : [];
    let agentsChanged = !Array.isArray(map.agents);
    const agents = agentsIn.map((a) => {
        if (Array.isArray(a.ticks))
            return a;
        agentsChanged = true;
        return { ...a, ticks: [] };
    });
    if (!sessionChanged && !agentsChanged)
        return map;
    return {
        ...map,
        session: sessionChanged ? { ...session, prompts, busySpans, ticks } : session,
        agents: agentsChanged ? agents : map.agents,
    };
}
function collapse(text) {
    return text.replace(/\s+/g, ' ').trim();
}
function clip(text, max) {
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
}
// The newest `max` items, oldest first; the oldest are dropped.
function keepLast(items, max) {
    return items.length > max ? items.slice(items.length - max) : items;
}
// The prompt's first non-empty line, trimmed; '' when it has none.
function firstLine(text) {
    return text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
}
export function goalFromPrompt(text) {
    const line = text.split('\n').map(collapse).find((l) => l !== '');
    if (line === undefined)
        return '';
    return clip(line, GOAL_MAX);
}
// The trimmed report an agent ended with, cut to REPORT_MAX; undefined when there is none.
function storedReport(report) {
    if (report === undefined)
        return undefined;
    const text = report.trim();
    return text === '' ? undefined : clip(text, REPORT_MAX);
}
function field(input, key) {
    const value = input[key];
    if (typeof value !== 'string')
        return undefined;
    const cleaned = collapse(value);
    return cleaned === '' ? undefined : cleaned;
}
function basename(path) {
    const name = path.split('/').pop();
    return name === undefined || name === '' ? undefined : name;
}
function hostname(url) {
    try {
        return new URL(url).hostname || undefined;
    }
    catch {
        return undefined;
    }
}
export function toolSummary(tool, input) {
    const summary = summarize(tool, input);
    return clip(summary ?? tool, SUMMARY_MAX);
}
function summarize(tool, input) {
    switch (tool) {
        case 'Bash': {
            const raw = input['command'];
            if (typeof raw !== 'string')
                return undefined;
            const line = raw.split('\n').map(collapse).find((l) => l !== '');
            return line === undefined ? undefined : `Bash: ${line}`;
        }
        case 'Read':
        case 'Edit':
        case 'Write':
        case 'NotebookEdit': {
            const path = field(input, 'file_path') ?? field(input, 'notebook_path');
            const name = path === undefined ? undefined : basename(path);
            return name === undefined ? undefined : `${tool}: ${name}`;
        }
        case 'Grep':
        case 'Glob': {
            const pattern = field(input, 'pattern');
            return pattern === undefined ? undefined : `${tool}: ${pattern}`;
        }
        case 'Agent': {
            const description = field(input, 'description');
            return description === undefined ? undefined : `Agent: ${description}`;
        }
        case 'WebFetch': {
            const url = field(input, 'url');
            const host = url === undefined ? undefined : hostname(url);
            return host === undefined ? undefined : `WebFetch: ${host}`;
        }
        case 'WebSearch': {
            const query = field(input, 'query');
            return query === undefined ? undefined : `WebSearch: ${query}`;
        }
        default: {
            if (!tool.startsWith('mcp__'))
                return undefined;
            const rest = tool.slice('mcp__'.length);
            const cut = rest.indexOf('__');
            if (cut <= 0 || cut + 2 >= rest.length)
                return undefined;
            return `${rest.slice(0, cut)}: ${rest.slice(cut + 2)}`;
        }
    }
}
// Drop the oldest completed task first, then the oldest of any kind, until the cap holds.
function capTasks(tasks) {
    let out = tasks;
    while (out.length > TASK_CAP) {
        let i = out.findIndex((t) => t.status === 'completed');
        if (i === -1)
            i = 0;
        out = out.filter((_, j) => j !== i);
    }
    return out;
}
// Drop the oldest ended agent first, then the oldest of any kind, until the cap holds.
function capAgents(agents) {
    let out = agents;
    while (out.length > AGENT_CAP) {
        let i = out.findIndex((a) => a.status !== 'running');
        if (i === -1)
            i = 0;
        out = out.filter((_, j) => j !== i);
    }
    return out;
}
export function reduce(map, action) {
    switch (action.type) {
        case 'session': {
            const session = {
                ...map.session,
                id: action.id,
                name: action.name,
                cwd: action.cwd,
                startedAt: map.session.startedAt === 0 ? action.at : map.session.startedAt,
            };
            if (action.repoUrl !== undefined)
                session.repoUrl = action.repoUrl;
            return { ...map, session };
        }
        case 'rename':
            return { ...map, session: { ...map.session, name: action.name } };
        case 'prompt': {
            const prompt = { at: action.at, text: clip(firstLine(action.text), MAX_TICK_TEXT) };
            const prompts = keepLast([...map.session.prompts, prompt], MAX_PROMPTS);
            const goal = map.session.goalSource === 'none' ? goalFromPrompt(action.text) : '';
            if (goal === '')
                return { ...map, session: { ...map.session, prompts } };
            return { ...map, session: { ...map.session, prompts, goal, goalSource: 'prompt' } };
        }
        case 'goal': {
            const text = action.text.trim();
            const session = text === ''
                ? { ...map.session, goal: '', goalSource: 'none' }
                : { ...map.session, goal: text, goalSource: 'user' };
            return { ...map, session };
        }
        case 'note':
            return { ...map, session: { ...map.session, note: action.text.trim() } };
        case 'busy': {
            const spans = map.session.busySpans;
            const last = spans[spans.length - 1];
            const openSpan = last !== undefined && last.to === undefined ? last : undefined;
            let next = spans;
            if (action.busy && openSpan === undefined)
                next = [...spans, { from: action.at }];
            if (!action.busy && openSpan !== undefined) {
                next = [...spans.slice(0, -1), { from: openSpan.from, to: Math.max(action.at, openSpan.from) }];
            }
            return {
                ...map,
                session: { ...map.session, busy: action.busy, busySpans: keepLast(next, MAX_BUSY_SPANS) },
            };
        }
        case 'tool': {
            const tick = { at: action.at, text: clip(action.summary, MAX_TICK_TEXT) };
            if (action.agentId !== undefined) {
                const agentId = action.agentId;
                if (!map.agents.some((a) => a.id === agentId))
                    return map;
                const agents = map.agents.map((a) => a.id === agentId
                    ? {
                        ...a,
                        lastTool: action.summary,
                        toolCount: a.toolCount + 1,
                        ticks: keepLast([...a.ticks, tick], MAX_AGENT_TICKS),
                    }
                    : a);
                return { ...map, agents };
            }
            return {
                ...map,
                session: {
                    ...map.session,
                    lastTool: action.summary,
                    toolCount: map.session.toolCount + 1,
                    ticks: keepLast([...map.session.ticks, tick], MAX_SESSION_TICKS),
                },
            };
        }
        case 'task.create': {
            if (map.tasks.some((t) => t.id === action.id))
                return map;
            const task = { id: action.id, subject: action.subject, status: 'pending' };
            return { ...map, tasks: capTasks([...map.tasks, task]) };
        }
        case 'task.update': {
            if (!map.tasks.some((t) => t.id === action.id))
                return map;
            if (action.status === 'deleted') {
                return { ...map, tasks: map.tasks.filter((t) => t.id !== action.id) };
            }
            const status = action.status;
            const subject = action.subject;
            const tasks = map.tasks.map((t) => {
                if (t.id !== action.id)
                    return t;
                const next = { ...t };
                if (status !== undefined)
                    next.status = status;
                if (subject !== undefined)
                    next.subject = subject;
                return next;
            });
            return { ...map, tasks };
        }
        case 'todos': {
            const tasks = action.todos.map((t, i) => ({
                id: 'todo-' + (i + 1),
                subject: t.content,
                status: t.status,
            }));
            return { ...map, tasks };
        }
        case 'agent.start': {
            const known = map.agents.some((a) => a.id === action.id);
            if (known) {
                const agents = map.agents.map((a) => {
                    if (a.id !== action.id)
                        return a;
                    const next = { ...a, status: 'running' };
                    delete next.endedAt;
                    return next;
                });
                return { ...map, agents };
            }
            const agent = {
                id: action.id,
                type: action.agentType,
                description: action.description,
                status: 'running',
                startedAt: action.at,
                toolCount: 0,
                ticks: [],
            };
            if (action.parentId !== undefined)
                agent.parentId = action.parentId;
            return { ...map, agents: capAgents([...map.agents, agent]) };
        }
        case 'agent.end': {
            const current = map.agents.find((a) => a.id === action.id);
            if (current === undefined)
                return map;
            const report = storedReport(action.report);
            if (current.status === 'running') {
                const ended = { ...current, status: action.status, endedAt: action.at };
                if (action.transcriptPath !== undefined)
                    ended.transcriptPath = action.transcriptPath;
                if (report !== undefined)
                    ended.report = report;
                return { ...map, agents: map.agents.map((a) => (a.id === action.id ? ended : a)) };
            }
            // The engine's SubagentStop hook reports 'completed' and may arrive before the real outcome,
            // so an explicit failure or stop overrides it. endedAt is kept. A 'completed' never overrides.
            const overrides = current.status === 'completed' && (action.status === 'failed' || action.status === 'stopped');
            const fillPath = current.transcriptPath === undefined && action.transcriptPath !== undefined;
            if (!overrides && !fillPath && report === undefined)
                return map;
            const next = { ...current };
            if (overrides)
                next.status = action.status;
            if (fillPath)
                next.transcriptPath = action.transcriptPath;
            if (report !== undefined)
                next.report = report;
            return { ...map, agents: map.agents.map((a) => (a.id === action.id ? next : a)) };
        }
    }
}
