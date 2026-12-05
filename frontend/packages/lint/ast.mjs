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
