import { readFile, readdir } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import process from 'node:process'

const root = new URL('..', import.meta.url)
const config = JSON.parse(await readFile(new URL('../paper-boundaries.json', import.meta.url), 'utf8'))
if (config.schemaVersion !== 1) throw new Error(`Unsupported Paper boundary schema: ${config.schemaVersion}`)
const sourceExtensions = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.css'])
const ignoredDirectories = new Set(['.next', '.output', '.tanstack', 'dist', 'node_modules', 'coverage'])
const legacyOnlyClasses = new Set([
  'auto-format',
  'h-stack',
  'input-frame',
  'modal-actions',
  'modal-body',
  'secondary',
  'table-container',
  'v-stack',
])
const violations = []

async function sourceFiles(directory) {
  const files = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignoredDirectories.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)))
    else if (sourceExtensions.has(extname(entry.name))) files.push(path)
  }
  return files
}

function report(path, message) {
  violations.push(`${relative(new URL('..', root).pathname, path)}: ${message}`)
}

function legacyClassesInMarkup(source) {
  const found = new Set()
  const attributes = source.matchAll(/class(?:Name)?\s*=\s*(?:["']([^"']*)["']|\{`([^`]*)`\})/g)
  for (const attribute of attributes) {
    const value = attribute[1] || attribute[2] || ''
    const classes = value.split(/\s+/)
    for (const className of classes) {
      if (legacyOnlyClasses.has(className)) found.add(className)
    }
    if (classes.includes('btn') && classes.includes('primary')) found.add('btn primary')
  }
  return [...found]
}

function moduleSpecifiers(source) {
  // Consume literals whole so tutorial snippets cannot introduce import tokens.
  // Comments are discarded between tokens, including between `from` and a path.
  const tokens = (source.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g) || [])
    .filter((token) => !token.startsWith('//') && !token.startsWith('/*'))
  const modules = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token !== 'import' && token !== 'from' && token !== 'require') continue
    const next = tokens[index + 1] === '(' ? tokens[index + 2] : tokens[index + 1]
    if (next?.startsWith('"') || next?.startsWith("'")) modules.push(next.slice(1, -1))
  }
  return modules
}

const ENTRY_STYLESHEET = 'src/styles.css'
const ENTRY_STATEMENTS = ['@import "paper-ui/theme.css"', '@tailwind utilities', '@source "./"']
const CATALOG_SOURCE = '@source "../node_modules/paper-ui/dist/catalog.js"'

/** Paper's preflight-free theme, utilities in the same file, and sources; the catalogue source only where the app renders it. */
function entryProblem(source, rendersCatalog) {
  const expected = rendersCatalog ? [...ENTRY_STATEMENTS, CATALOG_SOURCE] : ENTRY_STATEMENTS
  const statements = source.replace(/\/\*[\s\S]*?\*\//g, '').split(';').map((statement) => statement.trim().replace(/\s+/g, ' ').replaceAll("'", '"')).filter(Boolean)
  if (statements.join(';') === expected.join(';')) return null
  return `entry stylesheet must contain exactly: ${expected.join('; ')};`
}

async function inspectStylesheets(path, application, rendersCatalog = false) {
  const files = await sourceFiles(path)
  if (application && !files.some((file) => relative(path, file) === ENTRY_STYLESHEET)) report(join(path, ENTRY_STYLESHEET), 'missing entry stylesheet')
  for (const file of files) {
    if (extname(file) !== '.css') continue
    if (application && relative(path, file) === ENTRY_STYLESHEET) {
      const problem = entryProblem(await readFile(file, 'utf8'), rendersCatalog)
      if (problem) report(file, problem)
    } else {
      report(file, `handwritten stylesheet; style with Paper's token utilities, and only ${ENTRY_STYLESHEET} may exist`)
    }
  }
}

const packageOf = (name) => name.match(/^(@[^/]+\/)?[^/]+/)?.[0]
const SERVICES_AND_ROUTERS = new Set(['@tanstack/react-router', '@tanstack/react-start', '@tanstack/react-query', 'api-client'])
const RECIPE_SOURCE = 'packages/paper-ui/src/foundations/variants.ts'

/** Returns whether the tree imports paper-ui/catalog. `role` is 'app' or 'package' (paper-ui itself). */
async function inspectTree(path, system, role = 'app') {
  let rendersCatalog = false
  try {
    const manifestPath = join(path, 'package.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const dependencies = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    }
    if (system === 'paper') {
      for (const dependency of ['ui', 'next', '@headlessui/react', 'react-hook-form']) {
        if (dependency in dependencies) report(manifestPath, `${dependency} dependency in Paper code`)
      }
      if (role === 'package') {
        for (const dependency of SERVICES_AND_ROUTERS) {
          if (dependency in dependencies) report(manifestPath, `${dependency} dependency in paper-ui; applications own routing, data and services`)
        }
      }
    } else {
      if ('paper-ui' in dependencies) report(manifestPath, 'paper-ui dependency in an unmigrated application')
      if ('@tanstack/react-form' in dependencies) report(manifestPath, '@tanstack/react-form dependency in a legacy application; legacy forms use react-hook-form')
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  for (const file of await sourceFiles(path)) {
    const source = await readFile(file, 'utf8')
    const modules = moduleSpecifiers(source)
    if (modules.some((name) => name.startsWith('paper-ui/src/'))) report(file, 'private paper-ui source import')
    if (modules.includes('paper-ui/catalog')) rendersCatalog = true

    if (system === 'paper') {
      if (modules.some((name) => name === 'ui' || name.startsWith('ui/'))) report(file, 'legacy ui import in Paper code')
      if (modules.some((name) => name === 'next' || name.startsWith('next/') || name === '@headlessui/react' || name.startsWith('@headlessui/react/'))) report(file, 'Next or Headless UI import in Paper code')
      if (modules.some((name) => packageOf(name) === 'react-hook-form')) report(file, 'react-hook-form import in Paper code; Paper forms use usePaperForm')
      if (role === 'app' && modules.some((name) => packageOf(name) === '@tanstack/react-form')) {
        report(file, '@tanstack/react-form import in a Paper application; use usePaperForm and useStore from paper-ui')
      }
      if (modules.some((name) => packageOf(name) === 'tailwind-variants') && !file.endsWith(RECIPE_SOURCE)) report(file, 'tailwind-variants import; use tv from paper-ui so className merges with Paper tokens')
      if (role === 'package') {
        for (const name of modules) {
          if (SERVICES_AND_ROUTERS.has(packageOf(name))) report(file, `${name} import in paper-ui; applications own routing, data and services`)
          else if (/(^|\/)apps\//.test(name)) report(file, 'application import in paper-ui')
        }
      }
      const legacyClasses = legacyClassesInMarkup(source)
      if (legacyClasses.length) report(file, `legacy-only classes in Paper markup: ${legacyClasses.join(', ')}`)
    } else {
      if (modules.some((name) => name === 'paper-ui' || name.startsWith('paper-ui/'))) report(file, 'paper-ui import in an unmigrated application')
      if (modules.some((name) => packageOf(name) === '@tanstack/react-form')) report(file, '@tanstack/react-form import in a legacy application; legacy forms use react-hook-form')
    }
  }
  return rendersCatalog
}

for (const [application, system] of Object.entries(config.applications)) {
  const path = new URL(`../apps/${application}`, import.meta.url).pathname
  try {
    const rendersCatalog = await inspectTree(path, system)
    if (system === 'paper') await inspectStylesheets(path, true, rendersCatalog)
  } catch (error) {
    if (error?.code !== 'ENOENT' || application !== 'paper-styleguide') throw error
  }
}

const paperPackage = new URL('../packages/paper-ui', import.meta.url).pathname
try {
  await inspectTree(paperPackage, 'paper', 'package')
  await inspectStylesheets(paperPackage, false)
} catch (error) {
  if (error?.code !== 'ENOENT') throw error
}

// An app may allow a class shadcn/no-unknown-classes does not know only as a hook a test selects.
const frontendRoot = new URL('..', import.meta.url).pathname
// Tests and e2e specs of each app, plus frontend tooling scripts (check-* and lint-cases-* hold lint fixtures, not hooks).
async function hookSources(application) {
  const tests = []
  try {
    const files = await sourceFiles(join(frontendRoot, 'apps', application))
    tests.push(...files.filter((file) => /\/(e2e|tests)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(file)))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const scripts = (await sourceFiles(join(frontendRoot, 'scripts'))).filter((file) => !/\/(check|lint-cases)-[^/]*$/.test(file))
  return Promise.all([...tests, ...scripts].map((file) => readFile(file, 'utf8')))
}
const applicationsOf = (glob) => {
  const name = glob.match(/^apps\/(\{[^}]+\}|[^/{]+)\//)?.[1] ?? ''
  return name.startsWith('{') ? name.slice(1, -1).split(',') : [name]
}
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
try {
  const lint = JSON.parse(await readFile(join(frontendRoot, '.oxlintrc.paper.json'), 'utf8'))
  for (const override of lint.overrides ?? []) {
    const allow = override.rules?.['shadcn/no-unknown-classes']?.[1]?.allow ?? []
    for (const files of override.files.filter((glob) => glob.startsWith('apps/'))) {
      for (const name of allow) {
        if (name.includes('*')) {
          report(join(frontendRoot, '.oxlintrc.paper.json'), `${files} allows ${name}; Paper part names are not app hooks, so select by role, label or text`)
          continue
        }
        const hook = new RegExp(`\\.${escapeRegExp(name)}(?![\\w-])|(["'\`])${escapeRegExp(name)}\\1`)
        const owners = await Promise.all(applicationsOf(files).map(hookSources))
        if (!owners.every((tests) => tests.some((source) => hook.test(source)))) report(join(frontendRoot, '.oxlintrc.paper.json'), `${files} allows ${name}, which no test selects; style it with utilities instead`)
      }
    }
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error
}

if (violations.length) {
  console.error(violations.join('\n'))
  process.exitCode = 1
} else {
  console.log('Paper package boundaries are valid, and Paper code has no handwritten stylesheets.')
}
