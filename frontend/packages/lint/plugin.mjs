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
  },
}
