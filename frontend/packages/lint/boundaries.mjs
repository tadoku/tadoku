import { calleeName, isBound, isFunction, matchesAny, propertyName } from './ast.mjs'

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
    const restricts = (module, specifier) => !typeOnly(module, specifier)
      && (!module.names || module.names.includes(propertyName(specifier.imported ?? specifier.local)))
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
      ImportExpression(node) {
        const module = restriction(node.source.value)
        if (module && !module.names) report(node, module)
      },
    }
  },
}

const browserObjects = new Set(['window', 'globalThis', 'self'])
const requestConstructors = new Set(['XMLHttpRequest', 'EventSource', 'WebSocket'])
const httpLibraries = /^(axios|ky|ofetch|node-fetch|undici|superagent|got|cross-fetch|isomorphic-fetch)$/
const rawCall = 'Call Tadoku API through the generated api-client from an adapter. Another request target needs a reviewed exception: oxlint-disable-next-line tadoku/no-raw-api-call -- <what it requests and why the client cannot>.'

/** `tadoku/no-raw-api-call`: no fetch, beacon, XMLHttpRequest, EventSource, WebSocket or HTTP library outside the generated client. */
export const noRawApiCall = {
  meta: {type: 'problem', schema: [], messages: {raw: rawCall}},
  create(context) {
    const report = node => context.report({node, messageId: 'raw'})
    const globalName = (node, name) => node.type === 'Identifier' && node.name === name && !isBound(context, node, name)
    return {
      CallExpression(node) {
        const {callee} = node
        if (globalName(callee, 'fetch')) report(node)
        if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier') return
        const object = callee.object.name
        const property = propertyName(callee.property)
        if (isBound(context, callee.object, object)) return
        if ((browserObjects.has(object) && property === 'fetch') || (object === 'navigator' && property === 'sendBeacon')) report(node)
      },
      NewExpression(node) {
        if (node.callee.type === 'Identifier' && requestConstructors.has(node.callee.name) && !isBound(context, node, node.callee.name)) report(node)
      },
      ImportDeclaration(node) {
        if (httpLibraries.test(node.source.value)) report(node)
      },
    }
  },
}

/**
 * `tadoku/owned-names`: names and strings that belong to one module, or to none. Each option entry matches a
 * `kind` (`name`: identifiers and property names, `text`: string contents, `element`: intrinsic JSX elements) against
 * `pattern`, in the files its `files` globs select (every file when omitted), except its `owners`. A property set to
 * the entry's `safe` literal, such as `ignoreHTTPSErrors: false`, passes.
 */
export const ownedNames = {
  meta: {
    type: 'problem',
    schema: optionsSchema({names: {type: 'array', items: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'pattern', 'message'],
      properties: {kind: {enum: ['name', 'text', 'element']}, pattern: {type: 'string'}, flags: {type: 'string'}, safe: {type: 'boolean'}, files: globs, owners: globs, message: {type: 'string'}},
    }}}),
  },
  create(context) {
    const entries = (context.options[0]?.names ?? [])
      .filter(entry => (!entry.files || matchesAny(context.filename, entry.files)) && !matchesAny(context.filename, entry.owners))
      .map(entry => ({...entry, regex: new RegExp(entry.pattern, entry.flags)}))
    if (!entries.length) return {}
    const safe = (entry, node) => entry.safe !== undefined && node.parent.type === 'Property' && node.parent.key === node
      && node.parent.value.type === 'Literal' && node.parent.value.value === entry.safe
    const check = (kind, node, value) => {
      for (const entry of entries) {
        if (entry.kind === kind && entry.regex.test(value) && !safe(entry, node)) context.report({node, message: entry.message})
      }
    }
    return {
      Identifier: node => check('name', node, node.name),
      Literal: node => typeof node.value === 'string' && check('text', node, node.value),
      TemplateElement: node => check('text', node, node.value.cooked ?? node.value.raw),
      JSXText: node => check('text', node, node.value),
      JSXOpeningElement: node => node.name.type === 'JSXIdentifier' && check('element', node, node.name.name),
    }
  },
}

const urlResolvers = new Set(['useAppUrls', 'browserAppUrls', 'appUrlsForHost'])

/** `tadoku/no-module-urls`: cross-app URLs are resolved per request or browser call, never once for the module. */
export const noModuleUrls = {
  meta: {type: 'problem', schema: [], messages: {module: 'Resolve cross-app URLs inside the component or call that needs them, so branch hosts keep their sibling origins; a module-level value is shared by every request.'}},
  create: context => ({
    CallExpression(node) {
      if (!urlResolvers.has(calleeName(node))) return
      for (let current = node.parent; current; current = current.parent) if (isFunction(current)) return
      context.report({node, messageId: 'module'})
    },
  }),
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
