// Runs solely inside the semantic worker. The compiler sees these in-memory
// files, never the browser's DOM, the user's filesystem, or a network resolver.
import ts from 'typescript-browser'
import prelude from '../../../docs/ts/af.d.ts?raw'
import loops from '../../../docs/ts/standard_loops.d.ts?raw'
import tools from '../../../docs/ts/standard_tools.d.ts?raw'
import type { ScriptDiagnostic, SemanticCompletionItem } from './offsets'

const lib = import.meta.glob<string>(
  '../../node_modules/typescript-browser/lib/lib.{es5,es2015*,es2016*,es2017*,es2018*,es2019*,es2020*,decorators*}.d.ts',
  { eager: true, query: '?raw', import: 'default' },
)

const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  types: [],
  strict: true,
  noEmit: true,
  allowJs: true,
  skipLibCheck: true,
}

type File = { text: string; snapshot: ts.IScriptSnapshot; version: string }
type Files = Record<string, string>

export function createTypeChecker() {
  let version = 0
  let files = new Map<string, File>()
  const readFile = (path: string) => files.get(path)?.text
  const environment: Files = {
    '/types/af.d.ts': prelude,
    '/types/standard_loops.d.ts': loops,
    '/types/standard_tools.d.ts': tools,
  }
  for (const [path, text] of Object.entries(lib)) environment['/lib/' + path.split('/').pop()] = text
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => '/lib/lib.es2020.d.ts',
    getCurrentDirectory: () => '/',
    getScriptFileNames: () => [...files.keys()].filter(p => p.startsWith('/types/') || p.startsWith('/draft/')),
    getScriptVersion: path => files.get(path)?.version ?? '',
    getScriptSnapshot: path => files.get(path)?.snapshot,
    fileExists: path => files.has(path),
    readFile,
    readDirectory: () => [],
    useCaseSensitiveFileNames: () => true,
  })

  function update(source: string, activeFile = 'loop.ts', bundle: Files = {}, packages: Record<string, Files> = {}) {
    const next = new Map<string, File>()
    function put(path: string, text: string) {
      const previous = files.get(path)
      next.set(path, previous?.text === text ? previous :
        { text, snapshot: ts.ScriptSnapshot.fromString(text), version: String(++version) })
    }
    for (const [path, text] of Object.entries(environment)) put(path, text)
    for (const [path, text] of Object.entries(bundle)) put('/draft/' + path, text)
    const current = '/draft/' + activeFile
    put(current, source)
    // Sandclave packages expose the named exports of their source files.
    for (const [name, contents] of Object.entries(packages)) {
      const entries: string[] = []
      for (const [path, text] of Object.entries(contents)) {
        if (!/\.[jt]s$/.test(path)) continue
        put('/node_modules/' + name + '/src/' + path, text)
        entries.push('export * from ' + JSON.stringify('./src/' + path.replace(/\.[jt]s$/, '')))
      }
      put('/node_modules/' + name + '/index.ts', entries.join('\n'))
    }
    files = next
    return current
  }

  function check(source: string, activeFile?: string, bundle?: Files, packages?: Record<string, Files>): ScriptDiagnostic[] {
    const current = update(source, activeFile, bundle, packages)
    const diagnostics = [...service.getSyntacticDiagnostics(current), ...service.getSemanticDiagnostics(current)]
    return diagnostics.map(d => {
      const from = d.start ?? 0
      return {
        from,
        to: Math.min(from + (d.length ?? 1), source.length),
        line: (d.file?.getLineAndCharacterOfPosition(from).line ?? 0) + 1,
        severity: d.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
        message: 'TS' + d.code + ' · ' + ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        code: 'TS' + d.code,
      }
    })
  }

  // Contextual parameter types are known to TypeScript even when a handler
  // uses an alias, a custom parameter name or an imported behavior.
  function memberCompletions(source: string, pos: number, activeFile?: string, bundle?: Files, packages?: Record<string, Files>) {
    const prefix = source.slice(0, pos).match(/\.([A-Za-z0-9_$]*)$/)?.[1]
    if (prefix === undefined) return null
    const current = update(source, activeFile, bundle, packages)
    const info = service.getCompletionsAtPosition(current, pos, {})
    if (!info?.isMemberCompletion) return null
    const items: SemanticCompletionItem[] = []
    for (const entry of info.entries) {
      if (entry.kind !== ts.ScriptElementKind.memberVariableElement || !entry.name.startsWith(prefix)) continue
      items.push({ label: entry.name, kind: 'property' })
    }
    return items.length ? { from: pos - prefix.length, to: pos, items } : null
  }

  return Object.assign(check, { memberCompletions })
}
