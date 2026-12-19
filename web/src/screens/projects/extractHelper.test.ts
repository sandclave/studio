import { expect, it } from 'vitest'
import { extractHelper } from './extractHelper'

function source(selected = 'session.send("ready");') {
  const text = '// af-prelude-version: 2\nfunction loop() {\n  const msg = session.inbox();\n  session.send("ready");\n  session.send(msg.text);\n}\n'
  const from = text.indexOf(selected)
  return {
    files: { 'src/main.ts': text, 'lib/existing.ts': 'export function other() {}' },
    activeFile: 'src/main.ts', selection: { from, to: from + selected.length }, preludeVersion: 2,
  }
}

it('moves a whole statement to a new helper and imports it relative to its caller', () => {
  const initial = source()
  const edit = extractHelper(initial, 'lib/ready.ts', 'sayReady')
  if ('errorKey' in edit) throw new Error(edit.errorKey)
  expect(edit.files['lib/ready.ts']).toContain('export function sayReady() {\n  session.send("ready");')
  expect(edit.files['src/main.ts']).toBe(initial.files['src/main.ts']
    .replace('function loop', "import { sayReady } from '../lib/ready';\nfunction loop")
    .replace('session.send("ready");', 'sayReady();'))
})

it('supports creating an empty helper without a selection', () => {
  const edit = extractHelper(source(''), 'src/helper.ts', 'helper')
  if ('errorKey' in edit) throw new Error(edit.errorKey)
  expect(edit.files['src/main.ts']).toContain("import { helper } from './helper';")
  expect(edit.files['src/main.ts']).not.toContain('helper()')
})

it.each(['src/main.ts', './lib/existing.ts', 'lib//existing.ts', '../escape.ts', 'lib/./existing.ts', ''])(
  'refuses invalid or existing destinations (%s)', path => {
    const initial = source()
    expect(extractHelper(initial, path, 'sayReady')).toHaveProperty('errorKey')
    expect(initial).toEqual(source())
  },
)

it.each(['0step', 'session', 'loop', 'return', 'msg'])('rejects invalid or conflicting names (%s)', name => {
  expect(extractHelper(source(), 'helper.ts', name)).toHaveProperty('errorKey')
})

it.each(['session.send(msg.text);', 'session.send', 'const msg = session.inbox();', 'session.send("ready");\n  session.send(msg.text);'])(
  'keeps incomplete or scope-dependent selections in place (%s)', selected => {
    expect(extractHelper(source(selected), 'helper.ts', 'helper')).toHaveProperty('errorKey')
  },
)
