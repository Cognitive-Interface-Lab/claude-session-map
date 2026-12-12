import { expect, test } from 'claude-code/testing';
import { layoutFlow, pictureFlowOptions } from '../hooks/flow';
import { flowSvg } from '../hooks/flowsvg';
import { FLOW_DIAGRAM_ID, flowCells } from '../hooks/flowdrawio';
import { buildDrawio } from '../hooks/drawio';
import { emptyMap } from '../hooks/model';
const T0 = 1_000_000;
const MIN = 60000;
const NOW = T0 + 10 * MIN;
const VIEW = { zoom: 1, panX: 0, panY: 0, collapsed: [], mode: 'flow' };
const agent = (id, o = {}) => ({
    id, type: 'Explore', description: 'look around', status: 'running', startedAt: T0 + MIN, toolCount: 0, ticks: [], ...o,
});
function sample() {
    const m = emptyMap();
    m.session = {
        ...m.session, name: 'main-session', goal: 'ship it', startedAt: T0, busy: true,
        busySpans: [{ from: T0 + MIN, to: T0 + 3 * MIN }, { from: T0 + 5 * MIN }],
        prompts: [{ at: T0 + MIN, text: 'do the thing' }],
        ticks: [{ at: T0 + 2 * MIN, text: 'Bash: ls' }],
    };
    m.agents = [
        agent('a1', { type: 'worker-one', startedAt: T0 + 2 * MIN, status: 'running', ticks: [{ at: T0 + 3 * MIN, text: 'Read: x' }] }),
        agent('a2', { type: 'done-agent', startedAt: T0 + MIN, endedAt: T0 + 4 * MIN, status: 'completed', report: 'All finished cleanly\nmore' }),
        agent('a3', { type: 'child-agent', parentId: 'a2', startedAt: T0 + 2 * MIN, endedAt: T0 + 3 * MIN, status: 'failed' }),
    ];
    return m;
}
const flowOf = (m) => layoutFlow(m, NOW, pictureFlowOptions([]));
const OPTS = { maxChars: 1e9, title: 'T' };
const count = (s, sub) => s.split(sub).length - 1;
function noRawAngles(svg) {
    for (const m of svg.matchAll(/="([^"]*)"/g))
        expect((m[1] ?? '').includes('<')).toBe(false);
    for (const m of svg.matchAll(/<title>([\s\S]*?)<\/title>/g)) {
        const body = m[1] ?? '';
        expect(body.includes('<')).toBe(false);
        expect(/&(?!(amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);)/.test(body)).toBe(false);
    }
}
// ---------------- flowSvg ----------------
test('flowSvg: an svg with every lane label and the now line', () => {
    const svg = flowSvg(flowOf(sample()), VIEW, OPTS);
    expect(svg.startsWith('<svg')).toBe(true);
    for (const label of ['main-session', 'worker-one', 'done-agent', 'child-agent', 'now'])
        expect(svg.includes(label)).toBe(true);
});
test('flowSvg: every bar and mark carries its tooltip as a title', () => {
    const flow = flowOf(sample());
    const svg = flowSvg(flow, VIEW, OPTS);
    expect(flow.bars.length).toBeGreaterThan(0);
    expect(flow.marks.length).toBeGreaterThan(0);
    const titles = Array.from(svg.matchAll(/<title>([\s\S]*?)<\/title>/g)).map((m) => m[1] ?? '');
    // A tooltip's newlines are escaped, so compare after the same escaping the file uses for attributes.
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
    for (const t of [...flow.bars, ...flow.marks])
        expect(titles.includes(esc(t.tooltip))).toBe(true);
});
test('flowSvg: hostile text never breaks the markup', () => {
    const m = sample();
    m.agents = [agent('x', {
            type: 'T<&>"', description: 'D<&>"', status: 'completed', endedAt: T0 + 4 * MIN, report: 'R<&>" <b>',
            ticks: [{ at: T0 + 2 * MIN, text: 'tick <&>"' }],
        })];
    m.session.name = 'S<&>"';
    m.session.prompts = [{ at: T0 + MIN, text: 'p<&>"' }];
    const svg = flowSvg(flowOf(m), VIEW, OPTS);
    noRawAngles(svg);
    expect(svg.includes('&lt;')).toBe(true);
    expect(svg.includes('<b>')).toBe(false);
});
test('flowSvg: the selected lane gets the band and the outline, nothing is highlighted otherwise', () => {
    const flow = flowOf(sample());
    const plain = flowSvg(flow, VIEW, OPTS);
    expect(plain.includes('#FFF4E5')).toBe(false);
    expect(/<rect[^>]*stroke="#F29900"/.test(plain)).toBe(false);
    const sel = flowSvg(flow, { ...VIEW, selected: 'cc-agent-a2' }, OPTS);
    expect(count(sel, '#FFF4E5')).toBe(1);
    expect(count(sel, '<rect x') > 0 && /<rect[^>]*stroke="#F29900"/.test(sel)).toBe(true);
});
test('flowSvg: running bars animate unless motion is false', () => {
    const flow = flowOf(sample());
    expect(flowSvg(flow, VIEW, OPTS).includes('<animate')).toBe(true);
    expect(flowSvg(flow, VIEW, { ...OPTS, motion: false }).includes('<animate')).toBe(false);
});
test('flowSvg: an ended agent shows its endLabel', () => {
    const flow = flowOf(sample());
    const label = flow.bars.map((b) => b.endLabel).find((l) => l !== undefined);
    expect(label).toBeDefined();
    expect(flowSvg(flow, VIEW, OPTS).includes(label ?? 'MISSING')).toBe(true);
});
function huge() {
    const m = sample();
    m.agents = [];
    for (let i = 0; i < 300; i++) {
        m.agents.push(agent('g' + i, {
            startedAt: T0 + MIN, endedAt: T0 + 2 * MIN, status: 'completed', report: 'report ' + i,
            ticks: Array.from({ length: 20 }, (_, k) => ({ at: T0 + MIN + k * 1000, text: `Bash: command number ${k} of agent ${i}` })),
        }));
    }
    return m;
}
test('flowSvg: never longer than maxChars; degrades, then answers the fallback card', () => {
    const flow = flowOf(huge());
    const full = flowSvg(flow, VIEW, OPTS);
    expect(full.length).toBeGreaterThan(100000);
    for (const cap of [1000, 50000, 200000, full.length - 1, full.length]) {
        const svg = flowSvg(flow, VIEW, { maxChars: cap, title: 'T' });
        expect(svg.length).toBeLessThanOrEqual(cap);
        expect(svg.startsWith('<svg')).toBe(true);
    }
    const card = flowSvg(flow, VIEW, { maxChars: 1000, title: 'T' });
    expect(card.includes('/map drawio')).toBe(true);
    expect(flowSvg(flow, VIEW, { maxChars: full.length, title: 'T' })).toBe(full);
});
// ---------------- flowCells ----------------
test('FLOW_DIAGRAM_ID is cc-flow', () => {
    expect(FLOW_DIAGRAM_ID).toBe('cc-flow');
});
test('flowCells: every id is ours, one bar cell per FlowBar with its tooltip', () => {
    const flow = flowOf(sample());
    const cells = flowCells(flow);
    const ids = Array.from(cells.matchAll(/\bid="([^"]*)"/g)).map((m) => m[1] ?? '');
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids)
        expect(id.startsWith('cc-flow-')).toBe(true);
    for (const bar of flow.bars) {
        const cell = new RegExp(`<UserObject[^>]*\\bid="${bar.id}"[^>]*>`).exec(cells);
        expect(cell).not.toBeNull();
        expect(cell?.[0].includes('tooltip="')).toBe(true);
        expect(cell?.[0].includes(bar.tooltip.split('\n')[0] ?? '')).toBe(true);
    }
});
test('flowCells: links are edges with both points; only a running spawn animates', () => {
    const flow = flowOf(sample());
    const cells = flowCells(flow);
    expect(flow.links.some((l) => l.kind === 'spawn' && l.running)).toBe(true);
    expect(flow.links.some((l) => l.kind === 'spawn' && !l.running)).toBe(true);
    expect(flow.links.some((l) => l.kind === 'report')).toBe(true);
    for (const link of flow.links) {
        const m = new RegExp(`<mxCell[^>]*\\bid="${link.id}"[^>]*>[\\s\\S]*?</mxCell>`).exec(cells);
        expect(m).not.toBeNull();
        const xml = m?.[0] ?? '';
        expect(xml.includes('edge="1"')).toBe(true);
        expect(xml.includes('as="sourcePoint"')).toBe(true);
        expect(xml.includes('as="targetPoint"')).toBe(true);
        expect(xml.includes('flowAnimation=1')).toBe(link.kind === 'spawn' && link.running);
    }
});
test('flowCells: the now line is orange', () => {
    const cells = flowCells(flowOf(sample()));
    const m = /<mxCell[^>]*\bid="cc-flow-now"[^>]*>/.exec(cells);
    expect(m).not.toBeNull();
    expect(m?.[0].includes('#F29900')).toBe(true);
});
// ---------------- look after the real draw.io render ----------------
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
/** One vertex of the Flow page by id: its label (UserObject label or mxCell value), tooltip, style and box. */
function vertex(cells, id) {
    const re = new RegExp(`<UserObject[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</UserObject>|<mxCell[^>]*\\bid="${id}"[^>]*>[\\s\\S]*?</mxCell>`);
    const xml = re.exec(cells)?.[0];
    if (xml === undefined)
        throw new Error('no cell ' + id);
    const pick = (name, from) => unescapeXml(new RegExp(`\\b${name}="([^"]*)"`).exec(from)?.[1] ?? '');
    const head = xml.slice(0, xml.indexOf('>') + 1);
    const geo = /<mxGeometry ([^>]*)>/.exec(xml)?.[1] ?? '';
    const n = (name) => Number(new RegExp(`\\b${name}="([^"]*)"`).exec(geo)?.[1]);
    return {
        label: head.includes('UserObject') ? pick('label', head) : pick('value', head),
        tooltip: pick('tooltip', head),
        style: pick('style', xml.slice(head.length)) || pick('style', head),
        x: n('x'), y: n('y'), w: n('width'), h: n('height'),
    };
}
/** What a person sees in a label: tags gone, entities decoded. */
const visible = (html) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function longDescription() {
    const m = sample();
    m.agents = [agent('long', { type: 'wk', description: 'x'.repeat(200), status: 'completed', endedAt: T0 + 4 * MIN })];
    return m;
}
test('flowCells: a lane label is one line, cut with an ellipsis to its cell, the tooltip keeps the whole text', () => {
    const m = longDescription();
    const flow = flowOf(m);
    const cells = flowCells(flow);
    const i = flow.lanes.findIndex((l) => l.id === 'cc-agent-long');
    expect(i).toBeGreaterThan(-1);
    const lane = flow.lanes[i];
    const cell = vertex(cells, `cc-flow-label-${i}`);
    expect(cell.label.includes('<br')).toBe(false);
    expect(cell.style.includes('whiteSpace=nowrap')).toBe(true);
    expect(cell.style.includes('overflow=hidden')).toBe(true);
    const text = visible(cell.label);
    const max = Math.floor(cell.w / 7);
    expect(text.length).toBeLessThanOrEqual(max);
    expect(text.endsWith('…')).toBe(true);
    expect(cell.label.includes('x'.repeat(200))).toBe(false);
    expect(cell.tooltip.includes('x'.repeat(200))).toBe(true);
    expect(lane?.sublabel).toBe('x'.repeat(200));
});
test('flowCells: a short lane label is whole: mark, label, two spaces, sublabel, no ellipsis', () => {
    const flow = flowOf(sample());
    const cells = flowCells(flow);
    const i = flow.lanes.findIndex((l) => l.id === 'cc-agent-a2');
    const text = visible(vertex(cells, `cc-flow-label-${i}`).label);
    expect(text).toBe('✓ done-agent  look around');
});
test('flowCells: a collapsed lane with hidden agents shows " +N"', () => {
    const m = sample();
    const flow = layoutFlow(m, NOW, pictureFlowOptions(['cc-agent-a2']));
    const i = flow.lanes.findIndex((l) => l.id === 'cc-agent-a2');
    const hidden = flow.lanes[i]?.hidden ?? 0;
    expect(hidden).toBeGreaterThan(0);
    expect(visible(vertex(flowCells(flow), `cc-flow-label-${i}`).label).includes(` +${hidden}`)).toBe(true);
});
test('flowCells: the now line has no value; its label is a vertex in the axis row, centred on the line', () => {
    const flow = flowOf(sample());
    const cells = flowCells(flow);
    const edge = /<mxCell[^>]*\bid="cc-flow-now"[^>]*>/.exec(cells)?.[0] ?? '';
    expect(edge.length).toBeGreaterThan(0);
    // No text on the edge: either no value attribute or an empty one.
    expect(/\bvalue="[^"]/.test(edge)).toBe(false);
    const label = vertex(cells, 'cc-flow-now-label');
    expect(label.label).toBe('now');
    expect(label.style.includes('fontColor=#F29900')).toBe(true);
    expect(label.style.includes('fontSize=11')).toBe(true);
    expect(label.y).toBe(0);
    expect(label.h).toBe(flow.options.axisHeight);
    expect(flow.options.axisHeight).toBe(28);
    expect(label.x + label.w / 2).toBe(flow.nowX);
});
function gappy() {
    const m = emptyMap();
    m.session = { ...m.session, name: 's', startedAt: T0, busy: true, busySpans: [{ from: T0, to: T0 + MIN }, { from: T0 + 6 * MIN }] };
    m.agents = [];
    return m;
}
test('flowCells: a gap cell is vertical, middle-aligned, grey, and holds the gap label', () => {
    const flow = flowOf(gappy());
    expect(flow.gaps.length).toBeGreaterThan(0);
    const cells = flowCells(flow);
    flow.gaps.forEach((gap, i) => {
        const cell = vertex(cells, `cc-flow-gap-${i}`);
        expect(cell.style.includes('horizontal=0')).toBe(true);
        expect(cell.style.includes('verticalAlign=middle')).toBe(true);
        expect(cell.style.includes('fontColor=#80868B')).toBe(true);
        expect(cell.label).toBe(gap.label);
    });
    expect(flow.gaps[0]?.label.endsWith('idle')).toBe(true);
});
test('flowSvg: a gap label is rotated at the column centre, once, with a title that the title-less fallback drops', () => {
    const flow = flowOf(gappy());
    const gap = flow.gaps[0];
    expect(gap).toBeDefined();
    const g = gap ?? { x: 0, w: 0, label: '' };
    const svg = flowSvg(flow, VIEW, OPTS);
    const rotated = Array.from(svg.matchAll(/<text[^>]*rotate\(-90[^>]*>([^<]*)<\/text>/g)).filter((m) => m[1] === g.label);
    expect(rotated.length).toBe(1);
    const tag = /<text[^>]*rotate\(-90[^>]*>/.exec(svg.slice(svg.indexOf('rotate(-90') - 20))?.[0] ?? '';
    expect(Math.abs(Number(/ x="([^"]*)"/.exec(tag)?.[1]) - (g.x + g.w / 2))).toBeLessThan(0.1);
    // No horizontal copy of the label at the top.
    const plain = Array.from(svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)).filter((m) => m[1] === g.label && !m[0].includes('rotate'));
    expect(plain.length).toBe(0);
    expect(svg.includes(`<title>${g.label}</title>`)).toBe(true);
    // Between the title-less and the full length the gap loses its title only.
    const titles = (s) => count(s, '<title>');
    let cap = svg.length - 1;
    let lighter = svg;
    while (cap > 0) {
        const s = flowSvg(flow, VIEW, { maxChars: cap, title: 'T' });
        if (titles(s) < titles(svg) && s.startsWith('<svg') && s.includes('rotate(-90')) {
            lighter = s;
            break;
        }
        cap -= 1;
        if (cap < svg.length - 4000)
            break;
    }
    expect(lighter.length).toBeLessThanOrEqual(cap);
    expect(lighter.includes(`<title>${g.label}</title>`)).toBe(false);
    expect(lighter.includes('rotate(-90')).toBe(true);
});
// ---------------- buildDrawio with the Flow page ----------------
const MAP_LAYOUT = { width: 800, height: 600, nodes: [], edges: [] };
const flowPage = (cells) => ({ id: 'cc-flow', name: 'Flow', cells, width: 1000, height: 400 });
const CELL = '<mxCell id="cc-flow-lane-0" vertex="1" parent="1"><mxGeometry x="0" y="0" width="1" height="1" as="geometry"/></mxCell>';
const PERSON = '<mxCell id="mine-flow" value="keep me" vertex="1" parent="1"><mxGeometry x="1" y="2" width="3" height="4" as="geometry"/></mxCell>';
const model = (cells) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
const diagram = (id, inner, name = 'P') => `<diagram id="${id}" name="${name}">${inner}</diagram>`;
const build = (existing) => buildDrawio(MAP_LAYOUT, { pageName: 'Map', existing: existing ?? null, pages: [flowPage(CELL)] });
test('buildDrawio: the Flow page sits right after cc-map', () => {
    const xml = build();
    expect(xml.includes('<diagram id="cc-flow" name="Flow">')).toBe(true);
    expect(/id="cc-map"[\s\S]*?<\/diagram>\s*<diagram id="cc-flow" name="Flow">/.test(xml)).toBe(true);
    expect(xml.includes('id="cc-flow-lane-0"')).toBe(true);
});
test('buildDrawio: a person cell on the Flow page survives the next build', () => {
    const first = build();
    const edited = first.replace(CELL, CELL + PERSON);
    expect(edited).not.toBe(first);
    const next = build(edited);
    expect(next.includes('id="mine-flow"')).toBe(true);
    expect(count(next, 'id="cc-flow-lane-0"')).toBe(1);
});
test("buildDrawio: a person's own extra page survives", () => {
    const existing = `<mxfile>${build().replace(/^<mxfile[^>]*>|<\/mxfile>$/g, '')}${diagram('mine-page', model(PERSON), 'Mine')}</mxfile>`;
    const next = build(existing);
    expect(next.includes('<diagram id="mine-page" name="Mine">')).toBe(true);
    expect(next.includes('id="mine-flow"')).toBe(true);
});
test('buildDrawio: an unreadable Flow page is kept as cc-flow-unread', () => {
    const broken = '<diagram id="cc-flow" name="Flow">!!not a model!!</diagram>';
    const next = build(`<mxfile>${broken}</mxfile>`);
    expect(next.includes('<diagram id="cc-flow-unread" name="Flow">!!not a model!!</diagram>')).toBe(true);
    expect(next.includes('<diagram id="cc-flow" name="Flow">')).toBe(true);
});
test('buildDrawio: without pages the output is what it was before', () => {
    const a = buildDrawio(MAP_LAYOUT, { pageName: 'Map', existing: null, pages: undefined });
    const b = buildDrawio(MAP_LAYOUT, { pageName: 'Map', existing: null });
    expect(a).toBe(b);
    expect(a.includes('cc-flow')).toBe(false);
});
// ---------------- time labels give way to 'now' ----------------
const NEAR_PX = 40;
function young() {
    const m = emptyMap();
    m.session = { ...m.session, name: 's', startedAt: T0, busy: true, busySpans: [{ from: T0 }] };
    m.agents = [];
    return m;
}
const textsOf = (svg) => Array.from(svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)).map((m) => m[1] ?? '');
/** Layouts at several ages; the first with a label near nowX and one without. */
function fixtures() {
    const flows = [];
    for (let s = 30; s <= 1500; s += 5)
        flows.push(layoutFlow(young(), T0 + s * 1000, pictureFlowOptions([])));
    const isNear = (f) => f.times.some((t) => Math.abs(t.x - f.nowX) < NEAR_PX);
    const near = flows.find(isNear);
    const none = flows.find((f) => f.times.length > 0 && !isNear(f));
    if (near === undefined)
        throw new Error('fixture: no layout has a time label within 40 px of now');
    if (none === undefined)
        throw new Error('fixture: no layout has time labels all clear of now');
    return { near, none };
}
test('time labels near now: the label within 40 px is dropped from the SVG axis, far ones stay, now stays', () => {
    const { near } = fixtures();
    const svg = flowSvg(near, VIEW, OPTS);
    const texts = textsOf(svg);
    const dropped = near.times.filter((t) => Math.abs(t.x - near.nowX) < NEAR_PX);
    const kept = near.times.filter((t) => Math.abs(t.x - near.nowX) >= NEAR_PX);
    expect(dropped.length).toBeGreaterThan(0);
    for (const t of dropped)
        expect(texts.includes(t.label)).toBe(false);
    for (const t of kept)
        expect(texts.includes(t.label)).toBe(true);
    expect(texts.includes('now')).toBe(true);
});
test('time labels near now: no cc-flow-time cell for the near index, cells for the far ones, now label present', () => {
    const { near } = fixtures();
    const cells = flowCells(near);
    near.times.forEach((t, i) => {
        const has = cells.includes(`id="cc-flow-time-${i}"`);
        expect(has).toBe(Math.abs(t.x - near.nowX) >= NEAR_PX);
    });
    expect(cells.includes('id="cc-flow-now-label"')).toBe(true);
});
test('time labels clear of now: every label is drawn in both outputs', () => {
    const { none } = fixtures();
    const texts = textsOf(flowSvg(none, VIEW, OPTS));
    const cells = flowCells(none);
    none.times.forEach((t, i) => {
        expect(texts.includes(t.label)).toBe(true);
        expect(cells.includes(`id="cc-flow-time-${i}"`)).toBe(true);
    });
    expect(texts.includes('now')).toBe(true);
});
