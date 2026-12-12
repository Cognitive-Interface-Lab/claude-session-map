import { inflateRaw } from './inflate';
const ESCAPES = new Map([
    ['&', '&amp;'],
    ['<', '&lt;'],
    ['>', '&gt;'],
    ['"', '&quot;'],
    ["'", '&#39;'],
    ['\n', '&#10;'],
    ['\t', '&#9;'],
    ['\r', ''],
]);
const NAMED_ENTITIES = new Map([
    ['amp', '&'],
    ['lt', '<'],
    ['gt', '>'],
    ['quot', '"'],
    ['apos', "'"],
    ['nbsp', ' '],
]);
/** & < > " → entities, ' → &#39;, newline → &#10;, tab → &#9;, CR dropped. For attribute values. */
export function escapeAttr(s) {
    return s.replace(/[&<>"'\n\t\r]/g, (ch) => ESCAPES.get(ch) ?? ch);
}
/** Named entities amp lt gt quot apos nbsp, and numeric &#NN; / &#xHH; (unknown entities left as they are). */
export function decodeEntities(s) {
    // Every entity starts with '&'; most attribute values have none, and the regex scan is the cost on the rewrite path.
    if (s.indexOf('&') < 0)
        return s;
    return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, body) => {
        if (body.startsWith('#')) {
            const hex = body[1] === 'x' || body[1] === 'X';
            const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
            return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
        }
        return NAMED_ENTITIES.get(body) ?? whole;
    });
}
/** HTML label → plain text: <br>, </div>, </p> and </li> become newlines; other tags dropped; entities decoded; nbsp → space; trailing spaces per line trimmed; 3+ newlines → 2; trimmed. */
export function stripHtml(s) {
    const withBreaks = s
        .replace(/<br\b[^>]*>/gi, '\n')
        .replace(/<\/(div|p|li)\s*>/gi, '\n')
        .replace(/<[^>]*>/g, '');
    return decodeEntities(withBreaks)
        .replace(/\r\n?/g, '\n')
        .replace(/ /g, ' ')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}
// Character-code tests, not regexes: these run once per character of every tag, and a regex call per character dominated the rewrite.
/** [A-Za-z0-9_:.-] */
function isNameCode(c) {
    return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 58 || c === 46 || c === 45;
}
/** [ \t\r\n] */
function isWsCode(c) {
    return c === 32 || c === 9 || c === 13 || c === 10;
}
function readName(xml, pos) {
    let j = pos;
    while (j < xml.length && isNameCode(xml.charCodeAt(j)))
        j++;
    return { name: xml.slice(pos, j), after: j };
}
function skipWs(xml, pos) {
    let j = pos;
    while (j < xml.length && isWsCode(xml.charCodeAt(j)))
        j++;
    return j;
}
/** Index just past `marker`, searching from `from`. Throws when the marker never closes. */
function skipPast(xml, marker, from) {
    const k = xml.indexOf(marker, from);
    if (k < 0)
        throw new Error('unterminated markup');
    return k + marker.length;
}
/** Parses the start or end tag beginning at `at` (which holds '<'). Throws on malformed input. */
function parseTag(xml, at) {
    let j = at + 1;
    const isEnd = xml.charAt(j) === '/';
    if (isEnd)
        j++;
    const nameRead = readName(xml, j);
    if (!nameRead.name)
        throw new Error('bad tag name');
    j = nameRead.after;
    if (isEnd) {
        j = skipWs(xml, j);
        if (xml.charAt(j) !== '>')
            throw new Error('bad end tag');
        return { kind: 'end', name: nameRead.name, attrs: {}, selfClosing: false, start: at, end: j + 1 };
    }
    const attrs = {};
    for (;;) {
        j = skipWs(xml, j);
        const c = xml.charAt(j);
        if (c === '')
            throw new Error('unterminated start tag');
        if (c === '>')
            return { kind: 'start', name: nameRead.name, attrs, selfClosing: false, start: at, end: j + 1 };
        if (c === '/') {
            if (xml.charAt(j + 1) !== '>')
                throw new Error('bad self-closing tag');
            return { kind: 'start', name: nameRead.name, attrs, selfClosing: true, start: at, end: j + 2 };
        }
        const attrName = readName(xml, j);
        if (!attrName.name)
            throw new Error('bad attribute');
        j = skipWs(xml, attrName.after);
        if (xml.charAt(j) === '=') {
            j = skipWs(xml, j + 1);
            const quote = xml.charAt(j);
            if (quote !== '"' && quote !== "'")
                throw new Error('unquoted attribute value');
            const close = xml.indexOf(quote, j + 1);
            if (close < 0)
                throw new Error('unterminated attribute value');
            attrs[attrName.name] = decodeEntities(xml.slice(j + 1, close));
            j = close + 1;
        }
        else {
            attrs[attrName.name] = '';
        }
    }
}
/** Next real start or end tag at or after `pos`, skipping comments, <?...?>, CDATA and declarations. */
function nextTag(xml, pos) {
    let i = pos;
    for (;;) {
        const lt = xml.indexOf('<', i);
        if (lt < 0)
            return null;
        if (xml.startsWith('<!--', lt))
            i = skipPast(xml, '-->', lt + 4);
        else if (xml.startsWith('<![CDATA[', lt))
            i = skipPast(xml, ']]>', lt + 9);
        else if (xml.startsWith('<?', lt))
            i = skipPast(xml, '?>', lt + 2);
        else if (xml.startsWith('<!', lt))
            i = skipPast(xml, '>', lt + 2);
        else
            return parseTag(xml, lt);
    }
}
// ---- public API -----------------------------------------------------------
/** The elements directly inside the first element named parentTag in xml (one level down only). Each element's raw text spans its start tag to its matching end tag, or is the self-closing tag. Skips comments, <?...?> and CDATA; nested same-name tags are matched correctly; attributes are parsed with double or single quotes and decoded with decodeEntities. inner is the text between the start and end tag ('' when self-closing). start/end are offsets into xml (end exclusive). Returns [] when parentTag is not found or the xml is malformed (never throws). */
export function childElements(xml, parentTag) {
    try {
        let tag = nextTag(xml, 0);
        while (tag && !(tag.kind === 'start' && tag.name === parentTag))
            tag = nextTag(xml, tag.end);
        if (!tag || tag.selfClosing)
            return [];
        const out = [];
        const open = [];
        let pos = tag.end;
        for (;;) {
            const t = nextTag(xml, pos);
            if (!t)
                return [];
            pos = t.end;
            if (t.kind === 'start') {
                if (t.selfClosing) {
                    if (open.length === 0) {
                        out.push({ name: t.name, attrs: t.attrs, raw: xml.slice(t.start, t.end), inner: '', start: t.start, end: t.end });
                    }
                }
                else {
                    open.push(t);
                }
                continue;
            }
            const top = open.pop();
            if (!top)
                return t.name === parentTag ? out : [];
            if (t.name !== top.name)
                return [];
            if (open.length === 0) {
                out.push({
                    name: top.name,
                    attrs: top.attrs,
                    raw: xml.slice(top.start, t.end),
                    inner: xml.slice(top.end, t.start),
                    start: top.start,
                    end: t.end,
                });
            }
        }
    }
    catch {
        return [];
    }
}
/** The mxGraphModel XML of one <diagram> element: its child <mxGraphModel> element's raw text when present; otherwise the inner text treated as compressed (trim, atob, inflateRaw, TextDecoder utf-8, decodeURIComponent). null when neither works (never throws). */
export function diagramModel(diagram) {
    const model = childElements(diagram.raw, 'diagram').find((el) => el.name === 'mxGraphModel');
    if (model)
        return model.raw;
    try {
        const text = diagram.inner.trim();
        if (!text)
            return null;
        const binary = atob(text);
        const bytes = new Uint8Array(binary.length);
        for (let k = 0; k < binary.length; k++)
            bytes[k] = binary.charCodeAt(k);
        const xml = decodeURIComponent(new TextDecoder('utf-8').decode(inflateRaw(bytes)));
        return xml.trimStart().startsWith('<mxGraphModel') ? xml : null;
    }
    catch {
        return null;
    }
}
/**
 * The children of the first <root> inside the first <mxGraphModel> child of a <diagram>, read in one pass. Same answer as
 * diagramModel → childElements(model, 'mxGraphModel') → find root → childElements(root, 'root'), including null (no root)
 * and [] (root self-closing). undefined when that chain would not read the page's own <mxGraphModel> (malformed page,
 * no such child, or compressed content): the caller then runs the chain. Offsets are relative to the root element, as they are there.
 */
export function diagramRootChildren(diagram) {
    const xml = diagram.raw;
    try {
        const head = nextTag(xml, 0);
        if (!head || head.kind !== 'start' || head.name !== 'diagram' || head.selfClosing)
            return undefined;
        const open = [];
        let model = null; // the first child of the diagram named mxGraphModel
        let root = null; // the first child of that model named root
        const cells = [];
        let pos = head.end;
        for (;;) {
            const t = nextTag(xml, pos);
            if (!t)
                return undefined;
            pos = t.end;
            if (t.kind === 'start') {
                if (open.length === 0 && model === null && t.name === 'mxGraphModel')
                    model = t;
                if (open.length === 1 && open[0] === model && root === null && t.name === 'root')
                    root = t;
                const inRoot = open.length === 2 && open[0] === model && open[1] === root;
                if (t.selfClosing) {
                    if (inRoot)
                        cells.push({ name: t.name, attrs: t.attrs, raw: xml.slice(t.start, t.end), inner: '', start: t.start, end: t.end });
                }
                else {
                    open.push(t);
                }
                continue;
            }
            const top = open.pop();
            if (!top)
                return t.name === 'diagram' ? finishRoot(model, root, cells) : undefined;
            if (t.name !== top.name)
                return undefined;
            if (open.length === 2 && open[0] === model && open[1] === root) {
                cells.push({ name: top.name, attrs: top.attrs, raw: xml.slice(top.start, t.end), inner: xml.slice(top.end, t.start), start: top.start, end: t.end });
            }
        }
    }
    catch {
        return undefined;
    }
}
function finishRoot(model, root, cells) {
    if (model === null)
        return undefined;
    if (root === null)
        return null;
    if (root.selfClosing)
        return [];
    const base = root.start;
    return cells.map((el) => ({ ...el, start: el.start - base, end: el.end - base }));
}
