import { describe, expect, it } from 'vitest'
import { createTypeChecker } from './typecheck'

const check = createTypeChecker()
const loop = (body: string) => `// af-prelude-version: 2
import { loops } from "sandclave:loops/v1";
function loop() {
  loops.onText(msg => ${body});
}`

describe('in-memory TypeScript worker', () => {
  it('uses the canonical Prelude, standard loops, tool options and ES library', () => {
    expect(check(loop('loops.respond(msg, { history: 12, tools: tool.set(["files.read"]) })'))).toEqual([])
    expect(check(loop('msg.text.trim().startsWith("/") ? "help" : loops.turn(msg.text)'))).toEqual([])
    expect(check(loop('String(session.state.set("k", msg.text) === true)'))).toEqual([])
    expect(check(loop('JSON.stringify(shell.packages())'))).toEqual([])
    expect(check(loop('document.title'))[0]?.message).toContain('document')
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
