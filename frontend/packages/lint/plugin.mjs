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
    'no-swallowed-errors': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          promise: `This .catch discards the error or only logs it. ${advice}`,
          block: `This catch block discards the error or only logs it. ${advice}`,
        },
      },
      create: context => ({
        CallExpression(node) {
          const {callee, arguments: [handler]} = node
          if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'catch') return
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
