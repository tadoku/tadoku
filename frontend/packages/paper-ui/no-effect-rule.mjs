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
function scan(node, found, nested = false, helper = undefined) {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    node.forEach(child => scan(child, found, nested, helper))
    return found
  }
  if (node.type === 'CallExpression' && subscriptions.has(calleeName(node.callee))) found.calls.push(node)
  // Where the effect runs a named helper, at any depth: a call of it, or a call that takes it as a callback.
  if (helper && node.type === 'CallExpression' && ((node.callee.type === 'Identifier' && node.callee.name === helper) ||
    node.arguments.some(arg => arg.type === 'Identifier' && arg.name === helper))) {
    (found.invocations ??= []).push(node)
  }
  if (node.type === 'ReturnStatement' && !nested) found.returns.push(node)
  const inner = nested || functionTypes.has(node.type)
  for (const [key, value] of Object.entries(node)) if (key !== 'parent' && value && typeof value === 'object') scan(value, found, inner, helper)
  return found
}

// `return`, `return undefined`, `return null` or `return void x` stops nothing.
const stopsSomething = argument => argument && argument.type !== 'Literal' && !(argument.type === 'Identifier' && argument.name === 'undefined') && !(argument.type === 'UnaryExpression' && argument.operator === 'void')

// `x as T`, `x!` and `x satisfies T` return x.
const unwrap = node => ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node?.type) ? unwrap(node.expression) : node

/** The index of the statement in `block` that holds `node`, or -1. */
const indexIn = (block, node) => block.body.findIndex(statement => statement.range[0] <= node.range[0] && node.range[1] <= statement.range[1])

/** The name a helper function defined in the effect is called by, or undefined. */
const helperName = fn => fn.id?.name ?? (fn.parent?.type === 'VariableDeclarator' ? fn.parent.id.name : undefined)

// A subscription's own cleanup stops it from firing again, which stops only one-shot timers it started.
const oneShot = new Set(['setTimeout', 'requestAnimationFrame'])

/** A later return in the subscribing call's own block, or a block around it, so every path that subscribes cleans up. */
function cleanedUp(call, calls, returns, callback, kind = calleeName(call.callee), depth = 0) {
  if (depth > 4) return false
  // `return store.subscribe(on)` returns the unsubscribe function for that subscription.
  if (calleeName(call.callee) === 'subscribe' && returns.some(statement => unwrap(statement.argument) === call)) return true
  let helper
  for (let current = call.parent; current && current !== callback; current = current.parent) {
    if (functionTypes.has(current.type)) helper = current
  }
  if (!helper) return pathCleanedUp(call, calls, returns, callback)
  const name = helperName(helper)
  if (!name) {
    // An inline callback of a subscribing call runs when that subscription fires; any other, such as the callback of
    // elements.forEach or promise.then, runs where it is written.
    const owner = helper.parent
    if (owner?.type === 'CallExpression' && owner.arguments.includes(helper) && subscriptions.has(calleeName(owner.callee))) return oneShot.has(kind)
    return pathCleanedUp(helper, calls, returns, callback)
  }
  // A named helper subscribes wherever the effect runs it, and `return helper(...)` returns the cleanup the helper
  // returns.
  const runs = (scan(callback.body, { calls: [], returns: [] }, false, name).invocations ?? [])
    .filter(run => (run.range[0] < helper.range[0] || run.range[1] > helper.range[1]) &&
      // The cleanup the effect returns runs at unmount, as with removeEventListener("scroll", helper).
      !returns.some(statement => functionTypes.has(statement.argument?.type) &&
        statement.argument.range[0] <= run.range[0] && run.range[1] <= statement.argument.range[1]))
  const handsBack = returnsCleanup(helper, call)
  return runs.every(run => {
    const passed = !(run.callee.type === 'Identifier' && run.callee.name === name)
    if (passed && subscriptions.has(calleeName(run.callee))) return oneShot.has(kind)
    if (handsBack && returns.some(statement => unwrap(statement.argument) === run)) return true
    return cleanedUp(run, calls, returns, callback, kind, depth + 1)
  })
}

/** Whether every path of a helper returns a cleanup for `call`: the subscription itself, or a cleanup it builds. */
function returnsCleanup(fn, call) {
  if (fn.body.type !== 'BlockStatement') return unwrap(fn.body) === call && calleeName(call.callee) === 'subscribe'
  const own = scan(fn.body, { calls: [], returns: [] }).returns
  if (own.length === 1 && unwrap(own[0].argument) === call) return calleeName(call.callee) === 'subscribe'
  return pathCleanedUp(call, [], own, fn)
}

/** Whether a cleanup return follows `node` on its path, with no bare exit between them. */
function pathCleanedUp(node, calls, returns, callback) {
  const blocks = []
  for (let current = node.parent; current && current !== callback; current = current.parent) {
    if (current.type === 'BlockStatement') blocks.push(current)
  }
  // A returned subscription cleans up only itself, so it is not the cleanup for another call.
  const cleanup = returns.find(statement => blocks.includes(statement.parent) && statement.range[0] > node.range[1] &&
    stopsSomething(statement.argument) && !calls.includes(unwrap(statement.argument)))
  if (!cleanup) return false
  // An exit on the call's path before the cleanup, such as `if (!ready) return`, leaves the subscription running.
  const afterCall = statement => blocks.some(block => indexIn(block, statement) > indexIn(block, node))
  return !returns.some(statement => statement.range[0] < cleanup.range[0] && !stopsSomething(statement.argument) && afterCall(statement))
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
          const body = unwrap(callback.body)
          const cleans = functionTypes.has(body.type) || (body.type === 'CallExpression' && calleeName(body.callee) === 'subscribe')
          if (!cleans && scan(callback.body, { calls: [], returns: [] }).calls.length) context.report({node: callback, messageId: 'missing'})
          return
        }
        const { calls, returns } = scan(callback.body, { calls: [], returns: [] })
        if (calls.some(call => !cleanedUp(call, calls, returns, callback))) context.report({node: callback, messageId: 'missing'})
      },
    }
  },
}
