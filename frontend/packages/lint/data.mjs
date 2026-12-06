import { calleeName, functionReferences, importedName, initializer, isFunction, isImmediatelyInvoked, propertyName, unwrap } from './ast.mjs'

const deferredCallees = new Set(['handler', 'server', 'useEffect', 'useLayoutEffect', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'addEventListener'])
// A handler wrapper's callback runs whenever its result is called, so the result is judged like a named function.
const handlerWrappers = new Set(['useCallback', 'debounce', 'throttle'])
const deferredKeys = /^(loader|beforeLoad|queryFn|mutationFn|on[A-Z]\w*)$/

/** Whether a function, or a reference to one, sits where only a later event calls it: a handler prop or a deferred callee's argument. */
function deferredPosition(node) {
  const {parent} = node
  if (parent.type === 'Property' && parent.value === node) return deferredKeys.test(propertyName(parent.key) ?? '')
  if (parent.type === 'CallExpression' && parent.arguments.includes(node)) return deferredCallees.has(calleeName(parent))
  if (parent.type === 'JSXExpressionContainer') return /^on[A-Z]/.test(parent.parent.name?.name ?? '')
  return false
}

/** Whether a function is exported, by its declaration or through an export of its name. */
const exported = (fn, references) => [fn.parent, fn.parent.parent].some(each => each?.type === 'ExportNamedDeclaration' || each?.type === 'ExportDefaultDeclaration')
  || fn.parent.parent?.parent?.type === 'ExportNamedDeclaration'
  || references.some(reference => ['ExportSpecifier', 'ExportDefaultDeclaration'].includes(reference.parent.type))

/**
 * `tadoku/no-clock-in-render`: the server and the hydrating browser render the same answer only when render reads no
 * clock. A clock read (`new Date()`, `Date.now()` or a helper named in `clocks`) is allowed only inside a function that
 * never runs while rendering: an async function, a route `loader` or `beforeLoad`, a query or mutation function, a
 * server function `handler`, an effect, a timer or an event handler. A function defined in the file and only referenced
 * from such places counts as one; a helper named in `clocks` may read the clock, and its callers are checked instead.
 */
export const noClockInRender = {
  meta: {
    type: 'problem',
    schema: [{type: 'object', additionalProperties: false, properties: {clocks: {type: 'array', items: {type: 'string'}}}}],
    messages: {clock: 'Read today and the current year in a loader or on the server and pass them down; render must not read the clock.'},
  },
  create(context) {
    const clocks = new Set(context.options[0]?.clocks)
    const visiting = new Set()
    const insideDeferred = node => {
      for (let current = node.parent; current; current = current.parent) if (isFunction(current) && deferred(current)) return true
      return false
    }
    const deferred = fn => {
      if (fn.async || deferredPosition(fn)) return true
      if (isImmediatelyInvoked(fn) || visiting.has(fn)) return false
      const id = fn.type === 'FunctionDeclaration' ? fn.id : fn.parent.type === 'VariableDeclarator' ? fn.parent.id : undefined
      if (id?.type === 'Identifier' && clocks.has(id.name)) return true
      const wrapper = fn.parent.type === 'CallExpression' && fn.parent.arguments.includes(fn) && handlerWrappers.has(calleeName(fn.parent))
      // The value callers reach: the function itself, or the handler a wrapper such as useCallback returns for it.
      const value = wrapper ? fn.parent : fn
      if (wrapper && deferredPosition(value)) return true
      const references = functionReferences(context, value)
      // An exported function has callers this file cannot see; only a helper named in `clocks` may read the clock.
      if (!references?.length || exported(value, references)) return false
      visiting.add(fn)
      try {
        return references.every(reference => deferredPosition(reference) || insideDeferred(reference))
      } finally {
        visiting.delete(fn)
      }
    }
    const check = node => insideDeferred(node) || context.report({node, messageId: 'clock'})
    const isClock = node => node.type === 'Identifier' ? clocks.has(importedName(context, node)) : node.type === 'MemberExpression'
      && node.object.type === 'Identifier' && node.object.name === 'Date' && propertyName(node.property) === 'now'
    return {
      NewExpression: node => node.callee.type === 'Identifier' && node.callee.name === 'Date' && !node.arguments.length && check(node),
      CallExpression(node) {
        // `Date()` without `new` returns the current time as text.
        if (isClock(node.callee) || (node.callee.type === 'Identifier' && node.callee.name === 'Date')) check(node)
        // `useState(Date.now)` and `.map(utcToday)` call the clock where they run, unless a deferred callee takes it.
        if (!deferredCallees.has(calleeName(node))) for (const argument of node.arguments) if (isClock(argument)) check(argument)
      },
    }
  },
}

const listMethods = new Set(['map', 'filter', 'slice', 'concat', 'flat', 'reverse', 'sort', 'toReversed', 'toSorted', 'toSpliced', 'with'])
const cacheMethods = new Set(['getQueryState', 'isFetching', 'isMutating', 'invalidateQueries', 'removeQueries', 'refetchQueries', 'resetQueries', 'cancelQueries', 'getQueryData', 'setQueryData', 'getQueriesData', 'setQueriesData'])
const changedLists = new Set(['remove', 'stale', 'refetch', 'refetchNow'])
const literalKey = value => {
  const node = unwrap(value)
  return node?.type === 'ArrayExpression' && (node.elements[0]?.type === 'TemplateLiteral'
    || (node.elements[0]?.type === 'Literal' && typeof node.elements[0].value === 'string'))
}
const property = (object, name) => object?.type === 'ObjectExpression'
  ? object.properties.find(each => each.type === 'Property' && propertyName(each.key) === name)?.value
  : undefined


/** The values a function returns: its expression body, or the arguments of its own return statements. */
function returned(fn) {
  if (fn.body.type !== 'BlockStatement') return [fn.body]
  const values = []
  const visit = node => {
    if (node !== fn.body && isFunction(node)) return
    if (node.type === 'ReturnStatement') return node.argument && values.push(node.argument)
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent') continue
      for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') visit(child)
    }
  }
  visit(fn.body)
  return values
}

/** The values a query key is built from: array elements, object values, spread prefixes and key factory arguments. */
function* keyParts(value) {
  const node = unwrap(value)
  if (node.type === 'ObjectExpression') {
    for (const each of node.properties) yield* keyParts(each.type === 'SpreadElement' ? each.argument : each.value)
  } else if (node.type === 'ArrayExpression') {
    for (const element of node.elements) if (element) yield* keyParts(element.type === 'SpreadElement' ? element.argument : element)
  } else if (node.type === 'CallExpression') for (const argument of node.arguments) yield* keyParts(argument)
  else if (node.type === 'MemberExpression' && propertyName(node.property) === 'queryKey') return
  else yield node
}
/** `viewerId` and `currentViewer` name the viewer; `reviewerId` does not. */
const namesViewer = name => /viewer/i.test(name ?? '') && !/[a-z]viewer/.test(name)
/**
 * Every name a key part reads: identifiers and property names anywhere in its value, through `?.`, `!`, `??`,
 * conditionals and template literals, but not in types, nested functions or another read's `.queryKey`.
 */
function partNames(node) {
  if (!node || typeof node.type !== 'string' || isFunction(node)) return []
  if (node.type === 'Identifier') return [node.name]
  if (node.type === 'MemberExpression' && !node.computed) {
    const name = propertyName(node.property)
    return name === 'queryKey' ? [] : [name, ...partNames(node.object)]
  }
  return Object.entries(node).flatMap(([key, value]) => ['parent', 'typeAnnotation', 'typeArguments', 'typeParameters'].includes(key)
    ? [] : (Array.isArray(value) ? value : [value]).flatMap(partNames))
}

/**
 * `tadoku/query-keys`: a read module owns its query keys. Invalidations, cache reads and writes and `settleMutation`
 * changes use the owner's exported key prefix or query options, never a literal key. A key never names the viewer.
 */
export const queryKeys = {
  meta: {type: 'problem', schema: [], messages: {
    literal: 'Use the owning module\'s exported key prefix or its query options\' queryKey, not a literal key.',
    viewer: 'A query key never names the viewer: spread perViewer into a read that depends on who is signed in, or name the account it reads (accountId, ownerId).',
  }},
  create(context) {
    // A key held in a const inside a function is read through it; a module-level const is its owner's definition.
    const local = node => {
      node = unwrap(node)
      if (node?.type !== 'Identifier') return node
      const value = initializer(context, node)
      return value && context.sourceCode.getScope(value).type !== 'module' ? unwrap(value) : node
    }
    const literal = node => {
      node = local(node)
      if (node?.type === 'ConditionalExpression') return [node.consequent, node.alternate].forEach(literal)
      if (literalKey(node)) context.report({node, messageId: 'literal'})
    }
    const isKeyList = type => type?.type === 'TSArrayType' && type.elementType.type === 'TSTypeReference' && type.elementType.typeName.name === 'QueryKey'
    // The value a name of the file stands for: a const's initialiser or a function declaration.
    const value = node => {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const definition = scope.set.get(node.name)?.defs[0]?.node
        if (!definition) continue
        if (definition.type === 'FunctionDeclaration') return definition
        return definition.type === 'VariableDeclarator' && definition.parent.kind === 'const' ? definition.init : undefined
      }
      return undefined
    }
    /**
     * Checks every key list a change can reach: array elements are keys, and the walk follows objects, conditionals,
     * call arguments such as callbacks, the values functions return and the same-file helpers and consts it meets.
     */
    const changed = root => {
      const seen = new Set()
      const walk = node => {
        node = unwrap(node)
        if (!node || seen.has(node)) return
        seen.add(node)
        if (node.type === 'Identifier') return walk(value(node))
        if (isFunction(node)) return returned(node).forEach(walk)
        if (node.type === 'ArrayExpression') {
          for (const element of node.elements) {
            if (element?.type === 'SpreadElement') walk(element.argument)
            else if (element) literal(element), walk(element)
          }
        } else if (node.type === 'ObjectExpression') {
          for (const each of node.properties) walk(each.type === 'SpreadElement' ? each.argument : each.value)
        } else if (node.type === 'ConditionalExpression') {
          walk(node.consequent), walk(node.alternate)
        } else if (node.type === 'LogicalExpression') {
          walk(node.left), walk(node.right)
        } else if (node.type === 'CallExpression') {
          // `ids.map(id => ['log', id])` and `Array.from(ids, id => ['log', id])` list what their callback returns.
          const method = propertyName(node.callee.property)
          const arrayFrom = node.callee.object?.type === 'Identifier' && node.callee.object.name === 'Array' && method === 'from'
          const mapper = method === 'map' ? node.arguments[0] : arrayFrom ? node.arguments[1] : undefined
          const callback = mapper?.type === 'Identifier' ? value(mapper) : mapper
          if (isFunction(callback)) returned(callback).forEach(literal)
          // `keys.slice(0, 5)` and the like hand on the list they are called on.
          if (listMethods.has(method)) walk(node.callee.object)
          if (node.callee.type === 'Identifier') walk(node.callee)
          node.arguments.forEach(walk)
        }
      }
      walk(root)
    }
    // The `queryKey`s of a filters object, read through consts and spreads such as `{...filters, exact: true}`.
    const filterKeys = (node, seen = new Set()) => {
      node = unwrap(node)
      if (node?.type === 'Identifier') node = unwrap(value(node))
      if (node?.type === 'ConditionalExpression') return [node.consequent, node.alternate].flatMap(each => filterKeys(each, seen))
      if (node?.type === 'LogicalExpression') return [node.left, node.right].flatMap(each => filterKeys(each, seen))
      if (node?.type !== 'ObjectExpression' || seen.has(node)) return []
      seen.add(node)
      return node.properties.flatMap(each => each.type === 'SpreadElement' ? filterKeys(each.argument, seen)
        : ['queryKey', 'mutationKey'].includes(propertyName(each.key)) ? [each.value] : [])
    }
    const isChanged = type => type?.type === 'TSTypeReference' && type.typeName.type === 'Identifier' && type.typeName.name === 'Changed'
    const typedFunction = node => {
      const type = node.returnType?.typeAnnotation
      if (isChanged(type)) returned(node).forEach(changed)
      if (isKeyList(type)) changed(node)
    }
    return {
      CallExpression(node) {
        const name = calleeName(node)
        // `queryClient.getQueryCache().findAll(filters)` matches cached queries the same way.
        const cacheFind = ['find', 'findAll'].includes(name) && node.callee.object?.type === 'CallExpression'
          && ['getQueryCache', 'getMutationCache'].includes(calleeName(node.callee.object))
        if (cacheMethods.has(name) || cacheFind) {
          literal(node.arguments[0])
          filterKeys(node.arguments[0]).forEach(literal)
        } else if (name === 'settleMutation') changed(node.arguments[2])
      },
      VariableDeclarator(node) {
        if (isChanged(node.id.typeAnnotation?.typeAnnotation) || isChanged(node.init?.typeAnnotation)) changed(node.init)
      },
      ArrowFunctionExpression: typedFunction,
      FunctionExpression: typedFunction,
      FunctionDeclaration: typedFunction,
      Property(node) {
        if (propertyName(node.key) !== 'queryKey') return
        for (const part of keyParts(node.value)) {
          if (partNames(part).some(namesViewer)) context.report({node: part, messageId: 'viewer'})
        }
      },
    }
  },
}

/** The `createServerFn(...)` call a server function chain such as `createServerFn().middleware().handler()` starts with. */
function serverFnRoot(context, node) {
  for (let current = node; current?.type === 'CallExpression'; current = current.callee.object) {
    if (current.callee.type === 'Identifier') return importedName(context, current.callee) === 'createServerFn' ? current : undefined
    if (current.callee.type !== 'MemberExpression') return undefined
  }
}

/**
 * Whether an identifier uses the value it names, rather than declaring or exporting it, naming a property or
 * appearing in a type.
 */
function handsOn(node) {
  const {parent} = node
  if (parent.type === 'VariableDeclarator' && parent.id === node) return false
  if (['ExportSpecifier', 'ExportDefaultDeclaration'].includes(parent.type)) return false
  if (parent.type === 'MemberExpression' && parent.property === node && !parent.computed) return false
  if (parent.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) return false
  return !parent.type.startsWith('TS') || parent.expression === node
}

/**
 * `tadoku/settle-mutation`: every call of a write server function is the request `settleMutation` settles. A write
 * server function stays private to the module that settles it, so every call is in a file this rule reads.
 */
export const settleMutation = {
  meta: {type: 'problem', schema: [], messages: {
    unsettled: 'Settle this change through settleMutation in lib/mutation.ts so its failures and cache updates follow the shared rules.',
    exported: 'Keep a write server function private to its module and export the hook that settles it.',
  }},
  create(context) {
    const writes = new Set()
    const references = []
    // The write declaration an identifier refers to, through scopes, so a parameter of the same name is not the write.
    const write = node => {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name)
        if (variable) return variable.defs.some(def => writes.has(def.node))
      }
      return false
    }
    const exported = []
    const settled = node => {
      for (let current = node; current.parent && !isFunction(current.parent); current = current.parent) {
        const {parent} = current
        if (parent.type === 'CallExpression' && calleeName(parent) === 'settleMutation' && parent.arguments[1] === current) return true
      }
      return false
    }
    return {
      VariableDeclarator(node) {
        const method = propertyName(property(serverFnRoot(context, node.init)?.arguments[0], 'method'))
        if (node.id.type !== 'Identifier' || !method || method === 'GET') return
        writes.add(node)
        if (node.parent.parent?.type === 'ExportNamedDeclaration') context.report({node, messageId: 'exported'})
      },
      ExportSpecifier: node => !node.parent.source && exported.push(node),
      ExportDefaultDeclaration: node => node.declaration.type === 'Identifier' && exported.push({local: node.declaration, node}),
      Identifier: node => references.push(node),
      'Program:exit'() {
        // `const send = useServerFn(save)` declares another write: each call of `send` is settled in its turn.
        const wrapped = node => {
          const {parent} = node
          return parent.type === 'CallExpression' && calleeName(parent) === 'useServerFn' && parent.arguments[0] === node
            && parent.parent.type === 'VariableDeclarator' && parent.parent.init === parent && parent.parent.id.type === 'Identifier'
        }
        for (let added = true; added;) {
          added = false
          for (const node of references) {
            if (handsOn(node) && write(node) && wrapped(node) && !writes.has(node.parent.parent)) {
              writes.add(node.parent.parent)
              added = true
            }
          }
        }
        for (const node of references) {
          if (!handsOn(node) || !write(node) || wrapped(node)) continue
          const {parent} = node
          const call = parent.type === 'CallExpression' && parent.callee === node ? parent : undefined
          if (!call || !settled(call)) context.report({node: call ?? node, messageId: 'unsettled'})
        }
        for (const each of exported) if (write(each.local)) context.report({node: each.node ?? each, messageId: 'exported'})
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
        if (node.callee.type !== 'Identifier' || importedName(context, node.callee) !== 'createServerFn') return
        const member = node.parent
        const chained = member.type === 'MemberExpression' && propertyName(member.property) === 'middleware'
          && member.parent.type === 'CallExpression' && member.parent.arguments[0]?.elements?.[0]
        if (chained?.type !== 'Identifier' || chained.name !== first) context.report({node, messageId: 'first', data: {first}})
      },
    }
  },
}
