import { calleeName, isFunction, unwrap } from './ast.mjs'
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
        const message = 'Select this view with a route or search parameter so Back, Forward and reload work.'
        const jsxName = node => node?.type === 'JSXIdentifier'
          ? node.name
          : node?.type === 'JSXMemberExpression' ? `${jsxName(node.object)}.${jsxName(node.property)}` : undefined
        const hasJsx = node => {
          const inner = unwrap(node)
          if (!inner) return false
          if (inner.type === 'JSXElement' || inner.type === 'JSXFragment') return true
          if (inner.type === 'ConditionalExpression') return hasJsx(inner.consequent) || hasJsx(inner.alternate)
          if (inner.type === 'LogicalExpression') return hasJsx(inner.right)
          return false
        }
        // Only inspect what selects the page, leaving state inside each view alone.
        function local(node, seen = new Set()) {
          const inner = unwrap(node)
          if (!inner) return false
          if (inner.type === 'CallExpression') {
            const name = calleeName(inner)
            if (name === 'useState' || name === 'useReducer') return true
            if (name === 'Boolean') return inner.arguments.some(arg => local(arg, seen))
            return false
          }
          if (inner.type === 'Identifier') {
            for (let scope = context.sourceCode.getScope(inner); scope; scope = scope.upper) {
              const variable = scope.set.get(inner.name)
              if (!variable?.defs.length) continue
              const def = variable.defs[0].node
              if (def.type !== 'VariableDeclarator' || seen.has(def)) return false
              seen.add(def)
              if (def.init && local(def.init, seen)) return true
              return variable.references.some(ref => ref.writeExpr && local(ref.writeExpr, seen))
            }
            return false
          }
          if (inner.type === 'UnaryExpression') return local(inner.argument, seen)
          if (inner.type === 'MemberExpression') return local(inner.object, seen)
          if (inner.type === 'ChainExpression') return local(inner.expression, seen)
          if (inner.type === 'LogicalExpression' || inner.type === 'BinaryExpression') {
            return local(inner.left, seen) || local(inner.right, seen)
          }
          if (inner.type === 'ConditionalExpression') {
            return local(inner.test, seen) || local(inner.consequent, seen) || local(inner.alternate, seen)
          }
          return false
        }
        const reported = new Set()
        const reportControl = node => {
          if (node && !reported.has(node)) {
            reported.add(node)
            context.report({node, message})
          }
        }
        const components = new Map()
        const detailRoots = []
        const registerComponent = (id, fn) => {
          if (id?.type === 'Identifier' && /^[A-Z]/.test(id.name) && isFunction(fn)) components.set(id.name, fn)
        }
        const walk = (node, visit, stopAtFunction = false) => {
          if (!node || typeof node !== 'object') return
          if (stopAtFunction && isFunction(node)) return
          if (visit(node) === false) return
          for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
            const value = node[key]
            if (Array.isArray(value)) {
              for (const child of value) walk(child, visit, stopAtFunction)
            } else {
              walk(value, visit, stopAtFunction)
            }
          }
        }
        const collectJsxComponents = (nodes, queue) => {
          for (const root of nodes) {
            walk(root, node => {
              if (node.type === 'JSXOpeningElement' && node.name.type === 'JSXIdentifier' && components.has(node.name.name)) {
                queue.push(components.get(node.name.name))
              }
            })
          }
        }
        const checkReturnedExpr = (expr, ifTests, queue) => {
          const inner = unwrap(expr)
          if (!inner || !hasJsx(inner)) return
          if (inner.type === 'ConditionalExpression' && local(inner.test)) {
            reportControl(inner.test)
          } else if (inner.type === 'LogicalExpression' && local(inner.left)) {
            reportControl(inner.left)
          } else {
            for (const test of ifTests) if (local(test)) reportControl(test)
            if (inner.type === 'JSXElement' && ['Detail', 'AdminDetail'].includes(jsxName(inner.openingElement.name))) {
              for (const child of inner.children) {
                if (child.type !== 'JSXExpressionContainer') continue
                const control = child.expression.type === 'ConditionalExpression' ? child.expression.test : child.expression
                if (local(control)) reportControl(control)
              }
            }
          }
          collectJsxComponents([inner], queue)
        }
        return {
          FunctionDeclaration(node) { registerComponent(node.id, node) },
          VariableDeclarator(node) { registerComponent(node.id, unwrap(node.init)) },
          JSXElement(node) {
            if (['ListDetail', 'AdminListDetail'].includes(jsxName(node.openingElement.name))) detailRoots.push(node)
          },
          JSXExpressionContainer({parent, expression}) {
            const parentName = parent.type === 'JSXAttribute'
              ? jsxName(parent.parent.name)
              : parent.type === 'JSXElement' ? jsxName(parent.openingElement.name) : undefined
            const open = parent.type === 'JSXAttribute' && parent.name.name === 'open'
              && ['ListDetail', 'AdminListDetail', 'Panel', 'Drawer'].includes(parentName)
            const tabs = parent.type === 'JSXAttribute' && parent.name.name === 'value'
              && parentName === 'Tabs.Root'
            const detail = parent.type === 'JSXElement' && ['ListDetail', 'AdminListDetail'].includes(parentName)
            const control = expression.type === 'ConditionalExpression' ? expression.test : expression
            if ((open || tabs || detail) && local(control)) reportControl(control)
          },
          'Program:exit'() {
            const queue = []
            const visited = new Set()
            for (const root of detailRoots) collectJsxComponents(root.children, queue)
            while (queue.length) {
              const fn = queue.shift()
              if (!fn || visited.has(fn)) continue
              visited.add(fn)
              if (fn.body.type !== 'BlockStatement') {
                checkReturnedExpr(fn.body, [], queue)
                continue
              }
              const visitBlock = (node, ifTests) => {
                if (!node || typeof node !== 'object' || isFunction(node)) return
                if (node.type === 'ReturnStatement') {
                  checkReturnedExpr(node.argument, ifTests, queue)
                  return
                }
                if (node.type === 'IfStatement') {
                  visitBlock(node.consequent, [...ifTests, node.test])
                  visitBlock(node.alternate, ifTests)
                  return
                }
                for (const key of context.sourceCode.visitorKeys[node.type] ?? []) {
                  const value = node[key]
                  if (Array.isArray(value)) {
                    for (const child of value) visitBlock(child, ifTests)
                  } else {
                    visitBlock(value, ifTests)
                  }
                }
              }
              visitBlock(fn.body, [])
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
