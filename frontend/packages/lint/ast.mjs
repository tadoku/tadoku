// Helpers shared by the tadoku/* rules.

const globCache = new Map()

/** Whether an absolute path ends with a frontend-relative glob such as `apps/*\/src/**\/*.server.ts` or `{a,b}.ts`. */
export function matchesGlob(path, glob) {
  let pattern = globCache.get(glob)
  if (!pattern) {
    const source = glob.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\{([^}]*)\}/g, (token, choices) => {
      if (choices !== undefined) return `(${choices.split(',').join('|')})`
      return {'**/': '(.*/)?', '**': '.*', '*': '[^/]*'}[token]
    })
    pattern = new RegExp(`(^|/)${source}$`)
    globCache.set(glob, pattern)
  }
  return pattern.test(path)
}

export const matchesAny = (path, globs = []) => globs.some(glob => matchesGlob(path, glob))

export const propertyName = node => node?.type === 'Identifier' ? node.name : typeof node?.value === 'string' ? node.value : undefined

/** `save` for `save()`, `queryClient.save()` and `queryClient['save']()`. */
export const calleeName = ({callee}) => callee.type === 'Identifier'
  ? callee.name
  : callee.type === 'MemberExpression' ? propertyName(callee.property) : undefined

export const isFunction = node => ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node?.type)

/** Whether `name` at `node` names a declaration in the file rather than a global. */
export function isBound(context, node, name) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    if (scope.set.get(name)?.defs.length) return true
  }
  return false
}

/** The identifiers that refer to a named function (a declaration or a variable it initialises), its declaration excluded. */
export function functionReferences(context, fn) {
  const id = fn.type === 'FunctionDeclaration' ? fn.id : fn.parent.type === 'VariableDeclarator' && fn.parent.init === fn ? fn.parent.id : undefined
  if (id?.type !== 'Identifier') return undefined
  for (let scope = context.sourceCode.getScope(fn.type === 'FunctionDeclaration' ? fn : fn.parent); scope; scope = scope.upper) {
    const variable = scope.set.get(id.name)
    if (variable?.defs.some(def => def.name === id)) return variable.references.map(ref => ref.identifier).filter(each => each !== id)
  }
  return undefined
}

/** Whether `fn` is called where it is defined, as in `(() => ...)()`. */
export const isImmediatelyInvoked = fn => fn.parent.type === 'CallExpression' && fn.parent.callee === fn

/** The value a `const` in the file was initialised with, for an identifier that refers to it. */
export function initializer(context, node) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const definition = scope.set.get(node.name)?.defs[0]?.node
    if (definition) return definition.type === 'VariableDeclarator' && definition.parent.kind === 'const' ? definition.init : undefined
  }
  return undefined
}

/** An expression without the TypeScript wrappers (`satisfies`, `as`, `!`) that leave its value unchanged. */
export const unwrap = node => ['TSSatisfiesExpression', 'TSAsExpression', 'TSNonNullExpression'].includes(node?.type) ? unwrap(node.expression) : node

/** The name an identifier is exported under: `utcToday` for `today` after `import {utcToday as today}`. */
export const importedName = (context, node) => {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const definition = scope.set.get(node.name)?.defs[0]?.node
    if (definition) return definition.type === 'ImportSpecifier' ? propertyName(definition.imported) : node.name
  }
  return node.name
}
