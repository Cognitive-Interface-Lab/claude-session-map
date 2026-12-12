import { expect, test } from 'claude-code/testing';
import { formatElapsed, layoutFlow, pictureFlowOptions, textFlowOptions } from '../hooks/flow';
import { flowText } from '../hooks/flowtext';
import { agentNodeId } from '../hooks/layout';
import { emptyMap } from '../hooks/model';
function must(v, what) {
    if (v === undefined)
        throw new Error(`expected ${what} to exist`);
    return v;
}
const MIN = 60_000;
const T0 = 1_700_000_000_000;
const EPS = 1e-6;
const agent = (id, o = {}) => ({
    id, type: 'Explore', description: 'look around', status: 'running', startedAt: T0, toolCount: 0, ticks: [], ...o,
});
const laneOf = (f, id) => must(f.lanes.find((l) => l.id === id), `lane ${id}`);
const barsOf = (f, lane) => f.bars.filter((b) => b.lane === lane);
const near = (a, b) => Math.abs(a - b) < 1e-3;
const lineOf = (lines, id) => must(lines.find((l) => l.nodeId === id), `line ${id}`);
// A session that has been busy since T0, still running: no idle stretch anywhere.
function base(agents = []) {
    const m = emptyMap();
    m.session = { ...m.session, id: 's1', name: 'main', goal: 'ship it', startedAt: T0, busy: true, busySpans: [{ from: T0 }] };
    m.agents = agents;
    return m;
}
const OPTS = pictureFlowOptions([]);
function deepFreeze(v) {
    if (typeof v !== 'object' || v === null || Object.isFrozen(v))
        return;
    Object.freeze(v);
    for (const k of Object.values(v))
        deepFreeze(k);
}
// --- formatElapsed / options ---
test('formatElapsed: minutes, hours, floors', () => {
    expect(formatElapsed(0)).toBe('0m');
    expect(formatElapsed(59_999)).toBe('0m');
    expect(formatElapsed(MIN)).toBe('1m');
    expect(formatElapsed(59 * MIN + 59_000)).toBe('59m');
    expect(formatElapsed(80 * MIN)).toBe('1h20m');
    expect(formatElapsed(120 * MIN)).toBe('2h');
    expect(formatElapsed(60 * MIN)).toBe('1h');
});
test('pictureFlowOptions and textFlowOptions follow the contract', () => {
    expect(pictureFlowOptions(['x'])).toEqual({
        collapsed: ['x'], labelWidth: 240, trackWidth: 900, laneHeight: 30, axisHeight: 28, gapWidth: 28, minBar: 3, foldIdleMs: 120000, minSpanMs: 60000, laneBudget: 16,
    });
    const t = textFlowOptions([], 100);
    expect(t.labelWidth).toBe(28); // round(30) clamped to 28
    expect(t.trackWidth).toBe(100 - 28 - 1 - 20); // endRoom round(20) leaves room for a report after the track
    expect([t.laneHeight, t.axisHeight, t.gapWidth, t.minBar, t.foldIdleMs, t.minSpanMs]).toEqual([1, 1, 1, 1, 120000, 60000]);
    expect(t.laneBudget).toBe(16);
    const narrow = textFlowOptions([], 20);
    expect(narrow.labelWidth).toBe(14); // round(6) clamped up
    expect(narrow.trackWidth).toBe(10); // max(10, 20 - 14 - 1 - 8)
    const mid = textFlowOptions([], 80);
    expect(mid.labelWidth).toBe(24);
    expect(mid.trackWidth).toBe(80 - 24 - 1 - 16); // endRoom round(16)
    const wide = textFlowOptions([], 200);
    expect(wide.labelWidth).toBe(28); // clamped down
    expect(wide.trackWidth).toBe(200 - 28 - 1 - 24); // endRoom clamped to 24
});
// --- lanes ---
function treeMap() {
    return base([
        agent('a3', { startedAt: T0 + 2 * MIN }),
        agent('a2', { parentId: 'a1', startedAt: T0 + 3 * MIN }),
        agent('a1', { startedAt: T0 + 1 * MIN }),
        agent('a4', { parentId: 'ghost', startedAt: T0 + 4 * MIN }),
        agent('a5', { parentId: 'a1', startedAt: T0 + 3 * MIN }), // ties a2 on startedAt: id breaks it
    ]);
}
test('lanes: session first, depth-first, siblings by startedAt then id, orphan is a root', () => {
    const f = layoutFlow(treeMap(), T0 + 10 * MIN, OPTS);
    expect(f.lanes.map((l) => l.id)).toEqual([
        'cc-session', agentNodeId('a1'), agentNodeId('a2'), agentNodeId('a5'), agentNodeId('a3'), agentNodeId('a4'),
    ]);
    expect(f.lanes.map((l) => l.depth)).toEqual([0, 1, 2, 2, 1, 1]);
    f.lanes.forEach((l, i) => expect(l.y).toBe(OPTS.axisHeight + i * OPTS.laneHeight));
    expect(f.lanes.every((l) => l.hidden === 0)).toBe(true);
    expect(f.width).toBe(OPTS.labelWidth + OPTS.trackWidth);
    expect(f.height).toBe(OPTS.axisHeight + 6 * OPTS.laneHeight);
    expect(f.trackX).toBe(OPTS.labelWidth);
});
test('collapsed agent keeps its lane, hides descendants, reports the count', () => {
    const f = layoutFlow(treeMap(), T0 + 10 * MIN, pictureFlowOptions([agentNodeId('a1')]));
    expect(f.lanes.map((l) => l.id)).toEqual(['cc-session', agentNodeId('a1'), agentNodeId('a3'), agentNodeId('a4')]);
    expect(laneOf(f, agentNodeId('a1')).hidden).toBe(2);
    expect(f.height).toBe(OPTS.axisHeight + 4 * OPTS.laneHeight);
    expect(f.bars.some((b) => b.lane === agentNodeId('a2'))).toBe(false);
});
test('collapsed session shows only the session lane, hidden = agent count', () => {
    const f = layoutFlow(treeMap(), T0 + 10 * MIN, pictureFlowOptions(['cc-session']));
    expect(f.lanes.map((l) => l.id)).toEqual(['cc-session']);
    expect(f.lanes[0]?.hidden).toBe(5);
    expect(f.bars.every((b) => b.lane === 'cc-session')).toBe(true);
    expect(f.links).toEqual([]);
});
// --- bars, marks, links ---
test('bars: session turns and agent runs, running flags, minBar, ids', () => {
    const m = base([
        agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 6 * MIN, status: 'completed', report: 'all good' }),
        agent('a2', { startedAt: T0 + 7 * MIN }),
        agent('a3', { startedAt: T0 + 8 * MIN, endedAt: T0 + 8 * MIN + 1000, status: 'failed', report: 'boom' }),
    ]);
    m.session.busySpans = [{ from: T0, to: T0 + 5 * MIN }, { from: T0 + 6 * MIN }];
    const f = layoutFlow(m, T0 + 10 * MIN, OPTS);
    expect(f.bars.every((b) => b.id.startsWith('cc-flow-'))).toBe(true);
    const s = barsOf(f, 'cc-session');
    expect(s).toHaveLength(2);
    expect(s.every((b) => b.status === 'busy')).toBe(true);
    expect(s.filter((b) => b.running)).toHaveLength(1);
    expect(must(s.find((b) => !b.running), 'closed turn').w).toBeGreaterThan(0);
    const a1 = barsOf(f, agentNodeId('a1'));
    expect(a1).toHaveLength(1);
    expect(a1[0]?.running).toBe(false);
    expect(a1[0]?.status).toBe('completed');
    expect(a1[0]?.endLabel).toBe('all good');
    const a2 = must(barsOf(f, agentNodeId('a2'))[0], 'a2 bar');
    expect(a2.running).toBe(true);
    expect(a2.endLabel).toBeUndefined();
    // right end of a running bar is now
    expect(near(a2.x + a2.w, f.nowX)).toBe(true);
    const a3 = must(barsOf(f, agentNodeId('a3'))[0], 'a3 bar');
    expect(a3.w).toBeGreaterThanOrEqual(OPTS.minBar);
    for (const b of f.bars)
        expect(b.w).toBeGreaterThanOrEqual(OPTS.minBar);
});
test('endLabel: first line of the report, 80 max with an ellipsis', () => {
    const long = 'x'.repeat(100);
    const m = base([
        agent('a1', { status: 'completed', endedAt: T0 + MIN, report: 'first line\nsecond line' }),
        agent('a2', { status: 'completed', endedAt: T0 + MIN, report: long + '\nmore' }),
        agent('a3', { status: 'completed', endedAt: T0 + MIN, report: 'y'.repeat(80) }),
    ]);
    const f = layoutFlow(m, T0 + 5 * MIN, OPTS);
    expect(barsOf(f, agentNodeId('a1'))[0]?.endLabel).toBe('first line');
    expect(barsOf(f, agentNodeId('a2'))[0]?.endLabel).toBe('x'.repeat(79) + '…');
    expect(barsOf(f, agentNodeId('a3'))[0]?.endLabel).toBe('y'.repeat(80));
});
test('marks: prompts and session ticks on the session lane, agent ticks on their lanes, none for hidden agents', () => {
    const m = base([
        agent('a1', { startedAt: T0 + MIN, ticks: [{ at: T0 + 2 * MIN, text: 'Bash: ls' }] }),
        agent('a2', { parentId: 'a1', startedAt: T0 + MIN, ticks: [{ at: T0 + 3 * MIN, text: 'Read: x' }] }),
    ]);
    m.session.prompts = [{ at: T0 + 10_000, text: 'hello' }];
    m.session.ticks = [{ at: T0 + 4 * MIN, text: 'Edit: y' }];
    const f = layoutFlow(m, T0 + 10 * MIN, OPTS);
    const marks = (lane) => f.marks.filter((k) => k.lane === lane);
    expect(marks('cc-session').map((k) => k.kind).sort()).toEqual(['prompt', 'tool']);
    expect(marks(agentNodeId('a1'))).toHaveLength(1);
    expect(marks(agentNodeId('a1'))[0]?.kind).toBe('tool');
    expect(marks(agentNodeId('a2'))).toHaveLength(1);
    const folded = layoutFlow(m, T0 + 10 * MIN, pictureFlowOptions([agentNodeId('a1')]));
    expect(folded.marks.some((k) => k.lane === agentNodeId('a2'))).toBe(false);
    expect(folded.marks.some((k) => k.lane === agentNodeId('a1'))).toBe(true);
});
test('links: spawn parent to child at its start, report child to parent at its end', () => {
    const m = base([
        agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 6 * MIN, status: 'completed', report: 'ok' }),
        agent('a2', { parentId: 'a1', startedAt: T0 + 3 * MIN }),
    ]);
    const f = layoutFlow(m, T0 + 10 * MIN, OPTS);
    const a1 = agentNodeId('a1');
    const a2 = agentNodeId('a2');
    const find = (kind, from, to) => f.links.find((l) => l.kind === kind && l.from === from && l.to === to);
    const spawn1 = must(find('spawn', 'cc-session', a1), 'root spawn');
    const spawn2 = must(find('spawn', a1, a2), 'child spawn');
    const report1 = must(find('report', a1, 'cc-session'), 'root report');
    expect(spawn1.running).toBe(false);
    expect(spawn2.running).toBe(true);
    expect(near(spawn1.x, must(barsOf(f, a1)[0], 'a1 bar').x)).toBe(true);
    expect(near(spawn2.x, must(barsOf(f, a2)[0], 'a2 bar').x)).toBe(true);
    const a1bar = must(barsOf(f, a1)[0], 'a1 bar');
    expect(near(report1.x, a1bar.x + a1bar.w)).toBe(true);
    // the running child has not reported
    expect(f.links.some((l) => l.kind === 'report' && l.from === a2)).toBe(false);
});
// --- time ---
test('time axis: no folds on an old session ends nowX at the track end; labels from 0m, spaced, increasing', () => {
    const f = layoutFlow(base(), T0 + 25 * MIN, OPTS);
    expect(f.gaps).toEqual([]);
    expect(near(f.nowX, f.trackX + OPTS.trackWidth)).toBe(true);
    expect(f.times[0]).toEqual({ x: f.trackX, label: '0m' });
    const minGap = Math.max(7, OPTS.trackWidth / 10);
    for (let i = 1; i < f.times.length; i++) {
        expect(f.times[i].x - f.times[i - 1].x).toBeGreaterThanOrEqual(minGap - EPS);
    }
    expect(f.times.length).toBeGreaterThan(1);
});
test('young session (30 s old) is not stretched; one older than minSpanMs fills the track', () => {
    const f = layoutFlow(base(), T0 + 30_000, OPTS);
    expect(f.gaps).toEqual([]);
    expect(near(f.nowX, f.trackX + OPTS.trackWidth / 2)).toBe(true);
    const run = must(barsOf(f, 'cc-session')[0], 'turn bar');
    expect(near(run.x, f.trackX)).toBe(true);
    expect(near(run.x + run.w, f.nowX)).toBe(true);
    const older = layoutFlow(base(), T0 + MIN + 1000, OPTS);
    expect(near(older.nowX, older.trackX + OPTS.trackWidth)).toBe(true);
});
function idleMap() {
    const m = base([
        agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 8 * MIN, status: 'completed', report: 'done' }),
    ]);
    m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 50 * MIN }];
    return m;
}
test('a 40-minute idle stretch folds to exactly gapWidth and is labelled', () => {
    const f = layoutFlow(idleMap(), T0 + 60 * MIN, OPTS);
    expect(f.gaps).toHaveLength(1);
    const gap = must(f.gaps[0], 'gap');
    expect(gap.w).toBe(OPTS.gapWidth);
    expect(gap.label).toBe('40m idle');
    const [first, second] = barsOf(f, 'cc-session').sort((a, b) => a.x - b.x);
    const a = must(first, 'first turn');
    const b = must(second, 'second turn');
    // 20 active minutes share the track minus the fold
    expect(near(a.w, (10 / 20) * (OPTS.trackWidth - OPTS.gapWidth))).toBe(true);
    expect(near(gap.x, a.x + a.w)).toBe(true);
    expect(near(b.x - (a.x + a.w), OPTS.gapWidth)).toBe(true);
    expect(near(f.nowX, f.trackX + OPTS.trackWidth)).toBe(true);
    // time labels never fall inside the fold
    for (const t of f.times)
        expect(t.x > gap.x + EPS && t.x < gap.x + gap.w - EPS).toBe(false);
});
test('an idle stretch of exactly foldIdleMs is not folded', () => {
    const m = base();
    m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 12 * MIN }];
    expect(layoutFlow(m, T0 + 20 * MIN, OPTS).gaps).toEqual([]);
    m.session.busySpans = [{ from: T0, to: T0 + 10 * MIN }, { from: T0 + 12 * MIN + 1000 }];
    expect(layoutFlow(m, T0 + 20 * MIN, OPTS).gaps).toHaveLength(1);
});
// --- purity ---
test('purity: deep-frozen inputs lay out and render without mutation, same answer twice', () => {
    const m = treeMap();
    m.session.prompts = [{ at: T0 + 1000, text: 'go' }];
    m.session.ticks = [{ at: T0 + 2000, text: 'Bash: ls' }];
    const opts = textFlowOptions(['cc-nothing'], 80);
    deepFreeze(m);
    deepFreeze(opts);
    const a = layoutFlow(m, T0 + 10 * MIN, opts);
    const b = layoutFlow(m, T0 + 10 * MIN, opts);
    expect(a).toEqual(b);
    deepFreeze(a);
    expect(flowText(a, 80)).toEqual(flowText(b, 80));
});
// --- generative ---
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function randomMap(seed) {
    const r = rng(seed);
    const span = Math.floor((1 + r() * 180) * MIN);
    const now = T0 + span;
    const at = () => T0 + Math.floor(r() * span);
    const m = base();
    const spans = [];
    let cursor = T0;
    while (cursor < now && spans.length < 8) {
        const from = cursor + Math.floor(r() * 40 * MIN);
        if (from >= now)
            break;
        const to = from + Math.floor(r() * 15 * MIN);
        if (to >= now) {
            spans.push({ from });
            break;
        }
        spans.push({ from, to });
        cursor = to + 1000;
    }
    m.session.busySpans = spans;
    m.session.prompts = Array.from({ length: Math.floor(r() * 4) }, () => ({ at: at(), text: 'p' }));
    m.session.ticks = Array.from({ length: Math.floor(r() * 4) }, () => ({ at: at(), text: 't' }));
    const n = Math.floor(r() * 8);
    m.agents = Array.from({ length: n }, (_, i) => {
        const start = at();
        const ended = r() < 0.6;
        const end = ended ? Math.min(now, start + Math.floor(r() * 20 * MIN)) : undefined;
        return agent('g' + i, {
            parentId: i > 0 && r() < 0.5 ? 'g' + Math.floor(r() * i) : undefined,
            startedAt: start,
            endedAt: end,
            status: ended ? 'completed' : 'running',
            ticks: Array.from({ length: Math.floor(r() * 3) }, () => ({ at: Math.min(now, start + Math.floor(r() * 10 * MIN)), text: 'x' })),
        });
    });
    return { map: m, now };
}
test('generative: every x inside the track, bars clear of folds, folds sized, labels ordered', () => {
    for (let seed = 1; seed <= 60; seed++) {
        const { map, now } = randomMap(seed);
        const o = pictureFlowOptions([]);
        const f = layoutFlow(map, now, o);
        const lo = f.trackX - EPS;
        const hi = f.trackX + o.trackWidth + EPS;
        const ctx = `seed ${seed}`;
        expect([ctx, f.nowX >= lo && f.nowX <= hi]).toEqual([ctx, true]);
        for (const b of f.bars) {
            expect([ctx, b.id, b.x >= lo && b.x <= hi]).toEqual([ctx, b.id, true]);
            expect([ctx, b.id, b.w >= o.minBar - EPS]).toEqual([ctx, b.id, true]);
            // a bar never covers a fold (a bar widened to minBar may touch its edge)
            if (b.w > o.minBar + EPS) {
                for (const g of f.gaps) {
                    expect([ctx, b.id, b.x + b.w <= g.x + 1e-3 || b.x >= g.x + g.w - 1e-3]).toEqual([ctx, b.id, true]);
                }
            }
        }
        for (const k of f.marks)
            expect([ctx, k.id, k.x >= lo && k.x <= hi]).toEqual([ctx, k.id, true]);
        for (const l of f.links)
            expect([ctx, l.id, l.x >= lo && l.x <= hi]).toEqual([ctx, l.id, true]);
        for (const g of f.gaps) {
            expect(g.w).toBe(o.gapWidth);
            expect(g.x >= lo && g.x + g.w <= hi).toBe(true);
        }
        const gaps = [...f.gaps].sort((a, b) => a.x - b.x);
        for (let i = 1; i < gaps.length; i++)
            expect(gaps[i].x >= gaps[i - 1].x + gaps[i - 1].w - 1e-3).toBe(true);
        // lane bars, ordered by x, run left to right
        for (const lane of f.lanes) {
            const xs = barsOf(f, lane.id).map((b) => b.x);
            expect(xs).toEqual([...xs].sort((a, b) => a - b));
        }
        expect(f.times[0]).toEqual({ x: f.trackX, label: '0m' });
        const minGap = Math.max(7, o.trackWidth / 10);
        for (let i = 1; i < f.times.length; i++) {
            expect([ctx, f.times[i].x - f.times[i - 1].x >= minGap - EPS]).toEqual([ctx, true]);
        }
        for (const t of f.times) {
            for (const g of f.gaps)
                expect([ctx, t.x > g.x + EPS && t.x < g.x + g.w - EPS]).toEqual([ctx, false]);
        }
        expect(f.width).toBe(o.labelWidth + o.trackWidth);
        expect(f.height).toBe(o.axisHeight + f.lanes.length * o.laneHeight);
    }
});
// --- flowText ---
const COLS = 80;
const textOf = (m, now, collapsed = []) => {
    const o = textFlowOptions(collapsed, COLS);
    return { lines: flowText(layoutFlow(m, now, o), COLS), o };
};
test('flowText: axis line, one line per lane, nodeIds, width bound', () => {
    const m = base([
        agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 3 * MIN, status: 'completed', report: 'ok' }),
        agent('a2', { parentId: 'a1', startedAt: T0 + 2 * MIN }),
    ]);
    const { lines, o } = textOf(m, T0 + 6 * MIN);
    expect(lines).toHaveLength(1 + 3);
    expect(lines[0]?.tone).toBe('dim');
    expect(lines[0]?.text).toContain('0m');
    expect(lines.slice(1).map((l) => l.nodeId)).toEqual(['cc-session', agentNodeId('a1'), agentNodeId('a2')]);
    for (const l of lines)
        expect(l.text.length).toBeLessThanOrEqual(COLS);
    // label column: indent per depth, then a mark and the label
    const label = (id) => lineOf(lines, id).text.slice(0, o.labelWidth);
    expect(label('cc-session').startsWith('●')).toBe(true);
    expect(label('cc-session')).toContain('main');
    expect(label(agentNodeId('a1')).startsWith('  ✓')).toBe(true);
    expect(label(agentNodeId('a2')).startsWith('    ▶')).toBe(true);
    expect(label(agentNodeId('a2'))).toContain('Explore');
});
test('flowText: bars drawn with ━, agent bars start with ├ and end with their mark, endLabel after a space', () => {
    const m = base([
        agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 3 * MIN, status: 'completed', report: 'ok' }),
        agent('a2', { startedAt: T0 + 2 * MIN }),
        agent('a3', { startedAt: T0 + MIN, endedAt: T0 + 4 * MIN, status: 'failed', report: 'bad' }),
        agent('a4', { startedAt: T0 + MIN, endedAt: T0 + 4 * MIN, status: 'stopped', report: 'cut' }),
    ]);
    m.session.prompts = [{ at: T0 + 30_000, text: 'hello' }];
    const { lines, o } = textOf(m, T0 + 8 * MIN);
    const track = (id) => lineOf(lines, id).text.slice(o.labelWidth);
    const ended = (id, mark, tail) => {
        const t = track(agentNodeId(id)).trim();
        expect(t.startsWith('├')).toBe(true);
        expect(t).toContain('━');
        expect(t.endsWith(`${mark} ${tail}`)).toBe(true);
    };
    ended('a1', '✓', 'ok');
    ended('a3', '✗', 'bad');
    ended('a4', '■', 'cut');
    const running = track(agentNodeId('a2')).trim();
    expect(running.startsWith('├')).toBe(true);
    expect(running.endsWith('▶')).toBe(true);
    const session = track('cc-session');
    expect(session).toContain('━');
    expect(session).toContain('●');
    // the session turn is drawn with plain bars, never an agent-style start
    expect(session.trim().startsWith('├')).toBe(false);
});
test('flowText: tones follow status', () => {
    const m = base([
        agent('r', { startedAt: T0 + MIN }),
        agent('c', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'completed' }),
        agent('f', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'failed' }),
        agent('s', { startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'stopped' }),
    ]);
    const { lines } = textOf(m, T0 + 5 * MIN);
    expect(lineOf(lines, agentNodeId('r')).tone).toBe('active');
    expect(lineOf(lines, agentNodeId('c')).tone).toBe('done');
    expect(lineOf(lines, agentNodeId('f')).tone).toBe('failed');
    expect(lineOf(lines, agentNodeId('s')).tone).toBe('dim');
    expect(lineOf(lines, 'cc-session').tone).toBe('active');
    const idle = base();
    idle.session.busy = false;
    idle.session.busySpans = [{ from: T0, to: T0 + MIN }];
    expect(lineOf(textOf(idle, T0 + 2 * MIN).lines, 'cc-session').tone).toBe('normal');
});
test('flowText: collapsed lane shows +N; marks idle and busy session', () => {
    const m = base([agent('a1'), agent('a2', { parentId: 'a1' }), agent('a3', { parentId: 'a1' })]);
    const { lines } = textOf(m, T0 + 5 * MIN, [agentNodeId('a1')]);
    expect(lines).toHaveLength(1 + 2);
    expect(lineOf(lines, agentNodeId('a1')).text).toContain(' +2');
    expect(lines.some((l) => l.nodeId === agentNodeId('a2'))).toBe(false);
    const idle = base();
    idle.session.busy = false;
    idle.session.busySpans = [{ from: T0, to: T0 + MIN }];
    expect(lineOf(textOf(idle, T0 + 2 * MIN).lines, 'cc-session').text.startsWith('○')).toBe(true);
});
test('flowText: a fold is drawn with ┆ and lines still fit the width', () => {
    const { lines } = textOf(idleMap(), T0 + 60 * MIN);
    expect(lineOf(lines, 'cc-session').text).toContain('┆');
    for (const l of lines)
        expect(l.text.length).toBeLessThanOrEqual(COLS);
});
test('flowText: no line exceeds columns, even with long labels and reports at narrow widths', () => {
    const long = 'z'.repeat(200);
    const m = base([
        agent('a1', { type: long, description: long, startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'completed', report: long }),
        agent('a2', { parentId: 'a1', type: long, startedAt: T0 + 90_000, endedAt: T0 + 5 * MIN, status: 'failed', report: long }),
    ]);
    m.session.name = long;
    for (const cols of [30, 50, 80, 120]) {
        const f = layoutFlow(m, T0 + 6 * MIN, textFlowOptions([], cols));
        for (const l of flowText(f, cols))
            expect(l.text.length).toBeLessThanOrEqual(cols);
    }
});
// --- flowText: margin for end labels, label column ---
const COLS100 = 100;
test('flowText: an agent ending at now has its report after its bar, in the right margin', () => {
    const m = base([agent('a1', { startedAt: T0 + MIN, endedAt: T0 + 10 * MIN, status: 'completed', report: 'report text' })]);
    const o = textFlowOptions([], COLS100);
    const lines = flowText(layoutFlow(m, T0 + 10 * MIN, o), COLS100);
    const track = lineOf(lines, agentNodeId('a1')).text.slice(o.labelWidth);
    expect(track).toContain('✓ report text');
    expect(track.indexOf('report text')).toBeGreaterThanOrEqual(o.trackWidth);
    expect(track.trimEnd().endsWith('report text')).toBe(true);
});
test('flowText: a report may run over a fold on its own lane only; other lanes keep their ┆', () => {
    const m = idleMap(); // session busy 0-10m, 40m idle, busy 50-60m; a1 ends at 8m, before the fold
    const long = 'this report is long enough to run past the fold';
    m.agents = [
        agent('a1', { startedAt: T0 + 2 * MIN, endedAt: T0 + 8 * MIN, status: 'completed', report: long }),
        agent('a2', { startedAt: T0 + 55 * MIN }),
    ];
    const o = textFlowOptions([], COLS100);
    const lines = flowText(layoutFlow(m, T0 + 60 * MIN, o), COLS100);
    const session = lineOf(lines, 'cc-session').text;
    const fold = session.indexOf('┆');
    expect(fold).toBeGreaterThan(o.labelWidth);
    const a1 = lineOf(lines, agentNodeId('a1')).text;
    expect(a1).toContain(long);
    expect(a1.indexOf(long)).toBeLessThan(fold); // the text starts before the fold and covers it
    expect(a1.indexOf(long) + long.length).toBeGreaterThan(fold + 1);
    expect(a1.slice(o.labelWidth)).not.toContain('┆');
    expect(lineOf(lines, agentNodeId('a2')).text[fold]).toBe('┆');
    expect(lineOf(lines, agentNodeId('a2')).text.slice(o.labelWidth)).toContain('▶');
});
test('flowText: a long sublabel is cut with an ellipsis after the label, dropped when under 4 characters fit', () => {
    const o = textFlowOptions([], COLS100);
    expect(o.labelWidth).toBe(28);
    const desc = 'abcdefghijklmnopqrstuvwxyz';
    const labelOf = (type) => {
        const m = base([agent('a1', { type, description: desc })]);
        return lineOf(flowText(layoutFlow(m, T0 + 5 * MIN, o), COLS100), agentNodeId('a1')).text.slice(0, o.labelWidth);
    };
    // base = indent 2 + mark + space + label; room = labelWidth - 1 = 27
    expect(labelOf('Explore')).toBe('  ▶ Explore abcdefghijklmn…'.padEnd(28)); // 15 cells left: 14 chars + …
    const fits4 = 'T'.repeat(17); // base 21, 5 cells left: 4 chars + …
    expect(labelOf(fits4)).toBe(`  ▶ ${fits4} abcd…`.padEnd(28));
    const drops = 'T'.repeat(18); // base 22, 4 cells left: only 3 chars + … would fit, so none
    expect(labelOf(drops)).toBe(`  ▶ ${drops}`.padEnd(28));
});
test('flowText: the folded count keeps priority over the sublabel', () => {
    const o = textFlowOptions([agentNodeId('a1')], COLS100);
    const m = base([
        agent('a1', { type: 'Explore', description: 'abcdefghijklmnopqrstuvwxyz' }),
        agent('a2', { parentId: 'a1' }),
    ]);
    const label = lineOf(flowText(layoutFlow(m, T0 + 5 * MIN, o), COLS100), agentNodeId('a1')).text.slice(0, o.labelWidth);
    expect(label.startsWith('  ▶ Explore +1 ')).toBe(true);
    expect(label).toContain('…');
});
test('flowText: generative, no line exceeds columns across widths 30-140 with long reports and labels', () => {
    const r = rng(7);
    for (let cols = 30; cols <= 140; cols++) {
        const long = 'w'.repeat(40 + Math.floor(r() * 200));
        const m = base([
            agent('a1', { type: long, description: long, startedAt: T0 + MIN, endedAt: T0 + 10 * MIN, status: 'completed', report: long }),
            agent('a2', { parentId: 'a1', type: long, startedAt: T0 + 90_000, endedAt: T0 + 4 * MIN, status: 'failed', report: long + '\n' + long }),
            agent('a3', { startedAt: T0 + 5 * MIN }),
        ]);
        m.session.name = long;
        m.session.goal = long;
        m.session.busySpans = [{ from: T0, to: T0 + 2 * MIN }, { from: T0 + 30 * MIN }];
        const f = layoutFlow(m, T0 + 40 * MIN, textFlowOptions([], cols));
        for (const l of flowText(f, cols))
            expect([cols, l.text.length <= cols]).toEqual([cols, true]);
    }
});
// --- lane budget: old finished work folds into one lane ---
const EARLIER = 'cc-flow-earlier';
const NOW_B = T0 + 60 * MIN;
const inf = () => ({ ...pictureFlowOptions([]), laneBudget: Number.POSITIVE_INFINITY });
const withBudget = (n) => ({ ...pictureFlowOptions([]), laneBudget: n });
const agentLanes = (f) => f.lanes.filter((l) => l.id !== 'cc-session' && l.id !== EARLIER);
const pad = (i) => String(i).padStart(2, '0');
// 20 finished roots r00..r19 ending in reverse id order (r19 ended first), plus one running root.
function manyRoots() {
    const agents = [];
    for (let i = 0; i < 20; i++) {
        const status = i === 19 ? 'failed' : i === 17 ? 'stopped' : 'completed';
        agents.push(agent(`r${pad(i)}`, {
            status, startedAt: T0 + MIN, endedAt: T0 + (40 - i) * MIN,
            ticks: [{ at: T0 + 2 * MIN, text: 'Bash: x' }], report: 'done\nmore',
        }));
    }
    agents.push(agent('live', { startedAt: T0 + 5 * MIN }));
    return base(agents);
}
test('laneBudget: 20 finished + 1 running at budget 16 folds the 5 oldest-ended into one lane', () => {
    const f = layoutFlow(manyRoots(), NOW_B, withBudget(16));
    expect(f.lanes.map((l) => l.id).slice(0, 2)).toEqual(['cc-session', EARLIER]);
    const foldedIds = ['r19', 'r18', 'r17', 'r16', 'r15'];
    for (const id of foldedIds)
        expect(f.lanes.some((l) => l.id === agentNodeId(id))).toBe(false);
    expect(agentLanes(f).length).toBe(16);
    const lane = laneOf(f, EARLIER);
    expect(lane.depth).toBe(1);
    expect(lane.label).toBe('5 earlier agents');
    expect(lane.sublabel).toBe('✓ 3 ✗ 1 ■ 1');
    expect(lane.status).toBe('completed');
    expect(lane.hidden).toBe(0);
    expect(lane.tooltip).toContain('The tree view lists them all.');
    f.lanes.forEach((l, i) => expect(near(l.y, OPTS.axisHeight + i * OPTS.laneHeight)).toBe(true));
    const bars = barsOf(f, EARLIER);
    expect(bars.length).toBe(5);
    expect(bars.map((b) => b.status).sort()).toEqual(['completed', 'completed', 'completed', 'failed', 'stopped']);
    for (const b of bars) {
        expect(b.running).toBe(false);
        expect(b.endLabel).toBeUndefined();
        expect(b.id.startsWith('cc-flow-')).toBe(true);
    }
    expect(new Set(f.bars.map((b) => b.id)).size).toBe(f.bars.length);
    // no marks or links reference a folded agent's lane
    const gone = new Set(foldedIds.map(agentNodeId));
    expect(f.marks.filter((k) => gone.has(k.lane))).toEqual([]);
    expect(f.links.filter((k) => gone.has(k.from) || gone.has(k.to))).toEqual([]);
    expect(f.marks.some((k) => k.lane === EARLIER)).toBe(false);
    expect(f.links.some((k) => k.from === EARLIER || k.to === EARLIER)).toBe(false);
});
test('laneBudget: the axis, idle folds, nowX and times match the unbudgeted layout', () => {
    const m = manyRoots();
    m.session.busySpans = [{ from: T0, to: T0 + 3 * MIN }];
    m.agents.push(agent('late', { startedAt: T0 + 50 * MIN, endedAt: T0 + 51 * MIN, status: 'completed' }));
    const a = layoutFlow(m, NOW_B, withBudget(16));
    const b = layoutFlow(m, NOW_B, inf());
    expect(a.lanes.some((l) => l.id === EARLIER)).toBe(true);
    expect(a.nowX).toBe(b.nowX);
    expect(a.times).toEqual(b.times);
    expect(a.gaps).toEqual(b.gaps);
    expect(a.trackX).toBe(b.trackX);
    expect(a.width).toBe(b.width);
});
test('laneBudget: Infinity never folds; nothing to fold equals the Infinity layout', () => {
    const f = layoutFlow(manyRoots(), NOW_B, inf());
    expect(f.lanes.some((l) => l.id === EARLIER)).toBe(false);
    expect(agentLanes(f).length).toBe(21);
    // only running agents: budget 1 cannot fold anything
    const m = base([agent('a', { startedAt: T0 }), agent('b', { startedAt: T0 + MIN }), agent('c', { parentId: 'a', startedAt: T0 + MIN })]);
    const tight = layoutFlow(m, NOW_B, withBudget(1));
    expect(tight.lanes.some((l) => l.id === EARLIER)).toBe(false);
    expect(tight.lanes).toEqual(layoutFlow(m, NOW_B, inf()).lanes);
    expect(tight.bars).toEqual(layoutFlow(m, NOW_B, inf()).bars);
});
test('laneBudget: a subtree with a running child never folds, even when old', () => {
    const m = base([
        agent('old', { status: 'completed', startedAt: T0, endedAt: T0 + MIN }),
        agent('oldkid', { parentId: 'old', status: 'running', startedAt: T0 + 30 * MIN }),
        agent('fin1', { status: 'completed', startedAt: T0 + 10 * MIN, endedAt: T0 + 12 * MIN }),
        agent('fin2', { status: 'completed', startedAt: T0 + 11 * MIN, endedAt: T0 + 13 * MIN }),
    ]);
    const f = layoutFlow(m, NOW_B, withBudget(0));
    expect(f.lanes.some((l) => l.id === agentNodeId('old'))).toBe(true);
    expect(f.lanes.some((l) => l.id === agentNodeId('oldkid'))).toBe(true);
    expect(f.lanes.some((l) => l.id === agentNodeId('fin1'))).toBe(false);
    expect(laneOf(f, EARLIER).label).toBe('2 earlier agents');
    expect(laneOf(f, EARLIER).sublabel).toBe('✓ 2');
});
test('laneBudget: a finished nested subtree folds whole; n = 1 label is singular', () => {
    const m = base([
        agent('p', { status: 'completed', startedAt: T0, endedAt: T0 + 5 * MIN }),
        agent('c', { parentId: 'p', status: 'failed', startedAt: T0 + MIN, endedAt: T0 + 2 * MIN }),
        agent('gc', { parentId: 'c', status: 'stopped', startedAt: T0 + MIN, endedAt: T0 + 2 * MIN }),
        agent('live', { startedAt: T0 + 6 * MIN }),
    ]);
    const f = layoutFlow(m, NOW_B, withBudget(1));
    for (const id of ['p', 'c', 'gc'])
        expect(f.lanes.some((l) => l.id === agentNodeId(id))).toBe(false);
    expect(laneOf(f, EARLIER).label).toBe('3 earlier agents');
    expect(laneOf(f, EARLIER).sublabel).toBe('✓ 1 ✗ 1 ■ 1');
    expect(barsOf(f, EARLIER).length).toBe(3);
    const one = layoutFlow(base([
        agent('x', { status: 'stopped', startedAt: T0, endedAt: T0 + MIN }),
        agent('live', { startedAt: T0 + 2 * MIN }),
    ]), NOW_B, withBudget(1));
    expect(laneOf(one, EARLIER).label).toBe('1 earlier agent');
    expect(laneOf(one, EARLIER).sublabel).toBe('■ 1');
});
test('laneBudget: ties on the latest end fold by root start then id; unknown parent is a root', () => {
    const m = base([
        agent('b', { status: 'completed', startedAt: T0 + 2 * MIN, endedAt: T0 + 9 * MIN }),
        agent('a', { status: 'completed', startedAt: T0 + 2 * MIN, endedAt: T0 + 9 * MIN }),
        agent('z', { status: 'completed', startedAt: T0 + MIN, endedAt: T0 + 9 * MIN }),
        agent('g', { parentId: 'ghost', status: 'completed', startedAt: T0 + 3 * MIN, endedAt: T0 + 9 * MIN }),
    ]);
    const f = layoutFlow(m, NOW_B, withBudget(2));
    // fold order: z (earliest start), a, b, g -> z and a fold, b and g stay
    expect(agentLanes(f).map((l) => l.id)).toEqual([agentNodeId('b'), agentNodeId('g')]);
    expect(laneOf(f, EARLIER).label).toBe('2 earlier agents');
});
test('laneBudget: generative, budget holds unless all remaining subtrees run; every agent is a lane or a folded bar once', () => {
    for (let seed = 1; seed <= 80; seed++) {
        const r = rng(seed);
        const n = Math.floor(r() * 40);
        const agents = [];
        for (let i = 0; i < n; i++) {
            const roll = r();
            const parentId = i > 0 && roll < 0.55 ? `g${Math.floor(r() * i)}` : roll > 0.95 ? 'ghost' : undefined;
            const st = r();
            const status = st < 0.2 ? 'running' : st < 0.6 ? 'completed' : st < 0.8 ? 'failed' : 'stopped';
            const startedAt = T0 + Math.floor(r() * 30) * MIN;
            agents.push(agent(`g${i}`, {
                ...(parentId !== undefined ? { parentId } : {}), status, startedAt,
                ...(status !== 'running' ? { endedAt: startedAt + Math.floor(r() * 20) * MIN } : {}),
                ticks: [{ at: startedAt, text: 'Bash: x' }],
            }));
        }
        const budget = Math.floor(r() * 31);
        const f = layoutFlow(base(agents), NOW_B, withBudget(budget));
        const ctx = `seed ${seed} budget ${budget}`;
        const byId = new Map(agents.map((a) => [a.id, a]));
        const rootOf = (a) => {
            const p = a.parentId !== undefined ? byId.get(a.parentId) : undefined;
            return p === undefined ? a : rootOf(p);
        };
        const hasLane = (a) => f.lanes.some((l) => l.id === agentNodeId(a.id));
        const earlierBars = barsOf(f, EARLIER);
        const foldedAgents = agents.filter((a) => !hasLane(a));
        // every agent is a lane or a bar on the earlier lane, exactly once
        expect([ctx, earlierBars.length]).toEqual([ctx, foldedAgents.length]);
        expect([ctx, f.lanes.some((l) => l.id === EARLIER)]).toEqual([ctx, foldedAgents.length > 0]);
        // a subtree folds whole: all lanes or none
        for (const a of agents)
            expect([ctx, a.id, hasLane(a)]).toEqual([ctx, a.id, hasLane(rootOf(a))]);
        // a folded agent has no mark or link
        const goneIds = new Set(foldedAgents.map((a) => agentNodeId(a.id)));
        expect([ctx, f.marks.filter((k) => goneIds.has(k.lane)).length]).toEqual([ctx, 0]);
        expect([ctx, f.links.filter((k) => goneIds.has(k.from) || goneIds.has(k.to)).length]).toEqual([ctx, 0]);
        // a subtree with a running agent never folds
        for (const a of foldedAgents) {
            const root = rootOf(a);
            expect([ctx, a.id, agents.filter((x) => rootOf(x) === root).every((x) => x.status !== 'running')]).toEqual([ctx, a.id, true]);
        }
        // budget holds unless every remaining subtree has a running agent
        if (agentLanes(f).length > budget) {
            const remaining = new Set(agents.filter(hasLane).map(rootOf));
            for (const root of remaining) {
                expect([ctx, root.id, agents.some((x) => rootOf(x) === root && x.status === 'running')]).toEqual([ctx, root.id, true]);
            }
        }
        // the axis does not depend on the budget
        const inf2 = layoutFlow(base(agents), NOW_B, inf());
        expect([ctx, f.nowX, f.times, f.gaps]).toEqual([ctx, inf2.nowX, inf2.times, inf2.gaps]);
    }
});
// --- time axis across enormous folds ---
const NOW_REAL = Date.UTC(2026, 11, 12);
// A session whose startedAt is near the epoch while all activity is at real time: the lead-in is one fold of ~55 years.
function epochMap() {
    const m = emptyMap();
    m.session = {
        ...m.session, id: 's1', name: 'main', goal: 'ship it', startedAt: 1, busy: true,
        busySpans: [{ from: NOW_REAL - 30 * MIN, to: NOW_REAL - 20 * MIN }, { from: NOW_REAL - 19 * MIN }],
    };
    m.agents = [agent('a1', { startedAt: NOW_REAL - 5 * MIN })];
    return m;
}
function timed(fn) {
    const t = Date.now();
    const out = fn();
    return { out, ms: Date.now() - t };
}
for (const [name, o] of [['picture', pictureFlowOptions([])], ['text80', textFlowOptions([], 80)]]) {
    test(`epoch-start session (${name}): lays out fast, one idle gap, labels on the track and outside the fold`, () => {
        const { out: f, ms } = timed(() => layoutFlow(epochMap(), NOW_REAL, o));
        expect(ms).toBeLessThan(250);
        expect(f.gaps.length).toBeGreaterThanOrEqual(1);
        expect(f.times.length).toBeGreaterThan(0);
        for (const t of f.times)
            expect(t.x >= f.trackX - EPS && t.x <= f.trackX + o.trackWidth + EPS).toBe(true);
        for (const t of f.times)
            for (const g of f.gaps)
                expect(t.x > g.x + EPS && t.x < g.x + g.w - EPS).toBe(false);
    });
}
test('epoch-start session: exactly one gap, labelled idle', () => {
    const f = layoutFlow(epochMap(), NOW_REAL, pictureFlowOptions([]));
    expect(f.gaps).toHaveLength(1);
    expect(must(f.gaps[0], 'gap').label.endsWith('idle')).toBe(true);
});
test('epoch-start session rendered by flowText at 80 columns is fast and within width', () => {
    const o = textFlowOptions([], 80);
    const { out: lines, ms } = timed(() => flowText(layoutFlow(epochMap(), NOW_REAL, o), 80));
    expect(ms).toBeLessThan(250);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines)
        expect(l.text.length).toBeLessThanOrEqual(80);
});
// --- label values are whole multiples of one step ---
function labelMs(label) {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?$/.exec(label);
    if (m === null || label === '')
        throw new Error(`unparseable label ${label}`);
    return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * MIN;
}
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
function expectAxisRules(f, o, ctx) {
    const minGap = Math.max(7, o.trackWidth / 10);
    expect(f.times.length).toBeGreaterThan(0);
    for (let i = 1; i < f.times.length; i++) {
        expect([ctx, f.times[i].x - f.times[i - 1].x >= minGap - EPS]).toEqual([ctx, true]);
    }
    for (const t of f.times) {
        for (const g of f.gaps)
            expect([ctx, t.x > g.x + EPS && t.x < g.x + g.w - EPS]).toEqual([ctx, false]);
    }
    const vals = f.times.map((t) => labelMs(t.label));
    for (let i = 1; i < vals.length; i++)
        expect([ctx, vals[i] > vals[i - 1]]).toEqual([ctx, true]);
    if (vals.length >= 2) {
        const diffs = vals.slice(1).map((v, i) => v - vals[i]);
        // A label skipped for spacing leaves a diff of several steps, so the step is the gcd of the diffs,
        // not the smallest diff; it must be a real step (at least one minute) and every label a multiple of it.
        const step = diffs.reduce(gcd);
        expect([ctx, step >= MIN]).toEqual([ctx, true]);
        for (const v of vals)
            expect([ctx, v % step]).toEqual([ctx, 0]);
    }
}
function foldMap(idles) {
    const m = base();
    const spans = [];
    let cursor = T0;
    for (const idle of idles) {
        spans.push({ from: cursor, to: cursor + 10 * MIN });
        cursor = cursor + 10 * MIN + idle * MIN;
    }
    spans.push({ from: cursor });
    m.session.busySpans = spans;
    return { map: m, now: cursor + 15 * MIN };
}
test('label values: whole multiples of one step on hand-built maps with 0, 1 and 3 folds', () => {
    const cases = [[], [40], [5, 90, 300], [3, 3, 600]];
    for (const idles of cases) {
        for (const o of [pictureFlowOptions([]), textFlowOptions([], 80)]) {
            const { map, now } = foldMap(idles);
            const f = layoutFlow(map, now, o);
            expect(f.gaps.length).toBe(idles.filter((i) => i * MIN > o.foldIdleMs).length);
            expectAxisRules(f, o, `idles ${idles.join(',')} width ${o.trackWidth}`);
            if (f.times[0]?.x === f.trackX)
                expect(f.times[0].label).toBe('0m');
        }
    }
});
test('label values: whole multiples of one step on seeded generative maps', () => {
    for (let seed = 101; seed < 141; seed++) {
        const { map, now } = randomMap(seed);
        const o = pictureFlowOptions([]);
        const f = layoutFlow(map, now, o);
        expect(f.times[0]).toEqual({ x: f.trackX, label: '0m' });
        expectAxisRules(f, o, `seed ${seed}`);
    }
});
