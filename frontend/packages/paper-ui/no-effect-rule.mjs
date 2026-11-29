const effects = new Set(['useEffect', 'useLayoutEffect'])
const timers = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame'])
const globals = new Set(['window', 'globalThis', 'self'])
const propertyName = node => node?.type === 'Identifier' ? node.name : node?.value
const memberName = node => node.computed ? node.property.value : node.property.name

export const noEffect = {
  meta: { type: 'problem', schema: [], messages: {
    forbidden: 'Use a route loader, TanStack Query, an event handler, useSyncExternalStore, a key reset or a sanctioned hook. Effects and timers need a reviewed call-site exception.',
  } },
  create(context) {
    const report = node => context.report({node, messageId: 'forbidden'})
    const inspectNamespace = (id, forbidden, react) => {
      const parent = id.parent
      if (parent.type === 'MemberExpression' && parent.object === id) {
        const name = memberName(parent)
        if (forbidden.has(name) || (react && !name)) report(parent)
      } else if (parent.type === 'VariableDeclarator' && parent.id.type === 'ObjectPattern') {
        for (const property of parent.id.properties) {
          if (property.type === 'RestElement' || forbidden.has(propertyName(property.key))) report(property)
        }
      } else if (react && !parent.type.startsWith('TS') && parent.type !== 'JSXMemberExpression') {
        report(id)
      }
    }
    return {
      ExportNamedDeclaration(node) {
        if (node.source?.value !== 'react') return
        for (const specifier of node.specifiers) {
          if (effects.has(propertyName(specifier.local))) report(specifier)
        }
      },
      ExportAllDeclaration(node) {
        if (node.source.value === 'react') report(node)
      },
      'Program:exit'() {
        for (const scope of context.sourceCode.scopeManager.scopes) {
          for (const reference of scope.references) {
            if (reference.isTypeReference && !reference.isValueReference) continue
            const id = reference.identifier
            if (id.parent.type === 'TSTypeQuery' || id.parent.type === 'TSQualifiedName') continue
            const variable = reference.resolved
            const imported = variable?.defs.find(definition => definition.type === 'ImportBinding')
            if (imported?.parent.source.value === 'react') {
              const specifier = imported.node
              if (specifier.type === 'ImportSpecifier') {
                if (effects.has(propertyName(specifier.imported))) report(id)
              } else inspectNamespace(id, effects, true)
            } else if (!variable?.defs.length) {
              if (timers.has(id.name)) report(id)
              if (globals.has(id.name)) inspectNamespace(id, timers, false)
            }
          }
        }
      },
    }
  },
}

export const explainedDisables = {
  meta: { type: 'problem', schema: [], messages: {
    reason: 'Lint suppressions need -- followed by a concrete reason.',
    effect: 'Effect and timer exceptions must use disable-next-line for the reviewed call only.',
  } },
  create(context) {
    return { Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        if (!/^\s*(?:eslint|oxlint)-disable\b/.test(comment.value)) continue
        if (!/--\s*\S.{9}/.test(comment.value)) context.report({loc: comment.loc, messageId: 'reason'})
        if (/paper\/no-effect/.test(comment.value) && !/^\s*(?:eslint|oxlint)-disable-next-line\s/.test(comment.value)) {
          context.report({loc: comment.loc, messageId: 'effect'})
        }
      }
    } }
  },
}
