import { expect, test } from 'claude-code/testing';
import { inflateRaw } from '../hooks/inflate';
import { childElements, decodeEntities, diagramModel, escapeAttr, stripHtml } from '../hooks/xml';
import { buildDrawio, readPersonCells, readUserCells } from '../hooks/drawio';
// Narrows a possibly-undefined value (indexed or optional lookup) for the strict typecheck.
// Fails the test with a clear message instead of a bare TypeError.
function must(v, what) {
    if (v === undefined)
        throw new Error(`expected ${what} to exist`);
    return v;
}
// Fixtures: generated once with Node, `zlib.deflateRawSync(Buffer.from(text), opts).toString('base64')`.
// empty: '' | short: 'hello world' | stored: 'stored block text' with {level:0}
// fixed: 'aaaaaaaaaabbbbbbbbbb' with {strategy: Z_FIXED}
// long: '<root>' + 200 x `<cell id="i" value="item i%7"/>` + '</root>' (dynamic/repetitive)
// OLD_MAP: deflateRaw(encodeURIComponent(<mxGraphModel> with person cell "mine1" and cc-user-goal "Old goal &lt;b&gt;x&lt;/b&gt;"</mxGraphModel>))
const EMPTY = 'AwA=';
const SHORT = 'y0jNyclXKM8vykkBAA==';
const STORED = 'AREA7v9zdG9yZWQgYmxvY2sgdGV4dA==';
const FIXED = 'S0yEgSQ4AAA=';
const LONG = 'fdhNSqRBEAbhqzR9ATPrv0C9izi9EHoQBsfzC66sQGKdq4f+GuKtx3/v7x/Pj6+3+/3y9ufpGtfL58v9/+3p+vZx+3uJ68OPY57HPI7lPJbjWM9jPY7tPLbj2M9jP47jPI7jOI2yjLKNkmGWTMNkMU1W42TTn6YbKIeKpoqWiraJSpiopIlK0a+tmqg0E5VuojJUNFW0VLRNVEP/QGmiWkxUq4lqM1HtJqpDRVNFS0XbRC1M1NJErZioVRO1ZqLWTdSGiqaKloq2iXqYqKeJejFRrybqzUS9m6gPFU0VLRVtE40w0UgTjWKiUU00molGN9EYKpoqWiraJpqaClNbYWosTK2FqbkwtRemB4MWw9RkmNoMS5thaTMsbYalzbC0GZY2w9JmWNoMS5thaTNsbYatzbC1GbY2w9Zm2NoMW5thazNsbYatzZCh0ZCh1ZCh2ZCh3ZCh4ZCh5ZCh6ZCh7ZCh8ZCh9ZBMeMDY8IAx4gFjxQPGjAeMHc91oRGRLHnCNCOSLQ8YYx4w1jxgzHnA2PPcTRoTyaIHjElPmPZEMuoJ06JIZj1g7HouQo2KZNkDxrQHjG0PGOOeMC2LZN4Tpm2RDHzAWPiAMfEBY+MDxsgHjJUPGDOfMG2MZOgT5i8TTH3A2PqAMfYBY+0Dxtzn84S/TzD4CfMXCiY/YdobyegHjNUPGLOfDy/aHMnwB4zlDxjTnzDtjmT8E+blwfznk5KXBwcAYFwAgHECAMYNABhHAGFeHpwBhHl5cAgAxiUAGKcAYNwCgHEMAMY1wFdALw/uAcK8PLgIAOMkAIybADCOAsC4Cvi+6eXBXQAYhwFhXh6cBoT9Vh4P3w/6Xw==';
const OLD_MAP = 'jZJBDoIwEEVPM0uSOjUeQBRWhpUHKDABtKWkVIXbG5iquCBh13k/8zt/WpCxGVKnuvpiS9IgzyBjZ63nkxli0hpQNCXIEyAKQARMVtTdrIpOOWr9lgbTtBSanko/iOmdqAMUhoJCztOwesOMgn1K1pB3I6D4bxi5Qq5eTelrJpJJTU1VB8M9I9VzWX09f0EAk5BlLq89uSy/UeEX2YoievTkosoqzY5a5dOKJzHTJaBgSQAetAd5zAEP1XQYPgQw+cJFzLDFLYtZTLyY8oN+Lz0n+vsIbw==';
function bytesOf(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++)
        out[i] = bin.charCodeAt(i);
    return out;
}
function inflateText(b64) {
    return new TextDecoder('utf-8').decode(inflateRaw(bytesOf(b64)));
}
function node(id, over = {}) {
    return { id, kind: 'task', x: 10, y: 20, w: 100, h: 40, label: id, tooltip: 'tip ' + id, ...over };
}
function layout(nodes, edges = []) {
    return { width: 800, height: 600, nodes, edges };
}
const BASE = layout([
    node('cc-user-goal', { kind: 'goal', label: 'Ship <it> & "go"\nsecond line' }),
    node('cc-user-note', { kind: 'note', label: 'a note' }),
    node('cc-t1', { label: 'Task 1', sublabel: 'sub <1>', hiddenChildren: 3, link: 'https://x.test/?a=1&b=2' }),
], [{ id: 'cc-e1', from: 'cc-user-goal', to: 'cc-t1' }]);
const page = (id, inner, name = 'P') => `<diagram id="${id}" name="${name}">${inner}</diagram>`;
const model = (cells) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
const PERSON = '<mxCell id="mine1" value="keep me" vertex="1" parent="1"><mxGeometry x="1" y="2" width="3" height="4" as="geometry"/></mxCell>';
// ---- inflate ----
test('inflateRaw decodes empty, short, fixed, stored and dynamic-block streams', async () => {
    expect(inflateText(EMPTY)).toBe('');
    expect(inflateText(SHORT)).toBe('hello world');
    expect(inflateText(STORED)).toBe('stored block text');
    expect(inflateText(FIXED)).toBe('aaaaaaaaaabbbbbbbbbb');
    const long = inflateText(LONG);
    expect(long.startsWith('<root><cell id="0" value="item 0"/>')).toBe(true);
    expect(long.endsWith('<cell id="199" value="item 3"/></root>')).toBe(true);
    expect(long.length).toBe('<root></root>'.length + Array.from({ length: 200 }, (_, i) => `<cell id="${i}" value="item ${i % 7}"/>`).join('').length);
});
test('inflateRaw throws an inflate: error on invalid block type', async () => {
    let err;
    try {
        inflateRaw(new Uint8Array([0xff, 0xff]));
    }
    catch (e) {
        err = e;
    }
    expect(err instanceof Error).toBe(true);
    expect(err.message.startsWith('inflate:')).toBe(true);
});
// ---- xml ----
test('escapeAttr', async () => {
    expect(escapeAttr(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapeAttr('a\nb\tc\rd')).toBe('a&#10;b&#9;cd');
});
test('decodeEntities: named, numeric, hex, unknown left alone', async () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&apos;')).toBe(`&<>"'`);
    expect(decodeEntities('a&nbsp;b').length).toBe(3);
    expect(decodeEntities('&#65;&#x42;&#x63;')).toBe('ABc');
    expect(decodeEntities('&bogus; &amp;')).toBe('&bogus; &');
});
test('stripHtml', async () => {
    expect(stripHtml('a<br>b</div>c</p>d</li>e')).toBe('a\nb\nc\nd\ne');
    expect(stripHtml('<b>bold</b> &lt;x&gt;')).toBe('bold <x>');
    expect(stripHtml('a&nbsp;b')).toBe('a b');
    expect(stripHtml('a   <br>b  ')).toBe('a\nb');
    expect(stripHtml('a<br><br><br><br>b')).toBe('a\n\nb');
    expect(stripHtml('  \n x \n ')).toBe('x');
});
test('childElements: direct children only, raw spans, decoded attrs', async () => {
    const xml = '<a><b x="1&amp;2"><c/></b><d/><e>t</e></a>';
    const kids = childElements(xml, 'a');
    expect(kids.map((k) => k.name)).toEqual(['b', 'd', 'e']);
    expect(must(kids[0], `kids[0]`).raw).toBe('<b x="1&amp;2"><c/></b>');
    expect(must(kids[0], `kids[0]`).attrs.x).toBe('1&2');
    expect(must(kids[1], `kids[1]`).raw).toBe('<d/>');
    expect(must(kids[2], `kids[2]`).inner).toBe('t');
});
test('childElements: nested same-name tags, > in quoted value, skipped comments/PI/CDATA', async () => {
    const nested = childElements('<r><p id="1"><p id="2"></p></p><p id="3"/></r>', 'r');
    expect(nested.length).toBe(2);
    expect(must(nested[0], `nested[0]`).raw).toBe('<p id="1"><p id="2"></p></p>');
    expect(must(nested[1], `nested[1]`).attrs.id).toBe('3');
    const q = childElements('<r><c v="a>b" w=\'x>y\'/><d/></r>', 'r');
    expect(q.map((k) => k.name)).toEqual(['c', 'd']);
    expect(must(q[0], `q[0]`).attrs.v).toBe('a>b');
    const skip = childElements('<r><!-- <z/> --><?pi <y/> ?><![CDATA[ <x/> ]]><k/></r>', 'r');
    expect(skip.map((k) => k.name)).toEqual(['k']);
});
test('childElements: missing parent or malformed xml gives [] and never throws', async () => {
    expect(childElements('<a><b/></a>', 'zzz')).toEqual([]);
    expect(childElements('', 'a')).toEqual([]);
    for (const bad of ['<a><b', '<a><b></a', '<a x="1', '<<<>>>', '<a><b x="1></b></a>', '<!-- never closed <a>']) {
        expect(Array.isArray(childElements(bad, 'a'))).toBe(true);
    }
});
test('diagramModel: plain child model, compressed text, undecodable gives null', async () => {
    const plain = must(childElements(`<mxfile>${page('x', model(PERSON))}</mxfile>`, 'mxfile')[0], 'mxfile');
    expect(diagramModel(plain)).toBe(model(PERSON));
    const packed = must(childElements(`<mxfile>${page('x', OLD_MAP)}</mxfile>`, 'mxfile')[0], 'mxfile');
    const m = diagramModel(packed);
    expect(m !== null && m.startsWith('<mxGraphModel')).toBe(true);
    expect(m.includes('mine1')).toBe(true);
    for (const junk of ['not base64 !!!', '', SHORT]) {
        const el = must(childElements(`<mxfile>${page('x', junk)}</mxfile>`, 'mxfile')[0], 'mxfile');
        expect(diagramModel(el)).toBe(null);
    }
});
// ---- drawio ----
test('buildDrawio: shape of the output', async () => {
    const out = buildDrawio(BASE, { pageName: 'My "map"' });
    expect(out.startsWith('<mxfile host="session-map" agent="session-map" compressed="false">')).toBe(true);
    expect(out.endsWith('</mxfile>')).toBe(true);
    expect(out.includes('<diagram id="cc-map" name="My &quot;map&quot;">')).toBe(true);
    expect(out.includes('<mxCell id="0"/><mxCell id="1" parent="0"/>')).toBe(true);
    // one UserObject per node in layout order, then edges
    const iGoal = out.indexOf('<UserObject id="cc-user-goal"');
    const iNote = out.indexOf('<UserObject id="cc-user-note"');
    const iTask = out.indexOf('<UserObject id="cc-t1"');
    const iEdge = out.indexOf('<mxCell id="cc-e1"');
    expect(iGoal > 0 && iGoal < iNote && iNote < iTask && iTask < iEdge).toBe(true);
    expect(out.includes('link="https://x.test/?a=1&amp;b=2"')).toBe(true);
    expect(out.includes('tooltip="tip cc-t1"')).toBe(true);
    expect(out.includes('<mxGeometry x="10" y="20" width="100" height="40" as="geometry"/>')).toBe(true);
    expect(out.includes('edge="1" parent="1"')).toBe(true);
    expect(out.includes('source="cc-user-goal"')).toBe(true);
    expect(out.includes('target="cc-t1"')).toBe(true);
    expect(out.includes('vertex="1" parent="1"')).toBe(true);
    // the file parses with our own reader and holds our page
    const pages = childElements(out, 'mxfile');
    expect(pages.length).toBe(1);
    expect(must(pages[0], `pages[0]`).attrs.name).toBe('My "map"');
    expect(must(pages[0], `pages[0]`).attrs.id).toBe('cc-map');
});
test('buildDrawio: labels are HTML; user cells carry only their text', async () => {
    const out = buildDrawio(BASE, { pageName: 'p' });
    const cells = childElements(diagramModel(must(childElements(out, 'mxfile')[0], 'mxfile')), 'mxGraphModel');
    const root = childElements(cells.find((c) => c.name === 'root').raw, 'root');
    const byId = (id) => root.find((c) => c.attrs.id === id);
    // attr values are decoded: what remains is the HTML label
    expect(byId('cc-user-goal').attrs.label).toBe('Ship &lt;it&gt; &amp; &quot;go&quot;<br>second line');
    expect(must(byId('cc-t1').attrs.label, 'cc-t1 label').startsWith('Task 1<br><font')).toBe(true);
    expect(must(byId('cc-t1').attrs.label, 'cc-t1 label').includes('sub &lt;1&gt;</font>')).toBe(true);
    expect(must(byId('cc-t1').attrs.label, 'cc-t1 label').endsWith(' (+3 hidden)')).toBe(true);
    const withExtras = layout([node('cc-user-note', { kind: 'note', label: 'n', sublabel: 'extra', hiddenChildren: 5 })]);
    const o2 = buildDrawio(withExtras, { pageName: 'p' });
    expect(o2.includes('extra')).toBe(false);
    expect(o2.includes('hidden')).toBe(false);
    const none = buildDrawio(layout([node('cc-t', { hiddenChildren: 0 })]), { pageName: 'p' });
    expect(none.includes('hidden')).toBe(false);
});
test('build then readUserCells round-trips text with < > & and a newline', async () => {
    const out = buildDrawio(BASE, { pageName: 'p' });
    const got = readUserCells(out);
    expect(got.ok).toBe(true);
    expect(got.goal).toBe('Ship <it> & "go"\nsecond line');
    expect(got.note).toBe('a note');
});
test('readUserCells: a person edit with HTML reads back as plain text', async () => {
    const edited = `<mxfile>${page('cc-map', model('<UserObject id="cc-user-goal" label="Ship it&lt;br&gt;today"><mxCell vertex="1" parent="1"/></UserObject><mxCell id="cc-user-note" value="x&lt;div&gt;y&lt;/div&gt;z" vertex="1" parent="1"/>'))}</mxfile>`;
    const got = readUserCells(edited);
    expect(got.ok).toBe(true);
    expect(got.goal).toBe('Ship it\ntoday');
    expect(got.note).toBe('xy\nz');
});
test('readUserCells: absent cells, missing page, garbage never throw', async () => {
    const noCells = `<mxfile>${page('cc-map', model(''))}</mxfile>`;
    const r = readUserCells(noCells);
    expect(r.ok).toBe(true);
    expect(r.goal).toBe(undefined);
    expect(r.note).toBe(undefined);
    expect(readUserCells(`<mxfile>${page('other', model(''))}</mxfile>`).ok).toBe(false);
    expect(readUserCells('').ok).toBe(false);
    expect(readUserCells('<mxfile><diagram id="cc-map">%%%</diagram></mxfile>').ok).toBe(false);
    expect(readUserCells('<mxfile><diagr').ok).toBe(false);
    // a cell with the id but nested deeper than <root> is not read
    const deep = `<mxfile>${page('cc-map', model('<group><mxCell id="cc-user-goal" value="no"/></group>'))}</mxfile>`;
    expect(readUserCells(deep).goal).toBe(undefined);
});
test('a rebuild keeps the person cells and other pages verbatim, in order', async () => {
    const pageA = page('a', model('<mxCell id="pa" value="A"/>'), 'Alpha');
    const pageB = page('b', model('<mxCell id="pb" value="B"/>'), 'Beta');
    const existing = `<mxfile>${pageA}${page('cc-map', model(PERSON + '<mxCell id="cc-old" value="gone"/>'), 'old')}${pageB}</mxfile>`;
    const out = buildDrawio(BASE, { pageName: 'new', existing });
    const pages = childElements(out, 'mxfile');
    expect(pages.map((p) => p.attrs.id)).toEqual(['a', 'cc-map', 'b']);
    expect(must(pages[0], `pages[0]`).raw).toBe(pageA);
    expect(must(pages[2], `pages[2]`).raw).toBe(pageB);
    expect(must(pages[1], `pages[1]`).attrs.name).toBe('new');
    expect(out.includes(PERSON)).toBe(true);
    expect(out.includes('cc-old')).toBe(false);
    expect(out.includes('id="cc-t1"')).toBe(true);
    // the kept cell sits after our generated ones
    expect(out.indexOf('id="mine1"') > out.indexOf('id="cc-e1"')).toBe(true);
    // and it is not duplicated on a second rebuild
    const again = buildDrawio(BASE, { pageName: 'new', existing: out });
    expect(again.split('id="mine1"').length).toBe(2);
    expect(again).toBe(out);
});
test('a compressed old cc-map page keeps its person cells', async () => {
    const existing = `<mxfile><diagram id="cc-map" name="old">${OLD_MAP}</diagram></mxfile>`;
    const out = buildDrawio(BASE, { pageName: 'n', existing });
    expect(out.includes('compressed="false"')).toBe(true);
    expect(out.includes('id="mine1"')).toBe(true);
    expect(out.includes('value="keep me"')).toBe(true);
    // the old generated goal cell is ours to regenerate, not kept
    expect(out.includes('Old goal')).toBe(false);
    expect(childElements(out, 'mxfile').map((p) => p.attrs.id)).toEqual(['cc-map']);
});
test('an undecodable cc-map page is kept as cc-map-unread', async () => {
    const garbage = '<diagram id="cc-map" name="broken">@@not a model@@</diagram>';
    const other = page('z', model(''), 'Z');
    const out = buildDrawio(BASE, { pageName: 'n', existing: `<mxfile>${garbage}${other}</mxfile>` });
    const ids = childElements(out, 'mxfile').map((p) => p.attrs.id);
    expect(ids.includes('cc-map')).toBe(true);
    expect(ids.includes('cc-map-unread')).toBe(true);
    expect(ids.includes('z')).toBe(true);
    expect(ids.filter((i) => i === 'cc-map').length).toBe(1);
    expect(out.includes('@@not a model@@')).toBe(true);
    expect(readUserCells(out).ok).toBe(true);
});
test('existing without <mxfile> is ignored; no existing and null behave the same', async () => {
    const fresh = buildDrawio(BASE, { pageName: 'p' });
    expect(buildDrawio(BASE, { pageName: 'p', existing: '<html>nope</html>' })).toBe(fresh);
    expect(buildDrawio(BASE, { pageName: 'p', existing: '' })).toBe(fresh);
    expect(buildDrawio(BASE, { pageName: 'p', existing: null })).toBe(fresh);
});
test('rebuilding identical input is stable', async () => {
    const a = buildDrawio(BASE, { pageName: 'p' });
    expect(buildDrawio(BASE, { pageName: 'p' })).toBe(a);
    expect(buildDrawio(BASE, { pageName: 'p', existing: a })).toBe(a);
});
// ---- readPersonCells ----
// deflateRaw(encodeURIComponent(model)) of a model with one person vertex "zz": "<b>Packed</b><br>two" at (5,6) 70x30
const PACKED = 'jZFLDsIwDERP431wRNlTaFdIXCEQq6lICQqGfk6PqNNWLCqx87zJWLYDOm+6MpqHOwVLHvQRdB5DYKmaLifvAVVtQR8AUQEiYLHibkZXPUykO/8TGAZJvI1/kSDAzDPo/QUwq77F2VxvZCcMWMzO/DROhNuQGlJk6lanGlEaqaTQEMceUKXAVgK9qExUW1t2QnaylHJUVy511ImZp+hq7rqsD1ikC0xyufTo/XzEBw==';
const V = (id, geo, extra = '') => `<mxCell id="${id}" value="${id}" vertex="1" ${extra}>${geo}</mxCell>`;
const G = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;
const file = (cells) => `<mxfile>${page('cc-map', model(cells))}</mxfile>`;
test('readPersonCells: bare mxCell vertex gets first label line, whole text as tooltip, defaults x/y', async () => {
    const out = readPersonCells(file('<mxCell id="b1" value="&lt;b&gt;Box&lt;/b&gt;&lt;br&gt;line 2" vertex="1" parent="1"><mxGeometry width="30" height="20" as="geometry"/></mxCell>'));
    expect(out.edges).toEqual([]);
    expect(out.nodes.length).toBe(1);
    const n = must(out.nodes[0], 'node');
    expect(n.id).toBe('b1');
    expect(n.kind).toBe('person');
    expect([n.x, n.y, n.w, n.h]).toEqual([0, 0, 30, 20]);
    expect(n.label).toBe('Box');
    expect(n.tooltip.includes('Box')).toBe(true);
    expect(n.tooltip.includes('line 2')).toBe(true);
    expect(n.tooltip.includes('<')).toBe(false);
    expect(n.link).toBe(undefined);
});
test('readPersonCells: UserObject / object wrapper supplies label, tooltip and link', async () => {
    const inner = `<mxCell vertex="1" parent="1">${G(3, 4, 50, 25)}</mxCell>`;
    const out = readPersonCells(file(`<UserObject label="Wrapped&lt;br&gt;more" tooltip="my tip" link="https://x.test/a?b=1&amp;c=2" id="u1">${inner}</UserObject>` +
        `<object label="Obj" id="o1">${inner}</object>`));
    expect(out.nodes.map((n) => n.id)).toEqual(['u1', 'o1']);
    const u = must(out.nodes[0], 'u1');
    expect(u.label).toBe('Wrapped');
    expect(u.tooltip).toBe('my tip');
    expect(u.link).toBe('https://x.test/a?b=1&c=2');
    expect([u.x, u.y, u.w, u.h]).toEqual([3, 4, 50, 25]);
    const o = must(out.nodes[1], 'o1');
    expect(o.label).toBe('Obj');
    expect(o.tooltip).toBe('Obj');
    expect(o.link).toBe(undefined);
});
test('readPersonCells: skips cc- cells, 0 and 1, and vertices with missing or zero size', async () => {
    const out = readPersonCells(file(V('cc-mine', G(0, 0, 10, 10), 'parent="1"') +
        V('nosize', '<mxGeometry x="1" y="1" as="geometry"/>', 'parent="1"') +
        V('nogeo', '', 'parent="1"') +
        V('zerow', G(0, 0, 0, 10), 'parent="1"') +
        V('zeroh', G(0, 0, 10, 0), 'parent="1"') +
        V('ok', G(1, 1, 10, 10), 'parent="1"')));
    expect(out.nodes.map((n) => n.id)).toEqual(['ok']);
});
test('readPersonCells: absolute position through groups, two deep, parent none counts as root', async () => {
    const out = readPersonCells(file(V('g1', G(100, 200, 300, 300), 'parent="1"') +
        V('g2', G(10, 20, 100, 100), 'parent="g1"') +
        V('leaf', G(1, 2, 5, 5), 'parent="g2"') +
        V('noparent', G(7, 8, 5, 5))));
    const by = new Map(out.nodes.map((n) => [n.id, n]));
    expect([must(by.get('g1'), 'g1').x, must(by.get('g1'), 'g1').y]).toEqual([100, 200]);
    expect([must(by.get('g2'), 'g2').x, must(by.get('g2'), 'g2').y]).toEqual([110, 220]);
    expect([must(by.get('leaf'), 'leaf').x, must(by.get('leaf'), 'leaf').y]).toEqual([111, 222]);
    expect([must(by.get('noparent'), 'noparent').x, must(by.get('noparent'), 'noparent').y]).toEqual([7, 8]);
});
test('readPersonCells: a child of a cc- cell or an unknown parent is skipped', async () => {
    const out = readPersonCells(file(V('cc-box', G(0, 0, 50, 50), 'parent="1"') +
        V('under-cc', G(1, 1, 5, 5), 'parent="cc-box"') +
        V('orphan', G(1, 1, 5, 5), 'parent="nope"') +
        V('fine', G(1, 1, 5, 5), 'parent="1"')));
    expect(out.nodes.map((n) => n.id)).toEqual(['fine']);
});
test('readPersonCells: a parent cycle terminates and never throws', async () => {
    const out = readPersonCells(file(V('a', G(1, 1, 5, 5), 'parent="b"') + V('b', G(2, 2, 5, 5), 'parent="a"') + V('self', G(3, 3, 5, 5), 'parent="self"') + V('ok', G(4, 4, 5, 5), 'parent="1"')));
    expect(out.nodes.some((n) => n.id === 'ok')).toBe(true);
});
test('readPersonCells: edges need both ends; nodes come first in document order, then edges', async () => {
    const out = readPersonCells(file('<mxCell id="e1" edge="1" source="n2" target="n1" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>' +
        V('n2', G(0, 0, 5, 5), 'parent="1"') +
        '<mxCell id="e-nosrc" edge="1" target="n1" parent="1"/>' +
        '<mxCell id="e-notgt" edge="1" source="n1" parent="1"/>' +
        V('n1', G(0, 0, 5, 5), 'parent="1"')));
    expect(out.nodes.map((n) => n.id)).toEqual(['n2', 'n1']);
    expect(out.edges).toEqual([{ id: 'e1', from: 'n2', to: 'n1' }]);
});
test('readPersonCells: reads a compressed cc-map page', async () => {
    const out = readPersonCells(`<mxfile><diagram id="cc-map" name="p">${PACKED}</diagram></mxfile>`);
    expect(out.edges).toEqual([]);
    expect(out.nodes.length).toBe(1);
    const n = must(out.nodes[0], 'zz');
    expect(n.id).toBe('zz');
    expect(n.label).toBe('Packed');
    expect([n.x, n.y, n.w, n.h]).toEqual([5, 6, 70, 30]);
});
test('readPersonCells: reads only the cc-map page', async () => {
    const other = page('other', model(V('elsewhere', G(0, 0, 5, 5), 'parent="1"')));
    const mine = page('cc-map', model(V('here', G(0, 0, 5, 5), 'parent="1"')));
    expect(readPersonCells(`<mxfile>${other}${mine}</mxfile>`).nodes.map((n) => n.id)).toEqual(['here']);
    expect(readPersonCells(`<mxfile>${other}</mxfile>`)).toEqual({ nodes: [], edges: [] });
});
test('readPersonCells: empty, not xml, no cc-map page and undecodable page give nothing and never throw', async () => {
    const empty = { nodes: [], edges: [] };
    expect(readPersonCells('')).toEqual(empty);
    expect(readPersonCells('not xml')).toEqual(empty);
    expect(readPersonCells('<mxfile></mxfile>')).toEqual(empty);
    expect(readPersonCells(`<mxfile>${page('cc-map', 'not base64 !!!')}</mxfile>`)).toEqual(empty);
    expect(readPersonCells(`<mxfile>${page('cc-map', SHORT)}</mxfile>`)).toEqual(empty);
    expect(readPersonCells('<mxfile><diagram id="cc-map"><mxGraphModel><root><mxCell id="x" vertex="1"')).toEqual(empty);
});
test('readPersonCells: a person cell kept by buildDrawio reads back the same', async () => {
    const existing = file(V('mine1', G(1, 2, 3, 4), 'parent="1"') + '<mxCell id="pe" edge="1" source="mine1" target="mine1" parent="1"/>');
    const before = readPersonCells(existing);
    expect(before.nodes.map((n) => n.id)).toEqual(['mine1']);
    const after = readPersonCells(buildDrawio(BASE, { pageName: 'n', existing }));
    expect(after).toEqual(before);
    expect(after.nodes.some((n) => n.id.startsWith('cc-'))).toBe(false);
});
