// Rules for the legacy applications (webv2, styleguide), which style through the `ui` package's classes.
// Retiring an application deletes its override in .oxlintrc.legacy.json.

const attribute = (opening, name) => opening.attributes.find(item => item.type === 'JSXAttribute' && item.name.name === name)

// Every string a className attribute can produce, split into utilities without their variants.
function classTokens(value) {
  const strings = []
  const visit = node => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'Literal' && typeof node.value === 'string') strings.push(node.value)
    else if (node.type === 'TemplateElement') strings.push(node.value.cooked ?? '')
    else for (const [key, child] of Object.entries(node)) {
      if (key === 'parent') continue
      if (Array.isArray(child)) child.forEach(visit)
      else if (child && typeof child === 'object') visit(child)
    }
  }
  visit(value)
  return strings.join(' ').split(/\s+/).filter(Boolean)
}

// The utilities a className attribute produces on every branch: a conditional or `&&` adds only what all its outcomes share.
function requiredTokens(node) {
  if (!node) return []
  const split = text => text.split(/\s+/).filter(Boolean)
  switch (node.type) {
    case 'Literal': return typeof node.value === 'string' ? split(node.value) : []
    case 'JSXExpressionContainer': return requiredTokens(node.expression)
    case 'TemplateLiteral': return [...node.quasis.flatMap(quasi => split(quasi.value.cooked ?? '')), ...node.expressions.flatMap(requiredTokens)]
    case 'CallExpression': return node.arguments.flatMap(requiredTokens)
    case 'ConditionalExpression': {
      const other = requiredTokens(node.alternate)
      return requiredTokens(node.consequent).filter(token => other.includes(token))
    }
    case 'LogicalExpression': {
      if (node.operator === '&&') return []
      const other = requiredTokens(node.right)
      return requiredTokens(node.left).filter(token => other.includes(token))
    }
    default: return []
  }
}

const base = token => token.split(':').pop().replace(/^!|!$/g, '')
const staticValue = item => item?.value?.type === 'Literal' ? item.value.value : undefined

// Colour, padding and border utilities restyle what the ui classes already define.
const customStyle = /^(p[xytrbsel]?-|bg-|border(-|$)|ring(-|$)|text-(white|black|[a-z]+-\d{2,3})$)/
const buttonTypes = new Set(['submit', 'button', 'reset'])

const btnClasses = {
  meta: {type: 'problem', docs: {description: 'Legacy buttons use the ui btn classes; buttons and fields carry no custom colour, padding or border'}, schema: []},
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier') return
        const element = node.name.name
        const button = element === 'button' || (element === 'input' && buttonTypes.has(staticValue(attribute(node, 'type'))))
        if (!button && !['input', 'select', 'textarea'].includes(element)) return
        const tokens = classTokens(attribute(node, 'className')?.value)
        if (button && !requiredTokens(attribute(node, 'className')?.value).includes('btn')) {
          context.report({node, message: 'Style a legacy button with the ui classes: btn plus primary, secondary, danger or ghost'})
          return
        }
        const custom = tokens.filter(token => customStyle.test(base(token)))
        if (custom.length) context.report({node, message: `${custom.join(', ')} restyles a ui ${button ? 'button' : 'field'}; use the ui classes as they are`})
      },
    }
  },
}

const tableParts = new Set(['table', 'thead', 'tbody', 'tr', 'th', 'td'])
// Background colours only: size, position, repeat, attachment, clip, origin and image utilities paint no fill.
const opaque = token => /^bg-/.test(token) && !token.includes('/') && !/^bg-(transparent|none|cover|contain|auto|fixed|local|scroll|center|top|bottom|left|right|(left|right)-(top|bottom)|(no-)?repeat(-[xy]|-round|-space)?|clip-.+|origin-.+|(linear|radial|conic|gradient)-.+)$/.test(token)

const tableContainer = {
  meta: {type: 'problem', docs: {description: 'Legacy tables sit in .table-container and stay transparent'}, schema: []},
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement
        if (opening.name.type !== 'JSXIdentifier' || !tableParts.has(opening.name.name)) return
        const fill = classTokens(attribute(opening, 'className')?.value).map(base).filter(opaque)
        if (fill.length) context.report({node: opening, message: `${fill.join(', ')} hides the table's scroll shadows; keep tables and rows transparent or use a translucent tint such as bg-secondary/10`})
        if (opening.name.name !== 'table') return
        let parent = node.parent
        while (parent && parent.type !== 'JSXElement') parent = parent.parent
        if (!parent || !requiredTokens(attribute(parent.openingElement, 'className')?.value).includes('table-container')) {
          context.report({node: opening, message: 'Wrap a legacy table directly in an element with the table-container class'})
        }
      },
    }
  },
}

const handleSubmit = {
  meta: {type: 'problem', docs: {description: 'Legacy forms submit through react-hook-form handleSubmit so validation runs'}, schema: []},
  create(context) {
    let hookForm = false
    return {
      ImportDeclaration(node) {
        if (node.source.value === 'react-hook-form') hookForm = true
      },
      JSXOpeningElement(node) {
        if (!hookForm || node.name.type !== 'JSXIdentifier' || node.name.name !== 'form') return
        let expression = attribute(node, 'onSubmit')?.value?.expression
        if (!expression) return
        // `const submit = methods.handleSubmit(save)` and then onSubmit={submit}.
        if (expression.type === 'Identifier') {
          for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
            const variable = scope.set.get(expression.name)
            if (!variable) continue
            const definition = variable.defs.find(item => item.type === 'Variable')
            if (definition?.node.init) expression = definition.node.init
            break
          }
        }
        const callee = expression.type === 'CallExpression' ? expression.callee : undefined
        const name = callee?.type === 'Identifier' ? callee.name : callee?.property?.name
        if (name !== 'handleSubmit') context.report({node, message: 'Submit a react-hook-form form with onSubmit={methods.handleSubmit(...)} so validation runs'})
      },
    }
  },
}

// The function a module-level `function Name` or `const Name = ...` declares.
function declarationOf(program, name) {
  for (const statement of program.body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'FunctionDeclaration' && declaration.id?.name === name) return declaration
    if (declaration?.type === 'VariableDeclaration') {
      const declarator = declaration.declarations.find(item => item.id.type === 'Identifier' && item.id.name === name)
      if (declarator) return declarator.init
    }
  }
}

const sessionOrRedirect = {
  meta: {
    type: 'problem',
    docs: {description: 'Every webv2 page calls useSessionOrRedirect unless it is listed as public'},
    schema: [{type: 'object', properties: {public: {type: 'array', items: {type: 'string'}}}, additionalProperties: false}],
  },
  create(context) {
    const name = (context.filename ?? context.getFilename()).replaceAll('\\', '/').match(/\/apps\/webv2\/pages\/(.+)$/)?.[1]
    if (!name || name.startsWith('_') || name.startsWith('api/')) return {}
    if ((context.options[0]?.public ?? []).includes(name)) return {}
    // The guard must run in the default-exported page component itself, not in some other function in the file.
    const calls = []
    return {
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'useSessionOrRedirect') calls.push(node)
      },
      'Program:exit'(program) {
        const exported = program.body.find(statement => statement.type === 'ExportDefaultDeclaration')?.declaration
        const page = exported?.type === 'Identifier' ? declarationOf(program, exported.name) : exported
        const functions = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'])
        const owner = call => {
          let current = call.parent
          while (current && !functions.has(current.type)) current = current.parent
          return current
        }
        const inside = call => page && owner(call) === page
        if (!calls.some(inside)) context.report({node: program, message: `${name} is neither protected with useSessionOrRedirect() in its default-exported page nor listed in legacy/session-or-redirect's public pages`})
      },
    }
  },
}

export default {
  meta: {name: 'legacy'},
  rules: {
    'btn-classes': btnClasses,
    'table-container': tableContainer,
    'handle-submit': handleSubmit,
    'session-or-redirect': sessionOrRedirect,
  },
}
