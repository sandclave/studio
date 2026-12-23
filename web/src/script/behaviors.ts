import { typescriptLanguage } from '@codemirror/lang-javascript'
import type { SyntaxNode } from '@lezer/common'
import { stringify } from 'yaml'
import { standardLoopsDescriptor, standardLoopsSpecifier } from './standardLoops.generated'

export const behaviors = standardLoopsDescriptor.behaviors
export type Behavior = typeof behaviors[number]
export type BehaviorId = Behavior['id']
export type Settings = Record<string, string | number | readonly string[]>
export interface BehaviorCall {
  behavior: Behavior
  binding: string
  settings: Settings
  // Independently patch literal properties of handwritten declarations.
  options?: {
    values: Record<string, { from: number; to: number }>
    dynamic: string[]
    insertAt: number
    nonempty: boolean
  }
  from: number
  to: number
}

export function behaviorCaps(behavior: Behavior, settings: Settings): string[] {
  const caps: string[] = [...behavior.capabilities]
  if (behavior.id === 'monitor' && settings.channel) caps.push('channel.push')
  return caps
}

export const ranges: Record<string, [number, number]> = {
  iterations: [1, 3], count: [1, 10], timeoutSeconds: [1, 60],
}

// Intervals and minute steps are converted to signed nanosecond durations.
const maxSeconds = Math.floor((2 ** 63 - 1) / 1e9)

// Match the Runtime scheduler subset. Only minute and hour can vary.
function validSchedule(value: Settings[string]): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0.1 && value <= maxSeconds
  if (typeof value !== 'string') return false
  const fields = value.trim().split(/\s+/)
  if (fields.length !== 5 || fields.slice(2).some(part => part !== '*')) return false
  const [minute, hour] = fields
  if (/^\*\/[1-9]\d*$/.test(minute)) return hour === '*' && Number(minute.slice(2)) <= Math.floor(maxSeconds / 60)
  return /^\d+$/.test(minute) && Number(minute) < 60 &&
    (hour === '*' || (/^\d+$/.test(hour) && Number(hour) < 24))
}

export function validSettings(behavior: Behavior, settings: Settings): boolean {
  const address = /^agent:[\w.-]+$/
  return Object.entries(behavior.defaults).every(([key, initial]) => {
    const value = settings[key]
    if (key === 'every') return validSchedule(value)
    if (typeof initial === 'number') {
      const [min, max] = ranges[key]
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    }
    if (Array.isArray(initial)) {
      if (!Array.isArray(value) || !value.length || !value.every(v => typeof v === 'string' && v.trim())) return false
      return key === 'workers'
        ? value.length <= 8 && new Set(value).size === value.length && value.every(v => address.test(v))
        : value.length <= 16
    }
    if (typeof value !== 'string') return false
    if (key === 'channel' || key === 'replyTo') {
      return value.trim() === value && Boolean(settings.channel) === Boolean(settings.replyTo)
    }
    if (key === 'command') return /^\/[\w-]+$/.test(value)
    if (key === 'address') return address.test(value)
    return !!value.trim()
  })
}

// Rewrite only identifiers in the known template. Never rescan a user's literal.
export function renderCall(behavior: Behavior, settings: Settings = behavior.defaults, names?: Map<string, string>): string {
  if (!validSettings(behavior, settings)) throw new TypeError('Invalid behavior settings')
  return behavior.pattern.replace(/\$[a-zA-Z]+\b|\b[a-zA-Z]+(?=\()/g, token =>
    token.startsWith('$') ? JSON.stringify(settings[token.slice(1)]) : names?.get(token) ?? token)
}

export function behaviorSource(b: Behavior, settings: Settings = b.defaults): string {
  return '// af-prelude-version: 2\nimport { ' + b.imports.join(', ') + ' } from "' + standardLoopsSpecifier +
    '";\n\nfunction loop() {\n  ' + renderCall(b, settings) + ';\n}\n'
}

// Recognize literal factory options even when some are omitted or reordered.
const requiredOptions: Partial<Record<BehaviorId, readonly string[]>> = {
  researcher: [], reviewer: ['criteria'], supervisor: ['workers'],
}

export function matchFactory(source: string, call: SyntaxNode, method: string, partial = false): BehaviorCall | undefined {
  const args = call.getChild('ArgList')
  if (!args) return
  const binding = source.slice(call.from, args.from).trim()
  const behavior = behaviors.find(b => requiredOptions[b.id] && method === b.id)
  if (!behavior) return
  const settings: Settings = { ...behavior.defaults }
  const seen = new Set<string>()
  const object = args.firstChild?.nextSibling
  const options: NonNullable<BehaviorCall['options']> = { values: {}, dynamic: [], insertAt: 0, nonempty: false }
  if (object?.name === 'ObjectExpression') {
    options.insertAt = object.from + 1
    const rest = object.nextSibling
    if ((rest?.name === ',' ? rest.nextSibling : rest)?.name !== ')') return
    for (let prop = object.firstChild?.nextSibling; prop && prop.name !== '}'; prop = prop.nextSibling) {
      if (prop.name === ',' || (partial && ['LineComment', 'BlockComment'].includes(prop.name))) continue
      const key = prop.firstChild
      const colon = key?.nextSibling
      const value = colon?.nextSibling
      if (prop.name !== 'Property' || key?.name !== 'PropertyDefinition') return
      const name = source.slice(key.from, key.to)
      if (seen.has(name) || !Object.hasOwn(settings, name)) return
      seen.add(name)
      options.nonempty = true
      if (colon?.name !== ':' || !value || value.nextSibling) {
        if (!partial) return
        options.dynamic.push(name)
        continue
      }
      try {
        settings[name] = JSON.parse(source.slice(value.from, value.to))
        options.values[name] = { from: value.from, to: value.to }
      } catch {
        if (!partial) return
        options.dynamic.push(name)
      }
    }
  } else if (object?.name !== ')') return
  if (requiredOptions[behavior.id]!.some(key => !seen.has(key)) || !validSettings(behavior, settings)) return
  return { behavior, binding, settings, from: call.from, to: call.to,
    options: partial && options.insertAt ? options : undefined }
}

// Match the whole starter expression structurally. Only literal settings may
// differ. A comment, extra statement or computed value keeps the call manual.
const patterns = behaviors.filter(b => Object.keys(b.defaults).length).map(behavior => ({
  behavior, node: typescriptLanguage.parser.parse(behavior.pattern).topNode.firstChild!.firstChild!,
}))

export function matchBehavior(source: string, call: SyntaxNode, bindings: Map<string, string>): BehaviorCall | undefined {
  const binding = source.slice(call.from, call.firstChild!.to)
  const inner = call.getChild('ArgList')?.firstChild?.nextSibling
  if (inner?.name === 'CallExpression' && inner.nextSibling?.name === ')' && inner.firstChild) {
    const method = bindings.get(source.slice(inner.from, inner.firstChild.to))
    const options = method && matchFactory(source, inner, method)
    if (options) return { ...options, binding, from: call.from, to: call.to }
  }
  for (const { behavior, node } of patterns) {
    const settings: Settings = {}
    function matches(expected: SyntaxNode, actual: SyntaxNode): boolean {
      const token = behavior.pattern.slice(expected.from, expected.to)
      if (!expected.firstChild && token.startsWith('$') && Object.hasOwn(behavior.defaults, token.slice(1))) {
        try { settings[token.slice(1)] = JSON.parse(source.slice(actual.from, actual.to)) }
        catch { return false }
        return true
      }
      if (expected.name !== actual.name) return false
      if (!expected.firstChild) {
        const name = source.slice(actual.from, actual.to)
        return (behavior.imports as readonly string[]).includes(token) ? bindings.get(name) === token : name === token
      }
      let right = actual.firstChild
      for (let left: SyntaxNode | null = expected.firstChild; left; left = left.nextSibling) {
        if (!right || !matches(left, right)) return false
        right = right.nextSibling
      }
      return !right
    }
    if (matches(node, call) && validSettings(behavior, settings)) {
      return { behavior, binding, settings, from: call.from, to: call.to }
    }
  }
}

// Mock only external operations. A timer event, request or shell result must
// exercise the same handler the live runtime would dispatch.
export function behaviorScenario(b: Behavior, settings: Settings = b.defaults) {
  const text = [{ text: 'Check status.' }]
  const clock = typeof settings.every === 'string' ? 'scheduler.cron' : 'scheduler.every'
  const search = { 'search.web': JSON.stringify({ ok: true, results: [
    { title: 'Guide', url: 'https://example.org/guide', snippet: 'The guide is available.' },
  ] }) }
  const worker = { 'agent.request': JSON.stringify({ payload: { text: 'Ready.' } }) }
  const modelCalls = (count: number) => Array(count).fill('llm.chat')
  const scenario = (data: object) => ({ id: b.id, yaml: stringify({ timeout: '3s', ...data }) })
  switch (b.id) {
    case 'researcher':
      return scenario({ messages: text, ops: search, llm: [{ match: 'example.org/guide', text: 'See https://example.org/guide' }],
        expect: ['See https://example.org/guide'], expect_ops: ['search.web', 'llm.chat'] })
    case 'reviewer':
      return scenario({ messages: text, llm: [{ match: 'Review this draft', text: 'Revised.' }, { text: 'Draft.' }],
        expect: ['Revised.'], expect_ops_exact: modelCalls(Number(settings.iterations) + 1) })
    case 'workflow':
      return scenario({ messages: text, llm: [{ text: 'Done.' }], expect: ['Done.'],
        expect_ops_exact: modelCalls((settings.steps as string[]).length) })
    case 'router':
      return scenario({ messages: [{ text: 'hello' }, { text: settings.command + ' status' }], ops: worker,
        expect: [settings.fallback, 'Ready.'], expect_ops: ['agent.request'] })
    case 'worker':
      return scenario({ messages: [{ type: 'request', text: 'Check status.' }], llm: [{ text: 'Ready.' }],
        expect: ['Ready.'], expect_ops: ['llm.chat', 'agent.reply'] })
    case 'supervisor':
      return scenario({ messages: text, ops: worker, llm: [{ match: 'Ready.', text: 'All ready.' }],
        expect: ['All ready.'], expect_ops_exact: [...Array((settings.workers as string[]).length).fill('agent.request'), 'llm.chat'] })
    case 'schedule':
      return scenario({ messages: [{ type: 'timer' }], llm: [{ text: 'Report.' }], expect_ops: [clock, 'llm.chat', 'session.state.set'] })
    case 'monitor':
      return scenario({ messages: [{ type: 'timer' }, { type: 'timer' }], ops: search, expect: settings.channel ? ['Guide\nhttps://example.org/guide'] : [],
        expect_ops: [clock, 'search.web', 'session.state.get', 'session.state.set', 'search.web', 'session.state.get'] })
    case 'onText':
      return scenario({ messages: text, expect: [settings.prefix + 'Check status.'] })
    case 'events':
      return scenario({ messages: [{ text: 'Status?' }, { type: 'shell.result', payload: { state: 'finished' } }, ...text],
        expect: [settings.fallback, 'finished'] })
  }
}
