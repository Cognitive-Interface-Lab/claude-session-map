import { test, expect } from 'claude-code/testing';
import { emptyMap, goalFromPrompt, normalizeMap, toolSummary, reduce } from '../hooks/model';
// Narrows a possibly-undefined value (indexed or optional lookup) for the strict typecheck.
// Fails the test with a clear message instead of a bare TypeError.
function must(v, what) {
    if (v === undefined)
        throw new Error(`expected ${what} to exist`);
    return v;
}
function deepFreeze(o) {
    if (o && typeof o === 'object') {
        for (const v of Object.values(o))
            deepFreeze(v);
        Object.freeze(o);
    }
    return o;
}
const run = (m, ...a) => a.reduce((acc, x) => reduce(acc, x), m);
const start = (id, at = 1) => ({ type: 'agent.start', id, agentType: 'T', description: 'd', at });
test('emptyMap has the documented shape', async () => {
    expect(emptyMap()).toEqual({
        v: 1,
        session: { id: '', name: '', cwd: '', startedAt: 0, goal: '', goalSource: 'none', note: '', busy: false, toolCount: 0, prompts: [], busySpans: [], ticks: [] },
        tasks: [], agents: [], updatedAt: 0,
    });
});
test('emptyMap returns a fresh object each call', async () => {
    const a = emptyMap();
    a.tasks.push({ id: 'x', subject: 's', status: 'pending' });
    expect(emptyMap().tasks).toEqual([]);
});
test('goalFromPrompt takes the first non-empty line, trimmed and collapsed', async () => {
    expect(goalFromPrompt('\n  \n  fix   the\tbug  \nsecond')).toBe('fix the bug');
});
test('goalFromPrompt returns empty when no line has text', async () => {
    expect(goalFromPrompt('')).toBe('');
    expect(goalFromPrompt(' \n\t\n ')).toBe('');
});
test('goalFromPrompt keeps exactly 140 chars', async () => {
    expect(goalFromPrompt('a'.repeat(140))).toBe('a'.repeat(140));
});
test('goalFromPrompt truncates over 140 to 139 + ellipsis', async () => {
    expect(goalFromPrompt('a'.repeat(141))).toBe('a'.repeat(139) + '…');
});
test('toolSummary Bash uses the first line, collapsed', async () => {
    expect(toolSummary('Bash', { command: 'npm   run\tverify\nsecond' })).toBe('Bash: npm run verify');
});
test('toolSummary Read/Edit/Write use the file_path basename', async () => {
    for (const t of ['Read', 'Edit', 'Write'])
        expect(toolSummary(t, { file_path: '/a/b/c.ts' })).toBe(`${t}: c.ts`);
});
test('toolSummary NotebookEdit uses the notebook_path basename', async () => {
    expect(toolSummary('NotebookEdit', { notebook_path: '/a/n.ipynb' })).toBe('NotebookEdit: n.ipynb');
});
test('toolSummary Grep/Glob use the pattern', async () => {
    expect(toolSummary('Grep', { pattern: 'foo' })).toBe('Grep: foo');
    expect(toolSummary('Glob', { pattern: '**/*.ts' })).toBe('Glob: **/*.ts');
});
test('toolSummary Agent uses the description', async () => {
    expect(toolSummary('Agent', { description: 'probe' })).toBe('Agent: probe');
});
test('toolSummary WebFetch uses the hostname', async () => {
    expect(toolSummary('WebFetch', { url: 'https://example.com/x?y=1' })).toBe('WebFetch: example.com');
});
test('toolSummary WebFetch with a bad URL is just WebFetch', async () => {
    expect(toolSummary('WebFetch', { url: 'not a url' })).toBe('WebFetch');
});
test('toolSummary WebSearch uses the query', async () => {
    expect(toolSummary('WebSearch', { query: 'cats' })).toBe('WebSearch: cats');
});
test('toolSummary mcp tools show server: tool', async () => {
    expect(toolSummary('mcp__gsc__list_sites', {})).toBe('gsc: list_sites');
});
test('toolSummary missing field falls back to the tool name', async () => {
    expect(toolSummary('Bash', {})).toBe('Bash');
    expect(toolSummary('Read', {})).toBe('Read');
    expect(toolSummary('Grep', {})).toBe('Grep');
});
test('toolSummary non-string field falls back to the tool name', async () => {
    expect(toolSummary('Bash', { command: 5 })).toBe('Bash');
    expect(toolSummary('WebSearch', { query: { a: 1 } })).toBe('WebSearch');
});
test('toolSummary truncates over 80 chars to 79 + ellipsis', async () => {
    const s = toolSummary('Grep', { pattern: 'x'.repeat(200) });
    expect(s.length).toBe(80);
    expect(s).toBe(('Grep: ' + 'x'.repeat(200)).slice(0, 79) + '…');
});
test('toolSummary keeps exactly 80 chars', async () => {
    const s = toolSummary('Grep', { pattern: 'x'.repeat(74) });
    expect(s.length).toBe(80);
    expect(s.endsWith('…')).toBe(false);
});
test('reduce does not mutate a deep-frozen input and returns a new object', async () => {
    const m = deepFreeze(emptyMap());
    const out = reduce(m, { type: 'task.create', id: '1', subject: 's' });
    expect(out).not.toBe(m);
    expect(m).toEqual(emptyMap());
    expect(out.tasks).toHaveLength(1);
});
test('reduce works on every action type with a frozen input', async () => {
    const base = deepFreeze(run(emptyMap(), start('a'), { type: 'task.create', id: '1', subject: 's' }));
    const actions = [
        { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 5, repoUrl: 'https://github.com/o/r' },
        { type: 'rename', name: 'r' }, { type: 'prompt', text: 'p', at: 1 }, { type: 'goal', text: 'g' },
        { type: 'note', text: 'n' }, { type: 'busy', busy: true, at: 1 }, { type: 'tool', summary: 's', at: 1 },
        { type: 'tool', agentId: 'a', summary: 's', at: 1 }, { type: 'task.update', id: '1', status: 'completed' },
        { type: 'todos', todos: [{ content: 'c', status: 'pending' }] }, start('b'),
        { type: 'agent.end', id: 'a', status: 'completed', at: 9 },
    ];
    for (const a of actions)
        reduce(base, a);
    expect(base.tasks).toHaveLength(1);
    expect(base.agents).toHaveLength(1);
});
test('reduce leaves updatedAt alone', async () => {
    const m = { ...emptyMap(), updatedAt: 42 };
    expect(reduce(m, { type: 'note', text: 'x' }).updatedAt).toBe(42);
    expect(reduce(m, { type: 'session', id: 'i', name: 'n', cwd: '/', at: 9 }).updatedAt).toBe(42);
});
test('session sets id, name, cwd, repoUrl and startedAt when it was 0', async () => {
    const s = reduce(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 7, repoUrl: 'https://github.com/o/r' }).session;
    expect(s).toMatchObject({ id: 'i', name: 'n', cwd: '/c', startedAt: 7, repoUrl: 'https://github.com/o/r' });
});
test('session keeps an existing startedAt', async () => {
    const m = run(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 7 }, { type: 'session', id: 'j', name: 'm', cwd: '/d', at: 99 });
    expect(m.session.startedAt).toBe(7);
    expect(m.session.id).toBe('j');
});
test('session without repoUrl leaves repoUrl as it was', async () => {
    const m = run(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 1, repoUrl: 'u' }, { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 2 });
    expect(m.session.repoUrl).toBe('u');
});
test('rename sets the name', async () => {
    expect(reduce(emptyMap(), { type: 'rename', name: 'x' }).session.name).toBe('x');
});
test('prompt sets goal and goalSource prompt while goalSource is none', async () => {
    const s = reduce(emptyMap(), { type: 'prompt', text: '  do   it\nmore', at: 1 }).session;
    expect(s.goal).toBe('do it');
    expect(s.goalSource).toBe('prompt');
});
test('prompt with no goal text changes nothing', async () => {
    const s = reduce(emptyMap(), { type: 'prompt', text: ' \n ', at: 1 }).session;
    expect(s.goal).toBe('');
    expect(s.goalSource).toBe('none');
});
test('a blank-text prompt is recorded as { at, text: "" } while goal and goalSource stay unchanged', async () => {
    const before = deepFreeze(run(emptyMap(), { type: 'goal', text: 'mine' }, { type: 'prompt', text: 'first', at: 1 }));
    const out = reduce(before, { type: 'prompt', text: '  \n ', at: 5 });
    expect(sess(out).prompts).toEqual([{ at: 1, text: 'first' }, { at: 5, text: '' }]);
    expect(sess(out).goal).toBe('mine');
    expect(sess(out).goalSource).toBe('user');
    expect(sess(before).prompts).toEqual([{ at: 1, text: 'first' }]);
    const fresh = reduce(deepFreeze(emptyMap()), { type: 'prompt', text: '  \n ', at: 7 });
    expect(sess(fresh).prompts).toEqual([{ at: 7, text: '' }]);
    expect(sess(fresh).goal).toBe('');
    expect(sess(fresh).goalSource).toBe('none');
});
test('a second prompt does not overwrite a prompt-derived goal', async () => {
    const m = run(emptyMap(), { type: 'prompt', text: 'first', at: 1 }, { type: 'prompt', text: 'second', at: 1 });
    expect(m.session.goal).toBe('first');
});
test('prompt does not overwrite a user goal', async () => {
    const m = run(emptyMap(), { type: 'goal', text: 'mine' }, { type: 'prompt', text: 'other', at: 1 });
    expect(m.session.goal).toBe('mine');
    expect(m.session.goalSource).toBe('user');
});
test('goal is trimmed and marked user', async () => {
    const s = reduce(emptyMap(), { type: 'goal', text: '  hi  ' }).session;
    expect(s.goal).toBe('hi');
    expect(s.goalSource).toBe('user');
});
test('empty goal resets to none and lets a prompt set it again', async () => {
    const m = run(emptyMap(), { type: 'goal', text: 'mine' }, { type: 'goal', text: '   ' });
    expect(m.session.goal).toBe('');
    expect(m.session.goalSource).toBe('none');
    expect(reduce(m, { type: 'prompt', text: 'p', at: 1 }).session.goal).toBe('p');
});
test('note is trimmed', async () => {
    expect(reduce(emptyMap(), { type: 'note', text: '  n \n' }).session.note).toBe('n');
});
test('busy sets busy', async () => {
    const m = reduce(emptyMap(), { type: 'busy', busy: true, at: 1 });
    expect(m.session.busy).toBe(true);
    expect(reduce(m, { type: 'busy', busy: false, at: 1 }).session.busy).toBe(false);
});
test('tool with a known agentId updates that agent only', async () => {
    const m = run(emptyMap(), start('a'), { type: 'tool', agentId: 'a', summary: 'Bash: ls', at: 1 }, { type: 'tool', agentId: 'a', summary: 'Read: x', at: 1 });
    expect(must(m.agents[0], `m.agents[0]`).lastTool).toBe('Read: x');
    expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(2);
    expect(m.session.toolCount).toBe(0);
    expect(m.session.lastTool).toBeUndefined();
});
test('tool with an unknown agentId returns the same object', async () => {
    const m = run(emptyMap(), start('a'));
    expect(reduce(m, { type: 'tool', agentId: 'zzz', summary: 's', at: 1 })).toBe(m);
});
test('tool without agentId updates the session', async () => {
    const m = run(emptyMap(), start('a'), { type: 'tool', summary: 'Bash: ls', at: 1 }, { type: 'tool', summary: 'Bash: pwd', at: 1 });
    expect(m.session.lastTool).toBe('Bash: pwd');
    expect(m.session.toolCount).toBe(2);
    expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(0);
});
test('task.create appends a pending task', async () => {
    const m = reduce(emptyMap(), { type: 'task.create', id: '1', subject: 'a' });
    expect(m.tasks).toEqual([{ id: '1', subject: 'a', status: 'pending' }]);
});
test('task.create with an existing id is ignored', async () => {
    const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.update', id: '1', status: 'completed' }, { type: 'task.create', id: '1', subject: 'b' });
    expect(m.tasks).toEqual([{ id: '1', subject: 'a', status: 'completed' }]);
});
test('task cap: 100 tasks are kept, the 101st drops the oldest when none completed', async () => {
    let m = emptyMap();
    for (let i = 0; i < 100; i++)
        m = reduce(m, { type: 'task.create', id: `t${i}`, subject: 's' });
    expect(m.tasks).toHaveLength(100);
    m = reduce(m, { type: 'task.create', id: 'new', subject: 's' });
    expect(m.tasks).toHaveLength(100);
    expect(must(m.tasks[0], `m.tasks[0]`).id).toBe('t1');
    expect(must(m.tasks[99], `m.tasks[99]`).id).toBe('new');
});
test('task cap: the oldest completed task is dropped before older pending ones', async () => {
    let m = emptyMap();
    for (let i = 0; i < 100; i++)
        m = reduce(m, { type: 'task.create', id: `t${i}`, subject: 's' });
    m = run(m, { type: 'task.update', id: 't5', status: 'completed' }, { type: 'task.update', id: 't9', status: 'completed' });
    m = reduce(m, { type: 'task.create', id: 'new', subject: 's' });
    const ids = m.tasks.map((t) => t.id);
    expect(ids).toHaveLength(100);
    expect(ids).toContain('t0');
    expect(ids).not.toContain('t5');
    expect(ids).toContain('t9');
    expect(ids[99]).toBe('new');
});
test('task.update on an unknown id is unchanged', async () => {
    const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' });
    expect(reduce(m, { type: 'task.update', id: 'nope', status: 'completed' })).toEqual(m);
});
test('task.update status deleted removes the task', async () => {
    const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.create', id: '2', subject: 'b' }, { type: 'task.update', id: '1', status: 'deleted' });
    expect(m.tasks.map((t) => t.id)).toEqual(['2']);
});
test('task.update sets status and/or subject independently', async () => {
    let m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.update', id: '1', status: 'in_progress' });
    expect(m.tasks[0]).toEqual({ id: '1', subject: 'a', status: 'in_progress' });
    m = reduce(m, { type: 'task.update', id: '1', subject: 'b' });
    expect(m.tasks[0]).toEqual({ id: '1', subject: 'b', status: 'in_progress' });
});
test('todos replace tasks with todo-N ids', async () => {
    const m = run(emptyMap(), { type: 'task.create', id: 'old', subject: 'x' }, {
        type: 'todos', todos: [{ content: 'first', status: 'completed' }, { content: 'second', status: 'in_progress' }],
    });
    expect(m.tasks).toEqual([
        { id: 'todo-1', subject: 'first', status: 'completed' },
        { id: 'todo-2', subject: 'second', status: 'in_progress' },
    ]);
});
test('empty todos clear the tasks', async () => {
    const m = run(emptyMap(), { type: 'task.create', id: 'old', subject: 'x' }, { type: 'todos', todos: [] });
    expect(m.tasks).toEqual([]);
});
test('agent.start appends a running agent with exact fields', async () => {
    const m = reduce(emptyMap(), { type: 'agent.start', id: 'a', parentId: 'p', agentType: 'Explore', description: 'look', at: 5 });
    expect(m.agents).toEqual([{ id: 'a', parentId: 'p', type: 'Explore', description: 'look', status: 'running', startedAt: 5, toolCount: 0, ticks: [] }]);
});
test('agent.start without parentId has no parentId key', async () => {
    const a = must(reduce(emptyMap(), start('a')).agents[0], 'agent');
    expect('parentId' in a).toBe(false);
    expect(Object.keys(a).sort()).toEqual(['description', 'id', 'startedAt', 'status', 'ticks', 'toolCount', 'type']);
});
test('a resumed agent goes back to running and loses endedAt, keeping its history', async () => {
    const m = run(emptyMap(), start('a', 1), { type: 'tool', agentId: 'a', summary: 's', at: 1 }, { type: 'agent.end', id: 'a', status: 'completed', at: 9 }, start('a', 20));
    expect(m.agents).toHaveLength(1);
    expect(must(m.agents[0], `m.agents[0]`).status).toBe('running');
    expect('endedAt' in must(m.agents[0], 'agent')).toBe(false);
    expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(1);
});
test('agent cap: 200 agents are kept, the 201st drops the oldest ended agent first', async () => {
    let m = emptyMap();
    for (let i = 0; i < 200; i++)
        m = reduce(m, start(`a${i}`));
    expect(m.agents).toHaveLength(200);
    m = run(m, { type: 'agent.end', id: 'a7', status: 'completed', at: 2 }, { type: 'agent.end', id: 'a9', status: 'failed', at: 3 });
    m = reduce(m, start('new'));
    const ids = m.agents.map((a) => a.id);
    expect(ids).toHaveLength(200);
    expect(ids).toContain('a0');
    expect(ids).not.toContain('a7');
    expect(ids).toContain('a9');
    expect(ids[199]).toBe('new');
});
test('agent cap: with none ended the oldest agent is dropped', async () => {
    let m = emptyMap();
    for (let i = 0; i < 201; i++)
        m = reduce(m, start(`a${i}`));
    expect(m.agents).toHaveLength(200);
    expect(must(m.agents[0], `m.agents[0]`).id).toBe('a1');
});
test('agent.end on an unknown id is unchanged', async () => {
    const m = run(emptyMap(), start('a'));
    expect(reduce(m, { type: 'agent.end', id: 'zzz', status: 'completed', at: 3 })).toEqual(m);
});
test('agent.end on a running agent sets status, endedAt and transcriptPath', async () => {
    const a = run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status: 'failed', at: 9, transcriptPath: '/t.jsonl' }).agents[0];
    expect(a).toMatchObject({ status: 'failed', endedAt: 9, transcriptPath: '/t.jsonl' });
});
test('agent.end without transcriptPath leaves it absent', async () => {
    const a = must(run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status: 'stopped', at: 9 }).agents[0], 'agent');
    expect(a.status).toBe('stopped');
    expect(a.transcriptPath).toBeUndefined();
});
const END_STATUSES = ['completed', 'failed', 'stopped'];
const agentOf = (m) => must(m.agents[0], 'agent');
const endedMap = (status, extra = {}) => run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status, at: 9, ...extra });
test('agent.end on a running agent stores a given report', async () => {
    expect(agentOf(endedMap('completed', { report: 'done' })).report).toBe('done');
});
test('agent.end without a report leaves report absent', async () => {
    expect(agentOf(endedMap('completed')).report).toBeUndefined();
});
test('agent.end on an unknown id returns the same map and does not mutate a frozen input', async () => {
    const m = deepFreeze(run(emptyMap(), start('a')));
    expect(reduce(m, { type: 'agent.end', id: 'zzz', status: 'failed', at: 3, report: 'r' })).toBe(m);
});
test('agent.end on a frozen map with an ended agent does not mutate it', async () => {
    const m = deepFreeze(endedMap('completed'));
    const out = reduce(m, { type: 'agent.end', id: 'a', status: 'failed', at: 50, transcriptPath: '/t', report: 'r' });
    expect(agentOf(m)).toMatchObject({ status: 'completed', endedAt: 9 });
    expect(agentOf(m).transcriptPath).toBeUndefined();
    expect(agentOf(out).status).toBe('failed');
});
test('a failed end overrides a completed one but endedAt stays the first', async () => {
    const m = reduce(endedMap('completed'), { type: 'agent.end', id: 'a', status: 'failed', at: 50 });
    expect(agentOf(m)).toMatchObject({ status: 'failed', endedAt: 9 });
});
test('a stopped end overrides a completed one but endedAt stays the first', async () => {
    const m = reduce(endedMap('completed'), { type: 'agent.end', id: 'a', status: 'stopped', at: 50 });
    expect(agentOf(m)).toMatchObject({ status: 'stopped', endedAt: 9 });
});
test('a completed end never overrides failed', async () => {
    const m = reduce(endedMap('failed'), { type: 'agent.end', id: 'a', status: 'completed', at: 50 });
    expect(agentOf(m)).toMatchObject({ status: 'failed', endedAt: 9 });
});
test('a completed end never overrides stopped', async () => {
    const m = reduce(endedMap('stopped'), { type: 'agent.end', id: 'a', status: 'completed', at: 50 });
    expect(agentOf(m)).toMatchObject({ status: 'stopped', endedAt: 9 });
});
test('a repeated end with the same status changes nothing in status or endedAt', async () => {
    for (const st of END_STATUSES) {
        const m = reduce(endedMap(st), { type: 'agent.end', id: 'a', status: st, at: 50 });
        expect(agentOf(m)).toMatchObject({ status: st, endedAt: 9 });
    }
});
test('a missing transcriptPath is filled by a later end', async () => {
    const m = reduce(endedMap('completed'), { type: 'agent.end', id: 'a', status: 'completed', at: 50, transcriptPath: '/t1' });
    expect(agentOf(m).transcriptPath).toBe('/t1');
});
test('an existing transcriptPath is never replaced, even by an overriding status', async () => {
    const m = reduce(endedMap('completed', { transcriptPath: '/t1' }), { type: 'agent.end', id: 'a', status: 'failed', at: 50, transcriptPath: '/t2' });
    expect(agentOf(m)).toMatchObject({ status: 'failed', transcriptPath: '/t1' });
});
test('a later end sets a report on an ended agent', async () => {
    const m = reduce(endedMap('completed'), { type: 'agent.end', id: 'a', status: 'completed', at: 50, report: 'late' });
    expect(agentOf(m).report).toBe('late');
});
test('a report is set even when the later end loses on status', async () => {
    const m = reduce(endedMap('failed'), { type: 'agent.end', id: 'a', status: 'completed', at: 50, report: 'late' });
    expect(agentOf(m)).toMatchObject({ status: 'failed', report: 'late' });
});
test('report is trimmed', async () => {
    expect(agentOf(endedMap('completed', { report: '  \n hello  world \t' })).report).toBe('hello  world');
});
test('an empty or blank report is not stored', async () => {
    for (const r of ['', '   ', '\n\t ']) {
        const a = agentOf(endedMap('completed', { report: r }));
        expect(a.report).toBeUndefined();
        expect('report' in a && a.report !== undefined).toBe(false);
    }
});
test('a blank report keeps an earlier report', async () => {
    const m = reduce(endedMap('completed', { report: 'first' }), { type: 'agent.end', id: 'a', status: 'completed', at: 50, report: '   ' });
    expect(agentOf(m).report).toBe('first');
});
test('a report of exactly 600 chars is kept whole', async () => {
    expect(agentOf(endedMap('completed', { report: 'r'.repeat(600) })).report).toBe('r'.repeat(600));
});
test('a report over 600 chars is cut to 599 + ellipsis (600 long)', async () => {
    const r = must(agentOf(endedMap('completed', { report: 'r'.repeat(601) })).report, 'report');
    expect(r).toBe('r'.repeat(599) + '…');
    expect(r.length).toBe(600);
});
test('a long padded report is trimmed before the cut', async () => {
    const r = agentOf(endedMap('completed', { report: '   ' + 'r'.repeat(600) + '   ' })).report;
    expect(r).toBe('r'.repeat(600));
});
test('every status pair: first end wins unless completed is overridden by failed/stopped', async () => {
    for (const first of END_STATUSES) {
        for (const second of END_STATUSES) {
            const m = reduce(endedMap(first), { type: 'agent.end', id: 'a', status: second, at: 50 });
            const a = agentOf(m);
            expect(a.endedAt).toBe(9);
            if (first === 'completed')
                expect(a.status).toBe(second);
            else if (second === 'completed' || second === first)
                expect(a.status).toBe(first);
            // failed <-> stopped is not covered by the contract
        }
    }
});
// ---- timeline: prompts, busy spans, ticks ----
const tk = (n) => ({ type: 'tool', summary: `s${n}`, at: n });
const sess = (m) => m.session;
test('prompt pushes { at, text } with the first non-empty line, trimmed', async () => {
    const m = reduce(emptyMap(), { type: 'prompt', text: '\n  \n  hello there  \nsecond', at: 77 });
    expect(sess(m).prompts).toEqual([{ at: 77, text: 'hello there' }]);
});
test('prompt text of exactly 200 chars is kept, 201 becomes 199 + ellipsis', async () => {
    const a = sess(reduce(emptyMap(), { type: 'prompt', text: 'a'.repeat(200), at: 1 })).prompts;
    expect(must(a[0], 'prompt').text).toBe('a'.repeat(200));
    const b = sess(reduce(emptyMap(), { type: 'prompt', text: 'a'.repeat(201), at: 1 })).prompts;
    expect(must(b[0], 'prompt').text).toBe('a'.repeat(199) + '…');
});
test('a later prompt is appended after an earlier one, oldest first', async () => {
    const m = run(emptyMap(), { type: 'prompt', text: 'one', at: 1 }, { type: 'prompt', text: 'two', at: 2 });
    expect(sess(m).prompts).toEqual([{ at: 1, text: 'one' }, { at: 2, text: 'two' }]);
    expect(sess(m).goal).toBe('one');
});
test('prompts are capped at 50, the oldest dropped', async () => {
    let m = emptyMap();
    for (let i = 0; i < 51; i++)
        m = reduce(m, { type: 'prompt', text: `p${i}`, at: i });
    expect(sess(m).prompts).toHaveLength(50);
    expect(must(sess(m).prompts[0], 'first').text).toBe('p1');
    expect(must(sess(m).prompts[49], 'last').text).toBe('p50');
});
test('busy true opens a span at the given time', async () => {
    const m = reduce(emptyMap(), { type: 'busy', busy: true, at: 10 });
    expect(sess(m).busy).toBe(true);
    expect(sess(m).busySpans).toEqual([{ from: 10 }]);
});
test('busy true while the last span is open does not open another', async () => {
    const m = run(emptyMap(), { type: 'busy', busy: true, at: 10 }, { type: 'busy', busy: true, at: 20 });
    expect(sess(m).busySpans).toEqual([{ from: 10 }]);
});
test('busy false closes the open span at the given time', async () => {
    const m = run(emptyMap(), { type: 'busy', busy: true, at: 10 }, { type: 'busy', busy: false, at: 25 });
    expect(sess(m).busy).toBe(false);
    expect(sess(m).busySpans).toEqual([{ from: 10, to: 25 }]);
});
test('busy false never closes a span before it started: to = max(at, from)', async () => {
    const m = run(emptyMap(), { type: 'busy', busy: true, at: 50 }, { type: 'busy', busy: false, at: 30 });
    expect(sess(m).busySpans).toEqual([{ from: 50, to: 50 }]);
});
test('busy false with no open span leaves spans unchanged', async () => {
    expect(sess(reduce(emptyMap(), { type: 'busy', busy: false, at: 5 })).busySpans).toEqual([]);
    const m = run(emptyMap(), { type: 'busy', busy: true, at: 1 }, { type: 'busy', busy: false, at: 2 }, { type: 'busy', busy: false, at: 9 });
    expect(sess(m).busySpans).toEqual([{ from: 1, to: 2 }]);
});
test('a new turn after a closed one opens a second span', async () => {
    const m = run(emptyMap(), { type: 'busy', busy: true, at: 1 }, { type: 'busy', busy: false, at: 2 }, { type: 'busy', busy: true, at: 3 });
    expect(sess(m).busySpans).toEqual([{ from: 1, to: 2 }, { from: 3 }]);
});
test('busy spans are capped at 200, the oldest dropped', async () => {
    let m = emptyMap();
    for (let i = 0; i < 201; i++)
        m = run(m, { type: 'busy', busy: true, at: i * 10 }, { type: 'busy', busy: false, at: i * 10 + 1 });
    expect(sess(m).busySpans).toHaveLength(200);
    expect(must(sess(m).busySpans[0], 'first')).toEqual({ from: 10, to: 11 });
    expect(must(sess(m).busySpans[199], 'last')).toEqual({ from: 2000, to: 2001 });
});
test('busy does not mutate a deep-frozen input', async () => {
    const open = deepFreeze(reduce(emptyMap(), { type: 'busy', busy: true, at: 10 }));
    const closed = reduce(open, { type: 'busy', busy: false, at: 20 });
    expect(sess(open).busySpans).toEqual([{ from: 10 }]);
    expect(sess(open).busy).toBe(true);
    expect(sess(closed).busySpans).toEqual([{ from: 10, to: 20 }]);
    const frozenEmpty = deepFreeze(emptyMap());
    expect(sess(reduce(frozenEmpty, { type: 'busy', busy: true, at: 1 })).busySpans).toEqual([{ from: 1 }]);
    expect(sess(frozenEmpty).busySpans).toEqual([]);
});
test('random busy sequences keep spans ordered, at most one open, and the open one last', async () => {
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let round = 0; round < 10; round++) {
        let m = emptyMap();
        let at = 0;
        for (let i = 0; i < 60; i++) {
            at += Math.floor(rnd() * 5);
            m = reduce(m, { type: 'busy', busy: rnd() < 0.5, at });
            const spans = sess(m).busySpans;
            const open = spans.filter((x) => x.to === undefined);
            expect(open.length).toBeLessThanOrEqual(1);
            if (open.length === 1)
                expect(spans[spans.length - 1]).toBe(open[0]);
            expect(sess(m).busy).toBe(open.length === 1);
            spans.forEach((x, j) => {
                if (x.to !== undefined)
                    expect(x.to).toBeGreaterThanOrEqual(x.from);
                const next = spans[j + 1];
                if (next !== undefined)
                    expect(next.from).toBeGreaterThanOrEqual(x.to ?? Infinity);
            });
        }
    }
});
test('tool without agentId pushes { at, text } to the session ticks', async () => {
    const m = reduce(emptyMap(), { type: 'tool', summary: 'Bash: ls', at: 33 });
    expect(sess(m).ticks).toEqual([{ at: 33, text: 'Bash: ls' }]);
});
test('session ticks are capped at 40, the oldest dropped', async () => {
    let m = emptyMap();
    for (let i = 0; i < 41; i++)
        m = reduce(m, tk(i));
    expect(sess(m).ticks).toHaveLength(40);
    expect(must(sess(m).ticks[0], 'first')).toEqual({ at: 1, text: 's1' });
    expect(must(sess(m).ticks[39], 'last')).toEqual({ at: 40, text: 's40' });
});
test('tick text is cut at 200 chars like prompts', async () => {
    const m = run(emptyMap(), { type: 'tool', summary: 'x'.repeat(200), at: 1 }, { type: 'tool', summary: 'x'.repeat(201), at: 2 });
    expect(must(sess(m).ticks[0], 'a').text).toBe('x'.repeat(200));
    expect(must(sess(m).ticks[1], 'b').text).toBe('x'.repeat(199) + '…');
});
test('tool with a known agentId pushes to that agent ticks only', async () => {
    const m = run(emptyMap(), start('a'), { type: 'tool', agentId: 'a', summary: 'Read: x', at: 8 });
    expect(agentOf(m).ticks).toEqual([{ at: 8, text: 'Read: x' }]);
    expect(sess(m).ticks).toEqual([]);
});
test('agent ticks are capped at 20, the oldest dropped', async () => {
    let m = run(emptyMap(), start('a'));
    for (let i = 0; i < 21; i++)
        m = reduce(m, { type: 'tool', agentId: 'a', summary: `s${i}`, at: i });
    expect(agentOf(m).ticks).toHaveLength(20);
    expect(must(agentOf(m).ticks[0], 'first')).toEqual({ at: 1, text: 's1' });
    expect(must(agentOf(m).ticks[19], 'last')).toEqual({ at: 20, text: 's20' });
});
test('tool with an unknown agentId leaves the map unchanged (frozen)', async () => {
    const m = deepFreeze(run(emptyMap(), start('a'), tk(1)));
    const out = reduce(m, { type: 'tool', agentId: 'zzz', summary: 's', at: 5 });
    expect(out).toEqual(m);
    expect(sess(out).ticks).toHaveLength(1);
});
test('tool does not mutate a deep-frozen input', async () => {
    const m = deepFreeze(run(emptyMap(), start('a')));
    const a = reduce(m, tk(1));
    const b = reduce(m, { type: 'tool', agentId: 'a', summary: 's', at: 2 });
    expect(sess(m).ticks).toEqual([]);
    expect(agentOf(m).ticks).toEqual([]);
    expect(sess(a).ticks).toHaveLength(1);
    expect(agentOf(b).ticks).toHaveLength(1);
});
test('prompt does not mutate a deep-frozen input', async () => {
    const m = deepFreeze(emptyMap());
    expect(sess(reduce(m, { type: 'prompt', text: 'x', at: 1 })).prompts).toHaveLength(1);
    expect(sess(m).prompts).toEqual([]);
});
test('the session action keeps prompts, busySpans and ticks', async () => {
    const before = run(emptyMap(), { type: 'prompt', text: 'p', at: 1 }, { type: 'busy', busy: true, at: 2 }, tk(3));
    const after = reduce(before, { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 9 });
    expect(sess(after).prompts).toEqual([{ at: 1, text: 'p' }]);
    expect(sess(after).busySpans).toEqual([{ from: 2 }]);
    expect(sess(after).ticks).toEqual([{ at: 3, text: 's3' }]);
});
function stored(opts = {}) {
    const base = emptyMap();
    const session = { ...base.session };
    for (const g of opts.drop ?? [])
        delete session[g];
    for (const [g, v] of Object.entries(opts.bad ?? {}))
        session[g] = v;
    const agent = { ...run(base, start('a1')).agents[0] };
    if ('agentTicks' in opts) {
        if (opts.agentTicks === undefined)
            delete agent.ticks;
        else
            agent.ticks = opts.agentTicks;
    }
    const agents = 'agents' in opts ? opts.agents : [agent];
    return { ...base, session, agents };
}
const ALL_GAPS = ['prompts', 'busySpans', 'ticks'];
for (const field of ALL_GAPS) {
    test(`normalizeMap fills a missing session.${field} with []`, async () => {
        const out = normalizeMap(stored({ drop: [field] }));
        expect(out.session[field]).toEqual([]);
        expect(Array.isArray(out.session[field])).toBe(true);
    });
}
test('normalizeMap fills every missing session array at once and the missing agents list', async () => {
    const out = normalizeMap(stored({ drop: ALL_GAPS, agents: undefined }));
    expect(out.session.prompts).toEqual([]);
    expect(out.session.busySpans).toEqual([]);
    expect(out.session.ticks).toEqual([]);
    expect(out.agents).toEqual([]);
});
test('normalizeMap fills a missing ticks on every agent and keeps the rest of the agent', async () => {
    const withTicks = { ...run(emptyMap(), start('a2')).agents[0], ticks: [{ at: 5, text: 'x' }] };
    const old = stored({ agentTicks: undefined });
    const first = must(old.agents[0], 'the stored agent');
    const out = normalizeMap({ ...old, agents: [first, withTicks] });
    expect(must(out.agents[0], 'agent 0').ticks).toEqual([]);
    expect(must(out.agents[0], 'agent 0').id).toBe('a1');
    expect(must(out.agents[1], 'agent 1').ticks).toEqual([{ at: 5, text: 'x' }]);
});
test('normalizeMap replaces a non-array value with []', async () => {
    const out = normalizeMap(stored({ bad: { prompts: 'oops', busySpans: 7, ticks: { a: 1 } }, agentTicks: 'nope', agents: undefined }));
    expect(out.session.prompts).toEqual([]);
    expect(out.session.busySpans).toEqual([]);
    expect(out.session.ticks).toEqual([]);
    const again = normalizeMap(stored({ agentTicks: 'nope' }));
    expect(must(again.agents[0], 'agent').ticks).toEqual([]);
});
test('normalizeMap returns the very same object when nothing was missing', async () => {
    const m = run(emptyMap(), start('a1'));
    expect(normalizeMap(m)).toBe(m);
    const e = emptyMap();
    expect(normalizeMap(e)).toBe(e);
});
test('normalizeMap leaves every other field untouched', async () => {
    const base = run(emptyMap(), start('a1'), { type: 'agent.start', id: 'a2', agentType: 'U', description: 'e', at: 2 });
    const m = { ...base, updatedAt: 99, tasks: [{ id: 't', subject: 's', status: 'pending' }], session: { ...base.session, id: 'S', name: 'N', cwd: '/c', goal: 'g', busy: true, toolCount: 4 } };
    const old = stored({ drop: ALL_GAPS });
    const out = normalizeMap({ ...old, ...m, session: { ...m.session, prompts: undefined, busySpans: undefined, ticks: undefined } });
    expect(out.updatedAt).toBe(99);
    expect(out.tasks).toEqual(m.tasks);
    expect(out.session).toMatchObject({ id: 'S', name: 'N', cwd: '/c', goal: 'g', busy: true, toolCount: 4 });
    expect(out.agents.map(a => a.id)).toEqual(['a1', 'a2']);
});
test('normalizeMap does not mutate a deep-frozen input', async () => {
    const frozen = deepFreeze(stored({ drop: ALL_GAPS, agentTicks: undefined }));
    const snapshot = JSON.stringify(frozen);
    const out = normalizeMap(frozen);
    expect(JSON.stringify(frozen)).toBe(snapshot);
    expect(out).not.toBe(frozen);
    expect(out.session.prompts).toEqual([]);
    expect(must(out.agents[0], 'agent').ticks).toEqual([]);
});
test('reduce on a normalized stored map records a prompt, a tool tick and a closed busy span', async () => {
    const old = normalizeMap(stored({ drop: ALL_GAPS, agentTicks: undefined }));
    const out = run(old, { type: 'prompt', text: 'hello', at: 5 }, { type: 'busy', busy: true, at: 10 }, { type: 'tool', summary: 'Bash: ls', at: 11 }, { type: 'busy', busy: false, at: 12 });
    expect(out.session.prompts).toEqual([{ at: 5, text: 'hello' }]);
    expect(out.session.busySpans).toEqual([{ from: 10, to: 12 }]);
    expect(out.session.ticks).toEqual([{ at: 11, text: 'Bash: ls' }]);
});
