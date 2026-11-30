// A value that carries nothing about the failure: `undefined`, `void 0`, `null` or `{}`.
const empty = node => (node.type === 'Identifier' && node.name === 'undefined')
  || (node.type === 'UnaryExpression' && node.operator === 'void' && node.argument.type === 'Literal')
  || (node.type === 'Literal' && node.raw === 'null')
  || (node.type === 'ObjectExpression' && node.properties.length === 0)

const discards = ({body}) => {
  if (body.type !== 'BlockStatement') return empty(body)
  if (body.body.length === 0) return true
  const [statement] = body.body
  return body.body.length === 1 && statement.type === 'ReturnStatement' && (!statement.argument || empty(statement.argument))
}

export default {
  meta: {name: 'tadoku'},
  rules: {
    'no-swallowed-rejection': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          invalid: 'This .catch discards the error. Handle or report it, or suppress this rule with the reason the failure is safe to drop.',
        },
      },
      create: context => ({
        CallExpression(node) {
          const {callee, arguments: [handler]} = node
          if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'catch') return
          if (handler && ['ArrowFunctionExpression', 'FunctionExpression'].includes(handler.type) && discards(handler)) {
            context.report({node: handler, messageId: 'invalid'})
          }
        },
      }),
    },
  },
}
