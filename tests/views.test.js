import { expect, test } from 'claude-code/testing';
import { GOAL_PLACEHOLDER, NOTE_PLACEHOLDER, agentNodeId, layoutSession, taskNodeId, withPersonShapes } from '../hooks/layout';
import { styleFor } from '../hooks/palette';
import { toSvg } from '../hooks/svg';
import { outline } from '../hooks/outline';
import { layoutMachine } from '../hooks/machine';
import { emptyMap } from '../hooks/model';
// Narrows a possibly-undefined value (indexed or optional lookup) for the strict typecheck.
// Fails the test with a clear message instead of a bare TypeError.
function must(v, what) {
    if (v === undefined)
        throw new Error(`expected ${what} to exist`);
    return v;
}
const VIEW = { zoom: 1, panX: 0, panY: 0, collapsed: [], mode: 'tree' };
const agent = (id, o = {}) => ({
    id, type: 'Explore', description: 'look around', status: 'running', startedAt: 1, toolCount: 0, ticks: [], ...o,
});
const byId = (l, id) => {
    const n = l.nodes.find((x) => x.id === id);
    if (!n)
        throw new Error('no node ' + id);
    return n;
};
const has = (l, id) => l.nodes.some((x) => x.id === id);
function sample() {
    const m = emptyMap();
    m.session = { ...m.session, name: 'main', goal: 'ship it', goalSource: 'user', busy: true, lastTool: 'Bash: ls' };
    m.tasks = [
        { id: 't1', subject: 'first', status: 'completed' },
        { id: 't2', subject: 'second', status: 'in_progress' },
    ];
    m.agents = [
        agent('a3', { startedAt: 30, description: 'late' }),
        agent('a2', { parentId: 'a1', startedAt: 20 }),
        agent('a1', { startedAt: 10, type: 'code-worker', description: 'root one' }),
    ];
    return m;
}
function viewBox(svg) {
    const m = /viewBox="([^"]+)"/.exec(svg);
    if (!m)
        throw new Error('no viewBox');
    const nums = must(m[1], 'viewBox attribute').trim().split(/[\s,]+/).map(Number);
    return { x: must(nums[0], 'viewBox x'), y: must(nums[1], 'viewBox y'), w: must(nums[2], 'viewBox w'), h: must(nums[3], 'viewBox h') };
}
const near = (a, b) => Math.abs(a - b) < 0.01;
const OPTS = { maxChars: 1e9, title: 'T' };
// ---------------- layout ----------------
test('layout: ids and placeholders', () => {
    expect(GOAL_PLACEHOLDER).toBe('(no goal yet: /map goal <text>)');
    expect(NOTE_PLACEHOLDER).toBe('(note to the session: /map note <text>)');
    expect(taskNodeId('a b/c.1-_')).toBe('cc-task-a_b_c_1-_');
    expect(agentNodeId('x:y')).toBe('cc-agent-x_y');
});
test('layout: empty map has the fixed nodes in order', () => {
    const l = layoutSession(emptyMap(), []);
    expect(l.nodes.map((n) => n.id)).toEqual(['cc-user-goal', 'cc-plan', 'cc-user-note', 'cc-session']);
    expect(byId(l, 'cc-user-goal').label).toBe(GOAL_PLACEHOLDER);
    expect(byId(l, 'cc-user-goal').kind).toBe('goal');
    expect(byId(l, 'cc-plan').label).toBe('Plan  0/0 done');
    expect(byId(l, 'cc-plan').kind).toBe('header');
    expect(byId(l, 'cc-user-note').label).toBe(NOTE_PLACEHOLDER);
    const s = byId(l, 'cc-session');
    expect(s.kind).toBe('session');
    expect(s.label).toBe('Session');
    expect(s.status).toBe('idle');
    expect(s.sublabel).toBe('idle');
    expect(l.edges).toEqual([]);
});
test('layout: empty-map geometry', () => {
    const l = layoutSession(emptyMap(), []);
    const g = byId(l, 'cc-user-goal');
    expect([g.x, g.y, g.h, g.w]).toEqual([20, 20, 64, 600]);
    const p = byId(l, 'cc-plan');
    expect([p.y, p.h]).toEqual([108, 28]);
    const n = byId(l, 'cc-user-note');
    expect([n.w, n.h]).toEqual([280, 72]);
    expect(n.y).toBe(108 + 28 + 24);
    const s = byId(l, 'cc-session');
    expect([s.w, s.h, s.y]).toEqual([220, 60, 108]);
    expect(l.width).toBe(640);
    expect(l.height).toBe(Math.max(n.y + 72, 168) + 20);
});
test('layout: goal, session fields and sublabels', () => {
    const m = sample();
    m.session.goalSource = 'prompt';
    const l = layoutSession(m, []);
    expect(byId(l, 'cc-user-goal').label).toBe('ship it');
    expect(byId(l, 'cc-user-goal').sublabel).toBe('from the first prompt');
    const s = byId(l, 'cc-session');
    expect(s.label).toBe('main');
    expect(s.status).toBe('busy');
    expect(s.sublabel).toBe('now: Bash: ls');
    m.session.lastTool = undefined;
    expect(byId(layoutSession(m, []), 'cc-session').sublabel).toBe('working');
    m.session.note = 'careful';
    expect(byId(layoutSession(m, []), 'cc-user-note').label).toBe('careful');
});
test('layout: tasks', () => {
    const l = layoutSession(sample(), []);
    expect(l.nodes.map((n) => n.id).slice(0, 5)).toEqual(['cc-user-goal', 'cc-plan', 'cc-task-t1', 'cc-task-t2', 'cc-user-note']);
    expect(byId(l, 'cc-plan').label).toBe('Plan  1/2 done');
    const t1 = byId(l, 'cc-task-t1');
    const t2 = byId(l, 'cc-task-t2');
    expect([t1.kind, t1.status, t1.label, t1.x, t1.y, t1.w, t1.h]).toEqual(['task', 'completed', 'first', 20, 144, 280, 36]);
    expect([t2.status, t2.y]).toEqual(['in_progress', 144 + 36 + 8]);
    expect(byId(l, 'cc-user-note').y).toBe(t2.y + t2.h + 24);
});
test('layout: agent tree order, positions, edges, size', () => {
    const l = layoutSession(sample(), []);
    const ids = l.nodes.map((n) => n.id);
    expect(ids.slice(-4)).toEqual(['cc-session', 'cc-agent-a1', 'cc-agent-a2', 'cc-agent-a3']);
    const a1 = byId(l, 'cc-agent-a1');
    expect([a1.kind, a1.label, a1.sublabel, a1.status]).toEqual(['agent', 'code-worker', 'root one', 'running']);
    const a2 = byId(l, 'cc-agent-a2');
    const a3 = byId(l, 'cc-agent-a3');
    expect([a2.x, a2.y, a2.w, a2.h]).toEqual([340, 324, 220, 60]);
    expect([a3.x, a3.y]).toEqual([340 + 244, 216]);
    expect([a1.x, a1.y]).toEqual([340, 216]);
    expect(byId(l, 'cc-session').x).toBe((340 + 584) / 2);
    expect(l.edges.map((e) => e.id).sort()).toEqual(['cc-e-cc-agent-a1', 'cc-e-cc-agent-a2', 'cc-e-cc-agent-a3']);
    const e2 = l.edges.find((e) => e.id === 'cc-e-cc-agent-a2');
    expect([e2.from, e2.to]).toEqual(['cc-agent-a1', 'cc-agent-a2']);
    const e1 = l.edges.find((e) => e.id === 'cc-e-cc-agent-a1');
    expect([e1.from, e1.to]).toEqual(['cc-session', 'cc-agent-a1']);
    expect(l.width).toBe(584 + 220 + 20);
    expect(l.height).toBe(324 + 60 + 20);
    expect(byId(l, 'cc-user-goal').w).toBe(584 + 220 - 20);
});
test('layout: unknown parentId is treated as depth 1; ties sort by id', () => {
    const m = emptyMap();
    m.agents = [agent('b', { parentId: 'ghost', startedAt: 5 }), agent('a', { startedAt: 5 })];
    const l = layoutSession(m, []);
    expect(byId(l, 'cc-agent-a').y).toBe(216);
    expect(byId(l, 'cc-agent-b').y).toBe(216);
    expect(byId(l, 'cc-agent-a').x).toBe(340);
    expect(byId(l, 'cc-agent-b').x).toBe(584);
});
test('layout: collapse hides descendants and counts them', () => {
    const m = sample();
    m.agents.push(agent('a4', { parentId: 'a2', startedAt: 40 }));
    const l = layoutSession(m, ['cc-agent-a1']);
    expect(has(l, 'cc-agent-a2')).toBe(false);
    expect(has(l, 'cc-agent-a4')).toBe(false);
    expect(has(l, 'cc-agent-a1')).toBe(true);
    expect(byId(l, 'cc-agent-a1').hiddenChildren).toBe(2);
    expect(l.edges.some((e) => e.id === 'cc-e-cc-agent-a2')).toBe(false);
    // a leaf in `collapsed` has nothing to hide
    const l2 = layoutSession(m, ['cc-agent-a3']);
    expect(has(l2, 'cc-agent-a3')).toBe(true);
    expect(byId(l2, 'cc-agent-a3').hiddenChildren ?? 0).toBe(0);
});
test('layout: collapsing the session hides every agent', () => {
    const l = layoutSession(sample(), ['cc-session']);
    expect(l.nodes.some((n) => n.kind === 'agent')).toBe(false);
    expect(byId(l, 'cc-session').hiddenChildren).toBe(3);
});
test('layout: #N links need repoUrl', () => {
    const m = sample();
    m.session.goal = 'fix #12 now';
    must(m.tasks[0], `m.tasks[0]`).subject = 'do #34';
    must(m.agents[2], `m.agents[2]`).description = 'see #56';
    expect(byId(layoutSession(m, []), 'cc-user-goal').link).toBeUndefined();
    m.session.repoUrl = 'https://github.com/o/r';
    const l = layoutSession(m, []);
    expect(byId(l, 'cc-user-goal').link).toBe('https://github.com/o/r/issues/12');
    expect(byId(l, 'cc-task-t1').link).toBe('https://github.com/o/r/issues/34');
    expect(byId(l, 'cc-agent-a1').link).toBe('https://github.com/o/r/issues/56');
    expect(byId(l, 'cc-task-t2').link).toBeUndefined();
});
test('layout: agent transcript link when there is no issue number', () => {
    const m = sample();
    m.session.repoUrl = 'https://github.com/o/r';
    must(m.agents[1], `m.agents[1]`).transcriptPath = '/tmp/t.jsonl';
    const l = layoutSession(m, []);
    expect(byId(l, 'cc-agent-a2').link).toBe('file:///tmp/t.jsonl');
    expect(byId(l, 'cc-agent-a3').link).toBeUndefined();
});
// ---------------- svg ----------------
test('svg: well-formed root, viewBox at zoom 1, a title per node', () => {
    const l = layoutSession(sample(), []);
    const svg = toSvg(l, VIEW, OPTS);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trim().endsWith('</svg>')).toBe(true);
    const vb = viewBox(svg);
    expect([vb.x, vb.y, vb.w, vb.h]).toEqual([0, 0, l.width, l.height]);
    expect((svg.match(/<title>/g) ?? []).length).toBeGreaterThan(l.nodes.length - 1);
    expect(svg).toContain(byId(l, 'cc-task-t1').tooltip.split('\n')[0]);
});
test('svg: zoom is clamped to 0.25..4', () => {
    const l = layoutSession(sample(), []);
    const hi = viewBox(toSvg(l, { ...VIEW, zoom: 100 }, OPTS));
    expect(near(hi.w, l.width / 4)).toBe(true);
    expect(near(hi.h, l.height / 4)).toBe(true);
    const lo = viewBox(toSvg(l, { ...VIEW, zoom: 0.01 }, OPTS));
    expect(near(lo.w, l.width * 4)).toBe(true);
    const two = viewBox(toSvg(l, { ...VIEW, zoom: 2 }, OPTS));
    expect(near(two.w, l.width / 2)).toBe(true);
});
test('svg: pan is clamped to [0, size - view]', () => {
    const l = layoutSession(sample(), []);
    const far = viewBox(toSvg(l, { ...VIEW, zoom: 2, panX: 99999, panY: 99999 }, OPTS));
    expect(near(far.x, l.width - l.width / 2)).toBe(true);
    expect(near(far.y, l.height - l.height / 2)).toBe(true);
    const neg = viewBox(toSvg(l, { ...VIEW, zoom: 2, panX: -50, panY: -50 }, OPTS));
    expect([neg.x, neg.y]).toEqual([0, 0]);
    const mid = viewBox(toSvg(l, { ...VIEW, zoom: 2, panX: 10, panY: 20 }, OPTS));
    expect([mid.x, mid.y]).toEqual([10, 20]);
});
test('svg: selection adds an outline in #FF6D00', () => {
    const l = layoutSession(sample(), []);
    const plain = toSvg(l, VIEW, OPTS);
    const sel = toSvg(l, { ...VIEW, selected: 'cc-agent-a1' }, OPTS);
    const count = (s) => (s.match(/#FF6D00/gi) ?? []).length;
    expect(count(sel)).toBeGreaterThan(count(plain));
});
test('svg: collapsed badge shows +N', () => {
    const l = layoutSession(sample(), ['cc-agent-a1']);
    expect(toSvg(l, VIEW, OPTS)).toContain('+1');
    const open = toSvg(layoutSession(sample(), []), VIEW, OPTS);
    expect(open).not.toContain('+1<');
});
test('svg: busy and running animate, unless motion is false', () => {
    const l = layoutSession(sample(), []);
    expect(toSvg(l, VIEW, OPTS)).toContain('<animate');
    expect(toSvg(l, VIEW, { ...OPTS, motion: false })).not.toContain('<animate');
    const idle = emptyMap();
    expect(toSvg(layoutSession(idle, []), VIEW, OPTS)).not.toContain('<animate');
});
test('svg: size cap drops tooltips, then sublabels, then shows a card', () => {
    const m = sample();
    m.session.goalSource = 'prompt';
    const l = layoutSession(m, []);
    const full = toSvg(l, VIEW, OPTS);
    const titles = (s) => (s.match(/<title>/g) ?? []).length;
    const SUB = 'from the first prompt';
    expect(full).toContain(SUB);
    const fullTitles = titles(full);
    let noTips = -1;
    let noSubs = -1;
    for (let n = full.length - 1; n > 0; n--) {
        const s = toSvg(l, VIEW, { ...OPTS, maxChars: n });
        if (noTips < 0 && titles(s) < l.nodes.length)
            noTips = n;
        if (noSubs < 0 && !s.includes(SUB)) {
            noSubs = n;
            break;
        }
    }
    expect(noTips).toBeGreaterThan(0);
    expect(noSubs).toBeGreaterThan(0);
    // tooltips are dropped before sublabels
    expect(noTips).toBeGreaterThan(noSubs);
    const tipless = toSvg(l, VIEW, { ...OPTS, maxChars: noTips });
    expect(titles(tipless)).toBeLessThan(fullTitles);
    expect(tipless).toContain(SUB);
    expect(tipless.length).toBeLessThan(full.length);
    const subless = toSvg(l, VIEW, { ...OPTS, maxChars: noSubs });
    expect(subless).toContain(byId(l, 'cc-task-t1').label);
    const card = toSvg(l, VIEW, { ...OPTS, maxChars: 60 });
    expect(card.startsWith('<svg')).toBe(true);
    expect(card).toContain('/map drawio');
    expect(card.toLowerCase()).toContain('too large');
    expect(card).not.toContain(byId(l, 'cc-task-t1').label);
});
test('svg: text and attributes are XML-escaped', () => {
    const m = sample();
    m.session.goal = 'a <b> & "c" <&>';
    must(m.agents[0], `m.agents[0]`).description = '<script>x</script>';
    const svg = toSvg(layoutSession(m, []), VIEW, { ...OPTS, title: 'T <&> "q"' });
    expect(svg).not.toContain('<&>');
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;');
    expect(svg).toContain('&amp;');
});
// ---------------- outline ----------------
const texts = (m, o = { columns: 200 }) => outline(m, o).map((l) => l.text);
test('outline: empty map', () => {
    const lines = outline(emptyMap(), { columns: 200 });
    const t = lines.map((l) => l.text);
    expect(t[0]).toBe('◎ Goal: (none yet: /map goal <text>)');
    expect(must(lines[0], `lines[0]`).tone).toBe('dim');
    expect(must(lines[0], `lines[0]`).nodeId).toBe('cc-user-goal');
    expect(t).toContain('Plan  0/0 done');
    expect(t).toContain('  (no tasks yet)');
    expect(must(lines[t.indexOf('  (no tasks yet)')], `lines[t.indexOf('  (no tasks yet)')]`).tone).toBe('dim');
});
test('outline: goal, tasks, agents, now, note', () => {
    const m = sample();
    m.session.goalSource = 'prompt';
    m.session.note = 'line1\nline2';
    must(m.agents[0], `m.agents[0]`).status = 'failed';
    must(m.agents[1], `m.agents[1]`).status = 'completed';
    must(m.agents[2], `m.agents[2]`).lastTool = 'Read: x';
    m.agents.push(agent('a5', { status: 'stopped', startedAt: 50 }));
    const lines = outline(m, { columns: 200 });
    const t = lines.map((l) => l.text);
    expect(t[0]).toBe('◎ Goal: ship it (from the first prompt)');
    expect(t).toContain('Plan  1/2 done');
    const i1 = t.indexOf('  ✓ first');
    expect(i1).toBeGreaterThan(0);
    expect(must(lines[i1], `lines[i1]`).tone).toBe('done');
    expect(must(lines[i1], `lines[i1]`).nodeId).toBe('cc-task-t1');
    expect(t[i1 + 1]).toBe('  ▶ second');
    expect(must(lines[i1 + 1], `lines[i1 + 1]`).tone).toBe('active');
    const j = t.findIndex((x) => x.startsWith('Agents'));
    expect(must(t[j], `t[j]`).startsWith('Agents  1 running · ')).toBe(true); // 'done' = non-running: contract does not say whether failed/stopped count
    // pre-order: a1 (running, indent 2), a2 (done, indent 4), a3 (failed), a5 (stopped)
    expect(must(t[j + 1], `t[j + 1]`).startsWith('  ▶ ')).toBe(true);
    expect(t[j + 1]).toContain(' · Read: x');
    expect(must(t[j + 2], `t[j + 2]`).startsWith('    ✓ ')).toBe(true);
    expect(must(t[j + 3], `t[j + 3]`).startsWith('  ✗ ')).toBe(true);
    expect(must(t[j + 4], `t[j + 4]`).startsWith('  ■ ')).toBe(true);
    expect(t.some((x) => x.startsWith('Now: '))).toBe(true);
    const note = t.find((x) => x.startsWith('Note: '));
    expect(note).toBe('Note: line1 / line2');
});
test('outline: pending task is ○, collapsed agent shows (+n hidden)', () => {
    const m = sample();
    m.tasks.push({ id: 't3', subject: 'third', status: 'pending' });
    const t = texts(m, { columns: 200, collapsed: ['cc-agent-a1'] });
    expect(t).toContain('  ○ third');
    const line = t.find((x) => x.includes('(+1 hidden)'));
    expect(line).toBeDefined();
    expect(t.some((x) => x.startsWith('    '))).toBe(false);
});
test('outline: selected line starts with "› " and keeps its nodeId', () => {
    const lines = outline(sample(), { columns: 200, selected: 'cc-task-t2' });
    const sel = lines.filter((l) => l.text.startsWith('› '));
    expect(sel.length).toBe(1);
    expect(must(sel[0], `sel[0]`).nodeId).toBe('cc-task-t2');
    expect(must(sel[0], `sel[0]`).text).toContain('second');
});
test('outline: lines are cut to columns with an ellipsis; minimum is 10', () => {
    const m = sample();
    m.session.goal = 'x'.repeat(100);
    const l30 = outline(m, { columns: 30 });
    expect(l30.every((l) => l.text.length <= 30)).toBe(true);
    expect(must(l30[0], `l30[0]`).text.length).toBe(30);
    expect(must(l30[0], `l30[0]`).text.endsWith('…')).toBe(true);
    const l3 = outline(m, { columns: 3 });
    expect(l3.every((l) => l.text.length <= 10)).toBe(true);
    expect(must(l3[0], `l3[0]`).text.length).toBe(10);
    expect(must(l3[0], `l3[0]`).text.endsWith('…')).toBe(true);
});
// ---------------- machine ----------------
const peer = (sessionId, name, o = {}) => ({
    sessionId, name, status: 'idle', entrypoint: 'cli', cwd: '/', ...o,
});
test('machine: no peers gives one cc-peer-none node', () => {
    const l = layoutMachine([]);
    expect(l.nodes.length).toBe(1);
    expect(must(l.nodes[0], `l.nodes[0]`).id).toBe('cc-peer-none');
    expect(l.edges).toEqual([]);
});
test('machine: columns sorted by name (case-insensitive) then sessionId', () => {
    const l = layoutMachine([peer('s3', 'beta'), peer('s2', 'Alpha'), peer('s1', 'alpha'), peer('s4', 'Zed')]);
    const heads = l.nodes.filter((n) => n.kind === 'peer' && n.id.startsWith('cc-peer-s'));
    expect(heads.map((n) => n.id)).toEqual(['cc-peer-s1', 'cc-peer-s2', 'cc-peer-s3', 'cc-peer-s4']);
    expect(heads.map((n) => n.x)).toEqual([20, 310, 600, 890]);
    expect(l.edges).toEqual([]);
});
test('machine: header status and map file link; id is made safe', () => {
    const l = layoutMachine([peer('a/b', 'x', { status: 'busy', mapFile: '/m/map.json' }), peer('c', 'y', { status: 'waiting' })]);
    const h = byId(l, 'cc-peer-a_b');
    expect(h.status).toBe('busy');
    expect(h.link).toBe('file:///m/map.json');
    const h2 = byId(l, 'cc-peer-c');
    expect(h2.status).toBe('idle');
    expect(h2.link).toBeUndefined();
});
test('machine: peer without a map gets a -nomap note', () => {
    const l = layoutMachine([peer('p1', 'one')]);
    const nm = l.nodes.find((n) => n.id.endsWith('-nomap'));
    expect(nm).toBeDefined();
    expect(nm.kind).toBe('note');
});
test('machine: peer with a map shows goal, plan and running agents', () => {
    const m = sample();
    const l = layoutMachine([peer('p1', 'one', { map: m })]);
    expect(l.nodes.some((n) => n.id.endsWith('-nomap'))).toBe(false);
    expect(l.nodes.some((n) => n.label.includes('ship it'))).toBe(true);
    const plan = l.nodes.find((n) => n.label === 'Plan 1/2 done');
    expect(plan).toBeDefined();
    expect(plan.status).toBe('in_progress');
    expect(l.nodes.filter((n) => n.kind === 'agent').length).toBe(3);
});
test('machine: plan status completed and pending', () => {
    const done = sample();
    done.tasks = [{ id: 't', subject: 's', status: 'completed' }];
    const none = sample();
    none.tasks = [{ id: 't', subject: 's', status: 'pending' }];
    const a = layoutMachine([peer('p', 'a', { map: done })]).nodes.find((n) => n.label === 'Plan 1/1 done');
    const b = layoutMachine([peer('p', 'a', { map: none })]).nodes.find((n) => n.label === 'Plan 0/1 done');
    expect(a.status).toBe('completed');
    expect(b.status).toBe('pending');
});
test('machine: up to 8 running agents, then a "+N more running" node', () => {
    const m = emptyMap();
    m.agents = Array.from({ length: 11 }, (_, i) => agent('r' + i, { startedAt: i }));
    m.agents.push(agent('done1', { status: 'completed' }));
    const l = layoutMachine([peer('p1', 'one', { map: m })]);
    expect(l.nodes.filter((n) => n.kind === 'agent' && !n.label.includes('more running')).length).toBe(8);
    expect(l.nodes.some((n) => n.label === '+3 more running')).toBe(true);
    m.agents = m.agents.slice(0, 8);
    const l8 = layoutMachine([peer('p1', 'one', { map: m })]);
    expect(l8.nodes.filter((n) => n.kind === 'agent' && !n.label.includes('more running')).length).toBe(8);
    expect(l8.nodes.some((n) => n.label.includes('more running'))).toBe(false);
});
// ---------------- person shapes ----------------
const person = (id, x, y, label = id) => ({
    id, kind: 'person', x, y, w: 100, h: 40, label, tooltip: label,
});
// The margin layoutSession leaves left of / above its first node, derived from the empty map.
const MARGIN = Math.min(...layoutSession(emptyMap(), []).nodes.map((n) => n.x));
test('shapes: no extras returns the very same layout object', () => {
    const l = layoutSession(sample(), []);
    expect(withPersonShapes(l, { nodes: [], edges: [] })).toBe(l);
});
test('shapes: nodes appended after the layout, duplicates by id skipped, edges appended', () => {
    const l = layoutSession(emptyMap(), []);
    const extras = {
        nodes: [person('p1', 700, 30), person('cc-session', 900, 900), person('p2', 760, 30)],
        edges: [{ id: 'pe1', from: 'p1', to: 'cc-session' }],
    };
    const out = withPersonShapes(l, extras);
    expect(out.nodes.map((n) => n.id)).toEqual([...l.nodes.map((n) => n.id), 'p1', 'p2']);
    expect(out.nodes.filter((n) => n.id === 'cc-session').length).toBe(1);
    expect(byId(out, 'cc-session').x).toBe(byId(l, 'cc-session').x);
    expect(out.edges.map((e) => e.id)).toEqual([...l.edges.map((e) => e.id), 'pe1']);
    expect(out.nodes.filter((n) => n.kind === 'person').length).toBe(2);
});
test('shapes: edges-only extras still produce a new layout with the edges', () => {
    const l = layoutSession(sample(), []);
    const out = withPersonShapes(l, { nodes: [], edges: [{ id: 'pe', from: 'cc-session', to: 'cc-plan' }] });
    expect(out.edges.length).toBe(l.edges.length + 1);
});
test('shapes: no negative coordinates leaves positions alone; size = max edge + margin', () => {
    const l = layoutSession(emptyMap(), []);
    const out = withPersonShapes(l, { nodes: [person('p1', 1000, 500)], edges: [] });
    for (const n of l.nodes)
        expect([byId(out, n.id).x, byId(out, n.id).y]).toEqual([n.x, n.y]);
    expect([byId(out, 'p1').x, byId(out, 'p1').y]).toEqual([1000, 500]);
    expect(out.width).toBe(1100 + MARGIN);
    expect(out.height).toBe(540 + MARGIN);
});
test('shapes: negative x shifts only x so the smallest x equals the margin; relative positions kept', () => {
    const l = layoutSession(emptyMap(), []);
    const out = withPersonShapes(l, { nodes: [person('p1', -50, 70)], edges: [] });
    const xs = out.nodes.map((n) => n.x);
    const ys = out.nodes.map((n) => n.y);
    expect(Math.min(...xs)).toBe(MARGIN);
    expect(byId(out, 'p1').x).toBe(MARGIN);
    expect(byId(out, 'p1').y).toBe(70);
    const dx = byId(out, 'cc-user-goal').x - byId(l, 'cc-user-goal').x;
    for (const n of l.nodes)
        expect([byId(out, n.id).x - n.x, byId(out, n.id).y]).toEqual([dx, n.y]);
    expect(Math.min(...ys)).toBe(Math.min(...l.nodes.map((n) => n.y), 70));
    expect(out.width).toBe(Math.max(...out.nodes.map((n) => n.x + n.w)) + MARGIN);
    expect(out.height).toBe(Math.max(...out.nodes.map((n) => n.y + n.h)) + MARGIN);
});
test('shapes: negative y shifts only y; both negative shifts both', () => {
    const l = layoutSession(emptyMap(), []);
    const outY = withPersonShapes(l, { nodes: [person('p1', 800, -30)], edges: [] });
    expect(byId(outY, 'p1').y).toBe(MARGIN);
    expect(byId(outY, 'p1').x).toBe(800);
    expect(byId(outY, 'cc-user-goal').x).toBe(byId(l, 'cc-user-goal').x);
    const shift = byId(outY, 'cc-user-goal').y - byId(l, 'cc-user-goal').y;
    expect(shift).toBe(MARGIN + 30);
    const both = withPersonShapes(l, { nodes: [person('p1', -10, -10)], edges: [] });
    expect([byId(both, 'p1').x, byId(both, 'p1').y]).toEqual([MARGIN, MARGIN]);
    expect(both.height).toBe(Math.max(...both.nodes.map((n) => n.y + n.h)) + MARGIN);
});
test('shapes: inputs are not mutated', () => {
    const l = layoutSession(sample(), []);
    const extras = { nodes: [person('p1', -50, -50)], edges: [{ id: 'pe', from: 'p1', to: 'cc-session' }] };
    const lBefore = JSON.stringify(l);
    const eBefore = JSON.stringify(extras);
    withPersonShapes(l, extras);
    expect(JSON.stringify(l)).toBe(lBefore);
    expect(JSON.stringify(extras)).toBe(eBefore);
});
test('outline: your shapes section after the map lines, tone and ids', () => {
    const m = sample();
    const base = outline(m, { columns: 200 });
    const lines = outline(m, {
        columns: 200,
        extras: { nodes: [person('p1', 0, 0, 'Check logs'), person('p2', 0, 0, '')], edges: [] },
    });
    expect(lines.length).toBe(base.length + 3);
    expect(lines.slice(0, base.length)).toEqual(base);
    const tail = lines.slice(-3);
    expect(tail[0]?.text).toBe('Your shapes');
    expect(tail[0]?.tone).toBe('dim');
    expect(tail[1]).toEqual({ text: '  □ Check logs', nodeId: 'p1', tone: 'normal' });
    expect(tail[2]).toEqual({ text: '  □ (no label)', nodeId: 'p2', tone: 'normal' });
});
test('outline: empty extras equals no extras; long labels are cut to columns', () => {
    const m = sample();
    expect(outline(m, { columns: 60, extras: { nodes: [], edges: [] } })).toEqual(outline(m, { columns: 60 }));
    const long = 'x'.repeat(300);
    const lines = outline(m, { columns: 60, extras: { nodes: [person('p1', 0, 0, long)], edges: [] } });
    const last = must(lines[lines.length - 1], 'last line');
    expect(last.nodeId).toBe('p1');
    expect(last.text.length).toBeLessThanOrEqual(60);
    expect(last.text.startsWith('  □ xxx')).toBe(true);
});
test('layout: agent tooltip carries the report after a blank line, only when set', () => {
    const m = emptyMap();
    m.agents = [agent('a1', { report: 'found 3 bugs' }), agent('a2')];
    const l = layoutSession(m, []);
    expect(byId(l, agentNodeId('a1')).tooltip).toContain('\n\nreport: found 3 bugs');
    expect(byId(l, agentNodeId('a2')).tooltip).not.toContain('report:');
});
test('palette: person style is the same for every status', () => {
    const statuses = [undefined, 'pending', 'in_progress', 'completed', 'running', 'failed', 'stopped', 'busy', 'idle'];
    for (const s of statuses) {
        const st = styleFor('person', s);
        expect([st.fill, st.stroke, st.font, st.dashed, st.rounded, st.bold]).toEqual(['#F8F9FA', '#5F6368', '#202124', false, true, false]);
    }
});
test('svg: person shapes draw their label and an edge to a mod node', () => {
    const base = layoutSession(emptyMap(), []);
    const withShape = withPersonShapes(base, {
        nodes: [person('p1', 700, 40, 'My idea')],
        edges: [{ id: 'pe1', from: 'p1', to: 'cc-session' }],
    });
    const svg = toSvg(withShape, VIEW, OPTS);
    expect(svg).toContain('My idea');
    const arrows = (s) => s.split('marker-end="url(#arr)"').length - 1;
    expect(arrows(svg)).toBe(arrows(toSvg(base, VIEW, OPTS)) + 1);
});
