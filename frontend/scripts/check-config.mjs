// Checks the frontend workspace's lint and dependency configuration. Usage: node scripts/check-config.mjs [frontend root]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url)))
const problems = []
const fail = (file, message) => problems.push(`${file}: ${message}`)
const read = file => readFileSync(join(root, file), 'utf8')
const readJson = file => JSON.parse(read(file))
const directories = parent => existsSync(join(root, parent))
  ? readdirSync(join(root, parent)).filter(name => statSync(join(root, parent, name)).isDirectory()).map(name => `${parent}/${name}`)
  : []
const workspaces = ['apps', 'packages'].flatMap(directories)

// Lint lists explicit rules: a category would enable whatever oxlint adds to it next.
const lintConfigs = readdirSync(root).filter(name => /^\.oxlintrc.*\.json$/.test(name))
for (const file of lintConfigs) {
  const config = readJson(file)
  for (const [scope, categories] of [['top level', config.categories], ...(config.overrides ?? []).map((each, index) => [`override ${index}`, each.categories])]) {
    for (const [category, level] of Object.entries(categories ?? {})) {
      if (level !== 'off') fail(file, `${scope} turns the ${category} category on; list explicit rules instead.`)
    }
  }
}

// The type-aware backend is the pinned oxlint-tsgolint; tsrs is not installed beside it.
const manifest = readJson('package.json')
const tsgolint = manifest.devDependencies?.['oxlint-tsgolint']
if (!/^\d+\.\d+\.\d+$/.test(tsgolint ?? '')) fail('package.json', `pin oxlint-tsgolint to an exact version, not ${tsgolint ?? 'nothing'}.`)
for (const file of ['package.json', ...workspaces.map(each => `${each}/package.json`)].filter(each => existsSync(join(root, each)))) {
  const {dependencies, devDependencies, optionalDependencies} = readJson(file)
  for (const name of Object.keys({...dependencies, ...devDependencies, ...optionalDependencies})) {
    if (/(^|\/)tsrs$/.test(name)) fail(file, `${name} duplicates oxlint-tsgolint as the type-aware backend; remove it.`)
  }
}
if (/^\s+'?(@[^/\s]+\/)?tsrs@/m.test(read('pnpm-lock.yaml'))) fail('pnpm-lock.yaml', 'tsrs is installed; oxlint-tsgolint is the only type-aware backend.')

// Unsafe-value checks stay on everywhere; an exception names files, never a whole application or package. A glob
// that crosses directories (`**`) can cover every app, so an exception never uses one.
const wholeScope = /\*\*/
const typesFile = '.oxlintrc.types.json'
const types = readJson(typesFile)
for (const name of ['argument', 'assignment', 'call', 'member-access', 'return']) {
  const setting = types.rules?.[`typescript/no-unsafe-${name}`]
  if (!['error', 2].includes(Array.isArray(setting) ? setting[0] : setting)) fail(typesFile, `turn typescript/no-unsafe-${name} on as an error for every file.`)
}
for (const {files = ['**'], rules = {}} of [{rules: types.rules}, ...(types.overrides ?? [])]) {
  for (const [rule, setting] of Object.entries(rules)) {
    const level = Array.isArray(setting) ? setting[0] : setting
    if (!/^typescript\/no-unsafe-/.test(rule) || !['off', 0, 'allow'].includes(level)) continue
    const whole = files.filter(glob => wholeScope.test(glob))
    if (whole.length) fail(typesFile, `${rule} is off for ${whole.join(', ')}; disable it for the specific files that need it, without **.`)
  }
}

/** Source text without its comments, so a commented-out import or setting does not count. */
const code = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')

// An application declares zod exactly when its own code imports it.
const sourceFile = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const skipped = new Set(['node_modules', 'dist', '.output', '.next', '.tanstack', 'coverage'])
function* sources(directory) {
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    if (skipped.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* sources(path)
    else if (sourceFile.test(entry.name)) yield path
  }
}
for (const app of directories('apps').filter(each => existsSync(join(root, each, 'package.json')))) {
  const {dependencies = {}, devDependencies = {}} = readJson(`${app}/package.json`)
  const declared = 'zod' in dependencies || 'zod' in devDependencies
  let imports = false
  for (const file of sources(join(root, app))) {
    if (/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]zod(\/[^'"]*)?['"]/.test(code(readFileSync(file, 'utf8')))) {
      imports = true
      break
    }
  }
  if (declared && !imports) fail(`${app}/package.json`, 'declares zod but none of its code imports it; the api-client package brings its own.')
  if (imports && !declared) fail(`${app}/package.json`, 'imports zod without declaring it.')
}

// Webv3's server build bundles zod, so generated validators resolve api-client's zod rather than the application's.
const webv3Vite = 'apps/webv3/vite.config.ts'
if (existsSync(join(root, webv3Vite)) && !/noExternal:\s*\[[^\]]*['"]zod['"]/.test(code(read(webv3Vite)))) {
  fail(webv3Vite, "keep 'zod' in ssr.noExternal.")
}

// The workspace runs one React: 18.2.0, pinned for every package through pnpm overrides.
for (const name of ['react', 'react-dom']) {
  const pinned = manifest.pnpm?.overrides?.[name]
  if (pinned !== '18.2.0') fail('package.json', `pnpm.overrides must pin ${name} to 18.2.0, not ${pinned ?? 'nothing'}.`)
}

if (problems.length) {
  for (const problem of problems) console.error(problem)
  process.exit(1)
}
console.log(`frontend config: ${lintConfigs.length} lint configs and ${workspaces.length} workspaces checked`)
