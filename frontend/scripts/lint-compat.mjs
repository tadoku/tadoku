const rule = (message, create) => ({
  meta: {type: 'problem', schema: [], messages: {invalid: message}},
  create,
})

export default {
  meta: {name: 'legacy-syntax'},
  rules: {
    'no-octal': rule('Legacy octal literals are forbidden; use the explicit 0o prefix.', context => ({
      Literal(node) {
        if (typeof node.value === 'number' && /^0[0-7]+$/.test(context.sourceCode.getText(node))) {
          context.report({node, messageId: 'invalid'})
        }
      },
    })),
    'no-dupe-args': rule('Duplicate parameter names are forbidden.', context => {
      const inspect = node => {
        const names = new Set()
        for (const parameter of node.params) {
          if (parameter.type !== 'Identifier') continue
          if (names.has(parameter.name)) context.report({node: parameter, messageId: 'invalid'})
          names.add(parameter.name)
        }
      }
      return {FunctionDeclaration: inspect, FunctionExpression: inspect, ArrowFunctionExpression: inspect}
    }),
  },
}
