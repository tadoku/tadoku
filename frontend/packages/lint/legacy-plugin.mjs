// Rules for the legacy applications (webv2, styleguide), which style through the `ui` package's classes.
// Retiring an application deletes its override in .oxlintrc.json.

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

const base = token => token.split(':').pop()
const staticValue = item => item?.value?.type === 'Literal' ? item.value.value : undefined

// Colour, padding and border utilities restyle what the ui classes already define.
const customStyle = /^(p[xytrbse]?-|bg-|border(-|$)|ring(-|$)|text-(white|black|[a-z]+-\d{2,3})$)/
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
        if (button && !tokens.includes('btn')) {
          context.report({node, message: 'Style a legacy button with the ui classes: btn plus primary, secondary, danger or ghost'})
          return
        }
        const custom = tokens.filter(token => customStyle.test(base(token)))
        if (custom.length) context.report({node, message: `${custom.join(', ')} restyles a ui ${button ? 'button' : 'field'}; use the ui classes as they are`})
      },
    }
  },
}

const tableParts = new Set(['table', 'thead', 'tbody', 'tr'])
const opaque = token => /^bg-/.test(token) && !token.includes('/') && token !== 'bg-transparent'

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
        if (!parent || !classTokens(attribute(parent.openingElement, 'className')?.value).includes('table-container')) {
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
        const expression = attribute(node, 'onSubmit')?.value?.expression
        if (!expression) return
        const callee = expression.type === 'CallExpression' ? expression.callee : undefined
        const name = callee?.type === 'Identifier' ? callee.name : callee?.property?.name
        if (name !== 'handleSubmit') context.report({node, message: 'Submit a react-hook-form form with onSubmit={methods.handleSubmit(...)} so validation runs'})
      },
    }
  },
}

const sessionOrRedirect = {
  meta: {
    type: 'problem',
    docs: {description: 'Every webv2 page calls useSessionOrRedirect unless it is listed as public'},
    schema: [{type: 'object', properties: {public: {type: 'array', items: {type: 'string'}}}, additionalProperties: false}],
  },
  create(context) {
    const page = (context.filename ?? context.getFilename()).replaceAll('\\', '/').match(/\/apps\/webv2\/pages\/(.+)$/)?.[1]
    if (!page || page.startsWith('_') || page.startsWith('api/')) return {}
    if ((context.options[0]?.public ?? []).includes(page)) return {}
    let guarded = false
    return {
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'useSessionOrRedirect') guarded = true
      },
      'Program:exit'(node) {
        if (!guarded) context.report({node, message: `${page} is neither protected with useSessionOrRedirect() nor listed in legacy/session-or-redirect's public pages`})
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
