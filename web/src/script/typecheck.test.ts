import { describe, expect, it } from 'vitest'
import { createTypeChecker } from './typecheck'

const check = createTypeChecker()
const loop = (body: string) => `// af-prelude-version: 2
import { run, assistant, turn } from "sandclave:loops/v2";
function loop() {
  run(msg => ${body});
}`

describe('in-memory TypeScript worker', () => {
  it('uses the canonical Prelude, standard loops, tool options and ES library', () => {
    expect(check(loop('assistant({ history: 12, tools: tool.set(["files.read"]) })(msg)'))).toEqual([])
    expect(check(loop('msg.text.trim().startsWith("/") ? "help" : turn(msg.text)'))).toEqual([])
    expect(check(loop('String(session.state.set("k", msg.text) === true)'))).toEqual([])
    expect(check(loop('JSON.stringify(shell.packages())'))).toEqual([])
    expect(check(loop('document.title'))[0]?.message).toContain('document')
  })

  it('types the same handler for direct, event-map and manual inbox use', () => {
    const common = `import { agent as taskAgent, run, assistant, researcher, isText, skip } from "sandclave:loops/v2";
const task = taskAgent();
const answer = assistant({history: 10, tools: msg => msg.text ? ["reader"] : [],
  context: (msg, messages) => messages, remember: false, transform: (_, text) => text.trim()});
const lookup = researcher();
`
    for (const body of [
      'run(answer)',
      'run(msg => msg.text.startsWith("/") ? skip("command") : lookup(msg))',
      'run({text: answer, shellResult: msg => { session.state.set("job", msg.payload.state) }})',
      'while (true) { const msg = session.inbox(); if (isText(msg)) { const result = task(msg); if (result.ok) session.send(result.text) } }',
    ]) {
      expect(check(common + 'function loop() { agent.info(); ' + body + ' }')).toEqual([])
    }
    expect(check(common + 'function loop() { run(msg => answer(msg.text)); }')[0]?.code).toBe('TS2345')
  })

  it('completes contextual members in text and shell-result callbacks', () => {
    const src = `import { run as receive } from "sandclave:loops/v2";
function loop() {
  receive({ text: incoming => incoming.te, shellResult(job) { log.info(job.payload.st) } })
}`
    const complete = (token: string) => check.memberCompletions(src, src.indexOf(token) + token.length)?.items.map(i => i.label)
    expect(complete('incoming.te')).toContain('text')
    expect(complete('job.payload.st')).toContain('state')
  })

  it('reports the exact UTF-16 range in a typed callback and clears the error after editing', () => {
    const source = loop('"🚀 " + msg.txt')
    const issue = check(source)[0]
    expect(issue).toMatchObject({ line: 4, severity: 'error', code: 'TS2551' })
    expect(source.slice(issue.from, issue.to)).toBe('txt')
    expect(issue.message).toContain("Did you mean 'text'")
    expect(check(source.replace('msg.txt', 'msg.text'))).toEqual([])
  })

  it('checks relative imports, sibling changes, package exports and removed files', () => {
    const source = 'import { reply } from "./lib/reply";\n' + loop('reply(msg.text)')
    const helper = 'export function reply(x: string) { return String(x) }'
    expect(check(source, 'main.ts', { 'lib/reply.ts': helper })).toEqual([])
    expect(check(source, 'main.ts', { 'lib/reply.ts': helper.replace('string', 'number') })[0]?.code).toBe('TS2345')
    expect(check(source, 'main.ts')[0]?.code).toBe('TS2307')
    expect(check(source.replace('./lib/reply', 'replies'), 'main.ts', {}, { replies: { 'reply.ts': helper } })).toEqual([])
  })
})
