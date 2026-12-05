import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const fixture = mkdtempSync(resolve(tmpdir(), 'tadoku-lint-'))
const config = JSON.parse(readFileSync(resolve(root, '.oxlintrc.json'), 'utf8'))
for (const extended of config.extends ?? []) {
  writeFileSync(resolve(fixture, extended), readFileSync(resolve(root, extended)))
}
config.jsPlugins = config.jsPlugins.map(plugin => typeof plugin === 'string'
  ? (plugin.startsWith('.') ? resolve(root, plugin) : require.resolve(plugin))
  : {...plugin, specifier: require.resolve(plugin.specifier)})
writeFileSync(resolve(fixture, '.oxlintrc.json'), JSON.stringify(config))
const effectCases = [
  ['named-effect', 'import {useEffect} from "react"; export function Example() { useEffect(() => {}, []); return null }'],
  ['aliased-effect', 'import {useEffect as sync} from "react"; export const Example = () => { sync(() => {}, []); return null }'],
  ['member-effect', 'import * as React from "react"; export function Example() { React.useEffect(() => {}, []); return null }'],
  ['computed-effect', 'import React from "react"; export function Example() { React["useEffect"](() => {}, []); return null }'],
  ['escaped-effect', 'import {useEffect} from "react"; export const sync = useEffect'],
  ['namespace-escape', 'import * as React from "react"; export const hooks = React'],
  ['reexport-effect', 'export {useEffect as sync} from "react"'],
  ['star-reexport', 'export * from "react"'],
  ['layout-effect', 'import {useLayoutEffect} from "react"; export function Example() { useLayoutEffect(() => {}, []); return null }'],
  ['timer', 'export const later = () => setTimeout(() => {}, 10)'],
  ['aliased-timer', 'const later = setTimeout; export const run = () => later(() => {}, 10)'],
  ['member-timer', 'export const later = () => window.setTimeout(() => {}, 10)'],
  ['destructured-timer', 'const {setTimeout: later} = window; export const run = () => later(() => {}, 10)'],
  ['frame', 'export const later = () => requestAnimationFrame(() => {})'],
  ['browser-alias', 'const browser = window; export const later = () => browser.setTimeout(() => {}, 10)'],
  ['global-alias', 'const browser = globalThis; export const later = () => browser.requestAnimationFrame(() => {})'],
  ['self-alias', 'const browser = self; export const later = () => browser.setInterval(() => {}, 10)'],
]
effectCases.push(
  ['sanctioned-effect', 'import {useEffect} from "react"; export function Example() {\n// oxlint-disable-next-line paper/no-effect -- Synchronize the committed page title with the browser DOM.\nuseEffect(() => {document.title = "Example"}, []); return null }', null],
  ['shadowed-timer', 'export function later(setTimeout: () => number) { return setTimeout() }', null],
  ['destructured-scheduler', 'const {customScheduler} = window; export const later = () => customScheduler.setTimeout()', null],
  ['shadowed-window', 'export function later(window: {setTimeout: () => number}) { const browser = window; return browser.setTimeout() }', null],
  ['blanket-disable', '/* oxlint-disable -- This cannot exempt the whole file from policy. */\nimport {useEffect} from "react"; export function Example() { useEffect(() => {}, []); return null }', 'lint-directives'],
  ['self-disable', '/* oxlint-disable paper/no-effect, paper/explained-disables -- This cannot disable its own validation. */\nimport {useEffect} from "react"; export function Example() { useEffect(() => {}, []); return null }', 'lint-directives'],
  ['type-only-timer', 'export type Timer = ReturnType<typeof setTimeout>', null],
  ['unexplained-disable', 'import {useEffect} from "react"; export function Example() {\n// oxlint-disable-next-line paper/no-effect\nuseEffect(() => {}, []); return null }', 'lint-directives'],
  ['file-effect-disable', '/* oxlint-disable paper/no-effect -- A whole file is too broad an exception. */\nimport {useEffect} from "react"; export function Example() { useEffect(() => {}, []); return null }', 'lint-directives'],
  ['additional-effect', 'import {useEffect} from "react"; export function Example() {\n// oxlint-disable-next-line paper/no-effect -- Synchronize the committed page title with the browser DOM.\nuseEffect(() => {document.title = "Example"}, []);\nuseEffect(() => {}, []); return null }'],
)
const cases = process.argv.includes('--effects')
  ? effectCases.map(([name, source, rule = 'paper/no-effect']) => ['apps/authv2/src', name, source, rule])
  : [
  ['apps/authv2/src', 'arbitrary-value', 'export const Example = () => <div className="p-[13px]" />', 'paper/no-arbitrary-values'],
  ['apps/authv2/src', 'literal-style', 'export const Example = () => <div style={{ width: 13 }} />', 'paper/no-literal-styles'],
  ['apps/authv2/src', 'motion', 'export const Example = () => <div className="duration-150" />', 'paper/motion-tokens'],
  ['apps/authv2/src', 'tokens', 'export const Example = ({width}: {width: number}) => <div className="p-2 w-(--anchor-width) bg-(--color-background)" style={{width}} />', null],
  ['apps/authv2/src', 'hooks', 'import {useState} from "react"; export function Example({active}: {active: boolean}) { if (active) useState(0); return null }', 'rules-of-hooks'],
  ['apps/authv2/src', 'dependencies', 'import {useMemo} from "react"; export function Example({value}: {value: number}) { return useMemo(() => value, []) }', 'exhaustive-deps'],
  ['apps/authv2/src', 'refresh', 'export const loader = () => 1; export const Example = () => <div />', 'only-export-components'],
  ['apps/authv2/src/routes', 'route-export', 'export const loader = () => 1; export const Example = () => <div />', null],
  ['apps/webv3/src', 'part-selector', 'export const Example = () => <div className="[&>.paper-flash]:mt-4" />', 'paper/no-part-selectors'],
  ['apps/webv3/src', 'owned-selectors', 'export const Example = () => <div className="[&_a]:underline [&>[role=alert]]:mt-4 [&_.token.comment]:text-muted [&_.prose_a]:underline" />', null],
  ['packages/paper-ui/src', 'own-part-selector', 'export const Example = () => <div className="[&>.paper-flash]:mt-4" />', null],
  ['apps/webv3/src', 'underscore-class', 'export const Example = () => <div className="[&_.contest-row__title]:mt-4" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-z', 'export const Example = () => <div className="-z-1" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-opacity', 'export const Example = () => <div className="opacity-35" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-rotate', 'export const Example = () => <svg className="rotate-180" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-stroke', 'export const Example = () => <svg className="stroke-2 scale-95" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'token-transforms', 'export const Example = () => <svg className="scale-100 rotate-0 stroke-0" />', null],
  ['apps/webv3/src', 'descendant-separators', 'export const Example = () => <div className="[&_.prose_.lead]:mt-4 [&_.prose_>_a]:underline" />', null],
  ['apps/webv3/src', 'dark-colour', 'export const Example = () => <div className="bg-paper dark:bg-rule" />', 'paper/no-dark-colours'],
  ['apps/webv3/src', 'dark-content', 'export const Example = () => <img className="block dark:hidden" alt="" />', null],
  ['apps/webv3/src', 'class-constant', 'const cardClassName = "p-4"; export const Example = () => <div className={cardClassName} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'upper-class-constant', 'const LINK_CLASS = `text-link`; export const Example = () => <a className={LINK_CLASS} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'class-fragment', 'export const Example = ({size}: {size: string}) => <div className={`p-${size}`} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'complete-classes', 'import {cn} from "paper-ui"; export const Example = ({wide, extra}: {wide: boolean, extra: string}) => <div className={cn("p-4", wide && "w-full", `${extra} mt-4`)} />', null],
  ['apps/webv3/src', 'raw-button', 'export const Example = () => <button type="button" className="border-0 p-2">Save</button>', 'paper/button-recipe'],
  ['apps/webv3/src', 'unstyled-button', 'export const Example = () => <button type="button">Save</button>', 'paper/button-recipe'],
  ['apps/webv3/src', 'recipe-button', 'import {buttonClassName, cn} from "paper-ui"; export const Example = () => <><button type="button" className={buttonClassName({variant: "ghost"})}>Save</button><button type="button" className={cn(buttonClassName({variant: "outline"}), "w-full")}>Save</button></>', null],
  ['apps/webv3/src', 'effect-no-cleanup', 'import {useEffect} from "react"; export function Example({on}: {on: () => void}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the browser window size for the chart.\nuseEffect(() => { window.addEventListener("resize", on) }, [on]); return null }', 'paper/effect-cleanup'],
  ['apps/webv3/src', 'effect-cleanup', 'import {useEffect} from "react"; export function Example({on}: {on: () => void}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the browser window size for the chart.\nuseEffect(() => { window.addEventListener("resize", on); return () => window.removeEventListener("resize", on) }, [on]); return null }', null],
  ['apps/webv3/src', 'effect-expression-listener', 'import {useEffect} from "react"; export function Example({on}: {on: () => void}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the browser window size for the chart.\nuseEffect(() => window.addEventListener("resize", on), [on]); return null }', 'paper/effect-cleanup'],
  ['apps/webv3/src', 'effect-branch-cleanup', 'import {useEffect} from "react"; export function Example({on, ready}: {on: () => void, ready: boolean}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the browser window size for the chart.\nuseEffect(() => { if (ready) { window.addEventListener("resize", on); return () => window.removeEventListener("resize", on) } }, [on, ready]); return null }', null],
  ['apps/webv3/src', 'effect-returned-unsubscribe', 'import {useEffect} from "react"; export function Example({store, on}: {store: {subscribe: (f: () => void) => () => void}, on: () => void}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the store for the chart.\nuseEffect(() => store.subscribe(on), [store, on]); return null }', null],
  ['apps/webv3/src', 'slot-part-selector', 'import {Table} from "paper-ui"; export const Example = () => <Table tableClassName="[&_.paper-button]:hidden" rows={[]} columns={[]} />', 'paper/no-part-selectors'],
  ['apps/webv3/src', 'used-string-constant', 'const styles = "p-4"; export const Example = () => <div className={styles} />', 'paper/no-class-fragments'],
  ['apps/webv3/src', 'unrelated-string-constant', 'const label = "Save"; export const Example = () => <a href="/save" aria-label={label} />', null],
  ['apps/webv3/src', 'dark-stroke-width', 'export const Example = () => <svg className="dark:stroke-0" />', null],
  ['packages/paper-ui/src/catalog/examples', 'fixture-clock', 'export const today = () => [new Date(), Date.now(), Math.random()]', 'paper/deterministic-fixtures'],
  ['packages/paper-ui/src/catalog/examples', 'fixture-date', 'export const today = new Date("2026-05-01T00:00:00Z")', null],
  ['apps/paper-styleguide/src', 'catalogue-href', 'export const Example = () => <a href="/patterns/logging">Logging</a>', 'paper/no-catalogue-routes'],
  ['apps/paper-styleguide/src', 'catalog-definition', 'import type {CatalogDocument} from "paper-ui/catalog"; export const page = {} as unknown satisfies CatalogDocument', 'paper/no-catalog-definitions'],
  ['apps/paper-styleguide/src', 'catalog-typed-read', 'import type {CatalogDocument} from "paper-ui/catalog"; import {catalogRegistry} from "paper-ui/catalog"; export const first: CatalogDocument | undefined = catalogRegistry.documents[0]', null],
  ['apps/paper-styleguide/src', 'catalog-reader', 'import type {CatalogDocument} from "paper-ui/catalog"; export const title = (document: CatalogDocument) => <a href="https://paper.tadoku.app/">{document.name}</a>', null],
  ['apps/webv3/src/patterns', 'pattern-data', 'import {useQuery} from "@tanstack/react-query"; import {contestQuery} from "../lib/contest"; export const Rank = () => { useQuery(contestQuery); return null }', 'paper/pattern-imports'],
  ['apps/authv2/src/patterns', 'pattern-router', 'import {Link} from "@tanstack/react-router"; export const Back = () => <Link to="/">Back</Link>', 'paper/pattern-imports'],
  ['apps/webv3/src/patterns', 'pattern-screen', 'import {links} from "../components/router-link"; export const Back = () => <a href={links}>Back</a>', 'paper/pattern-imports'],
  ['apps/webv3/src/patterns', 'pattern-composition', 'import {Surface, cn} from "paper-ui"; import {iconClassName} from "paper-ui/icons"; import type {ReactNode} from "react"; import {Rank} from "./Rank"; export const Row = ({children, href}: {children: ReactNode, href: string}) => <Surface className={cn("grid", iconClassName("compact"))}><Rank /><a href={href}>{children}</a></Surface>', null],
  ['apps/webv3/src', 'zod-import', 'import {z} from "zod"; export const schema = z.string()', 'no-restricted-imports'],
  ['apps/webv3/src', 'zod-adapter', 'import {z} from "./lib/zod"; export const schema = z.string()', null],
]

if (!process.argv.includes('--effects')) cases.push(
  ['apps/authv2/src', 'directive-string', 'export const text = "/* oxlint-disable */"', null],
  ['packages/paper-ui', 'octal', 'module.exports = 0755', 'legacy-syntax/no-octal', 'lint-acceptance.cjs'],
  ['packages/paper-ui', 'duplicate-args', 'module.exports = function(a,a) { return a }', 'legacy-syntax/no-dupe-args', 'lint-acceptance.cjs'],
  ['packages/api-client/test', 'focused-test', 'import {test} from "vitest"; test.only("focus", () => {})', 'no-focused-tests', 'lint-acceptance.test.ts'],
  ['packages/api-client/src/generated', 'generated', 'export const broken: any = missing()', null],
  ['packages/api-client/src', 'handwritten', 'export const broken: any = 1', 'no-explicit-any'],
  ['apps/authv2/src/nested', 'routeTree.gen', 'export const broken: any = missing()', null, 'routeTree.gen.ts'],
  ['apps/webv2/pages', 'next-document', 'import {Html, Head} from "next/document"; export default function Document() { return <Html><Head/><Head/></Html> }', 'no-duplicate-head', '_document.tsx'],
  ['apps/webv3/src', 'catch-nothing', 'export const run = (p: Promise<void>) => p.catch(() => {})', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-undefined', 'export const run = (p: Promise<number>) => p.catch(() => undefined)', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-null', 'export const run = (p: Promise<number>) => p.catch(function () { return null })', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-object', 'export const run = (p: Promise<object>) => p.catch(async error => ({}))', 'tadoku/no-swallowed-errors'],
  ['apps/webv2/app', 'catch-return', 'export const run = (p: Promise<void>) => p.catch(() => { return })', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-handled', 'export const run = (p: Promise<number>, report: (error: unknown) => void) => p.catch(error => report(error))', null],
  ['apps/webv3/src', 'catch-explained', 'export const run = (p: Promise<number>) =>\n// oxlint-disable-next-line tadoku/no-swallowed-errors -- The caller renders an unavailable state for undefined.\n  p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-disabled-file', '/* oxlint-disable tadoku/no-swallowed-errors -- Nothing here matters enough to report. */\nexport const run = (p: Promise<number>) => p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-unexplained', 'export const run = (p: Promise<number>) =>\n// oxlint-disable-next-line tadoku/no-swallowed-errors\n  p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-test', 'export const run = (p: Promise<void>) => p.catch(() => {})', null, 'lint-acceptance.test.ts'],
  ['apps/webv2/app', 'empty-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch {} }', 'tadoku/no-swallowed-errors'],
  ['packages/ui', 'empty-catch-ui', 'export const read = () => { try { return localStorage.getItem("x") } catch (error) {} }', 'tadoku/no-swallowed-errors'],
  ['apps/authv2/src', 'commented-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch { /* storage may be blocked */ } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv2/app', 'logged-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch (error) { console.warn(error) } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'logged-promise', 'export const run = (p: Promise<void>) => p.catch(error => console.error(error))', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'then-rejected', 'export const run = (p: Promise<number>) => p.then(value => value, () => undefined)', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'then-handled', 'export const run = (p: Promise<number>) => p.then(value => ({ok: true, value}), (failure: unknown) => ({ok: false, failure}))', null],
  ['apps/webv2/app', 'bare-return-catch', 'export const run = (save: () => void) => { try { save() } catch { return } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv2/app', 'handled-catch', 'export const read = (tell: (message: string) => void) => { try { return localStorage.getItem("x") } catch { tell("We could not read that."); return null } }', null],
  ['apps/webv3/src/lib', 'env-outside-reader', 'export const api = process.env.TADOKU_API_URL', 'no-process-env'],
  ['apps/webv3/src/lib', 'env-in-reader', 'export const api = process.env.TADOKU_API_URL', null, 'urls.server.ts'],
  ['apps/webv2/app', 'webv2-env-outside-reader', 'export const home = process.env.NEXT_PUBLIC_HOME_URL', 'no-process-env'],
  ['packages/ui/components', 'ui-env-outside-reader', 'export const webv3 = process.env.WEBV3_URL', 'no-process-env'],
  ['packages/ui', 'ui-env-in-reader', 'export const webv3 = process.env.WEBV3_URL', null, 'app-urls.tsx'],
  ['apps/webv3/e2e', 'e2e-env-outside-reader', 'export const base = process.env.WEBV3_BASE_URL', 'no-process-env', 'spec-helper.ts'],
  ['apps/webv3/e2e', 'e2e-env-in-reader', 'export const base = process.env.WEBV3_BASE_URL', null, 'env.ts'],
  ['apps/webv2/app', 'empty-block', 'export const run = (ready: boolean) => { if (ready) {} }', 'no-empty'],
  ['apps/webv2/pages', 'next-branches', 'import Head from "next/head"; export default function Page({missing}: {missing:boolean}) { if(missing) return <Head><title>Missing</title></Head>; return <Head><title>Found</title></Head> }', null, 'index.tsx'],
  ['apps/webv2/app', 'legacy-custom-button', 'export const Menu = () => <button type="button" className="p-2 text-slate-600 hover:text-slate-900">Menu</button>', 'legacy/btn-classes'],
  ['apps/styleguide/pages', 'legacy-unstyled-button', 'export const Menu = () => <button type="button">Menu</button>', 'legacy/btn-classes'],
  ['apps/webv2/app', 'legacy-custom-submit', 'export const Save = () => <input type="submit" className="btn bg-red-500" />', 'legacy/btn-classes'],
  ['apps/webv2/app', 'legacy-custom-field', 'export const Name = () => <input className="input border-2 px-3" />', 'legacy/btn-classes'],
  ['apps/webv2/app', 'legacy-btn-classes', 'export const Save = ({danger}: {danger: boolean}) => <><button type="button" className="btn primary w-full">Save</button><button type="button" className={`btn ${danger ? "danger" : "ghost"}`}>Undo</button><input type="submit" className="btn" /><input className="input" /><input type="hidden" className="hidden" /></>', null],
  ['packages/ui/components', 'ui-owns-buttons', 'export const Close = () => <button type="button" className="p-2 text-slate-600">Close</button>', null],
  ['apps/styleguide/pages', 'legacy-bare-table', 'export const Colors = () => <table className="w-full"><tbody /></table>', 'legacy/table-container'],
  ['apps/webv2/app', 'legacy-opaque-row', 'export const Rows = () => <div className="table-container"><table className="default"><tbody><tr className="bg-white" /></tbody></table></div>', 'legacy/table-container'],
  ['apps/webv2/app', 'legacy-contained-table', 'export const Rows = () => <div className="table-container shadow-transparent" role="region" tabIndex={0} aria-label="Rows"><table className="default"><tbody><tr className="bg-secondary/10 hover:bg-secondary/20" /></tbody></table></div>', null],
  ['packages/ui/components', 'ui-bare-table', 'export const Rows = () => <table className="bg-white"><tbody /></table>', 'legacy/table-container'],
  ['apps/webv2/pages', 'legacy-guard-elsewhere', 'import {useSessionOrRedirect} from "@app/common/session"; function Unused() { useSessionOrRedirect(); return null } export default function Page() { return <h1>Mine</h1> }', 'legacy/session-or-redirect', 'mine.tsx'],
  ['apps/webv2/pages', 'legacy-guarded-const-page', 'import {useSessionOrRedirect} from "@app/common/session"; const Page = () => { useSessionOrRedirect(); return <h1>Mine</h1> }; export default Page', null, 'mine.tsx'],
  ['apps/webv2/app', 'legacy-important-fill', 'export const Rows = () => <div className="table-container"><table className="default"><tbody><tr className="!bg-white"><td className="bg-slate-100" /></tr></tbody></table></div>', 'legacy/table-container'],
  ['apps/webv2/app', 'legacy-important-button', 'export const Save = () => <button type="button" className="btn !p-4">Save</button>', 'legacy/btn-classes'],
  ['apps/webv2/app', 'legacy-raw-submit', 'import {useForm} from "react-hook-form"; export function Form({save}: {save: () => void}) { const methods = useForm(); return <form onSubmit={save} /> }', 'legacy/handle-submit'],
  ['apps/webv2/app', 'legacy-handle-submit', 'import {useForm} from "react-hook-form"; export function Form({save}: {save: () => void}) { const methods = useForm(); return <form onSubmit={methods.handleSubmit(save)} /> }', null],
  ['apps/webv2/pages', 'legacy-unguarded-page', 'export default function Page() { return <h1>Mine</h1> }', 'legacy/session-or-redirect', 'mine.tsx'],
  ['apps/webv2/pages', 'legacy-guarded-page', 'import {useSessionOrRedirect} from "@app/common/session"; export default function Page() { useSessionOrRedirect(); return <h1>Mine</h1> }', null, 'mine.tsx'],
  ['apps/webv2/pages', 'legacy-public-page', 'export default function Page() { return <h1>Manual</h1> }', null, 'pages/manual.tsx'],
)
try {
  for (const [directory, name, source, rule, filename] of cases) {
    const file = resolve(fixture, directory, filename ?? `lint-acceptance-${name}.tsx`)
    mkdirSync(dirname(file), {recursive: true})
    writeFileSync(file, source)
    const cwd = resolve(fixture, directory.split('/').slice(0, 2).join('/'))
    const run = spawnSync(resolve(root, 'node_modules/.bin/tadoku-lint'), [ '--format', 'json', '--no-error-on-unmatched-pattern', file], {cwd, encoding: 'utf8'})
    const output = run.stdout + run.stderr
    assert.equal(run.error, undefined)
    const diagnostics = rule === 'lint-directives' ? [] : JSON.parse(run.stdout).diagnostics
    if (rule) {
      assert.match(output, new RegExp(rule.replace('/', '[/(]')), `${name}: expected ${rule}\n${output}`)
      if (!['exhaustive-deps', 'only-export-components'].includes(rule)) assert.notEqual(run.status, 0, output)
    } else {
      assert.equal(run.status, 0, `${name}: ${output}`)
      assert.equal(diagnostics.length, 0, `${name}: ${output}`)
    }
    console.log(`PASS ${name}`)
    rmSync(file)
  }
} finally {
  rmSync(fixture, {recursive: true})
}
