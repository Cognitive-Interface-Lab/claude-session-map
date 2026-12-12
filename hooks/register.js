// session-map: the wiring. Engine events go to the controller; each hook here calls `next` first and does its own work inside a try: a failure of ours never blocks or changes what the engine does.
import { toolSummary } from './model';
import { PANE_ID, registerPane } from './pane';
import { currentMapFile, dispatch, endSession, errorText, mapCommand, report, start, startTimers, } from './controller';
export const register = on => {
    on('session.start', async ($, e, next) => {
        const started = await next(e);
        try {
            await start($, e.cwd, e.isInteractive);
            await $.command.register({
                name: 'map',
                description: 'Session map: /map opens the pane; /map goal <text>, /map note <text>, /map drawio, /map machine, /map file',
                argumentHint: '[goal <text>|note <text>|drawio|machine|file]',
            });
            if (e.surface !== null)
                void $.ui.open({ id: PANE_ID, title: 'Session map' }).catch(err => report($, err));
            startTimers($);
        }
        catch (err) {
            report($, err);
        }
        return started;
    });
    on('session.attach', async ($, e, next) => {
        const r = await next(e);
        try {
            void $.ui.open({ id: PANE_ID, title: 'Session map' }).catch(err => report($, err));
        }
        catch (err) {
            report($, err);
        }
        return r;
    });
    on('session.end', async ($, e, next) => {
        try {
            await endSession($, e.reason === 'clear');
        }
        catch (err) {
            report($, err);
        }
        return next(e);
    });
    on('prompt.submit', async ($, e, next) => {
        const r = await next(e);
        try {
            if (!e.isMeta && !e.command && r.drop === undefined) {
                await dispatch($, { type: 'prompt', text: await $.session.redact(e.text), at: await $.clock.now() });
            }
        }
        catch (err) {
            report($, err);
        }
        return r;
    });
    on('turn.start', async ($, e, next) => {
        try {
            if (e.agentId === undefined)
                await dispatch($, { type: 'busy', busy: true, at: await $.clock.now() });
        }
        catch (err) {
            report($, err);
        }
        return next(e);
    });
    on('turn.complete', async ($, e, next) => {
        try {
            if (e.agentId === undefined)
                await dispatch($, { type: 'busy', busy: false, at: await $.clock.now() });
        }
        catch (err) {
            report($, err);
        }
        return next(e);
    });
    on('tool.call', async ($, e, next) => {
        try {
            await dispatch($, {
                type: 'tool',
                agentId: e.agentId,
                summary: await $.session.redact(toolSummary(e.tool, e)),
                at: await $.clock.now(),
            });
        }
        catch (err) {
            report($, err);
        }
        // Each plan tool is narrowed before `next`, so its result is typed by its own name.
        if (e.tool === 'TaskCreate') {
            const r = await next(e);
            try {
                if (r.deny === undefined && r.isError !== true) {
                    await dispatch($, { type: 'task.create', id: r.result.task.id, subject: e.subject });
                }
            }
            catch (err) {
                report($, err);
            }
            return r;
        }
        if (e.tool === 'TaskUpdate') {
            const r = await next(e);
            try {
                if (r.deny === undefined && r.isError !== true) {
                    await dispatch($, { type: 'task.update', id: e.taskId, status: e.status, subject: e.subject });
                }
            }
            catch (err) {
                report($, err);
            }
            return r;
        }
        if (e.tool === 'TodoWrite') {
            const r = await next(e);
            try {
                if (r.deny === undefined && r.isError !== true) {
                    await dispatch($, {
                        type: 'todos',
                        todos: e.todos.map(t => ({ content: t.content, status: t.status })),
                    });
                }
            }
            catch (err) {
                report($, err);
            }
            return r;
        }
        return next(e);
    }).catch(($, e, next) => next(e));
    on('agent.spawn', async ($, e, next) => {
        const r = await next(e);
        try {
            if (r.agentId) {
                await dispatch($, {
                    type: 'agent.start',
                    id: r.agentId,
                    parentId: e.parentAgentId,
                    agentType: e.subagentType,
                    description: await $.session.redact(e.description),
                    at: await $.clock.now(),
                });
            }
        }
        catch (err) {
            report($, err);
        }
        return r;
    });
    on('agent.report', async ($, e, next) => {
        try {
            await dispatch($, {
                type: 'agent.end',
                id: e.agentId,
                status: e.status,
                at: await $.clock.now(),
                report: await $.session.redact(e.text),
            });
        }
        catch (err) {
            report($, err);
        }
        return next(e);
    });
    on('command.run', { command: 'map' }, async ($, e) => {
        try {
            const arg = e.args.trim();
            if (arg === '') {
                await $.ui.open({ id: PANE_ID, title: 'Session map' });
                return { text: `Session map pane opened. File: ${currentMapFile()}` };
            }
            return { text: await mapCommand($, arg) };
        }
        catch (err) {
            return { text: errorText(err) };
        }
    });
    registerPane(on);
};
