import { expect, test } from 'claude-code/testing';
import { childElements, decodeEntities, diagramModel, diagramRootChildren } from '../hooks/xml';
// Deflated + base64 + URI-encoded mxGraphModel with a person cell "mine1" (same fixture as drawio.test.ts).
const OLD_MAP = 'jZJBDoIwEEVPM0uSOjUeQBRWhpUHKDABtKWkVIXbG5iquCBh13k/8zt/WpCxGVKnuvpiS9IgzyBjZ63nkxli0hpQNCXIEyAKQARMVtTdrIpOOWr9lgbTtBSanko/iOmdqAMUhoJCztOwesOMgn1K1pB3I6D4bxi5Qq5eTelrJpJJTU1VB8M9I9VzWX09f0EAk5BlLq89uSy/UeEX2YoievTkosoqzY5a5dOKJzHTJaBgSQAetAd5zAEP1XQYPgQw+cJFzLDFLYtZTLyY8oN+Lz0n+vsIbw==';
function must(v, what) {
    if (v === undefined)
        throw new Error(`expected ${what} to exist`);
    return v;
}
/** A list that must be present: fails clearly on null or undefined. */
function list(v, what) {
    if (v === null || v === undefined)
        throw new Error(`expected ${what} to be a list, got ${String(v)}`);
    return v;
}
/** The one <diagram> page of a one-page file. */
function pageOf(diagramXml) {
    const file = `<mxfile>${diagramXml}</mxfile>`;
    return must(childElements(file, 'mxfile').find((el) => el.name === 'diagram'), 'a diagram page');
}
/** The old three-step chain, exactly as drawio.ts rootCells runs it after the one-pass read declines. */
function oldChain(page) {
    const model = diagramModel(page);
    if (model === null)
        return null;
    const root = childElements(model, 'mxGraphModel').find((el) => el.name === 'root');
    return root ? childElements(root.raw, 'root') : null;
}
function direct(diagramXml) {
    return diagramRootChildren(pageOf(diagramXml));
}
function same(diagramXml) {
    const page = pageOf(diagramXml);
    const got = diagramRootChildren(page);
    expect(got).toBeDefined();
    expect(got).toEqual(oldChain(page));
}
const wrap = (cells, rootOpen = '<root>', rootClose = '</root>') => `<diagram id="p" name="Page-1"><mxGraphModel dx="1" dy="2">${rootOpen}${cells}${rootClose}</mxGraphModel></diagram>`;
test('empty root gives an empty list', () => {
    const got = direct(wrap(''));
    expect(got).toEqual([]);
    same(wrap(''));
});
test('self-closing root gives an empty list', () => {
    expect(direct(wrap('', '<root/>', ''))).toEqual([]);
    same(wrap('', '<root/>', ''));
});
test('one cell: name, attrs, raw, inner, offsets', () => {
    const xml = wrap('<mxCell id="0"/>');
    const got = list(direct(xml), 'cells');
    expect(got.length).toBe(1);
    const cell = must(got[0], 'first cell');
    expect(cell.name).toBe('mxCell');
    expect(cell.attrs).toEqual({ id: '0' });
    expect(cell.raw).toBe('<mxCell id="0"/>');
    expect(cell.inner).toBe('');
    expect(cell.start).toBe('<root>'.length);
    expect(cell.end).toBe('<root>'.length + cell.raw.length);
    same(xml);
});
test('many cells keep document order', () => {
    const cells = Array.from({ length: 40 }, (_, i) => `<mxCell id="c${i}" value="v${i}"/>`).join('');
    const got = list(direct(wrap(cells)), 'cells');
    expect(got.map((c) => c.attrs.id)).toEqual(Array.from({ length: 40 }, (_, i) => `c${i}`));
    same(wrap(cells));
});
test('nested mxGeometry stays inside its cell, not listed as a child', () => {
    const cells = '<mxCell id="a" vertex="1"><mxGeometry x="1" y="2" width="3" height="4" as="geometry"/></mxCell>' +
        '<mxCell id="b" edge="1"><mxGeometry relative="1" as="geometry"><mxPoint x="1" y="1"/></mxGeometry></mxCell>';
    const got = list(direct(wrap(cells)), 'cells');
    expect(got.map((c) => c.name)).toEqual(['mxCell', 'mxCell']);
    expect(must(got[0], 'a').inner).toBe('<mxGeometry x="1" y="2" width="3" height="4" as="geometry"/>');
    expect(must(got[1], 'b').inner).toContain('<mxPoint x="1" y="1"/>');
    same(wrap(cells));
});
test('UserObject wrappers and person-added cells', () => {
    const cells = '<mxCell id="0"/><mxCell id="1" parent="0"/>' +
        '<UserObject label="Goal &lt;b&gt;x&lt;/b&gt;" id="cc-user-goal"><mxCell style="s" vertex="1" parent="1"><mxGeometry as="geometry"/></mxCell></UserObject>' +
        '<mxCell id="mine1" value="mine" vertex="1" parent="1"/>';
    const got = list(direct(wrap(cells)), 'cells');
    expect(got.map((c) => c.name)).toEqual(['mxCell', 'mxCell', 'UserObject', 'mxCell']);
    expect(must(got[2], 'wrapper').attrs.label).toBe('Goal <b>x</b>');
    expect(must(got[3], 'person').attrs.id).toBe('mine1');
    same(wrap(cells));
});
test('odd whitespace, comments, single quotes and valueless attributes', () => {
    const xml = '<diagram\n\tid = \'p\'\r\n>\n <!-- c1 -->\n<mxGraphModel  a="1" >\n  <?pi x?>\n<root >\n' +
        "  <!-- inside --><mxCell\n id = 'x'\tvalue =  \"q\" flag />\n  <mxCell id='y' ></mxCell >\n</root\n>\n</mxGraphModel>\n</diagram >";
    const got = list(direct(xml), 'cells');
    expect(got.map((c) => c.attrs.id)).toEqual(['x', 'y']);
    expect(must(got[0], 'x').attrs).toEqual({ id: 'x', value: 'q', flag: '' });
    same(xml);
});
test('names with dash, underscore, colon, dot and digits survive', () => {
    const xml = wrap('<my-el_1:a.b id="n1" data-x_y:z.w9="v"/><X2 id="n2"></X2>');
    const got = list(direct(xml), 'cells');
    expect(got.map((c) => c.name)).toEqual(['my-el_1:a.b', 'X2']);
    expect(must(got[0], 'first').attrs).toEqual({ id: 'n1', 'data-x_y:z.w9': 'v' });
    same(xml);
});
test('only the first mxGraphModel and its first root count', () => {
    const xml = '<diagram><mxGraphModel><root><mxCell id="first"/></root><root><mxCell id="second-root"/></root></mxGraphModel>' +
        '<mxGraphModel><root><mxCell id="second-model"/></root></mxGraphModel></diagram>';
    const got = list(direct(xml), 'cells');
    expect(got.map((c) => c.attrs.id)).toEqual(['first']);
    same(xml);
});
test('compressed diagram: undefined, and the old chain still reads it', () => {
    const xml = `<diagram id="map" name="m">${OLD_MAP}</diagram>`;
    const page = pageOf(xml);
    expect(diagramRootChildren(page)).toBeUndefined();
    const chain = list(oldChain(page), 'cells from the compressed page');
    expect(chain.some((c) => c.attrs.id === 'mine1')).toBe(true);
});
test('undecodable text diagram: undefined from the one-pass read, null from the chain', () => {
    const page = pageOf('<diagram>not compressed at all</diagram>');
    expect(diagramRootChildren(page)).toBeUndefined();
    expect(oldChain(page)).toBeNull();
});
test('no root: null when a model is present, empty or self-closing', () => {
    for (const xml of [
        '<diagram><mxGraphModel></mxGraphModel></diagram>',
        '<diagram><mxGraphModel/></diagram>',
        '<diagram><mxGraphModel><other/></mxGraphModel></diagram>',
    ]) {
        const page = pageOf(xml);
        expect(diagramRootChildren(page)).toBeNull();
        expect(oldChain(page)).toBeNull();
    }
});
test('no model child at all: undefined (the chain then decides)', () => {
    for (const xml of ['<diagram></diagram>', '<diagram/>', '<diagram><root><mxCell id="a"/></root></diagram>']) {
        const page = pageOf(xml);
        expect(diagramRootChildren(page)).toBeUndefined();
        expect(oldChain(page)).toBeNull();
    }
});
test('root that is not a direct child of the model is not a root', () => {
    const xml = '<diagram><mxGraphModel><wrap><root><mxCell id="a"/></root></wrap></mxGraphModel></diagram>';
    const page = pageOf(xml);
    expect(diagramRootChildren(page)).toBeNull();
    expect(oldChain(page)).toBeNull();
});
test('entities in attribute values are decoded as before', () => {
    const xml = wrap('<mxCell id="e" value="a &amp; b &lt;i&gt; &quot;q&quot; &#39;s&#39; &#x27;t&#x27;" tip="plain"/>');
    const got = list(direct(xml), 'cells');
    expect(must(got[0], 'cell').attrs.value).toBe('a & b <i> "q" \'s\' \'t\'');
    expect(must(got[0], 'cell').attrs.tip).toBe('plain');
    same(xml);
});
test('decodeEntities: no ampersand is returned unchanged, entities decoded, unknown left alone', () => {
    expect(decodeEntities('plain text 1 < 2')).toBe('plain text 1 < 2');
    expect(decodeEntities('')).toBe('');
    expect(decodeEntities('&amp;&lt;&gt;&quot;&#39;&#x27;&#X27;&apos;')).toBe('&<>"\'\'\'\'');
    expect(decodeEntities('&bogus; &#0; &#x110000; & alone')).toBe('&bogus; &#0; &#x110000; & alone');
    expect(decodeEntities('&amp;lt;')).toBe('&lt;');
});
// ---- generative: one pass vs the old chain ---------------------------------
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
test('generative: 2000 random diagrams agree with the old chain', () => {
    const rand = rng(20261212);
    const pick = (xs) => must(xs[Math.floor(rand() * xs.length)], 'a pick');
    const ws = ['', ' ', '\n', '\t ', '\r\n  '];
    const values = ['', 'plain', 'a &amp; b', '&lt;b&gt;x&lt;/b&gt;', '&quot;q&quot;', '&#39;s&#39;', '&#x27;t&#x27;', 'ünï', 'x>y'];
    const names = ['mxCell', 'UserObject', 'object', 'my-el', 'a_b', 'ns:el', 'v1.2', 'X9'];
    const attrNames = ['id', 'value', 'label', 'style', 'parent', 'data-k', 'a_b', 'ns:x', 'v.1'];
    const attrs = () => {
        const n = Math.floor(rand() * 4);
        let out = '';
        for (let i = 0; i < n; i++) {
            const q = rand() < 0.5 ? '"' : "'";
            let v = pick(values);
            if (q === "'")
                v = v.replace(/'/g, '');
            else
                v = v.replace(/"/g, '');
            out += `${pick(ws) || ' '}${pick(attrNames)}${pick(ws)}=${pick(ws)}${q}${v}${q}`;
        }
        return out;
    };
    const geometry = () => {
        const k = rand();
        if (k < 0.4)
            return `<mxGeometry x="1" y="2"${pick(ws)}as="geometry"/>`;
        if (k < 0.7)
            return `<mxGeometry relative="1" as="geometry"><mxPoint x="3" y="4"/><Array as="points"><mxPoint x="1"/></Array></mxGeometry>`;
        return '<!-- note --><mxCell id="inner"></mxCell>';
    };
    const cell = () => {
        const name = pick(names);
        const a = attrs();
        const k = rand();
        if (k < 0.35)
            return `<${name}${a}${pick(ws)}/>`;
        if (k < 0.6)
            return `<${name}${a}>${pick(ws)}</${name}${pick(ws)}>`;
        if (name === 'UserObject' || name === 'object') {
            return `<${name}${a}>${pick(ws)}<mxCell vertex="1">${geometry()}</mxCell>${pick(ws)}</${name}>`;
        }
        return `<${name}${a}>${pick(ws)}${geometry()}${pick(ws)}</${name}>`;
    };
    let nulls = 0;
    let empties = 0;
    let populated = 0;
    for (let n = 0; n < 2000; n++) {
        const count = Math.floor(rand() * 8);
        let cells = '';
        for (let i = 0; i < count; i++)
            cells += pick(ws) + (rand() < 0.1 ? '<!-- c -->' : '') + cell();
        const kind = rand();
        let model;
        if (kind < 0.08)
            model = `<mxGraphModel${attrs()}>${pick(ws)}</mxGraphModel>`;
        else if (kind < 0.16)
            model = `<mxGraphModel${attrs()}/>`;
        else if (kind < 0.26)
            model = `<mxGraphModel${attrs()}><root${pick(ws)}/></mxGraphModel>`;
        else
            model = `<mxGraphModel${attrs()}>${pick(ws)}<root${attrs()}>${cells}${pick(ws)}</root${pick(ws)}>${pick(ws)}</mxGraphModel>`;
        const xml = `<diagram${attrs()}>${pick(ws)}${model}${pick(ws)}</diagram>`;
        const page = pageOf(xml);
        const got = diagramRootChildren(page);
        // Plain comparison per diagram (fast); the matcher only runs on a mismatch, to show the diagram.
        if (got === undefined || JSON.stringify(got) !== JSON.stringify(oldChain(page))) {
            expect({ xml, got }).toEqual({ xml, got: oldChain(page) });
        }
        if (got === null)
            nulls++;
        else if (got !== undefined && got.length === 0)
            empties++;
        else
            populated++;
    }
    // The generator really exercised all three outcomes.
    expect(nulls).toBeGreaterThan(100);
    expect(empties).toBeGreaterThan(100);
    expect(populated).toBeGreaterThan(1000);
});
