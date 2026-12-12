import { expect, mock, test } from 'claude-code/testing';
// Contract tests for the session-map mod: engine events in, pane and map file out.
// Hooks registered with `on` sit BENEATH the plugin and stand for the engine.
const HOME = '/home/t';
const SID = 'abcd1234-0000-4000-8000-000000000000';
const RECORD = { sessionId: SID, name: 'Map work', status: 'busy', entrypoint: 'cli', cwd: '/home/t/proj' };
const PANE = {
    plugin: 'session-map',
    component: 'Pane',
    requestId: 'session-map',
    props: {
        title: 'Session map',
        isFocused: false,
        bodyColumns: 80,
        placement: 'dock',
        scroll: { offset: 0, bodyRows: 40 },
        view: {},
    },
};
const SURFACES = ['terminal', 'desktop'];
// The full inputs the kit's types require, stated once.
const COMPOSER = { kind: 'composer' };
const PRESENTATION = { isFullscreen: false, columns: 80 };
const BUILTIN = { plugin: 'claude-code', tier: 'builtin' };
const DONE = (turnId, agentId) => ({
    reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId, ...(agentId === undefined ? {} : { agentId }),
});
const submit = (text, extra = {}) => ({
    text, wait: false, origin: COMPOSER, ...extra,
});
const runMap = (args) => ({ command: 'map', args, origin: COMPOSER, presentation: PRESENTATION });
const spawnInput = (description, subagentType, toolUseId, extra = {}) => ({
    tool_use_id: toolUseId,
    prompt: 'p',
    description,
    subagentType,
    provider: BUILTIN,
    parentModel: 'x',
    background: false,
    fork: false,
    ...extra,
});
// Wires the engine beneath the plugin: clock, env, store, an in-memory fs, session id, agent list.
function rig(on, $) {
    const clock = mock.clock(on, { now: 1_700_000_000_000 });
    mock.env(on, { HOME });
    mock.store(on);
    const session = mock.session(on);
    const files = new Map();
    const versions = new Map();
    files.set(`${HOME}/.claude/sessions/1.json`, JSON.stringify(RECORD));
    versions.set(`${HOME}/.claude/sessions/1.json`, 1);
    on('fs.list', (_, e) => {
        const dir = e.path.replace(/\/+$/, '');
        const seen = new Map();
        for (const p of files.keys()) {
            if (!p.startsWith(`${dir}/`))
                continue;
            const rest = p.slice(dir.length + 1);
            const slash = rest.indexOf('/');
            if (slash === -1)
                seen.set(rest, 'file');
            else if (!seen.has(rest.slice(0, slash)))
                seen.set(rest.slice(0, slash), 'dir');
        }
        return { value: [...seen].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: 0, isLink: false })) };
    });
    on('fs.read', (_, e) => {
        const t = files.get(e.path);
        if (t === undefined)
            throw new Error(`ENOENT: ${e.path}`);
        return { value: t };
    });
    on('fs.write', (_, e) => {
        files.set(e.path, e.text);
        versions.set(e.path, (versions.get(e.path) ?? 0) + 1);
        return { value: undefined };
    });
    on('fs.stat', (_, e) => {
        if (!files.has(e.path))
            throw new Error(`ENOENT: ${e.path}`);
        return { value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false, version: versions.get(e.path) } };
    });
    on('fs.remove', (_, e) => {
        files.delete(e.path);
        return { value: undefined };
    });
    on('fs.exists', (_, e) => ({ value: files.has(e.path) }));
    on('session.id', () => ({ value: SID }));
    // The engine's masking: identity, except that the word SECRET is hidden.
    on('session.redact', (_, e) => ({ value: e.text.replaceAll('SECRET', '[redacted]') }));
    on('session.repo', () => ({ value: null }));
    const listed = { agents: [] };
    on('agent.list', () => ({ value: listed.agents }));
    on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }));
    on('ui.status', () => ({ value: undefined }));
    on('ui.toast', () => ({ value: undefined }));
    const registered = [];
    const opened = [];
    const failOpen = { on: false };
    on('command.register', (_, e) => {
        registered.push(e);
        return { value: { command: e.name } };
    });
    on('ui.open', (_, e) => {
        opened.push(e);
        if (failOpen.on)
            throw new Error('no-surface');
        return { value: { isPlaced: true } };
    });
    on('session.start', (_, e) => ({ cwd: e.cwd }));
    on('session.attach', (_, e) => ({ clientId: e.clientId }));
    on('prompt.submit', (_, e) => ({ text: e.text }));
    // The engine's answers for tool.call and agent.spawn, set by each test through `say`.
    const say = {
        tool: () => ({ result: {} }),
        spawn: () => ({ model: 'x', agentId: 'a1' }),
    };
    on('tool.call', () => say.tool());
    on('agent.spawn', () => say.spawn());
    on('turn.start', (_, e) => ({ turnId: e.turnId, text: e.text }));
    on('turn.complete', (_, e) => ({ text: e.answer }));
    // The engine's own answer to a report is its text, unchanged.
    on('agent.report', (_, e) => ({ text: e.text }));
    return { $, appended: () => session.appended(), files, opened, failOpen, registered, say, clock, listed };
}
async function started($, on) {
    const r = rig(on, $);
    await $.session.start({ cwd: '/home/t/proj', surface: 'desktop', isInteractive: true });
    return r;
}
// The kit's tool table declares no Grep tool, but the mod names Grep and Glob in its labels:
// the one place the test states a tool name the declared table lacks.
const grepCall = (pattern, agentId) => ({ tool: 'Grep', pattern, agentId });
async function mount($, surface) {
    return $.ui.mount({ ...PANE, surface });
}
// The key of a drawn element the test presses: it must exist and be keyed.
function keyOf(el, what) {
    if (el === undefined)
        throw new Error(`expected ${what} to be drawn`);
    const key = el.key;
    if (key === undefined)
        throw new Error(`expected ${what} to carry a key`);
    return key;
}
// The pane opens on the timeline; the tree cases switch to the tree first. Idempotent: the view persists.
async function mountTree($, surface) {
    const ui = await mount($, surface);
    const toggle = await ui.find({ type: 'Button', text: /Show tree/ });
    if (toggle !== undefined)
        await ui.press({ key: keyOf(toggle, 'the Show tree button') });
    return ui;
}
// Every Text's words on a terminal drawing; on desktop, the Svg alt (the outline) plus Text rows.
async function words(ui) {
    const texts = await ui.findAll({ type: 'Text' });
    const svg = await ui.find({ type: 'Svg' });
    const alt = svg ? String(svg.props.alt ?? '') : '';
    return [...texts.map(t => t.text), alt].join('\n');
}
// ---------------------------------------------------------------- session.start
test('session.start registers /map and opens the pane named after the session record', async ($, on) => {
    const r = await started($, on);
    expect(r.registered.filter(c => c.name === 'map')).toHaveLength(1);
    expect(r.registered).toHaveLength(1);
    expect(r.opened).toContainEqual(expect.objectContaining({ id: 'session-map', title: 'Session map' }));
    for (const surface of SURFACES) {
        const ui = await mount($, surface);
        expect(await words(ui)).toContain('Map work');
        await ui.unmount();
    }
});
test('session.start with surface terminal opens the pane once', async ($, on) => {
    const r = rig(on, $);
    await $.session.start({ cwd: '/home/t/proj', surface: 'terminal', isInteractive: true });
    expect(r.opened).toHaveLength(1);
    expect(r.opened[0]).toMatchObject({ id: 'session-map', title: 'Session map' });
});
test('session.start with surface null does not open the pane but still registers /map', async ($, on) => {
    const r = rig(on, $);
    const res = await $.session.start({ cwd: '/home/t/proj', surface: null, isInteractive: false });
    expect(r.opened).toHaveLength(0);
    expect(res).toMatchObject({ cwd: '/home/t/proj' });
    expect(r.registered.filter(c => c.name === 'map')).toHaveLength(1);
});
test('session.attach opens the pane once per attach and passes the result through', async ($, on) => {
    const r = rig(on, $);
    await $.session.start({ cwd: '/home/t/proj', surface: null, isInteractive: false });
    expect(r.opened).toHaveLength(0);
    const first = await $.session.attach({ surface: 'desktop', clientId: 'c1' });
    expect(first).toEqual({ clientId: 'c1' });
    expect(r.opened).toHaveLength(1);
    expect(r.opened[0]).toMatchObject({ id: 'session-map', title: 'Session map' });
    const second = await $.session.attach({ surface: 'terminal', clientId: 'c2', viewport: { columns: 80, rows: 24 } });
    expect(second).toEqual({ clientId: 'c2' });
    expect(r.opened).toHaveLength(2);
});
test('a ui.open that rejects does not break session.start', async ($, on) => {
    const r = rig(on, $);
    r.failOpen.on = true;
    const res = await $.session.start({ cwd: '/home/t/proj', surface: 'terminal', isInteractive: true });
    expect(res).toMatchObject({ cwd: '/home/t/proj' });
    expect(r.opened).toHaveLength(1);
    expect(r.registered.filter(c => c.name === 'map')).toHaveLength(1);
});
test('a ui.open that rejects does not break session.attach', async ($, on) => {
    const r = rig(on, $);
    r.failOpen.on = true;
    const res = await $.session.attach({ surface: 'desktop', clientId: 'c9' });
    expect(res).toEqual({ clientId: 'c9' });
    expect(r.opened).toHaveLength(1);
});
// ---------------------------------------------------------------- goal / busy
test('the first prompt line becomes the goal and a later prompt does not replace it', async ($, on) => {
    await started($, on);
    await $.prompt.submit(submit('Fix the login bug\nmore detail here'));
    await $.prompt.submit(submit('Something else entirely'));
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        const all = await words(ui);
        expect(all).toContain('Fix the login bug');
        expect(all).not.toContain('more detail here');
        expect(all).not.toContain('Something else entirely');
        await ui.unmount();
    }
});
test('a meta prompt and a command prompt do not set the goal', async ($, on) => {
    await started($, on);
    await $.prompt.submit(submit('meta text', { isMeta: true }));
    await $.prompt.submit(submit('/map', { command: { name: 'map', args: '' } }));
    const ui = await mount($, 'terminal');
    const all = await words(ui);
    expect(all).not.toContain('meta text');
    expect(all).not.toMatch(/Goal: \/map/);
    await ui.unmount();
});
test('turn.start / turn.complete without an agentId switch working and idle; with one they do not', async ($, on) => {
    await started($, on);
    for (const surface of SURFACES) {
        await $.turn.start({ text: 'x', turnId: 't1' });
        let ui = await mount($, surface);
        expect((await ui.find({ type: 'Text', text: /working/ }))?.text).toMatch(/Map work.*working/);
        await ui.unmount();
        await $.turn.complete(DONE('t1'));
        ui = await mount($, surface);
        expect((await ui.find({ type: 'Text', text: /idle/ }))?.text).toMatch(/Map work.*idle/);
        await ui.unmount();
    }
    await $.turn.start({ text: 'x', turnId: 't2', agentId: 'zz' });
    const ui = await mount($, 'desktop');
    expect(await ui.find({ type: 'Text', text: /working/ })).toBeUndefined();
    await ui.unmount();
    await $.turn.start({ text: 'x', turnId: 't3' });
    await $.turn.complete(DONE('t2', 'zz'));
    const still = await mount($, 'desktop');
    expect((await still.find({ type: 'Text', text: /working/ }))?.text).toMatch(/working/);
    await still.unmount();
});
// ---------------------------------------------------------------- tools
test('a tool call with no agentId shows as the session "now"', async ($, on) => {
    await started($, on);
    await $.tool.call({ tool: 'Bash', command: 'npm test' });
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        expect(await words(ui)).toContain('Bash: npm test');
        await ui.unmount();
    }
});
test('a tool call with the agentId of a running agent is that agent\'s last tool, not the session\'s', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await $.tool.call(grepCall('needle', 'a1'));
    const ui = await mountTree($, 'terminal');
    const all = await words(ui);
    expect(all).toContain('Grep');
    expect(all).not.toMatch(/now:?.*Grep/i);
    await ui.unmount();
});
// ---------------------------------------------------------------- plan tasks
test('TaskCreate adds a pending task, TaskUpdate completes it', async ($, on) => {
    const r = await started($, on);
    r.say.tool = () => ({ result: { task: { id: '1', subject: 'Write tests' } } });
    await $.tool.call({ tool: 'TaskCreate', subject: 'Write tests', description: 'd' });
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        const all = await words(ui);
        expect(all).toContain('Write tests');
        expect(all).toMatch(/Plan\s+0\/1 done/);
        await ui.unmount();
    }
    r.say.tool = () => ({ result: {} });
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' });
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        expect(await words(ui)).toMatch(/Plan\s+1\/1 done/);
        await ui.unmount();
    }
});
test('a refused TaskCreate adds no task', async ($, on) => {
    const r = await started($, on);
    r.say.tool = () => ({ deny: 'no' });
    await $.tool.call({ tool: 'TaskCreate', subject: 'Ghost task', description: 'd' });
    const ui = await mount($, 'terminal');
    expect(await words(ui)).not.toContain('Ghost task');
    await ui.unmount();
});
test('TodoWrite replaces the tasks with the todos', async ($, on) => {
    await started($, on);
    await $.tool.call({
        tool: 'TodoWrite',
        todos: [
            { content: 'alpha', status: 'completed', activeForm: 'a' },
            { content: 'beta', status: 'pending', activeForm: 'b' },
        ],
    });
    await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'gamma', status: 'pending', activeForm: 'g' }] });
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        const all = await words(ui);
        expect(all).toContain('gamma');
        expect(all).not.toContain('alpha');
        expect(all).not.toContain('beta');
        await ui.unmount();
    }
});
// ---------------------------------------------------------------- agents
test('a spawn shows a running agent; a nested spawn sits under it; a report completes them', async ($, on) => {
    const r = await started($, on);
    r.say.spawn = () => ({ model: 'x', agentId: 'a1' });
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    r.say.spawn = () => ({ model: 'x', agentId: 'a2' });
    await $.agent.spawn(spawnInput('read tests', 'Plan', 'u2', { parentAgentId: 'a1' }));
    const term = await mountTree($, 'terminal');
    const row1 = await term.find({ type: 'Text', text: /Explore/ });
    expect(row1?.text).toMatch(/▶ Explore — find callers/);
    const row2 = await term.find({ type: 'Text', text: /read tests/ });
    expect(row2?.text).toMatch(/Plan — read tests/);
    // Nested: the child row is indented deeper than its parent.
    const indent = (s) => s.length - s.trimStart().length;
    expect(indent(row2?.text ?? '')).toBeGreaterThan(indent(row1?.text ?? ''));
    await term.unmount();
    const desk = await mountTree($, 'desktop');
    const svg = await desk.find({ type: 'Svg' });
    expect(String(svg?.props.source)).toContain('Explore');
    expect(String(svg?.props.alt)).toContain('find callers');
    await desk.unmount();
    await $.agent.report({
        agentId: 'a1', subagentType: 'Explore', status: 'completed', text: 'done', provider: BUILTIN,
    });
    await $.agent.report({
        agentId: 'a2', subagentType: 'Plan', status: 'completed', text: 'done too', provider: BUILTIN,
    });
    const after = await mountTree($, 'terminal');
    const t = await after.findAll({ type: 'Text', text: /Explore|Plan —/ });
    expect(t.length).toBeGreaterThan(0);
    for (const row of t)
        expect(row.text).not.toContain('▶');
    expect(t.map(x => x.text).join('\n')).toContain('✓');
    await after.unmount();
});
// ---------------------------------------------------------------- /map command
test('/map goal sets the goal (user) and tells the session once', async ($, on) => {
    const r = await started($, on);
    await $.prompt.submit(submit('first prompt goal'));
    const before = r.appended().length;
    const res = await $.command.run(runMap('goal Ship it'));
    expect(res.text).toBeTruthy();
    const rows = r.appended().slice(before);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).toContain('Ship it');
    for (const surface of SURFACES) {
        const ui = await mount($, surface);
        const all = await words(ui);
        expect(all).toContain('Ship it');
        expect(all).not.toContain('first prompt goal');
        await ui.unmount();
    }
    // A prompt after a user goal does not replace it.
    await $.prompt.submit(submit('later prompt'));
    const ui = await mount($, 'terminal');
    expect(await words(ui)).toContain('Ship it');
    await ui.unmount();
});
test('/map note tells the session', async ($, on) => {
    const r = await started($, on);
    await $.command.run(runMap('note check X'));
    const rows = r.appended();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).toContain('check X');
});
test('bare /map opens the pane again', async ($, on) => {
    const r = await started($, on);
    const n = r.opened.length;
    const res = await $.command.run(runMap(''));
    expect(r.opened.length).toBe(n + 1);
    expect(r.opened.at(-1)).toMatchObject({ id: 'session-map' });
    expect(res.text).toBeTruthy();
});
test('/map file names the map file under the maps folder', async ($, on) => {
    await started($, on);
    const res = await $.command.run(runMap('file'));
    expect(res.text).toContain(`${HOME}/Documents/claude-maps/proj/`);
    expect(res.text).toContain('.drawio');
});
test('/map with an unknown word answers a usage line naming /map goal', async ($, on) => {
    const r = await started($, on);
    const res = await $.command.run(runMap('nonsense'));
    expect(res.text).toContain('/map goal');
    expect(r.appended()).toHaveLength(0);
});
test('the map file is written under the maps folder once the flush timer runs', async ($, on) => {
    const r = await started($, on);
    await $.prompt.submit(submit('Persist me'));
    await r.clock.advance(2500);
    const written = [...r.files].filter(([p]) => p.startsWith(`${HOME}/Documents/claude-maps/proj/`) && p.endsWith('.drawio'));
    expect(written).toHaveLength(1);
    expect(written[0]?.[1]).toContain('Persist me');
});
// ---------------------------------------------------------------- pane: terminal
test('terminal pane draws outline rows: goal, agent, plan progress', async ($, on) => {
    const r = await started($, on);
    r.say.tool = () => ({ result: { task: { id: '1', subject: 'Write tests' } } });
    await $.command.run(runMap('goal Ship it'));
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await $.tool.call({ tool: 'TaskCreate', subject: 'Write tests', description: 'd' });
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' });
    const ui = await mountTree($, 'terminal');
    expect((await ui.find({ type: 'Text', text: /◎ Goal:/ }))?.text).toContain('Ship it');
    expect((await ui.find({ type: 'Text', text: /Explore/ }))?.text).toContain('▶ Explore — find callers');
    expect((await ui.find({ type: 'Text', text: /Plan/ }))?.text).toMatch(/Plan\s+1\/1 done/);
    expect(await ui.find({ type: 'Svg' })).toBeUndefined();
    await ui.unmount();
});
// ---------------------------------------------------------------- pane: desktop
test('desktop pane draws an Svg picture with the outline as alt, and its buttons', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    const ui = await mountTree($, 'desktop');
    const svg = await ui.find({ type: 'Svg' });
    expect(String(svg?.props.source)).toContain('Explore');
    expect(String(svg?.props.alt)).toMatch(/Explore — find callers/);
    expect(await ui.find({ type: 'Button', text: /Open in draw\.io/ })).toBeDefined();
    expect(await ui.find({ type: 'Button', text: /All sessions/ })).toBeDefined();
    const nodeButtons = (await ui.findAll({ type: 'Button' })).filter(b => /^[▶✓✗■○] /.test(String(b.props.label)));
    expect(nodeButtons.length).toBeGreaterThan(0);
    expect(nodeButtons.some(b => String(b.props.label).includes('Explore'))).toBe(true);
    await ui.unmount();
});
test('pressing a node button shows its details and pressing again hides them', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    const ui = await mount($, 'desktop');
    expect(await ui.find({ type: 'Markdown' })).toBeUndefined();
    const btn = (await ui.findAll({ type: 'Button' })).find(b => String(b.props.label).includes('Explore'));
    const btnKey = keyOf(btn, 'the Explore node button');
    await ui.press({ key: btnKey });
    const md = await ui.find({ type: 'Markdown' });
    expect(md).toBeDefined();
    expect(String(md?.props.text)).toContain('Explore');
    await ui.press({ key: btnKey });
    expect(await ui.find({ type: 'Markdown' })).toBeUndefined();
    await ui.unmount();
});
test('submitting the Goal input sets the goal and tells the session', async ($, on) => {
    const r = await started($, on);
    const ui = await mount($, 'desktop');
    await ui.input({ key: 'goal', text: 'Land the release' });
    expect(r.appended()).toHaveLength(1);
    expect(JSON.stringify(r.appended()[0])).toContain('Land the release');
    expect(await words(ui)).toContain('Land the release');
    await ui.unmount();
    const term = await mount($, 'terminal');
    expect((await term.find({ type: 'Text', text: /◎ Goal:/ }))?.text).toContain('Land the release');
    await term.unmount();
});
test('a blank Goal input changes nothing', async ($, on) => {
    const r = await started($, on);
    const ui = await mount($, 'desktop');
    await ui.input({ key: 'goal', text: '   ' });
    expect(r.appended()).toHaveLength(0);
    await ui.unmount();
});
// ---------------------------------------------------------------- redaction and reports
test('a prompt goal is redacted before it is shown', async ($, on) => {
    await started($, on);
    await $.prompt.submit(submit('deploy with token SECRET'));
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        const all = await words(ui);
        expect(all).toContain('deploy with token [redacted]');
        expect(all).not.toContain('SECRET');
        await ui.unmount();
    }
});
test('a Bash command is redacted before it is shown as "now"', async ($, on) => {
    await started($, on);
    await $.tool.call({ tool: 'Bash', command: 'curl -H SECRET host' });
    for (const surface of SURFACES) {
        const ui = await mountTree($, surface);
        const all = await words(ui);
        expect(all).toContain('[redacted]');
        expect(all).not.toContain('SECRET');
        await ui.unmount();
    }
});
test('an agent report text shows in that agent\'s details', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await $.agent.report({
        agentId: 'a1', subagentType: 'Explore', status: 'completed', text: 'Found 3 callers', provider: BUILTIN,
    });
    const ui = await mount($, 'desktop');
    const btn = (await ui.findAll({ type: 'Button' })).find(b => String(b.props.label).includes('Explore'));
    await ui.press({ key: keyOf(btn, 'the Explore node button') });
    expect(String((await ui.find({ type: 'Markdown' }))?.props.text)).toContain('Found 3 callers');
    await ui.unmount();
});
test('a report-less agent the engine lists as completed shows completed after the poll', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    r.listed.agents = [{ id: 'a1', status: 'completed' }];
    await r.clock.advance(5000);
    for (const surface of SURFACES) {
        const ui = await mount($, surface);
        const label = surface === 'terminal'
            ? (await ui.find({ type: 'Text', text: /Explore/ }))?.text
            : String((await ui.find({ type: 'Button', text: /Explore/ }))?.props.label);
        expect(label).toContain('✓');
        expect(label).not.toContain('▶');
        await ui.unmount();
    }
});
test('a report-less agent the engine lists as killed shows the stopped mark after the poll', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    r.listed.agents = [{ id: 'a1', status: 'killed' }];
    await r.clock.advance(5000);
    const ui = await mount($, 'desktop');
    const label = String((await ui.find({ type: 'Button', text: /Explore/ }))?.props.label);
    expect(label).toMatch(/^■/);
    await ui.unmount();
});
test('a report-less agent the engine lists as failed shows failed after the poll', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    r.listed.agents = [{ id: 'a1', status: 'failed' }];
    await r.clock.advance(5000);
    const ui = await mount($, 'desktop');
    const label = String((await ui.find({ type: 'Button', text: /Explore/ }))?.props.label);
    expect(label).toMatch(/^✗/);
    await ui.unmount();
});
test('an agent the engine does not list stays running after the poll', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    r.listed.agents = [];
    await r.clock.advance(5000);
    const ui = await mount($, 'desktop');
    const label = String((await ui.find({ type: 'Button', text: /Explore/ }))?.props.label);
    expect(label).toMatch(/^▶/);
    await ui.unmount();
});
// ---------------------------------------------------------------- pane: flow (timeline) view
const TOGGLE_FLOW = /Show tree/;
test('the pane opens on the timeline with a Show tree button, on both surfaces', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    for (const surface of SURFACES) {
        const ui = await mount($, surface);
        expect(await ui.find({ type: 'Button', text: TOGGLE_FLOW })).toBeDefined();
        expect(await ui.find({ type: 'Button', text: /Show flow/ })).toBeUndefined();
        // The timeline's time axis is present; the tree's agent row is not.
        expect(await words(ui)).toContain('0m');
        if (surface === 'terminal')
            expect(await ui.find({ type: 'Text', text: /▶ Explore — find callers/ })).toBeUndefined();
        await ui.unmount();
    }
});
test('the flow view keeps the goal and plan lines on the terminal', async ($, on) => {
    const r = await started($, on);
    r.say.tool = () => ({ result: { task: { id: '1', subject: 'Write tests' } } });
    await $.command.run(runMap('goal Ship it'));
    await $.tool.call({ tool: 'TaskCreate', subject: 'Write tests', description: 'd' });
    const ui = await mount($, 'terminal');
    expect((await ui.find({ type: 'Text', text: /◎ Goal:/ }))?.text).toContain('Ship it');
    expect((await ui.find({ type: 'Text', text: /Plan/ }))?.text).toMatch(/Plan\s+0\/1 done/);
    expect(await ui.find({ type: 'Svg' })).toBeUndefined();
    await ui.unmount();
});
test('a running agent is a lane row with the running mark and a bar (terminal) and a labelled lane in the Svg (desktop)', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await r.clock.advance(120_000);
    const term = await mount($, 'terminal');
    const lane = await term.find({ type: 'Text', text: /Explore/ });
    expect(lane?.text).toContain('▶');
    expect(lane?.text).toContain('━');
    await term.unmount();
    const desk = await mount($, 'desktop');
    const svg = await desk.find({ type: 'Svg' });
    expect(String(svg?.props.source)).toContain('Explore');
    expect(String(svg?.props.source)).toContain('now');
    expect(String(svg?.props.alt)).toContain('Explore');
    expect(String(svg?.props.alt)).toContain('0m');
    await desk.unmount();
});
test('a reported agent\'s lane shows the done mark and the first line of its report after the bar', async ($, on) => {
    const r = await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await r.clock.advance(120_000);
    await $.agent.report({
        agentId: 'a1', subagentType: 'Explore', status: 'completed', text: 'Found 3 callers\nsecond line', provider: BUILTIN,
    });
    const ui = await mount($, 'terminal');
    const lane = (await ui.find({ type: 'Text', text: /Explore/ }))?.text ?? '';
    expect(lane).toContain('✓');
    expect(lane).not.toContain('▶');
    const bar = lane.lastIndexOf('━');
    const report = lane.indexOf('Found 3 callers');
    expect(bar).toBeGreaterThanOrEqual(0);
    expect(report).toBeGreaterThan(bar);
    expect(lane).not.toContain('second line');
    await ui.unmount();
});
test('a spawned bar starts with the spawn mark', async ($, on) => {
    const r = await started($, on);
    await $.prompt.submit(submit('go'));
    await r.clock.advance(60_000);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await r.clock.advance(120_000);
    const ui = await mount($, 'terminal');
    expect((await ui.find({ type: 'Text', text: /Explore/ }))?.text).toContain('├');
    await ui.unmount();
});
test('a prompt draws a dot on the session lane', async ($, on) => {
    await started($, on);
    await $.prompt.submit(submit('Fix the login bug'));
    const ui = await mount($, 'terminal');
    const rows = (await ui.findAll({ type: 'Text' })).map(t => t.text);
    expect(rows.some(t => t.includes('●') && !t.includes('Goal'))).toBe(true);
    await ui.unmount();
});
test('a tool call and a busy turn leave times on the timeline', async ($, on) => {
    const r = await started($, on);
    await $.turn.start({ text: 'x', turnId: 't1' });
    await r.clock.advance(120_000);
    await $.tool.call({ tool: 'Bash', command: 'npm test' });
    await r.clock.advance(120_000);
    await $.turn.complete(DONE('t1'));
    const ui = await mount($, 'terminal');
    const all = await words(ui);
    expect(all).toMatch(/\d+m/);
    await ui.unmount();
});
test('toggling to the tree and back returns to the timeline', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    for (const surface of SURFACES) {
        const ui = await mount($, surface);
        await ui.press({ key: keyOf(await ui.find({ type: 'Button', text: /Show tree/ }), 'Show tree') });
        expect(await ui.find({ type: 'Button', text: /Show flow/ })).toBeDefined();
        expect(await ui.find({ type: 'Button', text: /Show tree/ })).toBeUndefined();
        if (surface === 'terminal') {
            expect((await ui.find({ type: 'Text', text: /Explore/ }))?.text).toContain('▶ Explore — find callers');
        }
        await ui.press({ key: keyOf(await ui.find({ type: 'Button', text: /Show flow/ }), 'Show flow') });
        expect(await ui.find({ type: 'Button', text: /Show tree/ })).toBeDefined();
        expect(await ui.find({ type: 'Button', text: /Show flow/ })).toBeUndefined();
        expect(await words(ui)).toContain('0m');
        await ui.unmount();
    }
});
test('in the flow view a lane\'s node button shows the same details as in the tree view', async ($, on) => {
    await started($, on);
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await $.agent.report({
        agentId: 'a1', subagentType: 'Explore', status: 'completed', text: 'Found 3 callers', provider: BUILTIN,
    });
    const ui = await mount($, 'desktop');
    expect(await ui.find({ type: 'Markdown' })).toBeUndefined();
    const btn = (await ui.findAll({ type: 'Button' })).find(b => String(b.props.label).includes('Explore'));
    await ui.press({ key: keyOf(btn, 'the Explore node button') });
    const flowDetails = String((await ui.find({ type: 'Markdown' }))?.props.text);
    expect(flowDetails).toContain('Explore');
    expect(flowDetails).toContain('Found 3 callers');
    await ui.press({ key: keyOf(await ui.find({ type: 'Button', text: /Show tree/ }), 'Show tree') });
    expect(String((await ui.find({ type: 'Markdown' }))?.props.text)).toBe(flowDetails);
    await ui.unmount();
});
// ---------------------------------------------------------------- a map an earlier build stored
// What an earlier build left in $.state under the current shape tag: a map without session.prompts,
// session.busySpans, session.ticks and without the agents' ticks. The kit holds `$.state`; the test
// answers the first read of the map with this value and lets the engine's own bottom hold what is written next.
// A minute before the mocked clock's start, so the timeline spans a realistic stretch.
const T0 = 1_700_000_000_000 - 60_000;
const OLD_MAP = {
    shape: 'map-2',
    value: {
        v: 1,
        session: { id: SID, name: 'Map work', cwd: '/home/t/proj', startedAt: T0, goal: '', goalSource: 'none', note: '', busy: false, toolCount: 0 },
        tasks: [],
        agents: [{ id: 'old1', type: 'Explore', description: 'earlier agent', status: 'completed', startedAt: T0, endedAt: T0 + 1000, toolCount: 0 }],
        updatedAt: T0,
    },
};
function seedOldMap(on) {
    let seeded = true;
    let last;
    const isMap = (e) => e.plugin === 'session-map' && e.key === 'map';
    // Until a write lands the stored value is the old one, at the version the engine's bottom reports
    // so that the mod's first compare-and-set lands there; from then on reads come from the bottom.
    on('state.get', async (_, e, next) => {
        const held = await next(e);
        if (!(seeded && isMap(e)) || 'deny' in held)
            return held;
        return { value: { value: OLD_MAP, version: held.value.version } };
    });
    on('state.set', async (_, e, next) => {
        const res = await next(e);
        if (isMap(e) && 'value' in res && res.value?.isSet === true) {
            seeded = false;
            last = e.value;
        }
        return res;
    });
    return { written: () => last };
}
// Narrowing the last value written under the map key (a shape-tagged map) without a cast.
function mapOf(v) {
    const tagged = v;
    const session = tagged?.value?.session;
    if (session === undefined)
        throw new Error('expected a shape-tagged map to have been written');
    return { prompts: session.prompts, busySpans: session.busySpans, ticks: session.ticks, agents: tagged?.value?.agents };
}
test('a map stored without the timeline arrays still takes a prompt, a turn and a tool call, and draws', async ($, on) => {
    const seed = seedOldMap(on);
    rig(on, $);
    await $.session.start({ cwd: '/home/t/proj', surface: 'desktop', isInteractive: true });
    // None of these raises: a hook that throws rejects its call.
    await $.prompt.submit(submit('Fix the login bug'));
    await $.turn.start({ text: 'Fix the login bug', turnId: 't1' });
    await $.tool.call({ tool: 'Bash', command: 'npm test' });
    await $.agent.spawn(spawnInput('find callers', 'Explore', 'u1'));
    await $.agent.report({ agentId: 'a1', subagentType: 'Explore', status: 'completed', text: 'done', provider: BUILTIN });
    await $.turn.complete(DONE('t1'));
    const kept = mapOf(seed.written());
    expect(kept.prompts).toEqual([expect.objectContaining({ text: 'Fix the login bug' })]);
    expect(kept.busySpans).toEqual([expect.objectContaining({ to: expect.any(Number) })]);
    expect(kept.ticks).toEqual(expect.arrayContaining([expect.objectContaining({ text: 'Bash: npm test' })]));
    expect(kept.agents).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'old1', ticks: [] })]));
    for (const surface of SURFACES) {
        // The timeline is the view the pane opens on.
        const ui = await mount($, surface);
        if (surface === 'desktop')
            expect(await ui.find({ type: 'Svg' })).toBeDefined();
        else
            expect((await ui.findAll({ type: 'Text' })).length).toBeGreaterThan(1);
        expect(await words(ui)).toContain('Map work');
        await ui.unmount();
    }
});
