import { effectCleanup, noEffect } from './no-effect-rule.mjs'

/**
 * Keeps Paper's styling on its tokens. `paper/no-arbitrary-values` rejects Tailwind arbitrary values such as
 * `p-[13px]`, `bg-[#fff]` or `[mask:url(x)]` in class names. The only arbitrary values it allows read a custom
 * property, as `w-(--anchor-width)` or `[background:var(--effect-table-scroll)]`, and that property must be a Paper
 * token or one Base UI sets at runtime. Arbitrary variants such as `[&_a]:` select elements, not values, so they
 * stay available.
 */
const tokenPrefixes = [
  '--color-',
  '--spacing-',
  '--container-',
  '--height-',
  '--text-',
  '--leading-',
  '--effect-',
]
const runtimeProperties = new Set(['--anchor-width', '--transform-origin', '--available-height', '--toast-swipe-movement-x', '--toast-swipe-movement-y'])
const classCallees = new Set(['cn', 'tv', 'clsx'])

const allowedProperty = (name) =>
  runtimeProperties.has(name) || tokenPrefixes.some((prefix) => name.startsWith(prefix))

/** Splits `md:[&_a]:p-2` into its variants and utility, ignoring colons inside brackets and parentheses. */
function partsOf(candidate) {
  let depth = 0
  const variants = []
  let start = 0
  for (let index = 0; index < candidate.length; index += 1) {
    const character = candidate[index]
    if (character === '[' || character === '(') depth += 1
    else if (character === ']' || character === ')') depth -= 1
    else if (character === ':' && depth === 0) {
      variants.push(candidate.slice(start, index))
      start = index + 1
    }
  }
  return { variants, utility: candidate.slice(start).replace(/^!|!$/g, '') }
}

const utilityOf = (candidate) => partsOf(candidate).utility

/** Elements a descendant selector such as `[&_.prose_a]` may name after an underscore, which Tailwind reads as a space. */
const descendantTags = new Set(['a', 'p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'div', 'svg', 'path', 'img', 'button', 'input', 'label', 'code', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'form', 'section', 'strong', 'em', 'iframe', 'dl', 'dt', 'dd', 'select', 'textarea', 'small', 'time', 'nav', 'header', 'footer', 'main', 'aside', 'article', 'figure', 'figcaption', 'hr', 'blockquote', 'summary', 'details'])
const untokenedScale = /^-?(z|opacity|scale(-[xy])?|rotate|stroke|border(-[xytrbsel])?|outline|outline-offset|decoration|underline-offset)-\d+(\.\d+)?$/
const fullScale = /^(z|opacity|rotate|stroke|border(-[xytrbsel])?|outline|outline-offset)-0$|^(opacity|scale)-100$/

/** A class name inside an arbitrary variant that contains `_`, which Tailwind turns into a space. */
function underscoreClassProblem(candidate) {
  for (const variant of partsOf(candidate).variants) {
    for (const [, name] of variant.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
      const underscore = name.indexOf('_')
      if (underscore < 0 || underscore === name.length - 1) continue
      const after = name.slice(underscore + 1)
      if (!after.startsWith('_') && descendantTags.has(after.match(/^[a-z][a-z0-9]*/)?.[0])) continue
      return `${candidate} names .${name}; Tailwind reads _ as a space, so arbitrary variants cannot select class names that contain underscores`
    }
  }
  return null
}

export function arbitraryValueProblem(candidate) {
  const utility = utilityOf(candidate)
  if (untokenedScale.test(utility) && !fullScale.test(utility.replace(/^-/, ''))) {
    return `${candidate} is a bare numeric scale; use a Paper token such as z-lift, opacity-faded, rotate-flip, stroke-ring or decoration-hairline, or add one in paper-ui/src/tokens`
  }
  const underscore = underscoreClassProblem(candidate)
  if (underscore) return underscore
  if (!/[[(]/.test(utility)) return null
  const reference =
    utility.match(/^-?[a-z][a-z0-9-]*-\((--[\w-]+)\)$/)?.[1] ??
    utility.match(/^-?[a-z][a-z0-9-]*-\[var\((--[\w-]+)\)\]$/)?.[1] ??
    utility.match(/^\[[a-z-]+:var\((--[\w-]+)\)\]$/)?.[1]
  if (reference && allowedProperty(reference)) return null
  return reference
    ? `${candidate} reads ${reference}, which is neither a Paper token nor a Base UI runtime property`
    : `${candidate} is an arbitrary value; add a token in paper-ui/src/tokens instead`
}

/** A call's helper name, read through an import alias such as `import {cn as cx}`. */
function helperName(call) {
  const callee = call.callee
  if (callee.type !== 'Identifier') return callee.property?.name
  let program = call
  while (program.parent) program = program.parent
  for (const statement of program.body ?? []) {
    const specifier = statement.type === 'ImportDeclaration' && statement.specifiers.find(item => item.type === 'ImportSpecifier' && item.local.name === callee.name)
    if (specifier) return specifier.imported.name ?? specifier.imported.value
  }
  return callee.name
}

export function isClassContext(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === 'JSXAttribute') return /^class(Name|Names)?$|ClassName$/.test(current.name.name)
    if (current.type === 'CallExpression') {
      const callee = helperName(current)
      if (classCallees.has(callee) || /ClassName$/.test(callee ?? '')) return true
    }
    if (current.type === 'VariableDeclarator') return /[cC]lass(Name|es)?$/.test(current.id.name ?? '')
    if (current.type === 'Property' && /[cC]lass(Name)?$/.test(current.key?.name ?? '')) return true
    if (current.type === 'Program' || current.type === 'FunctionDeclaration') return false
  }
  return false
}

/** Rejects bare durations and delays, which skip the motion tokens, and `transition-all`, which animates layout. */
export function motionProblem(candidate) {
  const utility = utilityOf(candidate)
  if (/^(duration|delay)-\d/.test(utility)) {
    return `${candidate} bypasses the motion tokens; Paper motion uses duration-quick, duration-standard or duration-deliberate and no delays`
  }
  if (utility === 'transition-all') {
    return `${candidate} animates layout properties; animate transform and opacity, or use motion() from paper-ui`
  }
  return null
}

const classRule = (description, problemOf) => ({
  meta: { type: 'problem', docs: { description }, schema: [] },
  create(context) {
    const inspect = (node, text) => {
      if (!isClassContext(node)) return
      for (const candidate of text.split(/\s+/)) {
        if (!candidate) continue
        const problem = problemOf(candidate)
        if (problem) context.report({ node, message: problem })
      }
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') inspect(node, node.value)
      },
      TemplateElement(node) {
        inspect(node, node.value.cooked ?? '')
      },
    }
  },
})

/** Paper's `paper-*` part names are internal; applications style what they own, through props, className or data-* state. */
export function partSelectorProblem(candidate) {
  return partsOf(candidate).variants.some((variant) => /\.paper-/.test(variant))
    ? `${candidate} reaches into Paper's internal parts; style the element you own, or use the control's className, classNames or data-* state`
    : null
}

const colourUtility = /^-?(bg|text|border|fill|stroke|outline|ring|shadow|decoration|from|via|to|accent|caret|divide|placeholder)-(?!\d+$)/

/** Colours follow `data-theme`; `dark:` is only for content that differs per theme, such as a reversed logo. */
export function darkColourProblem(candidate) {
  const { variants, utility } = partsOf(candidate)
  return variants.includes('dark') && colourUtility.test(utility)
    ? `${candidate} pairs dark: with a colour; Paper colours switch with data-theme, so use the semantic token alone`
    : null
}

const noArbitraryValues = classRule('Disallow Tailwind arbitrary values that bypass Paper tokens', arbitraryValueProblem)
const motionTokens = classRule('Disallow motion utilities that bypass Paper motion rules', motionProblem)
const noPartSelectors = classRule("Disallow arbitrary variants that select Paper's internal parts", partSelectorProblem)
const noDarkColours = classRule('Disallow dark: colour twins; Paper colours switch with data-theme', darkColourProblem)

// Calls whose arguments are classes; any other call's arguments are data.
const classHelper = /^(cn|clsx|tv)$|ClassName$/

/** Whether a value reaches a class attribute or class call as a class, not as a condition or comparison operand. */
function suppliesClass(node) {
  for (let current = node, parent = node.parent; parent; current = parent, parent = parent.parent) {
    if (parent.type === 'JSXExpressionContainer' || parent.type === 'JSXAttribute') return true
    if (parent.type === 'CallExpression') return parent.callee !== current && classHelper.test(helperName(parent) ?? '')
    if (parent.type === 'ConditionalExpression') { if (parent.test === current) return false; continue }
    if (parent.type === 'LogicalExpression') { if (parent.operator === '&&' && parent.left === current) return false; continue }
    if (['ArrayExpression', 'TemplateLiteral', 'SpreadElement'].includes(parent.type)) continue
    if (parent.type === 'BinaryExpression' && parent.operator === '+') continue
    // An object's values are classes in a classNames slot map or under a *class* key; elsewhere they are options.
    if (parent.type === 'Property' && parent.value === current) {
      const slots = parent.parent?.parent?.type === 'JSXExpressionContainer'
      if (!slots && !/[cC]lass/.test(parent.key?.name ?? parent.key?.value ?? '')) return false
      continue
    }
    if (parent.type === 'ObjectExpression') continue
    return false
  }
  return false
}

const staticClassName = /([cC]lass(Name|es)?|_CLASS(_NAME|ES)?)$/
const isStaticString = (node) => (node?.type === 'Literal' && typeof node.value === 'string') || (node?.type === 'TemplateLiteral' && node.expressions.length === 0)

// The static text at one edge of a string expression, or undefined when that edge is dynamic.
function edgeText(node, side) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral') return node.quasis[side === 'end' ? node.quasis.length - 1 : 0].value.cooked ?? ''
  if (node?.type === 'BinaryExpression' && node.operator === '+') return edgeText(side === 'end' ? node.right : node.left, side)
  // A conditional is glued when either branch is.
  if (node?.type === 'ConditionalExpression') {
    const texts = [edgeText(node.consequent, side), edgeText(node.alternate, side)].filter(text => text)
    return texts.find(text => side === 'end' ? /\S$/.test(text) : /^\S/.test(text)) ?? texts[0]
  }
  return undefined
}

/** A string built only to compare or test against, such as `path === "/x/" + id` or `path.startsWith(`/x/${id}`)`. */
function isOperand(node) {
  let current = node
  while (current.parent?.type === 'BinaryExpression' && current.parent.operator === '+') current = current.parent
  const parent = current.parent
  if (parent?.type === 'BinaryExpression') return true
  if (parent?.type === 'ConditionalExpression') return parent.test === current
  return parent?.type === 'CallExpression' && parent.callee.type === 'MemberExpression' && parent.arguments.includes(current) &&
    !classHelper.test(helperName(parent) ?? '')
}

/** Static application classes belong in JSX; template expressions in class strings must be whole classes. */
const noClassFragments = {
  meta: { type: 'problem', docs: { description: 'Disallow class-string constants and class fragments' }, schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: `${node.id.name} stores static classes; write them in the JSX that uses them, or use cn() with complete class strings` })
    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier' || !isStaticString(node.init)) return
        if (staticClassName.test(node.id.name)) return report(node)
        // Only reads of this binding count, not of another variable with the same name in a different scope.
        const reads = context.sourceCode.getDeclaredVariables(node).flatMap((variable) => variable.references)
        if (reads.some(({ identifier }) => suppliesClass(identifier) && isClassContext(identifier))) report(node)
      },
      BinaryExpression(node) {
        if (node.operator !== '+' || !isClassContext(node) || isOperand(node)) return
        const before = edgeText(node.left, 'end')
        const after = edgeText(node.right, 'start')
        if (before === undefined && after === undefined) return
        // Glued when neither side breaks the token: "p-" + size, or "gap-" + (wide ? "8" : "4").
        const glued = (before === undefined || /\S$/.test(before)) && (after === undefined || /^\S/.test(after))
        if (glued) context.report({ node, message: 'Build class names from complete strings; a fragment such as "p-" + size hides the utility from Tailwind and the class checks' })
      },
      TemplateLiteral(node) {
        if (!node.expressions.length || !isClassContext(node) || isOperand(node)) return
        node.quasis.forEach((quasi, index) => {
          const text = quasi.value.cooked ?? ''
          const gluedBefore = index < node.expressions.length && /\S$/.test(text)
          const gluedAfter = index > 0 && /^\S/.test(text)
          if (gluedBefore || gluedAfter) {
            context.report({ node, message: 'Build class names from complete strings; a fragment such as `p-${size}` hides the utility from Tailwind and the class checks' })
          }
        })
      },
    }
  },
}

const callName = (node) => node?.type === 'CallExpression' ? (node.callee.type === 'Identifier' ? node.callee.name : node.callee.property?.name) : undefined

/** A native <button> must take Paper's recipe; ordinary controls use Button. */
const buttonRecipe = {
  meta: { type: 'problem', docs: { description: 'Require buttonClassName() on native buttons in Paper applications' }, schema: [] },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'button') return
        const expression = node.attributes.find((attribute) => attribute.name?.name === 'className')?.value?.expression
        const recipe = callName(expression) === 'buttonClassName' || (callName(expression) === 'cn' && expression.arguments.some((argument) => callName(argument) === 'buttonClassName'))
        if (!recipe) context.report({ node, message: "Use paper-ui's Button; a bespoke trigger may own <button> markup only with className={buttonClassName(...)}" })
      },
    }
  },
}

/** Catalogue fixtures render the same on every run. */
const deterministicFixtures = {
  meta: { type: 'problem', docs: { description: 'Disallow clocks and randomness in catalogue examples and fixtures' }, schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: 'Catalogue fixtures must be deterministic; use a fixed date or value' })
    // `crypto.randomUUID`, and through a global such as `window.crypto.randomUUID`.
    const member = (callee, object, property) => callee.type === 'MemberExpression' && callee.property.name === property &&
      (callee.object.name ?? callee.object.property?.name) === object
    return {
      CallExpression(node) {
        if (member(node.callee, 'Date', 'now') || member(node.callee, 'Math', 'random') || member(node.callee, 'crypto', 'randomUUID') ||
          member(node.callee, 'crypto', 'getRandomValues') || member(node.callee, 'performance', 'now') || (node.callee.type === 'Identifier' && node.callee.name === 'Date')) report(node)
      },
      NewExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'Date' && node.arguments.length === 0) report(node)
      },
    }
  },
}

const catalogueRoute = /^\/(components|patterns|foundations|contributing|changelog)([/?#]|$)/

/** The styleguide links catalogue pages through DocumentLink, which owns their routes. */
const noCatalogueRoutes = {
  meta: { type: 'problem', docs: { description: 'Disallow hand-written catalogue routes in the styleguide' }, schema: [] },
  create(context) {
    const inspect = (node, text) => {
      if (catalogueRoute.test(text)) context.report({ node, message: `${text} is a hand-written catalogue route; link it with DocumentLink` })
    }
    return {
      Literal(node) {
        if (typeof node.value === 'string') inspect(node, node.value)
      },
      TemplateLiteral(node) {
        inspect(node, node.quasis[0].value.cooked ?? '')
      },
    }
  },
}

const catalogType = (annotation) => annotation?.type === 'TSTypeReference' && /^Catalog[A-Z]/.test(annotation.typeName?.name ?? '')

/** Catalogue entries live in paper-ui/src/catalog; the styleguide only renders them. */
const noCatalogDefinitions = {
  meta: { type: 'problem', docs: { description: 'Disallow defining catalogue entries in the styleguide' }, schema: [] },
  create(context) {
    const message = 'Define catalogue entries, examples and guidance in paper-ui/src/catalog; the styleguide only renders them'
    return {
      TSSatisfiesExpression(node) {
        if (catalogType(node.typeAnnotation)) context.report({ node, message })
      },
      VariableDeclarator(node) {
        if (['ObjectExpression', 'ArrayExpression'].includes(node.init?.type) && catalogType(node.id.typeAnnotation?.typeAnnotation)) context.report({ node, message })
      },
    }
  },
}

/** Rejects literal values in a JSX `style` object; computed values such as a measured width stay allowed. */
const noLiteralStyles = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow literal values in inline styles' },
    schema: [],
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== 'style' || node.value?.type !== 'JSXExpressionContainer') return
        const visit = (expression) => {
          if (expression?.type === 'ConditionalExpression') {
            visit(expression.consequent)
            visit(expression.alternate)
          } else if (expression?.type === 'ObjectExpression') {
            for (const property of expression.properties) {
              if (property.type === 'Property' && property.value.type === 'Literal') {
                context.report({ node: property, message: 'Inline style literals bypass Paper tokens; use a utility class' })
              }
            }
          }
        }
        visit(node.value.expression)
      },
    }
  },
}

const patternModule = /^(paper-ui(\/.*)?|react(\/jsx-runtime)?|\.\/[^/]+)$/

/** Pattern components under src/patterns take data, links and callbacks from screens, so they import only paper-ui. */
const patternImports = {
  meta: { type: 'problem', docs: { description: 'Pattern components import only paper-ui, React and sibling patterns' }, schema: [] },
  create(context) {
    const check = (node) => {
      const source = node.source?.value
      if (typeof source === 'string' && !patternModule.test(source)) context.report({ node, message: `${source} is not paper-ui or a sibling pattern; pass data, links and callbacks in from the screen` })
    }
    return { ImportDeclaration: check, ExportNamedDeclaration: check, ExportAllDeclaration: check, ImportExpression: check }
  },
}

export default {
  meta: { name: 'paper' },
  rules: {
    'no-arbitrary-values': noArbitraryValues,
    'no-literal-styles': noLiteralStyles,
    'motion-tokens': motionTokens,
    'no-effect': noEffect,
    'effect-cleanup': effectCleanup,
    'no-part-selectors': noPartSelectors,
    'no-dark-colours': noDarkColours,
    'no-class-fragments': noClassFragments,
    'button-recipe': buttonRecipe,
    'deterministic-fixtures': deterministicFixtures,
    'no-catalogue-routes': noCatalogueRoutes,
    'no-catalog-definitions': noCatalogDefinitions,
    'pattern-imports': patternImports,
  },
}
