import { calleeName, initializer } from './ast.mjs'
import { adminCodeSplit, importOwners, markdownPlugins, noModuleUrls, noRawApiCall, ownedNames } from './boundaries.mjs'
import { noClockInRender, queryKeys, serverFnMiddleware, settleMutation } from './data.mjs'

// A value that carries nothing about the failure: `undefined`, `void 0`, `null` or `{}`.
const empty = node => (node.type === 'Identifier' && node.name === 'undefined')
  || (node.type === 'UnaryExpression' && node.operator === 'void' && node.argument.type === 'Literal')
  || (node.type === 'Literal' && node.raw === 'null')
  || (node.type === 'ObjectExpression' && node.properties.length === 0)

// Writing to the console tells nobody: users don't read it and nothing collects it.
const logs = node => node.type === 'CallExpression' && node.callee.type === 'MemberExpression'
  && node.callee.object.type === 'Identifier' && node.callee.object.name === 'console'

const handling = statements => statements.filter(statement => !(statement.type === 'ExpressionStatement' && logs(statement.expression)))

const discards = ({body}) => {
  if (body.type !== 'BlockStatement') return empty(body) || logs(body)
  const [statement, ...more] = handling(body.body)
  return !statement || (!more.length && statement.type === 'ReturnStatement' && (!statement.argument || empty(statement.argument)))
}

const adminModule = /\/src\/(routes\/admin\/|lib\/admin-|components\/(Admin|AnnouncementEditor\.|admin-refused\.|code-editor\.))/
// A source as written, without its extension or a trailing /index, so ./CodeEditor.jsx matches ./CodeEditor.
const bare = source => source.replace(/\.(jsx?|tsx?)$/, '').replace(/\/index$/, '')
const adminImport = source => typeof source === 'string' && /(^|\/)(admin-[^/]+|Admin[^/]+|AnnouncementEditor|code-editor)$|(^|\/)admin(\/|$)/.test(bare(source)) &&
  {messageId: 'admin', data: {source}}
// An import() source as a string: a literal, or a template literal's static prefix (all of it without expressions).
const importSource = node => node.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : node.value
const report = (context, node, problem) => problem && context.report({node, ...problem})
// Visits value imports and re-exports; `problem(source)` returns a report or false.
const staticImports = (context, problem) => {
  const visit = node => node.importKind !== 'type' && node.exportKind !== 'type' && node.source &&
    report(context, node.source, problem(node.source.value))
  return {ImportDeclaration: visit, ExportNamedDeclaration: visit, ExportAllDeclaration: visit}
}
const advice = 'Tell the user in plain words what did not work, recover, or let the error reach a caller that does.'

export default {
  meta: {name: 'tadoku'},
  rules: {
    'admin-code-split': adminCodeSplit,
    'import-owners': importOwners,
    'markdown-plugins': markdownPlugins,
    'no-clock-in-render': noClockInRender,
    'no-module-urls': noModuleUrls,
    'no-raw-api-call': noRawApiCall,
    'owned-names': ownedNames,
    'query-keys': queryKeys,
    'server-fn-middleware': serverFnMiddleware,
    'settle-mutation': settleMutation,
    'no-local-page': {
      meta: {type: 'problem', schema: []},
      create(context) {
        // Only inspect what selects the page, leaving state inside each view alone.
        function local(node) {
          if (node.type === 'Identifier') {
            const init = initializer(context, node)
            return init?.type === 'CallExpression' && calleeName(init) === 'useState'
          }
          if (node.type === 'UnaryExpression') return local(node.argument)
          if (node.type === 'MemberExpression') return local(node.object)
          if (node.type === 'CallExpression' && calleeName(node) === 'Boolean') return node.arguments.some(local)
          if (node.type === 'LogicalExpression' || node.type === 'BinaryExpression') return local(node.left) || local(node.right)
          return false
        }
        return {
          JSXExpressionContainer({parent, expression}) {
            const open = parent.type === 'JSXAttribute' && parent.name.name === 'open'
              && ['ListDetail', 'Panel', 'Drawer', 'Modal'].includes(parent.parent.name.name)
            const detail = parent.type === 'JSXElement' && parent.openingElement.name.name === 'ListDetail'
            const control = expression.type === 'ConditionalExpression' ? expression.test : expression
            if ((open || detail) && local(control)) {
              context.report({node: control, message: 'Select this view with a route or search parameter so Back, Forward and reload work.'})
            }
          },
        }
      },
    },
    'no-swallowed-errors': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          promise: `This rejection handler discards the error or only logs it. ${advice}`,
          block: `This catch block discards the error or only logs it. ${advice}`,
        },
      },
      create: context => ({
        // The rejection handler is `.catch`'s first argument and `.then`'s second.
        CallExpression(node) {
          const {callee} = node
          if (callee.type !== 'MemberExpression' || callee.computed) return
          const handler = {catch: node.arguments[0], then: node.arguments[1]}[callee.property.name]
          if (handler && ['ArrowFunctionExpression', 'FunctionExpression'].includes(handler.type) && discards(handler)) {
            context.report({node: handler, messageId: 'promise'})
          }
        },
        // Comments are not handling, so a block holding only comments counts as empty.
        CatchClause(node) {
          const [statement, ...more] = handling(node.body.body)
          if (!statement || (!more.length && statement.type === 'ReturnStatement' && !statement.argument)) {
            context.report({node: node.body, messageId: 'block'})
          }
        },
      }),
    },
    // Webv3: CodeMirror, Prettier and the editor that wraps them load with import() when an editor opens.
    'lazy-imports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {lazy: '{{source}} loads only when an editor opens: import() it instead of importing it statically.'},
      },
      create: context => {
        if (context.filename.endsWith('/components/CodeEditor.tsx')) return {}
        const lazy = source => typeof source === 'string' && /^(codemirror|@codemirror\/|prettier(\/|$))|\/CodeEditor$/.test(bare(source)) &&
          {messageId: 'lazy', data: {source}}
        // An import() outside any function runs when the module loads, which is no later than a static import.
        let functions = 0
        const enter = () => { functions++ }
        const exit = () => { functions-- }
        return {
          ...staticImports(context, lazy),
          ImportExpression: node => functions || report(context, node.source, lazy(importSource(node.source))),
          FunctionDeclaration: enter, 'FunctionDeclaration:exit': exit,
          FunctionExpression: enter, 'FunctionExpression:exit': exit,
          ArrowFunctionExpression: enter, 'ArrowFunctionExpression:exit': exit,
        }
      },
    },
    // Webv3: admin modules are imported only from admin routes and other admin modules, so member scripts never carry them.
    'admin-imports': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {admin: '{{source}} is admin code: import it only from admin routes and admin modules.'},
      },
      create: context => adminModule.test(context.filename) ? {} : {
        ...staticImports(context, adminImport),
        ImportExpression: node => report(context, node.source, adminImport(importSource(node.source))),
      },
    },
  },
}
