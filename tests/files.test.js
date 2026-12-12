import { expect, mock, test } from 'claude-code/testing';
import { buildDrawio, readUserCells } from '../hooks/drawio';
import { childElements } from '../hooks/xml';
const HOME = '/home/t';
const SID = 'abcd1234-0000-4000-8000-000000000001';
const DIR = `${HOME}/Documents/claude-maps/proj`;
const MACHINE = `${HOME}/Documents/claude-maps/machine.drawio`;
const STATE = `${HOME}/.claude/session-map/state/${SID}.json`;
const PLACEHOLDER = '(no goal yet: /map goal <text>)';
const T0 = new Date(2026, 11, 11, 12, 0, 0).getTime();
const STAMP = '2026-12-11';
function record(id, name, cwd, kind = 'interactive', entrypoint = 'cli') {
    return JSON.stringify({ sessionId: id, name, status: 'busy', entrypoint, cwd, kind });
}
const ORIGIN = { kind: 'composer' };
const PRESENTATION = { isFullscreen: false, columns: 80 };
const submit = (text) => ({ text, wait: false, origin: ORIGIN });
const run = (command, args) => ({ command, args, origin: ORIGIN, presentation: PRESENTATION });
// Everything below the plugin: an in-memory fs, the session, and the engine's answers.
function world(on, files) {
    const versions = { next: 1 };
    const hook = { current: null };
    const put = (path, text) => {
        files.set(path, { text, version: versions.next++ });
    };
    const clock = mock.clock(on, { now: T0 });
    mock.env(on, { HOME });
    mock.store(on);
    const session = mock.session(on);
    on('fs.read', (_, e) => {
        const f = files.get(e.path);
        if (!f)
            throw new Error(`ENOENT ${e.path}`);
        return { value: f.text };
    });
    on('fs.write', (_, e) => {
        const h = hook.current;
        if (h && h.path === e.path) {
            hook.current = null;
            h.run();
        }
        const have = files.get(e.path)?.version ?? 0;
        if (e.ifVersion !== undefined && e.ifVersion !== have)
            return { value: { isSet: false, version: have } };
        put(e.path, e.text);
        return { value: { isSet: true, version: files.get(e.path)?.version ?? 0 } };
    });
    on('fs.remove', (_, e) => {
        files.delete(e.path);
        return { value: undefined };
    });
    on('fs.exists', (_, e) => ({ value: files.has(e.path) }));
    on('fs.stat', (_, e) => {
        const f = files.get(e.path);
        if (!f)
            throw new Error(`ENOENT ${e.path}`);
        return { value: { kind: 'file', size: f.text.length, mtimeMs: f.version, isLink: false, version: f.version } };
    });
    on('fs.list', (_, e) => {
        const prefix = e.path.replace(/\/+$/, '') + '/';
        const names = new Set();
        for (const p of files.keys()) {
            if (p.startsWith(prefix))
                names.add(p.slice(prefix.length).split('/')[0]);
        }
        if (names.size === 0)
            throw new Error(`ENOENT ${e.path}`);
        return {
            value: [...names].map((name) => ({
                name,
                kind: files.has(prefix + name) ? 'file' : 'dir',
                size: 0,
                mtimeMs: 0,
                isLink: false,
            })),
        };
    });
    on('session.id', () => ({ value: SID }));
    on('session.redact', (_, e) => ({ value: e.text }));
    on('session.repo', () => ({ value: null }));
    on('command.register', () => ({ value: { command: 'map' } }));
    on('ui.open', () => ({ value: { isPlaced: true } }));
    on('ui.status', () => ({ value: undefined }));
    on('session.start', (_, e) => ({ cwd: e.cwd }));
    on('session.end', (_, e) => ({ sessionId: SID }));
    on('prompt.submit', (_, e) => ({ text: e.text }));
    on('turn.start', () => ({ turnId: 't1' }));
    on('tool.call', () => ({ result: {} }));
    on('agent.spawn', () => ({ model: 'x', agentId: 'a1' }));
    return { clock, session, put, hook };
}
function seedSessions(files, put, extra = [], kind = 'interactive', entrypoint = 'cli') {
    put(`${HOME}/.claude/sessions/1.json`, record(SID, 'Map work', `${HOME}/proj`, kind, entrypoint));
    extra.forEach(([id, name, cwd], i) => put(`${HOME}/.claude/sessions/${i + 2}.json`, record(id, name, cwd)));
    void files;
}
const EXPECTED_FILE = `${DIR}/${STAMP}-map-work-abcd1234.drawio`;
// Starts the session and submits the first prompt; one 2 s tick then writes the file.
async function boot($, w, files) {
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(2000);
    return EXPECTED_FILE;
}
// A person's edit: change the cc-user-goal label, bump the version.
function editGoal(files, path, label) {
    editCell(files, path, 'cc-user-goal', label);
}
function editCell(files, path, cellId, label) {
    const f = files.get(path);
    if (!f)
        throw new Error('no file to edit');
    const cells = childElements(f.text, 'mxfile');
    void cells;
    const re = new RegExp(`(<(?:mxCell|object|UserObject)\\b[^>]*\\bid="${cellId}"[^>]*?\\b(?:value|label)=")([^"]*)(")`);
    if (!re.test(f.text))
        throw new Error(`${cellId} cell not found in file`);
    const text = f.text.replace(re, (_m, a, _b, c) => `${a}${label}${c}`);
    files.set(path, { text, version: f.version + 1000 });
}
function fileAt(files, path) {
    const f = files.get(path);
    if (!f)
        throw new Error(`no file at ${path}`);
    return f;
}
function mapFileNames(files) {
    return [...files.keys()].filter((p) => p.startsWith(DIR + '/'));
}
test('the first prompt writes the map file and the state file within one tick', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    expect(mapFileNames(files)).toEqual([path]);
    const text = fileAt(files, path).text;
    expect(text).toContain('compressed="false"');
    const cells = readUserCells(text);
    expect(cells.ok).toBe(true);
    expect(cells.goal).toBe('Ship the map');
    const state = JSON.parse(fileAt(files, STATE).text);
    expect(state.v).toBe(1);
    expect(state.mapFile).toBe(path);
    expect(state.map.session.id).toBe(SID);
});
test('an existing file ending -abcd1234.drawio is the one used', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const old = `${DIR}/2020-01-01-old-name-abcd1234.drawio`;
    w.put(old, buildDrawio({ width: 100, height: 100, nodes: [], edges: [] }, { pageName: 'x' }));
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(2000);
    expect(mapFileNames(files)).toEqual([old]);
    expect(readUserCells(fileAt(files, old).text).goal).toBe('Ship the map');
});
test("a person's edit of the goal is taken in within one poll", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editGoal(files, path, 'New goal');
    await w.clock.advance(5000);
    const goalAnswer = await $.command.run(run('map', 'goal'));
    expect(goalAnswer.text).toContain('New goal');
    expect(w.session.appended().filter((r) => JSON.stringify(r.message).includes('New goal'))).toHaveLength(1);
    // Visible on the next write.
    await $.prompt.submit(submit('another'));
    await w.clock.advance(2000);
    expect(readUserCells(fileAt(files, path).text).goal).toBe('New goal');
});
test('a goal label equal to the placeholder counts as an empty goal', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editGoal(files, path, '(no goal yet: /map goal &amp;lt;text&amp;gt;)');
    await w.clock.advance(5000);
    const goalAnswer = await $.command.run(run('map', 'goal'));
    expect(goalAnswer.text).toBe('Goal: (none)');
});
test("a person's own cell and an extra page survive the next rewrite", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    const f = fileAt(files, path);
    const mine = '<mxCell id="mine1" value="my own" vertex="1" parent="1"><mxGeometry x="5" y="5" width="40" height="20" as="geometry"/></mxCell>';
    const withCell = f.text.replace(/(<\/root>)/, `${mine}$1`);
    expect(withCell).not.toBe(f.text);
    const page2 = '<diagram id="page-2" name="Mine"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram>';
    const text = withCell.replace('</mxfile>', `${page2}</mxfile>`);
    files.set(path, { text, version: f.version + 1000 });
    await w.clock.advance(5000);
    await $.prompt.submit(submit('trigger a rewrite'));
    await w.clock.advance(2000);
    const after = fileAt(files, path).text;
    expect(after).toContain('id="mine1"');
    expect(after).toContain('my own');
    expect(after).toContain('id="page-2"');
    expect(after).toContain('name="Mine"');
});
test('an edit made between two saves is never overwritten', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editGoal(files, path, 'Edited between saves');
    // A change lands before the 5 s poll; the next 2 s save must absorb the edit first.
    await $.prompt.submit(submit('second prompt'));
    await w.clock.advance(2000);
    expect(readUserCells(fileAt(files, path).text).goal).toBe('Edited between saves');
    await w.clock.advance(5000);
    expect(readUserCells(fileAt(files, path).text).goal).toBe('Edited between saves');
});
test("a person's save between the mod's stat and its write makes the write miss; the next tick absorbs the edit and writes again", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    const generated = (text) => [...text.matchAll(/\bid="(cc-(?!user-)[^"]*)"/g)].map((m) => m[1]);
    const before = generated(fileAt(files, path).text);
    expect(before.length).toBeGreaterThan(0);
    // The person saves after the mod took the version and before its write lands.
    w.hook.current = { path, run: () => editGoal(files, path, 'Saved mid-flush') };
    await $.turn.start({ text: 'x', turnId: 't1' });
    await w.clock.advance(2000);
    // The write missed: the file is exactly the person's save, the mod wrote nothing over it.
    expect(w.hook.current).toBeNull();
    const mine = fileAt(files, path);
    expect(readUserCells(mine.text).goal).toBe('Saved mid-flush');
    await w.clock.advance(2000);
    const after = fileAt(files, path);
    // The mod wrote again: a new version and a text of its own.
    expect(after.version).not.toBe(mine.version);
    expect(after.text).not.toBe(mine.text);
    expect(readUserCells(after.text).goal).toBe('Saved mid-flush');
    for (const id of before)
        expect(generated(after.text)).toContain(id);
});
test('the machine map has a column for every live session record', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const other = '99999999-0000-4000-8000-000000000002';
    seedSessions(files, w.put, [[other, 'Other work', `${HOME}/elsewhere`]]);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(5000);
    expect(files.has(MACHINE)).toBe(true);
    const text = fileAt(files, MACHINE).text;
    expect(text).toContain('compressed="false"');
    expect(text).toContain('Map work');
    expect(text).toContain('Other work');
    // The record with no state file shows a 'no map' node.
    expect(text.toLowerCase()).toContain('no map');
});
test('session.end other than clear removes the state file', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    await boot($, w, files);
    expect(files.has(STATE)).toBe(true);
    await $.session.end({ reason: 'other', sessionId: SID, resume: { id: SID } });
    expect(files.has(STATE)).toBe(false);
});
// ---------------------------------------------------------------- which sessions write files
const underHome = (files) => [...files.keys()].filter((p) => p.startsWith(`${HOME}/Documents/claude-maps/`) || p.startsWith(`${HOME}/.claude/session-map/state/`));
test('a one-off run with no record of its own writes no file at all', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: false });
    await $.prompt.submit(submit('Ship the map'));
    for (let i = 0; i < 6; i++)
        await w.clock.advance(2000);
    expect(underHome(files)).toEqual([]);
    expect(files.has(MACHINE)).toBe(false);
    expect(files.has(STATE)).toBe(false);
});
test('a session that turns out to be a bg session starts writing within the next poll', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: false });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(2000);
    expect(underHome(files)).toEqual([]);
    seedSessions(files, w.put, [], 'bg', 'cli');
    await w.clock.advance(5000);
    await w.clock.advance(2000);
    // The file was named at start, before the record (and its name) existed.
    const names = mapFileNames(files);
    expect(names).toHaveLength(1);
    const file = names[0];
    expect(file).toMatch(/-abcd1234\.drawio$/);
    expect(readUserCells(fileAt(files, file).text).goal).toBe('Ship the map');
    expect(JSON.parse(fileAt(files, STATE).text).mapFile).toBe(file);
});
test("a one-off run's record (interactive, sdk-cli) leaves nothing behind", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedSessions(files, w.put, [], 'interactive', 'sdk-cli');
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: false });
    await $.prompt.submit(submit('Ship the map'));
    for (let i = 0; i < 6; i++)
        await w.clock.advance(2000);
    expect(mapFileNames(files)).toEqual([]);
    expect(files.has(STATE)).toBe(false);
    expect(files.has(MACHINE)).toBe(false);
});
test('a desktop session whose record appears after start writes files within one poll and tick', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: false });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(2000);
    expect(underHome(files)).toEqual([]);
    seedSessions(files, w.put, [], 'interactive', 'claude-desktop');
    await w.clock.advance(5000);
    await w.clock.advance(2000);
    const names = mapFileNames(files);
    expect(names).toHaveLength(1);
    expect(readUserCells(fileAt(files, names[0]).text).goal).toBe('Ship the map');
    expect(files.has(STATE)).toBe(true);
});
// ---------------------------------------------------------------- the person's shapes
test("a person's own shape shows in the pane outline and stays in the file", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    const f = fileAt(files, path);
    const mine = '<mxCell id="mine1" value="My box" vertex="1" parent="1"><mxGeometry x="40" y="400" width="120" height="40" as="geometry"/></mxCell>';
    const text = f.text.replace(/(<\/root>)/, `${mine}$1`);
    expect(text).not.toBe(f.text);
    files.set(path, { text, version: f.version + 1000 });
    await w.clock.advance(5000);
    const ui = await $.ui.mount({
        plugin: 'session-map',
        component: 'Pane',
        requestId: 'session-map',
        surface: 'terminal',
        props: { title: 'Session map', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
    });
    const toggle = (await ui.findAll({ type: 'Button' })).find((b) => String(b.props.label).includes('Show tree'));
    if (toggle === undefined || toggle.key === undefined)
        throw new Error('expected a keyed Show tree button');
    await ui.press({ key: toggle.key });
    const texts = (await ui.findAll({ type: 'Text' })).map((t) => t.text).join('\n');
    expect(texts).toContain('Your shapes');
    expect(texts).toContain('□ My box');
    await ui.unmount();
    await $.prompt.submit(submit('trigger a rewrite'));
    await w.clock.advance(2000);
    expect(fileAt(files, path).text).toContain('id="mine1"');
    expect(fileAt(files, path).text).toContain('My box');
});
// ---------------------------------------------------------------- machine map entrypoints
test('the machine map has columns for cli and claude-desktop records and none for sdk-cli', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    w.put(`${HOME}/.claude/sessions/1.json`, record(SID, 'Cli session', `${HOME}/proj`, 'interactive', 'cli'));
    w.put(`${HOME}/.claude/sessions/2.json`, record('99999999-0000-4000-8000-000000000002', 'Desktop session', `${HOME}/d`, 'interactive', 'claude-desktop'));
    w.put(`${HOME}/.claude/sessions/3.json`, record('88888888-0000-4000-8000-000000000003', 'Oneoff session', `${HOME}/o`, 'interactive', 'sdk-cli'));
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await $.prompt.submit(submit('Ship the map'));
    await w.clock.advance(5000);
    const text = fileAt(files, MACHINE).text;
    expect(text).toContain('Cli session');
    expect(text).toContain('Desktop session');
    expect(text).not.toContain('Oneoff session');
});
// ---------------------------------------------------------------- wording of the appended row
const appendedText = (w) => w.session.appended().map((r) => JSON.stringify(r.message)).join('\n');
test("an edited goal is appended as \"The session map's goal now reads: <goal>\"", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editGoal(files, path, 'Wording goal');
    await w.clock.advance(5000);
    expect(appendedText(w)).toContain("[session-map] The session map's goal now reads: Wording goal");
});
test('a cleared goal is appended as "The session map\'s goal was cleared."', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editGoal(files, path, '');
    await w.clock.advance(5000);
    expect(appendedText(w)).toContain("[session-map] The session map's goal was cleared.");
});
test("an edited note is appended as \"The session map's note now reads: <note>\"", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await boot($, w, files);
    editCell(files, path, 'cc-user-note', 'Wording note');
    await w.clock.advance(5000);
    expect(appendedText(w)).toContain("[session-map] The session map's note now reads: Wording note");
});
// ---------------------------------------------------------------- resume and /clear
const NOTE_PLACEHOLDER = '(note to the session: /map note &amp;lt;text&amp;gt;)';
const GOAL_PLACEHOLDER = '(no goal yet: /map goal &amp;lt;text&amp;gt;)';
const OLD = `${DIR}/2020-01-01-old-name-abcd1234.drawio`;
// A map file from an earlier run of this session, holding the given goal and note labels.
function seedMap(w, goal, note) {
    const base = buildDrawio({ width: 100, height: 100, nodes: [], edges: [] }, { pageName: 'x' });
    const cell = (id, label) => `<mxCell id="${id}" value="${label}" vertex="1" parent="1"><mxGeometry x="5" y="5" width="40" height="20" as="geometry"/></mxCell>`;
    w.put(OLD, base.replace(/(<\/root>)/, `${cell('cc-user-goal', goal)}${cell('cc-user-note', note)}$1`));
}
const mentions = (w, text) => w.session.appended().filter((r) => JSON.stringify(r.message).includes(text)).length;
test('resume: a map file with a goal and a note starts the session with both, appends nothing, and keeps them in the next write', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, 'Old goal', 'Old note');
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: Old goal');
    expect((await $.command.run(run('map', 'note'))).text).toBe('Note: Old note');
    expect(mentions(w, 'Old goal')).toBe(0);
    expect(mentions(w, 'Old note')).toBe(0);
    await $.prompt.submit(submit('first prompt after resume'));
    await w.clock.advance(2000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: Old goal');
    const cells = readUserCells(fileAt(files, OLD).text);
    expect(cells.goal).toBe('Old goal');
    expect(cells.note).toBe('Old note');
    expect(mentions(w, 'Old goal')).toBe(0);
    expect(mentions(w, 'Old note')).toBe(0);
});
test('resume: a goal alone is restored and the note stays empty', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, 'Only goal', NOTE_PLACEHOLDER);
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: Only goal');
    expect((await $.command.run(run('map', 'note'))).text).toBe('Note: (none)');
    expect(mentions(w, 'Only goal')).toBe(0);
});
test('resume: a note alone is restored and the goal stays empty', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, GOAL_PLACEHOLDER, 'Only note');
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'note'))).text).toBe('Note: Only note');
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: (none)');
    expect(mentions(w, 'Only note')).toBe(0);
});
test('resume: placeholder labels in the file count as empty and append nothing', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, GOAL_PLACEHOLDER, NOTE_PLACEHOLDER);
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: (none)');
    expect((await $.command.run(run('map', 'note'))).text).toBe('Note: (none)');
    expect(appendedText(w)).not.toContain('The session map');
});
test('resume: a first prompt after resume does not replace the restored goal', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, 'Restored goal', NOTE_PLACEHOLDER);
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await $.prompt.submit(submit('Something else entirely'));
    await w.clock.advance(2000);
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: Restored goal');
    expect(readUserCells(fileAt(files, OLD).text).goal).toBe('Restored goal');
});
test("/clear: session.end with reason 'clear' starts the map over, with no goal and no note, and appends nothing for them", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    seedMap(w, 'Old goal', 'Old note');
    seedSessions(files, w.put);
    await $.session.start({ cwd: `${HOME}/proj`, surface: 'terminal', isInteractive: true });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: Old goal');
    await $.session.end({ reason: 'clear', sessionId: SID, resume: { id: SID } });
    await w.clock.advance(5000);
    expect((await $.command.run(run('map', 'goal'))).text).toBe('Goal: (none)');
    expect((await $.command.run(run('map', 'note'))).text).toBe('Note: (none)');
    expect(mentions(w, 'Old goal')).toBe(0);
    expect(mentions(w, 'Old note')).toBe(0);
});
// ---------------------------------------------------------------- the Flow page
const spawnExplore = {
    tool_use_id: 'u1',
    prompt: 'p',
    description: 'find callers',
    subagentType: 'Explore',
    provider: { plugin: 'claude-code', tier: 'builtin' },
    parentModel: 'x',
    background: false,
    fork: false,
};
async function bootWithAgent($, w, files) {
    const path = await boot($, w, files);
    await $.agent.spawn(spawnExplore);
    await w.clock.advance(2000);
    return path;
}
test('the file has a Flow page right after the tree page, with cc-flow- cells and the agent type', async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await bootWithAgent($, w, files);
    const text = fileAt(files, path).text;
    const pages = [...text.matchAll(/<diagram\b[^>]*>/g)].map((m) => m[0]);
    expect(pages[0]).toContain('id="cc-map"');
    expect(pages[1]).toContain('id="cc-flow"');
    expect(pages[1]).toContain('name="Flow"');
    const flow = text.slice(text.indexOf('<diagram id="cc-flow"'));
    expect(flow).toContain('id="cc-flow-');
    expect(flow).toContain('Explore');
});
test("a person's own cell on the Flow page survives the next write", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await bootWithAgent($, w, files);
    const f = fileAt(files, path);
    const mine = '<mxCell id="mineflow1" value="flow note" vertex="1" parent="1"><mxGeometry x="5" y="5" width="40" height="20" as="geometry"/></mxCell>';
    const at = f.text.indexOf('<diagram id="cc-flow"');
    expect(at).toBeGreaterThan(0);
    const rootEnd = f.text.indexOf('</root>', at);
    expect(rootEnd).toBeGreaterThan(at);
    const text = f.text.slice(0, rootEnd) + mine + f.text.slice(rootEnd);
    files.set(path, { text, version: f.version + 1000 });
    await w.clock.advance(5000);
    await $.prompt.submit(submit('trigger a rewrite'));
    await w.clock.advance(2000);
    const after = fileAt(files, path).text;
    const flow = after.slice(after.indexOf('<diagram id="cc-flow"'));
    expect(flow).toContain('id="mineflow1"');
    expect(flow).toContain('flow note');
    expect(after.indexOf('id="mineflow1"')).toBeGreaterThan(after.indexOf('<diagram id="cc-flow"'));
});
test("a person's cell on the tree page still survives when a Flow page exists", async ($, on) => {
    const files = new Map();
    const w = world(on, files);
    const path = await bootWithAgent($, w, files);
    const f = fileAt(files, path);
    const mine = '<mxCell id="minetree1" value="tree note" vertex="1" parent="1"><mxGeometry x="5" y="5" width="40" height="20" as="geometry"/></mxCell>';
    const rootEnd = f.text.indexOf('</root>');
    expect(rootEnd).toBeLessThan(f.text.indexOf('<diagram id="cc-flow"'));
    files.set(path, { text: f.text.slice(0, rootEnd) + mine + f.text.slice(rootEnd), version: f.version + 1000 });
    await w.clock.advance(5000);
    await $.prompt.submit(submit('trigger a rewrite'));
    await w.clock.advance(2000);
    const after = fileAt(files, path).text;
    expect(after).toContain('id="minetree1"');
    expect(after.indexOf('id="minetree1"')).toBeLessThan(after.indexOf('<diagram id="cc-flow"'));
    expect(after).toContain('id="cc-flow"');
});
