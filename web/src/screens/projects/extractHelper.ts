import { typescriptLanguage } from '@codemirror/lang-javascript'
import { isKnownGlobal } from '@/script/api'
import { relativeImportCandidates, resolveRelativeImport } from '@/script/project'
import { keywords } from '@/script/token'
import { addBundleFile } from '../builder/loopFiles'

export interface HelperSource {
  files: Record<string, string>
  activeFile: string
  selection: { from: number; to: number }
  preludeVersion: number
}

export interface HelperEdit {
  path: string
  files: Record<string, string>
}

// Move only self-contained statements. A new module cannot capture locals,
// change the caller's control flow, or declare a value the caller still needs.
export function extractHelper(
  { files, activeFile, selection, preludeVersion }: HelperSource, filePath: string, name: string,
): HelperEdit | { errorKey: string } {
  const source = files[activeFile]
  const selected = source.slice(selection.from, selection.to)
  const body = selected.trim()
  const helper = `// af-prelude-version: ${preludeVersion}\nexport function ${name}() {\n  ${body || '// ...'}\n}\n`
  const added = addBundleFile(files, filePath, helper)
  if ('errorKey' in added) return added
  const { path } = added
  if (path.split('/').includes('.') || Object.keys(files).some(file => file.toLowerCase() === path.toLowerCase())) {
    return { errorKey: 'builder.loopFilePathInvalid' }
  }
  const spec = relativeImportCandidates(activeFile, { [path]: helper })[0].spec
  if (resolveRelativeImport(activeFile, spec, added.files).target !== path) return { errorKey: 'builder.loopFileExists' }

  const invalidName = { errorKey: 'projects.extract.invalidName' }
  if (!/^[a-zA-Z_$][\w$]*$/.test(name) || keywords.has(name) || isKnownGlobal(name) ||
    /^(?:arguments|eval|implements|interface|package|private|protected|public|static|loop)$/.test(name)) return invalidName
  const from = selection.from + selected.length - selected.trimStart().length
  const to = from + body.length
  const tree = typescriptLanguage.parser.parse(source)
  const bindings = new Set<string>()
  const references = new Set<string>()
  let unsafe = false
  tree.iterate({ enter(node) {
    const id = source.slice(node.from, node.to)
    if (node.name === 'VariableDefinition' || node.name === 'TypeDefinition') bindings.add(id)
    if (!body || node.from < from || node.to > to) return
    if (node.name === 'VariableName') references.add(id)
    if (node.type.isError || ['this', 'super', 'await', 'yield', 'TypeName', 'VariableDefinition', 'PropertyDefinition'].includes(node.name)) unsafe = true
  } })
  if (bindings.has(name)) return invalidName
  let next = source
  if (body) {
    const invalidSelection = { errorKey: 'projects.extract.invalidSelection' }
    let statement = tree.resolveInner(from, 1)
    while (statement.parent && statement.parent.name !== 'Block') statement = statement.parent
    if (statement.from !== from || unsafe || [...references].some(id => !isKnownGlobal(id) || bindings.has(id))) return invalidSelection
    while (statement.name === 'ExpressionStatement' && statement.to < to && statement.nextSibling) statement = statement.nextSibling
    if (statement.name !== 'ExpressionStatement' || statement.to !== to) return invalidSelection
    next = source.slice(0, from) + name + '();' + source.slice(to)
  }
  const header = /^\s*\/\/\s*af-prelude-version:[^\n]*(?:\n|$)/i.exec(next)?.[0] ?? ''
  const line = `import { ${name} } from '${spec}';\n`
  added.files[activeFile] = header + (header && !header.endsWith('\n') ? '\n' : '') + line + next.slice(header.length)
  return added
}
