import { calleeName, isFunction, propertyName } from './ast.mjs'

const deferredCallees = new Set(['handler', 'server', 'useEffect', 'useLayoutEffect', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'addEventListener'])
const deferredKeys = /^(loader|beforeLoad|queryFn|mutationFn|on[A-Z]\w*)$/
const handlerNames = /^(on|handle)[A-Z]/

/**
 * `tadoku/no-clock-in-render`: the server and the hydrating browser render the same answer only when render reads no
 * clock. A clock read (`new Date()`, `Date.now()` or a helper named in `clocks`) is allowed only inside a function that
 * never runs while rendering: an async function, a route `loader` or `beforeLoad`, a query or mutation function, a
 * server function `handler`, an effect, a timer or an event handler. A helper named in `clocks` may read the clock;
 * its callers are checked instead.
 */
export const noClockInRender = {
  meta: {
    type: 'problem',
    schema: [{type: 'object', additionalProperties: false, properties: {clocks: {type: 'array', items: {type: 'string'}}}}],
    messages: {clock: 'Read today and the current year in a loader or on the server and pass them down; render must not read the clock.'},
  },
  create(context) {
    const clocks = new Set(context.options[0]?.clocks)
    const deferred = fn => {
      if (fn.async) return true
      const {parent} = fn
      if (parent.type === 'Property' && parent.value === fn) return deferredKeys.test(propertyName(parent.key) ?? '')
      if (parent.type === 'CallExpression' && parent.arguments.includes(fn)) return deferredCallees.has(calleeName(parent))
      if (parent.type === 'JSXExpressionContainer') return /^on[A-Z]/.test(parent.parent.name?.name ?? '')
      const id = fn.type === 'FunctionDeclaration' ? fn.id : parent.type === 'VariableDeclarator' ? parent.id : undefined
      return id?.type === 'Identifier' && (handlerNames.test(id.name) || clocks.has(id.name))
    }
    const check = node => {
      for (let current = node.parent; current; current = current.parent) if (isFunction(current) && deferred(current)) return
      context.report({node, messageId: 'clock'})
    }
    return {
      NewExpression: node => node.callee.type === 'Identifier' && node.callee.name === 'Date' && !node.arguments.length && check(node),
      CallExpression(node) {
        const {callee} = node
        if (callee.type === 'Identifier' ? clocks.has(callee.name) : callee.type === 'MemberExpression'
          && callee.object.type === 'Identifier' && callee.object.name === 'Date' && propertyName(callee.property) === 'now') check(node)
      },
    }
  },
}

const cacheMethods = new Set(['invalidateQueries', 'removeQueries', 'refetchQueries', 'resetQueries', 'cancelQueries', 'getQueryData', 'setQueryData', 'getQueriesData', 'setQueriesData'])
const changedLists = new Set(['remove', 'stale', 'refetch', 'refetchNow'])
const literalKey = node => node?.type === 'ArrayExpression' && (node.elements[0]?.type === 'TemplateLiteral'
  || (node.elements[0]?.type === 'Literal' && typeof node.elements[0].value === 'string'))
const property = (object, name) => object?.type === 'ObjectExpression'
  ? object.properties.find(each => each.type === 'Property' && propertyName(each.key) === name)?.value
  : undefined

/** The values a query key is built from: array elements, spread prefixes and key factory arguments. */
function* keyParts(node) {
  if (node.type === 'ArrayExpression') for (const element of node.elements) yield* keyParts(element.type === 'SpreadElement' ? element.argument : element)
  else if (node.type === 'CallExpression') for (const argument of node.arguments) yield* keyParts(argument)
  else if (node.type === 'MemberExpression' && propertyName(node.property) === 'queryKey') return
  else yield node
}
const partNames = node => node.type === 'Identifier' ? [node.name]
  : node.type === 'MemberExpression' ? [propertyName(node.property), ...partNames(node.object)] : []

/**
 * `tadoku/query-keys`: a read module owns its query keys. Invalidations, cache reads and writes and `settleMutation`
 * changes use the owner's exported key prefix or query options, never a literal key. A key never names the viewer, and
 * a read keyed by an account is not `perViewer`.
 */
export const queryKeys = {
  meta: {type: 'problem', schema: [], messages: {
    literal: 'Use the owning module\'s exported key prefix or its query options\' queryKey, not a literal key.',
    viewer: 'A query key never names the viewer: spread perViewer into a read that depends on who is signed in, or name the account it reads (accountId, ownerId).',
    account: 'A read keyed by an account stays with that account; drop perViewer.',
  }},
  create(context) {
    const literal = node => literalKey(node) && context.report({node, messageId: 'literal'})
    const changed = node => {
      const object = node?.type === 'ArrowFunctionExpression' ? node.body : node
      for (const name of changedLists) {
        const list = property(object, name)
        if (list?.type === 'ArrayExpression') list.elements.forEach(literal)
      }
    }
    return {
      CallExpression(node) {
        const name = calleeName(node)
        if (cacheMethods.has(name)) {
          literal(node.arguments[0])
          literal(property(node.arguments[0], 'queryKey'))
        } else if (name === 'settleMutation') changed(node.arguments[2])
      },
      Property(node) {
        if (propertyName(node.key) !== 'queryKey') return
        for (const part of keyParts(node.value)) {
          if (partNames(part).some(name => /viewer/i.test(name ?? ''))) context.report({node: part, messageId: 'viewer'})
        }
      },
      ObjectExpression(node) {
        const perViewer = node.properties.some(each => each.type === 'SpreadElement' && each.argument.type === 'Identifier' && each.argument.name === 'perViewer')
        const key = property(node, 'queryKey')
        if (!perViewer || !key) return
        if ([...keyParts(key)].some(part => partNames(part).some(name => /^(account|owner)Id$/.test(name ?? '')))) context.report({node: key, messageId: 'account'})
      },
    }
  },
}

/** The `createServerFn(...)` call a server function chain such as `createServerFn().middleware().handler()` starts with. */
function serverFnRoot(node) {
  for (let current = node; current?.type === 'CallExpression'; current = current.callee.object) {
    if (current.callee.type === 'Identifier') return current.callee.name === 'createServerFn' ? current : undefined
    if (current.callee.type !== 'MemberExpression') return undefined
  }
}

/** `tadoku/settle-mutation`: every call of a write server function is the request `settleMutation` settles. */
export const settleMutation = {
  meta: {type: 'problem', schema: [], messages: {unsettled: 'Settle this change through settleMutation in lib/mutation.ts so its failures and cache updates follow the shared rules.'}},
  create(context) {
    const writes = new Set()
    const calls = []
    const settled = node => {
      for (let current = node; current.parent && !isFunction(current.parent); current = current.parent) {
        const {parent} = current
        if (parent.type === 'CallExpression' && calleeName(parent) === 'settleMutation' && parent.arguments[1] === current) return true
      }
      return false
    }
    return {
      VariableDeclarator(node) {
        const method = propertyName(property(serverFnRoot(node.init)?.arguments[0], 'method'))
        if (node.id.type === 'Identifier' && method && method !== 'GET') writes.add(node.id.name)
      },
      CallExpression: node => node.callee.type === 'Identifier' && calls.push(node),
      'Program:exit'() {
        for (const call of calls) if (writes.has(call.callee.name) && !settled(call)) context.report({node: call, messageId: 'unsettled'})
      },
    }
  },
}

/** `tadoku/server-fn-middleware`: every server function in the file runs the `first` middleware before anything else. */
export const serverFnMiddleware = {
  meta: {
    type: 'problem',
    schema: [{type: 'object', additionalProperties: false, required: ['first'], properties: {first: {type: 'string'}}}],
    messages: {first: 'Chain .middleware([{{first}}, ...]) directly after createServerFn(): a call can reach the server function without its page.'},
  },
  create(context) {
    const {first} = context.options[0]
    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'createServerFn') return
        const member = node.parent
        const chained = member.type === 'MemberExpression' && propertyName(member.property) === 'middleware'
          && member.parent.type === 'CallExpression' && member.parent.arguments[0]?.elements?.[0]
        if (chained?.type !== 'Identifier' || chained.name !== first) context.report({node, messageId: 'first', data: {first}})
      },
    }
  },
}
