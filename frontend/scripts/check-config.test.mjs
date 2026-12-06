import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-config.mjs')
const json = value => JSON.stringify(value, null, 2)
const unsafeRules = Object.fromEntries(['argument', 'assignment', 'call', 'member-access', 'return'].map(name => [`typescript/no-unsafe-${name}`, 'error']))

/** A workspace that passes every check; `changes` replaces or (with `null`) removes files. */
function check(changes = {}) {
  const files = {
    'package.json': json({pnpm: {overrides: {react: '18.2.0', 'react-dom': '18.2.0'}}, devDependencies: {'oxlint-tsgolint': '7.0.2009'}}),
    'pnpm-lock.yaml': "packages:\n  oxlint-tsgolint@7.0.2009:\n    resolution: {}\n",
    '.oxlintrc.json': json({categories: {correctness: 'off'}, overrides: [{files: ['apps/**'], rules: {}}]}),
    '.oxlintrc.types.json': json({categories: {correctness: 'off'}, rules: unsafeRules, overrides: [{files: ['apps/webv3/src/lib/legacy.ts'], rules: {'typescript/no-unsafe-call': 'off'}}]}),
    'apps/webv3/package.json': json({dependencies: {'api-client': 'workspace:*', zod: '4.6.6'}}),
    'apps/webv3/src/lib/zod.ts': 'export { z } from "zod/mini"\n',
    'apps/webv3/vite.config.ts': "export default { ssr: { noExternal: ['@tanstack/react-query', 'zod'] } }\n",
    'apps/authv2/package.json': json({dependencies: {'api-client': 'workspace:*'}}),
    'apps/authv2/src/index.ts': 'export const schema = "zod is a word here"\n',
    ...changes,
  }
  const root = mkdtempSync(join(tmpdir(), 'check-config-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      if (content === null) continue
      mkdirSync(dirname(join(root, name)), {recursive: true})
      writeFileSync(join(root, name), content)
    }
    return spawnSync(process.execPath, [script, root], {encoding: 'utf8'})
  } finally {
    rmSync(root, {recursive: true, force: true})
  }
}

const fails = (result, pattern) => {
  assert.notEqual(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stderr, pattern)
}

test('accepts a workspace that follows every rule', () => {
  const result = check()
  assert.equal(result.status, 0, result.stderr)
})

test('rejects a lint category that is turned on, at the top or in an override', () => {
  fails(check({'.oxlintrc.json': json({overrides: [{files: ['apps/**'], rules: {}}]})}), /\.oxlintrc\.json: .*correctness/)
  fails(check({'apps/webv3/.oxlintrc.json': json({categories: {correctness: 'off'}})}), /apps\/webv3\/\.oxlintrc\.json/)
  fails(check({'apps/.oxlintrc.json': json({categories: {correctness: 'off'}})}), /apps\/\.oxlintrc\.json/)
  fails(check({'.oxlintrc.json': json({categories: {correctness: 'error'}})}), /\.oxlintrc\.json: .*categor/)
  fails(check({'.oxlintrc.paper.json': json({overrides: [{files: ['**'], categories: {suspicious: 'warn'}}]})}), /\.oxlintrc\.paper\.json: .*categor/)
})

test('requires an exact oxlint-tsgolint version and no tsrs', () => {
  fails(check({'package.json': json({pnpm: {overrides: {react: '18.2.0', 'react-dom': '18.2.0'}}, devDependencies: {'oxlint-tsgolint': '^7.0.2009'}})}), /oxlint-tsgolint/)
  fails(check({'apps/authv2/package.json': json({dependencies: {'api-client': 'workspace:*'}, devDependencies: {tsrs: '1.0.0'}})}), /tsrs/)
  fails(check({'pnpm-lock.yaml': "packages:\n  '@oxc-project/tsrs@1.0.0':\n    resolution: {}\n"}), /tsrs/)
})

test('rejects turning an unsafe-value check off for a whole application or package', () => {
  for (const files of [['apps/webv3/**'], ['apps/webv3/src/**/*.{ts,tsx}'], ['packages/*/**'], ['**/*.ts'], ['apps/**/*.{ts,tsx}'], ['apps/**'], ['{apps,packages}/**']]) {
    fails(check({'.oxlintrc.types.json': json({categories: {correctness: 'off'}, rules: unsafeRules, overrides: [{files, rules: {'typescript/no-unsafe-member-access': 'off'}}]})}), /no-unsafe-member-access/)
  }
  for (const [rule, level, files] of [['@typescript-eslint/no-unsafe-call', 'off', ['apps/**']], ['no-unsafe-call', 'off', ['*.tsx']], ['typescript/no-unsafe-call', 'warn', ['apps/**']], ['typescript/no-unsafe-call', 'off', ['index.ts']]]) {
    fails(check({'.oxlintrc.types.json': json({categories: {correctness: 'off'}, rules: unsafeRules, overrides: [{files, rules: {[rule]: level}}]})}), /no-unsafe-call/)
  }
  fails(check({'.oxlintrc.types.json': json({categories: {correctness: 'off'}, rules: {...unsafeRules, 'typescript/no-unsafe-return': 0}})}), /no-unsafe-return/)
  const {'typescript/no-unsafe-return': removed, ...withoutReturn} = unsafeRules
  void removed
  fails(check({'.oxlintrc.types.json': json({categories: {correctness: 'off'}, rules: withoutReturn})}), /no-unsafe-return/)
})

test('requires an application to declare zod exactly when its own code imports it', () => {
  fails(check({'apps/webv3/src/lib/zod.ts': null}), /apps\/webv3.*declares zod/)
  fails(check({'apps/authv2/src/index.ts': 'import { z } from "zod"\nexport const schema = z.string()\n'}), /apps\/authv2.*imports zod/)
  fails(check({'apps/webv3/src/lib/zod.ts': '// export { z } from "zod/mini"\n/* import "zod" */\n'}), /apps\/webv3.*declares zod/)
})

test('requires webv3 to bundle zod into its server build', () => {
  fails(check({'apps/webv3/vite.config.ts': "export default { ssr: { noExternal: ['@tanstack/react-query'] } }\n"}), /noExternal/)
  fails(check({'apps/webv3/vite.config.ts': "export default { ssr: {\n  // noExternal: ['@tanstack/react-query', 'zod'],\n} }\n"}), /noExternal/)
  fails(check({'apps/webv3/vite.config.ts': "export default { ssr: { noExternal: [] }, environments: { client: { resolve: { noExternal: ['zod'] } } } }\n"}), /noExternal/)
})

test('requires React to be pinned to 18.2.0 for the whole workspace', () => {
  fails(check({'package.json': json({pnpm: {overrides: {react: '^18.2.0', 'react-dom': '18.2.0'}}, devDependencies: {'oxlint-tsgolint': '7.0.2009'}})}), /react/)
  fails(check({'package.json': json({devDependencies: {'oxlint-tsgolint': '7.0.2009'}})}), /react/)
})
