import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const entry = '@import "paper-ui/theme.css";\n@tailwind utilities;\n@source "./";\n'

async function check(files, applications = { example: 'paper' }) {
  const directory = await mkdtemp(join(tmpdir(), 'paper-boundaries-'))
  try {
    await mkdir(join(directory, 'scripts'))
    await mkdir(join(directory, 'apps', 'example'), { recursive: true })
    await writeFile(join(directory, 'scripts', 'check-paper-boundaries.mjs'), await readFile(new URL('./check-paper-boundaries.mjs', import.meta.url)))
    await writeFile(join(directory, 'paper-boundaries.json'), JSON.stringify({ schemaVersion: 1, applications }))
    for (const [name, source] of Object.entries(files)) {
      const path = /^(packages\/|apps\/|scripts\/|\.oxlintrc)/.test(name) ? join(directory, name) : join(directory, 'apps', 'example', name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, source)
    }
    return spawnSync(process.execPath, [join(directory, 'scripts', 'check-paper-boundaries.mjs')], { encoding: 'utf8' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('accepts the three-statement entry stylesheet', async () => {
  const result = await check({ 'src/styles.css': '/* Paper */\n' + entry, 'src/main.ts': 'import "./styles.css";' })
  assert.equal(result.status, 0, result.stderr)
})

test('rejects entry statements beyond the theme, utilities and source', async () => {
  for (const extra of ['@font-face {\n  font-family: "Local";\n}\n', '@custom-variant print (@media print);\n', '@import "tailwindcss/utilities.css";\n', '@import "tailwindcss/preflight.css";\n', '@import "tailwindcss";\n']) {
    const result = await check({ 'src/styles.css': entry + extra })
    assert.equal(result.status, 1, extra)
    assert.match(result.stderr, /styles\.css: entry stylesheet must contain exactly/, extra)
  }
})

test('requires the catalogue source exactly when the application imports paper-ui/catalog', async () => {
  const catalogue = '@source "../node_modules/paper-ui/dist/catalog.js";\n'
  const page = { 'src/page.tsx': 'import { registry } from "paper-ui/catalog";' }
  assert.equal((await check({ 'src/styles.css': entry + catalogue, ...page })).status, 0)
  const missing = await check({ 'src/styles.css': entry, ...page })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /catalog\.js/)
  const unused = await check({ 'src/styles.css': entry + catalogue })
  assert.equal(unused.status, 1)
  assert.match(unused.stderr, /entry stylesheet must contain exactly/)
})

test('rejects a handwritten stylesheet beside the entry', async () => {
  const result = await check({ 'src/styles.css': entry, 'src/pages/home.css': '.home { display: grid; }' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /home\.css: handwritten stylesheet/)
})

test('rejects style rules, @apply and @utility in the entry stylesheet', async () => {
  for (const rule of ['.card { padding: 1rem; }', '.card { @apply p-4; }', '@utility card { padding: 1rem; }', ':root { --gap: 3px; }']) {
    const result = await check({ 'src/styles.css': entry + rule })
    assert.equal(result.status, 1, rule)
    assert.match(result.stderr, /styles\.css: entry stylesheet must contain exactly/)
  }
})

test('requires the entry stylesheet to import Paper’s theme', async () => {
  const result = await check({ 'src/styles.css': '@import "tailwindcss";\n' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /entry stylesheet must contain exactly/)
})

test('rejects any stylesheet in paper-ui outside its build output', async () => {
  const result = await check({
    'src/styles.css': entry,
    'packages/paper-ui/package.json': '{}',
    'packages/paper-ui/src/components/card.css': '.card { padding: 1rem; }',
    'packages/paper-ui/dist/theme.css': '@theme reference { --color-ink: #000; }',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /card\.css: handwritten stylesheet/)
  assert.doesNotMatch(result.stderr, /theme\.css/)
})

test('counts executable imports without treating examples, comments, or prose as imports', async () => {
  const result = await check({
    'src/styles.css': entry,
    'examples.tsx': [
      'const snippet = \'import { Input } from "ui";\';',
      'const example = `import { Input } from "ui";\nimport { Button } from "paper-ui/src/private";`;',
      '// import { Button } from "ui";',
      '/* import Link from "next/link"; */',
    ].join('\n'),
  })
  assert.equal(result.status, 0, result.stderr)
})

test('still rejects real multiline, re-export, dynamic, and private imports', async () => {
  const result = await check({
    'src/styles.css': entry,
    'bad.ts': 'import {\n Input\n} from /* migration mistake */ "ui";\nexport { Link } from "next/link";\nconst menu = import("@headlessui/react");\nconst button = require("paper-ui/src/private");',
    'primitive.tsx': 'import { Dialog } from "@base-ui/react/dialog";',
    'relative.ts': 'import { Button } from "../../../packages/paper-ui/src";',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /legacy ui import/)
  assert.match(result.stderr, /Next or Headless UI import/)
  assert.match(result.stderr, /bad\.ts: private paper-ui source import/)
  assert.match(result.stderr, /relative\.ts: private paper-ui source import/)
  assert.match(result.stderr, /primitive\.tsx: @base-ui import in a Paper application/)
})

test('rejects an application that is not Paper', async () => {
  const result = await check({ 'src/styles.css': entry }, { example: 'legacy' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /example must be "paper"/)
})

test('keeps react-hook-form and @tanstack/react-form out of Paper code', async () => {
  const paper = await check({
    'src/styles.css': entry,
    'src/form.tsx': 'import { useForm } from "react-hook-form";\nimport { useStore } from "@tanstack/react-form";',
    'apps/example/package.json': '{"dependencies":{"react-hook-form":"7"}}',
  }, { example: 'paper' })
  assert.equal(paper.status, 1)
  assert.match(paper.stderr, /example\/src\/form\.tsx: react-hook-form import in Paper code/)
  assert.match(paper.stderr, /example\/src\/form\.tsx: @tanstack\/react-form import in a Paper application; use usePaperForm and useStore from paper-ui/)
  assert.match(paper.stderr, /example\/package\.json: react-hook-form dependency in Paper code/)
})

test('lets paper-ui alone build on TanStack Form', async () => {
  const result = await check({
    'src/styles.css': entry,
    'packages/paper-ui/package.json': '{"dependencies":{"@tanstack/react-form":"1"}}',
    'packages/paper-ui/src/form.tsx': 'import { createFormHook } from "@tanstack/react-form";',
  })
  assert.equal(result.status, 0, result.stderr)
})

test('keeps application services and routers out of paper-ui', async () => {
  const result = await check({
    'src/styles.css': entry,
    'packages/paper-ui/package.json': '{"peerDependencies":{"@tanstack/react-query":"5","api-client":"*"}}',
    'packages/paper-ui/src/a.ts': 'import { Link } from "@tanstack/react-router";',
    'packages/paper-ui/src/b.ts': 'import { createServerFn } from "@tanstack/react-start/server";',
    'packages/paper-ui/src/c.ts': 'import { client } from "api-client/client";',
    'packages/paper-ui/src/d.ts': 'import { links } from "../../../apps/webv3/src/lib/links";',
  })
  assert.equal(result.status, 1)
  for (const pattern of [/package\.json: @tanstack\/react-query dependency in paper-ui/, /package\.json: api-client dependency in paper-ui/, /a\.ts: @tanstack\/react-router import in paper-ui/, /b\.ts: @tanstack\/react-start\/server import in paper-ui/, /c\.ts: api-client\/client import in paper-ui/, /d\.ts: application import in paper-ui/]) {
    assert.match(result.stderr, pattern)
  }
})

test('builds recipes only through paper-ui variants', async () => {
  const result = await check({
    'src/styles.css': entry,
    'src/recipe.ts': 'import { tv } from "tailwind-variants";',
    'packages/paper-ui/package.json': '{}',
    'packages/paper-ui/src/foundations/variants.ts': 'import { createTV } from "tailwind-variants";',
    'packages/paper-ui/src/components/recipe.ts': 'import { tv } from "tailwind-variants";',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /src\/recipe\.ts: tailwind-variants import; use tv from paper-ui/)
  assert.match(result.stderr, /components\/recipe\.ts: tailwind-variants import/)
  assert.doesNotMatch(result.stderr, /variants\.ts: tailwind-variants/)
})

const lintConfig = (allow) => JSON.stringify({ overrides: [{ files: ['apps/example/src/**/*.tsx'], rules: { 'shadcn/no-unknown-classes': ['error', { allow }] } }] })

test('allows an app class name only as a test hook', async () => {
  const result = await check({
    'src/styles.css': entry,
    '.oxlintrc.paper.json': lintConfig(['paper-*', 'row-hook', 'page-shell', 'table-hook']),
    'e2e/rows.spec.ts': 'page.locator(".row-hook")',
    'tests/table.test.tsx': "expect(table).toHaveClass('table-hook')",
    'src/page.tsx': 'export const Page = () => <main className="page-shell" />',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /\.oxlintrc\.paper\.json: apps\/example\/src\/\*\*\/\*\.tsx allows paper-\*; Paper part names are not app hooks/)
  assert.match(result.stderr, /\.oxlintrc\.paper\.json: apps\/example\/src\/\*\*\/\*\.tsx allows page-shell, which no test selects/)
  assert.doesNotMatch(result.stderr, /row-hook|table-hook/)
})

test('requires the entry stylesheet and recipes only through paper-ui, including package subpaths', async () => {
  const result = await check({
    'src/main.ts': 'import "./other";',
    'src/recipe.ts': 'import { tv } from "tailwind-variants/lite";',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /src\/styles\.css: missing entry stylesheet/)
  assert.match(result.stderr, /src\/recipe\.ts: tailwind-variants import/)
})

test('counts a test hook only in the app that allows it', async () => {
  const result = await check({
    'src/styles.css': entry,
    '.oxlintrc.paper.json': lintConfig(['row-hook', 'smoke-hook']),
    'apps/other/tests/rows.test.tsx': 'container.querySelector(".row-hook")',
    'scripts/smoke.mjs': 'page.locator(".smoke-hook")',
    'scripts/lint-cases-example.mjs': 'export const cases = ["row-hook"]',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /allows row-hook, which no test selects/)
  assert.doesNotMatch(result.stderr, /smoke-hook/)
})
