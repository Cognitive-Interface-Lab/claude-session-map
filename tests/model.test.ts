import { test, expect } from 'claude-code/testing'
import { emptyMap, goalFromPrompt, toolSummary, reduce } from '../hooks/model'
import type { SessionMap, MapAction } from '../types'

// Narrows a possibly-undefined value (indexed or optional lookup) for the strict typecheck.
// Fails the test with a clear message instead of a bare TypeError.
function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`expected ${what} to exist`)
  return v
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o as object)) deepFreeze(v)
    Object.freeze(o)
  }
  return o
}
const run = (m: SessionMap, ...a: MapAction[]) => a.reduce((acc, x) => reduce(acc, x), m)
const start = (id: string, at = 1): MapAction => ({ type: 'agent.start', id, agentType: 'T', description: 'd', at })

test('emptyMap has the documented shape', async () => {
  expect(emptyMap()).toEqual({
    v: 1,
    session: { id: '', name: '', cwd: '', startedAt: 0, goal: '', goalSource: 'none', note: '', busy: false, toolCount: 0 },
    tasks: [], agents: [], updatedAt: 0,
  })
})
test('emptyMap returns a fresh object each call', async () => {
  const a = emptyMap(); a.tasks.push({ id: 'x', subject: 's', status: 'pending' })
  expect(emptyMap().tasks).toEqual([])
})

test('goalFromPrompt takes the first non-empty line, trimmed and collapsed', async () => {
  expect(goalFromPrompt('\n  \n  fix   the\tbug  \nsecond')).toBe('fix the bug')
})
test('goalFromPrompt returns empty when no line has text', async () => {
  expect(goalFromPrompt('')).toBe('')
  expect(goalFromPrompt(' \n\t\n ')).toBe('')
})
test('goalFromPrompt keeps exactly 140 chars', async () => {
  expect(goalFromPrompt('a'.repeat(140))).toBe('a'.repeat(140))
})
test('goalFromPrompt truncates over 140 to 139 + ellipsis', async () => {
  expect(goalFromPrompt('a'.repeat(141))).toBe('a'.repeat(139) + '…')
})

test('toolSummary Bash uses the first line, collapsed', async () => {
  expect(toolSummary('Bash', { command: 'npm   run\tverify\nsecond' })).toBe('Bash: npm run verify')
})
test('toolSummary Read/Edit/Write use the file_path basename', async () => {
  for (const t of ['Read', 'Edit', 'Write']) expect(toolSummary(t, { file_path: '/a/b/c.ts' })).toBe(`${t}: c.ts`)
})
test('toolSummary NotebookEdit uses the notebook_path basename', async () => {
  expect(toolSummary('NotebookEdit', { notebook_path: '/a/n.ipynb' })).toBe('NotebookEdit: n.ipynb')
})
test('toolSummary Grep/Glob use the pattern', async () => {
  expect(toolSummary('Grep', { pattern: 'foo' })).toBe('Grep: foo')
  expect(toolSummary('Glob', { pattern: '**/*.ts' })).toBe('Glob: **/*.ts')
})
test('toolSummary Agent uses the description', async () => {
  expect(toolSummary('Agent', { description: 'probe' })).toBe('Agent: probe')
})
test('toolSummary WebFetch uses the hostname', async () => {
  expect(toolSummary('WebFetch', { url: 'https://example.com/x?y=1' })).toBe('WebFetch: example.com')
})
test('toolSummary WebFetch with a bad URL is just WebFetch', async () => {
  expect(toolSummary('WebFetch', { url: 'not a url' })).toBe('WebFetch')
})
test('toolSummary WebSearch uses the query', async () => {
  expect(toolSummary('WebSearch', { query: 'cats' })).toBe('WebSearch: cats')
})
test('toolSummary mcp tools show server: tool', async () => {
  expect(toolSummary('mcp__gsc__list_sites', {})).toBe('gsc: list_sites')
})
test('toolSummary missing field falls back to the tool name', async () => {
  expect(toolSummary('Bash', {})).toBe('Bash')
  expect(toolSummary('Read', {})).toBe('Read')
  expect(toolSummary('Grep', {})).toBe('Grep')
})
test('toolSummary non-string field falls back to the tool name', async () => {
  expect(toolSummary('Bash', { command: 5 })).toBe('Bash')
  expect(toolSummary('WebSearch', { query: { a: 1 } })).toBe('WebSearch')
})
test('toolSummary truncates over 80 chars to 79 + ellipsis', async () => {
  const s = toolSummary('Grep', { pattern: 'x'.repeat(200) })
  expect(s.length).toBe(80)
  expect(s).toBe(('Grep: ' + 'x'.repeat(200)).slice(0, 79) + '…')
})
test('toolSummary keeps exactly 80 chars', async () => {
  const s = toolSummary('Grep', { pattern: 'x'.repeat(74) })
  expect(s.length).toBe(80)
  expect(s.endsWith('…')).toBe(false)
})

test('reduce does not mutate a deep-frozen input and returns a new object', async () => {
  const m = deepFreeze(emptyMap())
  const out = reduce(m, { type: 'task.create', id: '1', subject: 's' })
  expect(out).not.toBe(m)
  expect(m).toEqual(emptyMap())
  expect(out.tasks).toHaveLength(1)
})
test('reduce works on every action type with a frozen input', async () => {
  const base = deepFreeze(run(emptyMap(), start('a'), { type: 'task.create', id: '1', subject: 's' }))
  const actions: MapAction[] = [
    { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 5, repoUrl: 'https://github.com/o/r' },
    { type: 'rename', name: 'r' }, { type: 'prompt', text: 'p' }, { type: 'goal', text: 'g' },
    { type: 'note', text: 'n' }, { type: 'busy', busy: true }, { type: 'tool', summary: 's' },
    { type: 'tool', agentId: 'a', summary: 's' }, { type: 'task.update', id: '1', status: 'completed' },
    { type: 'todos', todos: [{ content: 'c', status: 'pending' }] }, start('b'),
    { type: 'agent.end', id: 'a', status: 'completed', at: 9 },
  ]
  for (const a of actions) reduce(base, a)
  expect(base.tasks).toHaveLength(1)
  expect(base.agents).toHaveLength(1)
})
test('reduce leaves updatedAt alone', async () => {
  const m = { ...emptyMap(), updatedAt: 42 }
  expect(reduce(m, { type: 'note', text: 'x' }).updatedAt).toBe(42)
  expect(reduce(m, { type: 'session', id: 'i', name: 'n', cwd: '/', at: 9 }).updatedAt).toBe(42)
})

test('session sets id, name, cwd, repoUrl and startedAt when it was 0', async () => {
  const s = reduce(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 7, repoUrl: 'https://github.com/o/r' }).session
  expect(s).toMatchObject({ id: 'i', name: 'n', cwd: '/c', startedAt: 7, repoUrl: 'https://github.com/o/r' })
})
test('session keeps an existing startedAt', async () => {
  const m = run(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 7 }, { type: 'session', id: 'j', name: 'm', cwd: '/d', at: 99 })
  expect(m.session.startedAt).toBe(7)
  expect(m.session.id).toBe('j')
})
test('session without repoUrl leaves repoUrl as it was', async () => {
  const m = run(emptyMap(), { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 1, repoUrl: 'u' }, { type: 'session', id: 'i', name: 'n', cwd: '/c', at: 2 })
  expect(m.session.repoUrl).toBe('u')
})

test('rename sets the name', async () => {
  expect(reduce(emptyMap(), { type: 'rename', name: 'x' }).session.name).toBe('x')
})
test('prompt sets goal and goalSource prompt while goalSource is none', async () => {
  const s = reduce(emptyMap(), { type: 'prompt', text: '  do   it\nmore' }).session
  expect(s.goal).toBe('do it')
  expect(s.goalSource).toBe('prompt')
})
test('prompt with no goal text changes nothing', async () => {
  const s = reduce(emptyMap(), { type: 'prompt', text: ' \n ' }).session
  expect(s.goal).toBe('')
  expect(s.goalSource).toBe('none')
})
test('a second prompt does not overwrite a prompt-derived goal', async () => {
  const m = run(emptyMap(), { type: 'prompt', text: 'first' }, { type: 'prompt', text: 'second' })
  expect(m.session.goal).toBe('first')
})
test('prompt does not overwrite a user goal', async () => {
  const m = run(emptyMap(), { type: 'goal', text: 'mine' }, { type: 'prompt', text: 'other' })
  expect(m.session.goal).toBe('mine')
  expect(m.session.goalSource).toBe('user')
})
test('goal is trimmed and marked user', async () => {
  const s = reduce(emptyMap(), { type: 'goal', text: '  hi  ' }).session
  expect(s.goal).toBe('hi')
  expect(s.goalSource).toBe('user')
})
test('empty goal resets to none and lets a prompt set it again', async () => {
  const m = run(emptyMap(), { type: 'goal', text: 'mine' }, { type: 'goal', text: '   ' })
  expect(m.session.goal).toBe('')
  expect(m.session.goalSource).toBe('none')
  expect(reduce(m, { type: 'prompt', text: 'p' }).session.goal).toBe('p')
})
test('note is trimmed', async () => {
  expect(reduce(emptyMap(), { type: 'note', text: '  n \n' }).session.note).toBe('n')
})
test('busy sets busy', async () => {
  const m = reduce(emptyMap(), { type: 'busy', busy: true })
  expect(m.session.busy).toBe(true)
  expect(reduce(m, { type: 'busy', busy: false }).session.busy).toBe(false)
})

test('tool with a known agentId updates that agent only', async () => {
  const m = run(emptyMap(), start('a'), { type: 'tool', agentId: 'a', summary: 'Bash: ls' }, { type: 'tool', agentId: 'a', summary: 'Read: x' })
  expect(must(m.agents[0], `m.agents[0]`).lastTool).toBe('Read: x')
  expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(2)
  expect(m.session.toolCount).toBe(0)
  expect(m.session.lastTool).toBeUndefined()
})
test('tool with an unknown agentId returns the same object', async () => {
  const m = run(emptyMap(), start('a'))
  expect(reduce(m, { type: 'tool', agentId: 'zzz', summary: 's' })).toBe(m)
})
test('tool without agentId updates the session', async () => {
  const m = run(emptyMap(), start('a'), { type: 'tool', summary: 'Bash: ls' }, { type: 'tool', summary: 'Bash: pwd' })
  expect(m.session.lastTool).toBe('Bash: pwd')
  expect(m.session.toolCount).toBe(2)
  expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(0)
})

test('task.create appends a pending task', async () => {
  const m = reduce(emptyMap(), { type: 'task.create', id: '1', subject: 'a' })
  expect(m.tasks).toEqual([{ id: '1', subject: 'a', status: 'pending' }])
})
test('task.create with an existing id is ignored', async () => {
  const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.update', id: '1', status: 'completed' }, { type: 'task.create', id: '1', subject: 'b' })
  expect(m.tasks).toEqual([{ id: '1', subject: 'a', status: 'completed' }])
})
test('task cap: 100 tasks are kept, the 101st drops the oldest when none completed', async () => {
  let m = emptyMap()
  for (let i = 0; i < 100; i++) m = reduce(m, { type: 'task.create', id: `t${i}`, subject: 's' })
  expect(m.tasks).toHaveLength(100)
  m = reduce(m, { type: 'task.create', id: 'new', subject: 's' })
  expect(m.tasks).toHaveLength(100)
  expect(must(m.tasks[0], `m.tasks[0]`).id).toBe('t1')
  expect(must(m.tasks[99], `m.tasks[99]`).id).toBe('new')
})
test('task cap: the oldest completed task is dropped before older pending ones', async () => {
  let m = emptyMap()
  for (let i = 0; i < 100; i++) m = reduce(m, { type: 'task.create', id: `t${i}`, subject: 's' })
  m = run(m, { type: 'task.update', id: 't5', status: 'completed' }, { type: 'task.update', id: 't9', status: 'completed' })
  m = reduce(m, { type: 'task.create', id: 'new', subject: 's' })
  const ids = m.tasks.map((t) => t.id)
  expect(ids).toHaveLength(100)
  expect(ids).toContain('t0')
  expect(ids).not.toContain('t5')
  expect(ids).toContain('t9')
  expect(ids[99]).toBe('new')
})

test('task.update on an unknown id is unchanged', async () => {
  const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' })
  expect(reduce(m, { type: 'task.update', id: 'nope', status: 'completed' })).toEqual(m)
})
test('task.update status deleted removes the task', async () => {
  const m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.create', id: '2', subject: 'b' }, { type: 'task.update', id: '1', status: 'deleted' })
  expect(m.tasks.map((t) => t.id)).toEqual(['2'])
})
test('task.update sets status and/or subject independently', async () => {
  let m = run(emptyMap(), { type: 'task.create', id: '1', subject: 'a' }, { type: 'task.update', id: '1', status: 'in_progress' })
  expect(m.tasks[0]).toEqual({ id: '1', subject: 'a', status: 'in_progress' })
  m = reduce(m, { type: 'task.update', id: '1', subject: 'b' })
  expect(m.tasks[0]).toEqual({ id: '1', subject: 'b', status: 'in_progress' })
})

test('todos replace tasks with todo-N ids', async () => {
  const m = run(emptyMap(), { type: 'task.create', id: 'old', subject: 'x' }, {
    type: 'todos', todos: [{ content: 'first', status: 'completed' }, { content: 'second', status: 'in_progress' }],
  })
  expect(m.tasks).toEqual([
    { id: 'todo-1', subject: 'first', status: 'completed' },
    { id: 'todo-2', subject: 'second', status: 'in_progress' },
  ])
})
test('empty todos clear the tasks', async () => {
  const m = run(emptyMap(), { type: 'task.create', id: 'old', subject: 'x' }, { type: 'todos', todos: [] })
  expect(m.tasks).toEqual([])
})

test('agent.start appends a running agent with exact fields', async () => {
  const m = reduce(emptyMap(), { type: 'agent.start', id: 'a', parentId: 'p', agentType: 'Explore', description: 'look', at: 5 })
  expect(m.agents).toEqual([{ id: 'a', parentId: 'p', type: 'Explore', description: 'look', status: 'running', startedAt: 5, toolCount: 0 }])
})
test('agent.start without parentId has no parentId key', async () => {
  const a = must(reduce(emptyMap(), start('a')).agents[0], 'agent')
  expect('parentId' in a).toBe(false)
  expect(Object.keys(a).sort()).toEqual(['description', 'id', 'startedAt', 'status', 'toolCount', 'type'])
})
test('a resumed agent goes back to running and loses endedAt, keeping its history', async () => {
  const m = run(emptyMap(), start('a', 1), { type: 'tool', agentId: 'a', summary: 's' }, { type: 'agent.end', id: 'a', status: 'completed', at: 9 }, start('a', 20))
  expect(m.agents).toHaveLength(1)
  expect(must(m.agents[0], `m.agents[0]`).status).toBe('running')
  expect('endedAt' in must(m.agents[0], 'agent')).toBe(false)
  expect(must(m.agents[0], `m.agents[0]`).toolCount).toBe(1)
})
test('agent cap: 200 agents are kept, the 201st drops the oldest ended agent first', async () => {
  let m = emptyMap()
  for (let i = 0; i < 200; i++) m = reduce(m, start(`a${i}`))
  expect(m.agents).toHaveLength(200)
  m = run(m, { type: 'agent.end', id: 'a7', status: 'completed', at: 2 }, { type: 'agent.end', id: 'a9', status: 'failed', at: 3 })
  m = reduce(m, start('new'))
  const ids = m.agents.map((a) => a.id)
  expect(ids).toHaveLength(200)
  expect(ids).toContain('a0')
  expect(ids).not.toContain('a7')
  expect(ids).toContain('a9')
  expect(ids[199]).toBe('new')
})
test('agent cap: with none ended the oldest agent is dropped', async () => {
  let m = emptyMap()
  for (let i = 0; i < 201; i++) m = reduce(m, start(`a${i}`))
  expect(m.agents).toHaveLength(200)
  expect(must(m.agents[0], `m.agents[0]`).id).toBe('a1')
})

test('agent.end on an unknown id is unchanged', async () => {
  const m = run(emptyMap(), start('a'))
  expect(reduce(m, { type: 'agent.end', id: 'zzz', status: 'completed', at: 3 })).toEqual(m)
})
test('agent.end on a running agent sets status, endedAt and transcriptPath', async () => {
  const a = run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status: 'failed', at: 9, transcriptPath: '/t.jsonl' }).agents[0]
  expect(a).toMatchObject({ status: 'failed', endedAt: 9, transcriptPath: '/t.jsonl' })
})
test('agent.end without transcriptPath leaves it absent', async () => {
  const a = must(run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status: 'stopped', at: 9 }).agents[0], 'agent')
  expect(a.status).toBe('stopped')
  expect(a.transcriptPath).toBeUndefined()
})
test('agent.end on an ended agent only fills a missing transcriptPath', async () => {
  let m = run(emptyMap(), start('a'), { type: 'agent.end', id: 'a', status: 'completed', at: 9 })
  m = reduce(m, { type: 'agent.end', id: 'a', status: 'failed', at: 50, transcriptPath: '/t1' })
  expect(m.agents[0]).toMatchObject({ status: 'completed', endedAt: 9, transcriptPath: '/t1' })
  m = reduce(m, { type: 'agent.end', id: 'a', status: 'stopped', at: 60, transcriptPath: '/t2' })
  expect(m.agents[0]).toMatchObject({ status: 'completed', endedAt: 9, transcriptPath: '/t1' })
})
