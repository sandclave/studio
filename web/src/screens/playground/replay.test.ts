import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import type { TraceEvent } from '@/api/types'
import { retainReplayEvents, transcriptFromTrace, type Message } from './model'
import {
  buildRunFromLiveThread,
  compareRuns,
  exportDraftScenario, exportTraceScenario, portableScenario,
  findCandidateCallSites, findErrorSite,
  sliceTraceAt,
  starterScenarioYAML,
  traceToScenarioYAML,
  yamlHasExplicitAgent,
  type PlaygroundRun,
} from './replay'

const sampleEvents: TraceEvent[] = [
  { seq: 1, ts: '2026-11-22T10:00:00.000Z', agent: 'helper', session: 's1', turn: 't1', kind: 'turn.start', ok: true, text: 'hello tool' },
  { seq: 2, ts: '2026-11-22T10:00:00.050Z', agent: 'helper', session: 's1', turn: 't1', kind: 'op.end', op: 'llm.chat', model: 'gpt-test', ok: true, duration_ms: 50, tokens_in: 10, tokens_out: 4, text: '{"text":""}', tool_calls: 1 },
  { seq: 3, ts: '2026-11-22T10:00:00.120Z', agent: 'helper', session: 's1', turn: 't1', kind: 'op.end', op: 'tools.run', tool: 'weather', ok: true, duration_ms: 70 },
  { seq: 4, ts: '2026-11-22T10:00:00.200Z', agent: 'helper', session: 's1', turn: 't1', kind: 'op.end', op: 'llm.chat', model: 'gpt-test', ok: true, duration_ms: 80, tokens_in: 20, tokens_out: 12, tokens_reasoning: 3, text: '{"text":"Sunny 22C"}' },
  { seq: 5, ts: '2026-11-22T10:00:00.210Z', agent: 'helper', session: 's1', turn: 't1', kind: 'reply', ok: true, text: 'Sunny 22C' },
  { seq: 6, ts: '2026-11-22T10:00:00.220Z', agent: 'helper', session: 's1', turn: 't1', kind: 'turn.end', ok: true },
]

describe('playground replay helpers', () => {
  it('links QuickJS frames to the first matching draft file and line', () => {
    const files = { 'loop.ts': 'first()', 'lib/first.ts': 'function first() {\n  fail()\n}' }
    const message = 'Error: fail\n    at handler (sandclave:loops/v2:430:38)\n    at first (lib/first.ts:2:3)\n    at loop (loop.ts:1:1)'
    expect(findErrorSite(files, message)).toEqual({ file: 'lib/first.ts', line: 2, col: 3, snippet: 'fail()' })
    expect(findErrorSite({ 'assistant.ts': 'bad' }, 'SyntaxError\n    at inline.ts:1:3')?.file).toBe('assistant.ts')
    for (const frame of ['loop.ts:2:2', '/tmp/loop.ts:1:3', 'inline.ts:1:2', 'unknown.ts:1:1']) {
      expect(findErrorSite(files, 'Error\n    at foo (' + frame + ')')).toBeUndefined()
    }
    expect(findErrorSite(files, 'Error mentioning loop.ts:1')).toBeUndefined()
  })

  it('makes the local loop authoritative for CLI exports', () => {
    const yaml = portableScenario('loop_source: private\npackages: {x: /private}\nexpect: [hi]', '../src/chat.ts')
    expect(parse(yaml)).toEqual({ loop: '../src/chat.ts', expect: ['hi'] })
  })

  it('exports observable operations once and flags a missing turn input', () => {
    const result = exportTraceScenario('helper', [], [
      sampleEvents[0], sampleEvents[1], { ...sampleEvents[1], op: 'send' },
      { ...sampleEvents[1], op: 'tools.declared' },
      { ...sampleEvents[0], turn: 't2', text: '' },
      { ...sampleEvents[1], turn: 't2', kind: 'turn.skip', op: 'session.skip' },
      { ...sampleEvents[1], turn: 't2', op: 'session.skip' },
    ])
    expect(parse(result.yaml).expect_ops).toEqual(['llm.chat', 'session.skip'])
    expect(result.warnings).toContain('missing_input')
  })

  it('slices trace state accurately at any scrub step', () => {
    const mid = sliceTraceAt(sampleEvents, 2)
    expect(mid.step).toBe(2)
    expect(mid.total).toBe(6)
    expect(mid.elapsedMs).toBe(120)
    expect(mid.tokensIn).toBe(10)
    expect(mid.tokensOut).toBe(4)
    expect(mid.opsSoFar).toBe(2)
    expect(mid.repliesSoFar).toEqual([])
    expect(mid.visibleEvents).toHaveLength(3)

    const end = sliceTraceAt(sampleEvents, 99)
    expect(end.step).toBe(5)
    expect(end.tokensIn).toBe(30)
    expect(end.tokensOut).toBe(16)
    expect(end.tokensReasoning).toBe(3)
    expect(end.repliesSoFar).toEqual(['Sunny 22C'])
  })

  it('exports a valid scenario YAML from live messages and trace events', () => {
    const msgs: Message[] = [
      { id: 1, role: 'you', text: 'hello tool', at: new Date() },
      { id: 2, role: 'agent', text: 'Sunny 22C', at: new Date() },
    ]
    const yaml = traceToScenarioYAML('helper', msgs, sampleEvents)
    expect(yaml).toContain('agent: helper')
    expect(yaml).toContain('text: "hello tool"')
    expect(yaml).toContain('Sunny 22C')
    expect(yaml).toContain('weather')
    expect(yaml).toContain('tools.run')
    expect(starterScenarioYAML('demo')).toContain('agent: demo')
    expect(yamlHasExplicitAgent(yaml)).toBe(true)
    expect(yamlHasExplicitAgent('messages:\n  - from: tester\n    text: hi\n')).toBe(false)
    expect(yamlHasExplicitAgent('# agent: commented\nagent:\nmessages: []\n')).toBe(false)
  })

  it('compares baseline and candidate runs with aligned op diff and deltas', () => {
    const base: PlaygroundRun = {
      id: 'b',
      label: 'base',
      source: 'live',
      agent: 'helper',
      createdAt: '2026-11-22T10:00:00Z',
      ok: true,
      durationMs: 220,
      sends: ['Sunny 22C'],
      ops: ['llm.chat', 'tools.run', 'llm.chat'],
      events: sampleEvents,
    }
    const cand: PlaygroundRun = {
      id: 'c',
      label: 'cand',
      source: 'replay',
      agent: 'helper',
      createdAt: '2026-11-22T10:01:00Z',
      ok: true,
      durationMs: 120,
      sends: ['Clear 22C'],
      ops: ['llm.chat'],
      events: [sampleEvents[0], { ...sampleEvents[1], duration_ms: 40, tokens_out: 6 }, sampleEvents[4], sampleEvents[5]],
    }
    const cmp = compareRuns(base, cand)
    expect(cmp.delta.durationMs).toBe(-100)
    expect(cmp.delta.opCount).toBe(-2)
    expect(cmp.replyDiff).toEqual([{ index: 0, base: 'Sunny 22C', cand: 'Clear 22C', same: false }])
    expect(cmp.opDiff.filter((r) => r.status === 'removed')).toHaveLength(2)
    expect(cmp.opDiff.some((r) => r.status === 'changed' || r.status === 'same')).toBe(true)
  })
})

describe('replay evidence', () => {
  it.each([false, true])('pairs both echo turns before and after refresh with payload capture %s', capture => {
    const messages: Message[] = ['one', 'one', 'two', 'two'].map((text, id) => ({
      id, turn: id < 2 ? 't1' : 't2', text, role: id % 2 ? 'agent' : 'you', at: new Date(),
    }))
    const turn = (tid: string, text: string) => [sampleEvents[0], sampleEvents[4], sampleEvents[5]].map(ev =>
      ({ ...ev, turn: tid, text: capture && ev.kind !== 'turn.end' ? text : undefined }))
    const first = turn('t1', 'one')
    const latest = turn('t2', 'two')
    const before = exportTraceScenario('helper', messages, [...retainReplayEvents([], first), ...latest])
    const after = exportTraceScenario('helper', messages, [...first, ...latest])
    expect(before).toEqual(after)
    expect(before.incomplete).toBe(false)
    expect(parse(before.yaml)).toMatchObject({
      messages: [{ text: 'one' }, { text: 'two' }],
      expect_contains: ['one', 'two'],
    })
    const limited = exportTraceScenario('helper', messages, latest)
    expect(limited.warnings).toContain('partial_thread')
    expect(parse(limited.yaml)).toEqual(parse(before.yaml))
  })

  it('keeps mock evidence while discarding previous operation inputs and shell output', () => {
    const saved = retainReplayEvents([], [
      { ...sampleEvents[0], kind: 'op.start', op: 'shell.run', text: 'sensitive command' },
      { ...sampleEvents[1], op: 'shell.run', text: 'sensitive output' },
      sampleEvents[3],
    ])
    expect(JSON.stringify(saved)).not.toContain('sensitive')
    expect(saved.at(-1)?.text).toContain('Sunny')
  })

  it('does not assign earlier hidden turns the transcript of a later turn when reopened', () => {
    const hidden = [sampleEvents[0], sampleEvents[4]].map(ev => ({ ...ev, text: undefined }))
    const visible = [sampleEvents[0], sampleEvents[4]].map(ev => ({ ...ev, turn: 't2' }))
    const events = [...hidden, ...visible]
    const transcript = transcriptFromTrace(events)
    const result = exportTraceScenario('helper', transcript, events)
    expect(result.warnings).toEqual(expect.arrayContaining(['missing_input', 'missing_reply']))
    expect(parse(result.yaml)).toMatchObject({
      messages: [{ text: '' }, { text: 'hello tool' }],
      expect_contains: ['Sunny 22C'],
    })
    expect(buildRunFromLiveThread('helper', 's1', transcript, hidden).sends).toEqual([])
  })

  it('flags changed outcomes even if both host calls succeeded', () => {
    for (const [op, a, b] of [
      ['shell.run', { exit_code: 0 }, { exit_code: 1 }],
      ['http.request', { http_status: 200 }, { http_status: 500 }],
      ['shell.run', {}, { timed_out: true }],
      ['shell.status', { job_state: 'running' }, { job_state: 'failed' }],
    ] as const) {
      const run = (fields: Partial<TraceEvent>) => buildRunFromLiveThread('agent', 's1', [], [{ ...sampleEvents[1], op, ...fields }])
      const cmp = compareRuns(run(a), run(b))
      expect(cmp.delta.errorCount).toBe(1)
      expect(cmp.opDiff[0].status).toBe('changed')
    }
  })

  it('marks missing input and failed tool mocks instead of inventing successes', () => {
    const yaml = traceToScenarioYAML('helper', [], [
      { ...sampleEvents[1], text: undefined },
      { ...sampleEvents[2], ok: false, err: 'failed' },
    ])
    expect(yaml).toContain('input was not captured')
    expect(yaml).toContain('missing LLM output')
    expect(yaml).toContain('ok: false')
    expect(yaml).not.toContain('scenario reply')
    expect(yaml).not.toContain('hello')
    expect(yamlHasExplicitAgent('extras:\n  agent: nested')).toBe(false)
  })

  it('pins the latest turn consistently before and after a full ring refresh', () => {
    const messages: Message[] = ['one', 'old', 'two', 'new'].map((text, id) => ({
      id, text, role: id % 2 ? 'agent' : 'you', at: new Date(),
    }))
    const current = sampleEvents.map((ev) => ({ ...ev, turn: 't2', ts: ev.ts.replace('10:00', '11:00') }))
    for (const events of [current, [...sampleEvents, ...current]]) {
      const run = buildRunFromLiveThread('helper', 'thread', messages, events)
      expect(run.sends).toEqual(['new'])
      expect(run.durationMs).toBe(220)
      expect(run.events).toEqual(current)
    }
  })

  it('groups multi-LLM turns, flags repeated tools/truncation, redacts secrets, and finds candidate call sites', () => {
    const events: TraceEvent[] = [
      { seq: 1, ts: '2026-01-01T10:00:00Z', agent: 'a', session: 'a|1', turn: 't1', kind: 'turn.start', ok: true, text: 'Bearer secretToken12345' },
      { seq: 2, ts: '2026-01-01T10:00:01Z', agent: 'a', session: 'a|1', turn: 't1', kind: 'op.end', op: 'llm.chat', ok: true, text: JSON.stringify({ text: 'calling tool' }) },
      { seq: 3, ts: '2026-01-01T10:00:02Z', agent: 'a', session: 'a|1', turn: 't1', kind: 'op.end', op: 'tools.run', tool: 'shell_exec', ok: true },
      { seq: 4, ts: '2026-01-01T10:00:03Z', agent: 'a', session: 'a|1', turn: 't1', kind: 'op.end', op: 'tools.run', tool: 'shell_exec', ok: true },
      { seq: 5, ts: '2026-01-01T10:00:04Z', agent: 'a', session: 'a|1', turn: 't1', kind: 'op.end', op: 'llm.chat', ok: true, text: 'sk-abc1234567890XYZ…' },
    ]
    const exp = exportTraceScenario('a', [], events)
    expect(exp.yaml).toMatch(/^agent:/m)
    expect(exportTraceScenario('$new', [], events, false).yaml).not.toMatch(/^agent:/m)
    expect(exp.incomplete).toBe(true)
    expect(exp.redactedCount).toBe(2)
    expect(exp.warnings).toEqual(expect.arrayContaining(['multi_llm_per_turn', 'repeated_tool_calls', 'truncated_payload']))
    expect(exp.yaml).not.toContain('secretToken12345')
    expect(exp.yaml).not.toContain('sk-abc1234567890XYZ')
    expect(exp.yaml).toContain('Bearer [REDACTED]')

    const sites = findCandidateCallSites(
      {
        'lib/helper.ts': '// af-prelude-version: 2\nexport function ask() { return llm.chat([]) }\n',
        'loop.ts': '// af-prelude-version: 2\nfunction loop() {\n  const r = llm.chat([])\n}\n',
      },
      'llm.chat',
    )
    expect(sites).toHaveLength(2)
    expect(sites[0].file).toBe('lib/helper.ts')
    expect(sites[0].line).toBe(2)
    expect(sites[1].file).toBe('loop.ts')
    expect(sites[1].line).toBe(3)
  })
})

describe('draft regression export', () => {
  const result = { ok: true, sends: ['hello'], ops: ['search.web', 'llm.chat'], events: [], assertions: [], duration_ms: 12 }

  it('preserves declared input types, mocks and assertions and strips source overrides', () => {
    const yaml = `
agent: other
loop: /private
loop_source: secret-source
packages: {local: /private}
messages: [{type: timer}, {type: request, payload: {text: hi}}]
llm: [{match: hi, tool_calls: [{name: weather, args: {city: Oslo}}]}]
tools: {weather: {temperature: 1}}
ops:
  search.web: '{"ok":true,"results":[]}'
  agent.request: '{"payload":{"text":"done"}}'
expect: []
expect_ops_exact: [search.web, agent.request]
`
    const exp = exportDraftScenario('active', yaml, result)
    expect(exp.incomplete).toBe(false)
    const { loop, loop_source, packages, ...reviewed } = parse(yaml)
    expect(parse(exp.yaml)).toEqual({ ...reviewed, agent: 'active' })
    expect(parse(exportDraftScenario('', yaml, result).yaml).agent).toBeUndefined()
  })

  it('adds missing assertions on success and scrubs structured data and encoded JSON', () => {
    const exp = exportDraftScenario('a', `
messages: [{text: 'Bearer secretToken12345', payload: {password: 'private value'}}]
ops:
  agent.request: '{"payload":{"access_token":"private value"}}'
`, result)
    expect(exp.redactedCount).toBe(3)
    expect(exp.yaml).not.toMatch(/private value|secretToken12345/)
    const doc = parse(exp.yaml)
    expect(doc.expect).toEqual(result.sends)
    expect(doc.expect_ops).toEqual(result.ops)
    expect(JSON.parse(doc.ops['agent.request']).payload.access_token).toBe('[REDACTED]')
    const failed = exportDraftScenario('a', 'messages: [{text: hi}]', { ...result, ok: false })
    expect(failed.incomplete).toBe(true)
    expect(parse(failed.yaml).expect).toBeUndefined()
  })
})
