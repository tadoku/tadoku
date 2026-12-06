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
// `f.call(...)` and `f.apply(...)` invoke f: `store.subscribe.call(store, on)`, or `watch.call(store, on)` for a renamed subscribe.
const invoked = callee => callee.type === 'MemberExpression' && ['call', 'apply'].includes(propertyName(callee.property)) ? callee.object : callee

const calleeName = callee => {
  const target = invoked(callee)
  return target.type === 'Identifier' ? target.name : target.type === 'MemberExpression' ? propertyName(target.property) : undefined
}

const functionTypes = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])

/** Collects subscribing calls anywhere in the callback, and the returns that belong to the callback itself. */
function scan(node, found, nested = false) {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) {
    node.forEach(child => scan(child, found, nested))
    return found
  }
  if (node.type === 'CallExpression' && (subscriptions.has(calleeName(node.callee)) ||
    (invoked(node.callee).type === 'Identifier' && found.renamed?.has(invoked(node.callee).name)))) found.calls.push(node)
  if (node.type === 'ReturnStatement' && !nested) found.returns.push(node)
  const inner = nested || functionTypes.has(node.type)
  for (const [key, value] of Object.entries(node)) if (key !== 'parent' && value && typeof value === 'object') scan(value, found, inner)
  return found
}


// `x as T`, `x!` and `x satisfies T` return x.
const isSubscribe = (node, renamed) => node?.type === 'CallExpression' && (calleeName(node.callee) === 'subscribe' ||
  (invoked(node.callee).type === 'Identifier' && renamed?.get(invoked(node.callee).name) === 'subscribe'))

/**
 * `const {subscribe: watch} = store`, `const watch = store.subscribe` or its `.bind(store)` anywhere in the file makes `watch(...)` a subscription.
 * ponytail: matched by name across the file, not by scope; resolve bindings if a same-named local ever collides.
 */
function renamedSubscriptions(program) {
  const renamed = new Map()
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(visit)
    if (node.type === 'ObjectPattern') {
      for (const property of node.properties) {
        const name = property.type === 'Property' && propertyName(property.key)
        if (name && subscriptions.has(name) && property.value?.type === 'Identifier') renamed.set(property.value.name, name)
      }
    }
    // `const watch = store.subscribe`, or `store.subscribe.bind(store)`
    const init = node.type === 'VariableDeclarator' && node.init?.type === 'CallExpression' && node.init.callee.type === 'MemberExpression' &&
      propertyName(node.init.callee.property) === 'bind' ? node.init.callee.object : node.init
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && init?.type === 'MemberExpression' &&
      subscriptions.has(propertyName(init.property))) renamed.set(node.id.name, propertyName(init.property))
    for (const [key, value] of Object.entries(node)) if (key !== 'parent' && value && typeof value === 'object') visit(value)
  }
  visit(program)
  return renamed
}

const unwrap = node => ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node?.type) ? unwrap(node.expression) : node

const within = (outer, node) => outer.range[0] <= node.range[0] && node.range[1] <= outer.range[1]

/** The helpers a top-level statement defines: `function f() {}` or `const f = () => {}`. */
function definedHelpers(statement) {
  if (statement.type === 'FunctionDeclaration' && statement.id) return [[statement.id.name, statement]]
  if (statement.type !== 'VariableDeclaration') return []
  return statement.declarations.filter(d => d.id.type === 'Identifier' && functionTypes.has(d.init?.type)).map(d => [d.id.name, d.init])
}

/** Whether `node` reads one of `names` anywhere, other than as a declared name or a property key. */
function reads(node, names) {
  let found = false
  const visit = n => {
    if (found || !n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(visit)
    if (n.type === 'Identifier' && names.has(n.name) && !(n.parent?.type === 'VariableDeclarator' && n.parent.id === n) &&
      !(n.parent?.type === 'FunctionDeclaration' && n.parent.id === n) && !(n.parent?.type === 'Property' && n.parent.key === n && !n.parent.computed) &&
      !(n.parent?.type === 'MemberExpression' && n.parent.property === n && !n.parent.computed)) found = true
    for (const [key, value] of Object.entries(n)) if (key !== 'parent' && value && typeof value === 'object') visit(value)
  }
  visit(node)
  return found
}

/**
 * Whether a block-body effect that subscribes cleans up, judged by its shape, so the rule stays predictable:
 * every bare `return` comes before the first statement that subscribes or runs a subscribing helper, and the effect
 * ends with `return` of a cleanup: a function, or a variable bound to one. A directly returned `subscribe(...)`, or a
 * variable bound to one, is its own cleanup only when the effect has started nothing else. Whether the cleanup stops
 * everything is left to review.
 */
function cleansUp(callback, renamed) {
  const body = callback.body.body
  const { calls, returns } = scan(callback.body, { calls: [], returns: [], renamed })
  // Calls inside a returned cleanup run at unmount, and a directly returned subscription is its own cleanup.
  const cleanups = returns.filter(r => functionTypes.has(unwrap(r.argument)?.type)).map(r => unwrap(r.argument))
  const returned = new Set(returns.map(r => unwrap(r.argument)).filter(node => isSubscribe(node, renamed)))
  const started = calls.filter(call => !returned.has(call) && !cleanups.some(fn => within(fn, call)))
  if (!started.length) return true
  const helpers = new Map(body.flatMap(definedHelpers))
  const subscribing = new Set([...helpers].filter(([, fn]) => started.some(call => within(fn, call))).map(([name]) => name))
  // A helper that runs a subscribing helper subscribes too.
  for (let grew = true; grew;) {
    grew = false
    for (const [name, fn] of helpers) if (!subscribing.has(name) && reads(fn, subscribing)) { subscribing.add(name); grew = true }
  }
  const isDefinition = statement => definedHelpers(statement).length > 0 && (statement.type === 'FunctionDeclaration' ||
    statement.declarations.every(d => functionTypes.has(d.init?.type)))
  const first = body.findIndex(statement => !isDefinition(statement) &&
    (started.some(call => within(statement, call)) || reads(statement, subscribing)))
  const last = body.at(-1)
  // A cleanup is a function, or a variable the effect binds to one. A variable bound to `subscribe(...)` counts only
  // when that subscription is all the effect has started by the return. A call's result is never trusted.
  const initOf = name => body.find(statement => statement.type === 'FunctionDeclaration' && statement.id?.name === name) ??
    body.flatMap(statement => statement.type === 'VariableDeclaration' ? statement.declarations : [])
      .find(declarator => declarator.id.type === 'Identifier' && declarator.id.name === name)?.init
  const cleanupAt = (node, at) => {
    const value = unwrap(node)
    if (functionTypes.has(value?.type)) return true
    if (value?.type !== 'Identifier') return false
    const init = unwrap(initOf(value.name))
    if (functionTypes.has(init?.type)) return true
    return isSubscribe(init, renamed) && started.every(call => call === init || call.range[0] > at.range[0])
  }
  const endsWithCleanup = last?.type === 'ReturnStatement' && cleanupAt(last.argument, last)
  // After something starts, an earlier return must hand back a cleanup too.
  const lateExit = returns.some(r => r !== last && !cleanupAt(r.argument, r) &&
    body.findIndex(statement => within(statement, r)) >= first)
  return Boolean(endsWithCleanup) && !lateExit
}

/** An effect that starts a timer, listener, observer or subscription returns the cleanup that stops it. */
export const effectCleanup = {
  meta: { type: 'problem', schema: [], messages: {
    inline: 'Pass the effect callback inline, so this rule can check that it cleans up what it starts.',
    missing: 'This effect starts a timer, listener, observer or subscription: put early returns before anything that starts one, and end the effect with `return` of a cleanup function that stops it.',
  } },
  create(context) {
    const aliases = new Set()
    let renamed
    return {
      Program(node) { renamed = renamedSubscriptions(node) },
      ImportDeclaration(node) {
        if (node.source.value !== 'react') return
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier' && effects.has(propertyName(specifier.imported))) aliases.add(specifier.local.name)
        }
      },
      CallExpression(node) {
        if (!effects.has(calleeName(node.callee)) && !(node.callee.type === 'Identifier' && aliases.has(node.callee.name))) return
        const callback = node.arguments[0]
        if (!callback) return
        if (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression') return context.report({node: callback, messageId: 'inline'})
        if (callback.body.type !== 'BlockStatement') {
          // An expression body returns its value: a cleanup function, or what `subscribe` returns, which unsubscribes
          // only the subscription it made itself.
          const body = unwrap(callback.body)
          const calls = scan(callback.body, { calls: [], returns: [], renamed }).calls
          const cleans = functionTypes.has(body.type) || (isSubscribe(body, renamed) && calls.every(call => call === body))
          if (!cleans && calls.length) context.report({node: callback, messageId: 'missing'})
          return
        }
        if (!cleansUp(callback, renamed)) context.report({node: callback, messageId: 'missing'})
      },
    }
  },
}
