import { calleeName, functionReferences, importedName, initializer, isBound, isFunction, isImmediatelyInvoked, matchesAny, propertyName, unwrap } from './ast.mjs'

const optionsSchema = properties => [{type: 'object', additionalProperties: false, properties}]
const globs = {type: 'array', items: {type: 'string'}}

/**
 * `tadoku/import-owners`: a module listed in the options may be imported only by its owners. Options name each
 * module by a source pattern, its owner globs, optionally the only exports it restricts, and whether type-only
 * imports are allowed anywhere. Static, re-exported and dynamic imports all count.
 */
export const importOwners = {
  meta: {
    type: 'problem',
    schema: optionsSchema({modules: {type: 'array', items: {
      type: 'object',
      additionalProperties: false,
      required: ['source', 'message'],
      properties: {source: {type: 'string'}, owners: globs, names: {type: 'array', items: {type: 'string'}}, typesAnywhere: {type: 'boolean'}, message: {type: 'string'}},
    }}}),
  },
  create(context) {
    const modules = (context.options[0]?.modules ?? [])
      .filter(module => !matchesAny(context.filename, module.owners))
      .map(module => ({...module, pattern: new RegExp(module.source)}))
    if (!modules.length) return {}
    const restriction = source => typeof source === 'string' ? modules.find(module => module.pattern.test(source)) : undefined
    const typeOnly = (module, node) => module.typesAnywhere && (node.importKind === 'type' || node.exportKind === 'type')
    // A namespace import reaches every export, so it counts as importing the restricted ones.
    const restricts = (module, specifier) => !typeOnly(module, specifier) && (!module.names
      || specifier.type === 'ImportNamespaceSpecifier' || module.names.includes(propertyName(specifier.imported ?? specifier.local)))
    const report = (node, module) => context.report({node, message: module.message})
    const inspect = node => {
      const module = restriction(node.source?.value)
      if (!module || typeOnly(module, node)) return
      const specifiers = node.specifiers ?? []
      if (!specifiers.length && !module.names) report(node, module)
      for (const specifier of specifiers) if (restricts(module, specifier)) report(specifier, module)
    }
    return {
      ImportDeclaration: inspect,
      ExportNamedDeclaration: node => node.source && inspect(node),
      ExportAllDeclaration(node) {
        const module = restriction(node.source.value)
        if (module && !typeOnly(module, node)) report(node, module)
      },
      // A dynamic import can reach any export, so it counts as importing the restricted ones.
      ImportExpression(node) {
        const module = restriction(node.source.value)
        if (module) report(node, module)
      },
    }
  },
}

const browserObjects = new Set(['window', 'globalThis', 'self'])
const requestConstructors = new Set(['XMLHttpRequest', 'EventSource', 'WebSocket'])
const httpLibraries = /^(axios|ky|ofetch|node-fetch|undici|superagent|got|cross-fetch|isomorphic-fetch|(node:)?(http|https|http2|net|tls))$/
const rawCall = 'Call Tadoku API through the generated api-client from an adapter. Another request target needs a reviewed exception: oxlint-disable-next-line tadoku/no-raw-api-call -- <what it requests and why the client cannot>.'

/** `tadoku/no-raw-api-call`: no fetch, beacon, XMLHttpRequest, EventSource, WebSocket or HTTP library outside the generated client. */
export const noRawApiCall = {
  meta: {type: 'problem', schema: [], messages: {raw: rawCall}},
  create(context) {
    const report = node => context.report({node, messageId: 'raw'})
    // Any reference counts, not only a call: `const send = fetch` hands the global on.
    const named = ({parent}, node) => (parent.type === 'MemberExpression' && parent.property === node && !parent.computed)
      || (['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent.type) && parent.key === node && !parent.computed)
      || (parent.type.startsWith('TS') && parent.expression !== node)
    return {
      Identifier(node) {
        if (node.name === 'fetch' && !named(node, node) && !isBound(context, node, 'fetch')) report(node)
      },
      // `const {fetch: request} = window` takes the same function as `window.fetch`.
      VariableDeclarator(node) {
        if (node.id.type !== 'ObjectPattern' || node.init?.type !== 'Identifier' || isBound(context, node.init, node.init.name)) return
        const taken = name => node.id.properties.some(each => each.type === 'Property' && propertyName(each.key) === name)
        if ((browserObjects.has(node.init.name) && taken('fetch')) || (node.init.name === 'navigator' && taken('sendBeacon'))) report(node)
      },
      MemberExpression(node) {
        // `window.navigator.sendBeacon` reaches the same navigator.
        const outer = node.object
        if (outer.type === 'MemberExpression' && outer.object.type === 'Identifier' && browserObjects.has(outer.object.name)
          && !isBound(context, outer.object, outer.object.name) && propertyName(outer.property) === 'navigator'
          && propertyName(node.property) === 'sendBeacon') return report(node)
        if (node.object.type !== 'Identifier' || isBound(context, node.object, node.object.name)) return
        const object = node.object.name
        const property = propertyName(node.property)
        if ((browserObjects.has(object) && property === 'fetch') || (object === 'navigator' && property === 'sendBeacon')) report(node)
      },
      NewExpression(node) {
        const {callee} = node
        if (callee.type === 'Identifier' && requestConstructors.has(callee.name) && !isBound(context, node, callee.name)) report(node)
        // `new window.WebSocket(url)` is the same constructor.
        if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && browserObjects.has(callee.object.name)
          && !isBound(context, callee.object, callee.object.name) && requestConstructors.has(propertyName(callee.property))) report(node)
      },
      ImportDeclaration(node) {
        const types = node.importKind === 'type' || (node.specifiers.length && node.specifiers.every(s => s.importKind === 'type'))
        if (!types && httpLibraries.test(node.source.value)) report(node)
      },
      ImportExpression(node) {
        if (typeof node.source.value === 'string' && httpLibraries.test(node.source.value)) report(node)
      },
      // `require('node:https')` in a CommonJS file.
      CallExpression(node) {
        const [source] = node.arguments
        if (node.callee.type === 'Identifier' && node.callee.name === 'require' && !isBound(context, node, 'require')
          && typeof source?.value === 'string' && httpLibraries.test(source.value)) report(node)
      },
    }
  },
}

/**
 * `tadoku/owned-names`: names and strings that belong to one module, or to none. Each option entry matches a
 * `kind` (`name`: identifiers and property names, `text`: string contents, `element`: intrinsic JSX elements) against
 * `pattern`, in the files its `files` globs select (every file when omitted), except its `owners`. A property set to
 * the entry's `safe` literal, such as `ignoreHTTPSErrors: false`, passes. With `receiver`, a name counts only as a member
 * of an object whose name matches it.
 */
export const ownedNames = {
  meta: {
    type: 'problem',
    schema: optionsSchema({names: {type: 'array', items: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'pattern', 'message'],
      properties: {kind: {enum: ['name', 'text', 'element']}, pattern: {type: 'string'}, flags: {type: 'string'}, safe: {type: 'boolean'}, receiver: {type: 'string'}, files: globs, owners: globs, message: {type: 'string'}},
    }}}),
  },
  create(context) {
    const entries = (context.options[0]?.names ?? [])
      .filter(entry => (!entry.files || matchesAny(context.filename, entry.files)) && !matchesAny(context.filename, entry.owners))
      .map(entry => ({...entry, regex: new RegExp(entry.pattern, entry.flags), receiver: entry.receiver && new RegExp(entry.receiver)}))
    if (!entries.length) return {}
    const safe = (entry, node) => entry.safe !== undefined && node.parent.type === 'Property' && node.parent.key === node
      && node.parent.value.type === 'Literal' && node.parent.value.value === entry.safe
    // With `receiver`, a name counts only as a member of an object whose own name matches, such as `queryClient.clear`.
    const received = (entry, node) => {
      if (!entry.receiver) return true
      const {parent} = node
      if (parent.type !== 'MemberExpression' || parent.property !== node) return false
      const object = parent.object.type === 'MemberExpression' ? propertyName(parent.object.property) : parent.object.name
      return entry.receiver.test(object ?? '')
    }
    const check = (kind, node, value) => {
      for (const entry of entries) {
        if (entry.kind === kind && entry.regex.test(value) && !safe(entry, node) && received(entry, node)) context.report({node, message: entry.message})
      }
    }
    return {
      // A type such as `Intl.NumberFormat` in an annotation names no value.
      Identifier: node => !(node.parent.type.startsWith('TS') && node.parent.expression !== node) && check('name', node, node.name),
      Literal: node => typeof node.value === 'string' && check('text', node, node.value),
      TemplateElement: node => check('text', node, node.value.cooked ?? node.value.raw),
      JSXText: node => check('text', node, node.value),
      JSXOpeningElement: node => node.name.type === 'JSXIdentifier' && check('element', node, node.name.name),
    }
  },
}

const urlResolvers = new Set(['useAppUrls', 'browserAppUrls', 'appUrlsForHost'])
const synchronousCallees = new Set(['map', 'flatMap', 'forEach', 'filter', 'reduce', 'reduceRight', 'find', 'findLast', 'some', 'every', 'sort', 'from', 'fromEntries'])
/** A callback that the call it is passed to runs before returning, such as an array method's. */
const synchronousCallback = fn => fn.parent.type === 'CallExpression' && fn.parent.arguments.includes(fn) && synchronousCallees.has(calleeName(fn.parent))

/** `tadoku/no-module-urls`: cross-app URLs are resolved per request or browser call, never once for the module. */
export const noModuleUrls = {
  meta: {type: 'problem', schema: [], messages: {module: 'Resolve cross-app URLs inside the component or call that needs them, so branch hosts keep their sibling origins; a module-level value is shared by every request.'}},
  create(context) {
    const visiting = new Set()
    // Whether code at `node` runs while the module loads: outside every function, in one invoked on the spot, or in a
    // function of the file that module-level code calls.
    const atLoad = node => {
      for (let current = node.parent; current; current = current.parent) {
        if (!isFunction(current) || isImmediatelyInvoked(current) || synchronousCallback(current)) continue
        if (visiting.has(current)) return false
        visiting.add(current)
        try {
          return (functionReferences(context, current) ?? [])
            .some(reference => reference.parent.type === 'CallExpression' && (reference.parent.callee === reference
              || (reference.parent.arguments.includes(reference) && synchronousCallees.has(calleeName(reference.parent))))
              && atLoad(reference.parent))
        } finally {
          visiting.delete(current)
        }
      }
      return true
    }
    return {
      CallExpression(node) {
        const name = node.callee.type === 'Identifier' ? importedName(context, node.callee) : calleeName(node)
        if (urlResolvers.has(name) && atLoad(node)) context.report({node, messageId: 'module'})
      },
      // `hosts.map(appUrlsForHost)` calls the resolver where `map` runs.
      Identifier(node) {
        const {parent} = node
        if (parent.type === 'CallExpression' && parent.arguments.includes(node) && urlResolvers.has(importedName(context, node))
          && synchronousCallees.has(calleeName(parent)) && atLoad(parent)) context.report({node, messageId: 'module'})
      },
    }
  },
}

/**
 * `tadoku/markdown-plugins`: the Markdown renderer stays GitHub-flavoured and sanitised: every `react-markdown`
 * element gets `remark-gfm` in `remarkPlugins` and `rehype-sanitize`, with its default schema, in `rehypePlugins`.
 */
export const markdownPlugins = {
  meta: {type: 'problem', schema: [], messages: {plugins: "Render Markdown with remarkPlugins={[remarkGfm]} and rehypePlugins={[rehypeSanitize]}: rehype-sanitize's default schema, no options."}},
  create(context) {
    const locals = new Map()
    const attribute = (element, name) => element.attributes.findIndex(each => each.type === 'JSXAttribute' && each.name.name === name)
    const plugins = (element, name) => {
      const value = element.attributes[attribute(element, name)]?.value
      let list = value?.type === 'JSXExpressionContainer' ? value.expression : undefined
      // A list hoisted into a const of the file reads the same.
      if (list?.type === 'Identifier') list = unwrap(initializer(context, list))
      return list?.type === 'ArrayExpression' ? list.elements.map(each => each?.type === 'Identifier' ? each.name : undefined) : []
    }
    return {
      ImportDeclaration(node) {
        const local = node.specifiers.find(each => each.type === 'ImportDefaultSpecifier'
          || (each.type === 'ImportSpecifier' && propertyName(each.imported) === 'default'))?.local.name
        if (local && ['react-markdown', 'remark-gfm', 'rehype-sanitize'].includes(node.source.value)) locals.set(node.source.value, local)
      },
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== locals.get('react-markdown')) return
        // A spread after a plugin attribute could replace that list; one before both is overridden by them.
        const last = Math.min(attribute(node, 'remarkPlugins'), attribute(node, 'rehypePlugins'))
        if (node.attributes.some((each, index) => each.type === 'JSXSpreadAttribute' && index > last)
          || !plugins(node, 'remarkPlugins').includes(locals.get('remark-gfm') ?? '')
          || !plugins(node, 'rehypePlugins').includes(locals.get('rehype-sanitize') ?? '')) context.report({node, messageId: 'plugins'})
      },
    }
  },
}

/**
 * `tadoku/admin-code-split`: an admin route with a loader puts it in its component's chunk, so admin reads stay out
 * of every page's entry scripts.
 */
export const adminCodeSplit = {
  meta: {type: 'problem', schema: [], messages: {split: "Give this admin route codeSplitGroupings: [['loader', 'component']] so its loader ships with its page."}},
  create: context => ({
    CallExpression(node) {
      const options = node.arguments[0]
      if (node.callee.type !== 'CallExpression' || calleeName(node.callee) !== 'createFileRoute' || options?.type !== 'ObjectExpression') return
      const value = name => options.properties.find(each => each.type === 'Property' && propertyName(each.key) === name)?.value
      if (!value('loader')) return
      const groups = value('codeSplitGroupings')
      const names = groups?.type === 'ArrayExpression' && groups.elements.map(group => group?.elements?.map(propertyName).join(','))
      if (!names || names.length !== 1 || names[0] !== 'loader,component') context.report({node: options, messageId: 'split'})
    },
  }),
}
