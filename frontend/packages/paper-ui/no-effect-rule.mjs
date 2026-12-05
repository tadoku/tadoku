const effects = new Set(['useEffect', 'useLayoutEffect'])
const timers = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame'])
const globals = new Set(['window', 'globalThis', 'self'])
const propertyName = node => node?.type === 'Identifier' ? node.name : node?.value
const memberName = node => node.computed ? node.property.value : node.property.name

export const noEffect = {
  meta: { type: 'problem', schema: [], messages: {
    forbidden: 'Use a route loader, TanStack Query, an event handler, useSyncExternalStore, a key reset or a sanctioned hook. Effects and timers need a reviewed call-site exception.',
  } },
  create(context) {
    const binding = (name, scope) => {
      for (let current = scope; current; current = current.upper) {
        const variable = current.set.get(name)
        if (variable) return variable
      }
    }
    const browserObject = (id, variable, visited = new Set()) => {
      if (!variable?.defs.length) return globals.has(id.name)
      if (visited.has(variable)) return false
      visited.add(variable)
      const definition = variable.defs.find(definition => definition.type === 'Variable')
      const initial = definition?.node.id.type === 'Identifier' ? definition.node.init : undefined
      return initial?.type === 'Identifier' && browserObject(
        initial, binding(initial.name, context.sourceCode.getScope(initial)), visited,
      )
    }
    const report = node => context.report({node, messageId: 'forbidden'})
    const inspectNamespace = (id, forbidden, react) => {
      const parent = id.parent
      if (parent.type === 'MemberExpression' && parent.object === id) {
        const name = memberName(parent)
        if (forbidden.has(name) || (react && !name)) report(parent)
      } else if (parent.type === 'VariableDeclarator' && parent.id.type === 'ObjectPattern') {
        for (const property of parent.id.properties) {
          if (property.type === 'RestElement' || forbidden.has(propertyName(property.key))) report(property)
        }
      } else if (react && !parent.type.startsWith('TS') && parent.type !== 'JSXMemberExpression') {
        report(id)
      }
    }
    return {
      ExportNamedDeclaration(node) {
        if (node.source?.value !== 'react') return
        for (const specifier of node.specifiers) {
          if (effects.has(propertyName(specifier.local))) report(specifier)
        }
      },
      ExportAllDeclaration(node) {
        if (node.source.value === 'react') report(node)
      },
      'Program:exit'() {
        for (const scope of context.sourceCode.scopeManager.scopes) {
          for (const reference of scope.references) {
            if (reference.isTypeReference && !reference.isValueReference) continue
            const id = reference.identifier
            if (id.parent.type === 'TSTypeQuery' || id.parent.type === 'TSQualifiedName') continue
            const variable = reference.resolved
            const imported = variable?.defs.find(definition => definition.type === 'ImportBinding')
            if (imported?.parent.source.value === 'react') {
              const specifier = imported.node
              if (specifier.type === 'ImportSpecifier') {
                if (effects.has(propertyName(specifier.imported))) report(id)
              } else inspectNamespace(id, effects, true)
            } else if (!variable?.defs.length && timers.has(id.name)) report(id)
            else if (browserObject(id, variable)) inspectNamespace(id, timers, false)
          }
        }
      },
    }
  },
}

const subscriptions = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'addEventListener', 'observe', 'subscribe'])
const calleeName = callee => callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' ? propertyName(callee.property) : undefined

const functionTypes = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])

/** Collects subscribing calls anywhere in the callback, and the returns that belong to the callback itself. */
function scan(node, found, nested = false) {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    node.forEach(child => scan(child, found, nested))
    return found
  }
  if (node.type === 'CallExpression' && subscriptions.has(calleeName(node.callee))) found.calls.push(node)
  if (node.type === 'ReturnStatement' && !nested) found.returns.push(node)
  const inner = nested || functionTypes.has(node.type)
  for (const [key, value] of Object.entries(node)) if (key !== 'parent' && value && typeof value === 'object') scan(value, found, inner)
  return found
}

// `return`, `return undefined`, `return null` or `return void x` stops nothing.
const stopsSomething = argument => argument && argument.type !== 'Literal' && !(argument.type === 'Identifier' && argument.name === 'undefined') && !(argument.type === 'UnaryExpression' && argument.operator === 'void')

/** A later return in the subscribing call's own block, or a block around it, so every path that subscribes cleans up. */
function cleanedUp(call, returns, callback) {
  // `return store.subscribe(on)` returns the unsubscribe function.
  if (calleeName(call.callee) === 'subscribe' && returns.some(statement => statement.argument === call)) return true
  const blocks = new Set()
  for (let current = call.parent; current && current !== callback; current = current.parent) {
    if (current.type === 'BlockStatement') blocks.add(current)
  }
  const cleanup = returns.find(statement => blocks.has(statement.parent) && statement.range[0] > call.range[1] && stopsSomething(statement.argument))
  // An earlier exit such as `if (!ready) return` leaves the subscription running.
  return Boolean(cleanup) && !returns.some(statement => statement.range[0] > call.range[1] && statement.range[0] < cleanup.range[0] && !stopsSomething(statement.argument))
}

/** An effect that starts a timer, listener, observer or subscription returns the cleanup that stops it. */
export const effectCleanup = {
  meta: { type: 'problem', schema: [], messages: {
    missing: 'This effect starts a timer, listener, observer or subscription; return a cleanup function that stops it.',
  } },
  create(context) {
    return {
      CallExpression(node) {
        if (!effects.has(calleeName(node.callee))) return
        const callback = node.arguments[0]
        if (callback?.type !== 'ArrowFunctionExpression' && callback?.type !== 'FunctionExpression') return
        if (callback.body.type !== 'BlockStatement') {
          // An expression body returns its value: a cleanup function, or what `subscribe` returns, which unsubscribes.
          const cleans = functionTypes.has(callback.body.type) || (callback.body.type === 'CallExpression' && calleeName(callback.body.callee) === 'subscribe')
          if (!cleans && scan(callback.body, { calls: [], returns: [] }).calls.length) context.report({node: callback, messageId: 'missing'})
          return
        }
        const { calls, returns } = scan(callback.body, { calls: [], returns: [] })
        if (calls.some(call => !cleanedUp(call, returns, callback))) context.report({node: callback, messageId: 'missing'})
      },
    }
  },
}
