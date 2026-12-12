// session-map: side effects. Paths, file reads and writes, the machine's live-session records, and launching draw.io.
// Everything outside the mod goes through `$`; no Node, no DOM.
export async function resolvePaths($) {
    const home = await $.env.get('HOME');
    if (!home)
        throw new Error('session-map: HOME is not set');
    const mapsRoot = `${home}/Documents/claude-maps`;
    return {
        home,
        mapsRoot,
        stateDir: `${home}/.claude/session-map/state`,
        sessionsDir: `${home}/.claude/sessions`,
        machineFile: `${mapsRoot}/machine.drawio`,
    };
}
/** Lower-case, runs of characters outside [a-z0-9] become '-', at most 40 characters; '' when nothing is left. */
export function slug(s) {
    return s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
        .replace(/-+$/, '');
}
/** Text after the last '/', ignoring trailing '/'. */
export function basename(path) {
    const trimmed = path.replace(/\/+$/, '');
    return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}
/** Local calendar date as YYYY-MM-DD. */
export function dateStamp(epochMs) {
    const d = new Date(epochMs);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** The session's .drawio file: the existing one (matched by the id suffix, so a renamed session keeps it), else a new name. */
export async function findMapFile($, paths, map) {
    const dir = `${paths.mapsRoot}/${slug(basename(map.session.cwd)) || 'session'}`;
    const id8 = map.session.id.slice(0, 8);
    const suffix = `-${id8}.drawio`;
    const entries = await $.fs.list(dir).catch(() => []);
    const existing = entries.find((e) => e.kind === 'file' && e.name.endsWith(suffix));
    if (existing)
        return `${dir}/${existing.name}`;
    const at = map.session.startedAt || (await $.clock.now());
    return `${dir}/${dateStamp(at)}-${slug(map.session.name) || 'session'}-${id8}.drawio`;
}
/** The file's text, or null when missing or unreadable. */
export async function readText($, path) {
    try {
        return await $.fs.read(path);
    }
    catch {
        return null;
    }
}
/** Writes the file and answers its new version, or null on any error. */
export async function writeText($, path, text) {
    try {
        await $.fs.write(path, text);
        const stat = await $.fs.stat(path);
        return stat.version ?? null;
    }
    catch {
        return null;
    }
}
/** Writes the file only while it still stands at ifVersion (0: only while absent). Answers the new version when written, null on a miss or any error. */
export async function writeTextIf($, path, text, ifVersion) {
    try {
        const r = await $.fs.write(path, text, { ifVersion });
        return r.isSet ? (r.version ?? null) : null;
    }
    catch {
        return null;
    }
}
/** The file's version, or null when missing or on error. */
export async function fileVersion($, path) {
    try {
        const stat = await $.fs.stat(path);
        return stat.version ?? null;
    }
    catch {
        return null;
    }
}
function asRecord(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null;
}
function text(v) {
    return typeof v === 'string' ? v : '';
}
/** Every live session record under sessionsDir. Unreadable or unparsable files are skipped; never throws. */
export async function sessionRecords($, paths) {
    const entries = await $.fs.list(paths.sessionsDir).catch(() => []);
    const records = [];
    for (const entry of entries) {
        if (!entry.name.endsWith('.json'))
            continue;
        const raw = await readText($, `${paths.sessionsDir}/${entry.name}`);
        if (raw === null)
            continue;
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            continue;
        }
        const rec = asRecord(parsed);
        if (!rec || typeof rec.sessionId !== 'string')
            continue;
        records.push({
            sessionId: rec.sessionId,
            name: text(rec.name),
            status: text(rec.status),
            entrypoint: text(rec.entrypoint),
            cwd: text(rec.cwd),
            kind: text(rec.kind),
        });
    }
    return records;
}
// A `-p` run's record says kind 'interactive', entrypoint 'sdk-cli' (seen 2026-12-11), so the entrypoint is what tells a real session.
export const ACTIVE_ENTRYPOINTS = new Set(['cli', 'claude-desktop']);
/** Every live session, with its map when it runs this mod (state written by writeState). Only ACTIVE_ENTRYPOINTS records. */
export async function readPeers($, paths) {
    const records = await sessionRecords($, paths);
    const peers = [];
    for (const rec of records) {
        if (!ACTIVE_ENTRYPOINTS.has(rec.entrypoint))
            continue;
        const peer = { ...rec };
        const raw = await readText($, `${paths.stateDir}/${rec.sessionId}.json`);
        if (raw !== null) {
            let parsed;
            try {
                parsed = JSON.parse(raw);
            }
            catch {
                parsed = null;
            }
            const state = asRecord(parsed);
            const map = asRecord(state?.map);
            if (state && state.v === 1 && map && map.v === 1 && typeof state.mapFile === 'string') {
                peer.map = state.map;
                peer.mapFile = state.mapFile;
            }
        }
        peers.push(peer);
    }
    return peers;
}
/** Writes the session's state file for readPeers. Best effort: errors are swallowed. */
export async function writeState($, paths, map, mapFile) {
    await $.fs
        .write(`${paths.stateDir}/${map.session.id}.json`, JSON.stringify({ v: 1, map, mapFile }))
        .catch(() => undefined);
}
/** Removes the session's state file. Best effort: errors are swallowed. */
export async function removeState($, paths, sessionId) {
    await $.fs.remove(`${paths.stateDir}/${sessionId}.json`).catch(() => undefined);
}
/** The session repository's GitHub URL as https://github.com/owner/repo, or undefined. */
export async function repoUrl($) {
    try {
        const remote = (await $.session.repo())?.remote;
        if (!remote)
            return undefined;
        const m = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(remote.trim());
        if (!m)
            return undefined;
        return `https://github.com/${m[1]}/${m[2]}`;
    }
    catch {
        return undefined;
    }
}
/** Opens the file in draw.io, detached so its window outlives this session. Answers the failure, or undefined. */
export async function openInDrawio($, file) {
    try {
        const r = await $.process.run(['setsid', '-f', 'drawio', file], { timeoutMs: 15000 });
        if (r.exitCode === 0)
            return undefined;
        const err = r.stderr.trim().slice(0, 200);
        return `drawio did not start: ${err || `exit ${r.exitCode}`}`;
    }
    catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}
