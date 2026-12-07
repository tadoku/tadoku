import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const fixture = mkdtempSync(resolve(tmpdir(), 'paper-lint-'))
const app = resolve(fixture, 'apps/authv2')
const config = JSON.parse(readFileSync(resolve(root, '.oxlintrc.json'), 'utf8'))
for (const extended of config.extends ?? []) {
  writeFileSync(resolve(fixture, extended), readFileSync(resolve(root, extended)))
}
config.jsPlugins = config.jsPlugins.map(plugin => typeof plugin === 'string'
  ? (plugin.startsWith('.') ? resolve(root, plugin) : require.resolve(plugin))
  : {...plugin, specifier: require.resolve(plugin.specifier)})
mkdirSync(resolve(app, 'src'), {recursive: true})
writeFileSync(resolve(fixture, '.oxlintrc.json'), JSON.stringify(config))
writeFileSync(resolve(app, 'package.json'), '{"name":"paper-lint-fixture","private":true}')
symlinkSync(resolve(root, 'node_modules'), resolve(fixture, 'node_modules'), 'dir')
symlinkSync(resolve(root, 'apps/authv2/node_modules'), resolve(app, 'node_modules'), 'dir')
writeFileSync(resolve(app, 'src/styles.css'), '@import "paper-ui/theme.css";\n@tailwind utilities;\n')
const cases = [
  ['unknown utility', 'export const Example = () => <div className="flex-cols" />', 'no-unknown-classes'],
  ['unknown variant', 'export const Example = () => <div className="hovr:flex" />', 'no-unknown-classes'],
  ['raw palette', 'export const Example = () => <div className="bg-red-500" />', 'no-raw-colors'],
  ['missing color', 'export const Example = () => <div className="bg-not-a-paper-color" />', 'no-raw-colors'],
  ['control spacing', 'import {Button} from "paper-ui"; export const Example = () => <Button className="p-4">Save</Button>', 'no-restyle'],
  ['control appearance', 'import {Button} from "paper-ui"; export const Example = () => <Button className="bg-paper">Save</Button>', 'no-restyle'],
  ['zero inset', 'import {Surface} from "paper-ui"; export const Example = () => <Surface className="p-0" />', null],
  ['conditional classes', 'import {Button,cn} from "paper-ui"; export const Example = ({wide}: {wide:boolean}) => <Button className={cn("mt-4", wide && "w-full")}>Save</Button>', null],
  ['theme tokens', 'export const Example = () => <div className="p-card-pad bg-paper border-edge border-b-edge stroke-hairline outline-ring outline-offset-ring decoration-hairline hover:decoration-hover" />', null],
  ['token scales', 'export const Example = () => <div className="z-lift z-header opacity-faded opacity-0 hover:opacity-100 rotate-flip stroke-ring scale-press" />', null],
  ['paper part name', 'export const Example = () => <div className="paper-button" />', 'no-unknown-classes'],
  ['test hook', 'export const Example = () => <div className="settings-row__value" />', null],
  ['header spacing', 'import {PageHeader} from "paper-ui"; export const Example = () => <PageHeader title="T" className="p-4" />', 'no-restyle'],
  ['heading rule', 'import {SectionHeading} from "paper-ui"; export const Example = () => <SectionHeading className="border-b border-rule">T</SectionHeading>', 'no-restyle'],
  ['empty state colour', 'import {EmptyState} from "paper-ui"; export const Example = () => <EmptyState title="T" className="bg-paper" />', 'no-restyle'],
  ['pagination spacing', 'import {Pagination} from "paper-ui"; export const Example = () => <Pagination page={1} pageCount={2} className="px-4" />', 'no-restyle'],
  ['pattern placement', 'import {EmptyState,PageHeader,Pagination,SectionHeading} from "paper-ui"; export const Example = () => <><PageHeader title="T" className="mb-5 lg:col-span-2" classNames={{ text: "grid grid-cols-icon-content gap-x-4 gap-y-0.5", title: "text-section leading-section" }} /><SectionHeading className="mt-8">T</SectionHeading><EmptyState title="T" className="mx-auto max-w-article" /><Pagination page={1} pageCount={2} className="justify-self-end" /></>', null],
]
try {
  const files = cases.map(([name, source, rule], index) => {
    const rel = `src/probe-${index}.tsx`
    const abs = resolve(app, rel)
    writeFileSync(abs, source)
    return { abs, rel, name, rule }
  })
  const result = spawnSync(resolve(root, 'node_modules/.bin/tadoku-lint'), [...files.map(f => f.rel), '--format', 'json'], {cwd: app, encoding: 'utf8'})
  assert.equal(result.error, undefined)
  assert.doesNotMatch(result.stderr, /fallback|grammar bundled|could not be built|no stylesheet/i, result.stderr)
  const byFile = new Map()
  for (const diagnostic of JSON.parse(result.stdout).diagnostics) {
    const key = resolve(app, diagnostic.filename)
    const list = byFile.get(key) ?? []
    list.push(diagnostic)
    byFile.set(key, list)
  }
  for (const { abs, name, rule } of files) {
    const diagnostics = byFile.get(abs) ?? []
    if (rule) {
      assert.ok(diagnostics.some(d => d.code.includes(rule) && d.severity === 'error'), `${name}: ${JSON.stringify(diagnostics)}`)
    } else {
      assert.equal(diagnostics.length, 0, `${name}: ${JSON.stringify(diagnostics)}\n${result.stderr}`)
    }
    console.log(`PASS ${name}`)
  }
} finally {
  rmSync(fixture, {recursive: true})
}
