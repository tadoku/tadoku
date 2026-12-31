import { tadokuCases } from './lint-cases-tadoku.mjs'
import { tadokuClockCases } from './lint-cases-tadoku-clock.mjs'
import { tadokuDataCases } from './lint-cases-tadoku-data.mjs'
import { tadokuMoreCases } from './lint-cases-tadoku-more.mjs'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runLintCases } from './lint-batch-runner.mjs'
import { classCases } from './lint-cases-classes.mjs'
import { cleanupCases } from './lint-cases-cleanup.mjs'
import { moreCleanupCases } from './lint-cases-cleanup-more.mjs'
import { effectCases } from './lint-cases-effects.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const fixture = mkdtempSync(resolve(tmpdir(), 'tadoku-lint-'))
const { options, ...config } = JSON.parse(readFileSync(resolve(root, '.oxlintrc.json'), 'utf8'))
config.jsPlugins = config.jsPlugins.map(plugin => typeof plugin === 'string'
  ? (plugin.startsWith('.') ? resolve(root, plugin) : require.resolve(plugin))
  : {...plugin, specifier: require.resolve(plugin.specifier)})
// Oxlint only accepts options in the root config. Each nested workspace owns its path overrides.
writeFileSync(resolve(fixture, '.oxlintrc.json'), JSON.stringify({ options }))
function writeConfig(directory) {
  for (const extended of config.extends ?? []) {
    writeFileSync(resolve(directory, extended), readFileSync(resolve(root, extended)))
  }
  writeFileSync(resolve(directory, '.oxlintrc.json'), JSON.stringify(config))
}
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
  ['apps/webv3/src', 'numeric-widths', 'export const Example = () => <div className="border-2 outline-offset-2 opacity-2.5" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'side-width', 'export const Example = () => <div className="border-l-2" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'unknown-property', 'export const Example = () => <div className="w-(--nope)" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'unknown-var', 'export const Example = () => <div className="w-[var(--nope)]" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'arbitrary-property', 'export const Example = () => <div className="[mask:url(x)]" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'arbitrary-variant-value', 'export const Example = () => <div className="hover:text-[1.1rem]" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'arbitrary-important', 'export const Example = () => <div className="!m-[2px]" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-decoration', 'export const Example = () => <div className="decoration-2" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'numeric-underline', 'export const Example = () => <div className="underline-offset-4" />', 'paper/no-arbitrary-values'],
  ['apps/webv3/src', 'token-properties', 'export const Example = () => <div className="[background:var(--effect-table-scroll)] origin-(--transform-origin) max-lg:hidden has-[>input:focus-visible]:outline-halo data-[orientation=vertical]:grid" />', null],
  ['apps/webv3/src', 'zero-widths', 'export const Example = () => <div className="border-0 border-y-0 outline-0 outline-offset-0" />', null],
  ['apps/webv3/src', 'token-transforms', 'export const Example = () => <svg className="scale-100 rotate-0 stroke-0" />', null],
  ['apps/webv3/src', 'descendant-separators', 'export const Example = () => <div className="[&_.prose_.lead]:mt-4 [&_.prose_>_a]:underline" />', null],
  ['apps/webv3/src', 'dark-colour', 'export const Example = () => <div className="bg-paper dark:bg-rule" />', 'paper/no-dark-colours'],
  ['apps/webv3/src', 'dark-content', 'export const Example = () => <img className="block dark:hidden" alt="" />', null],
  ['apps/webv3/src', 'raw-button', 'export const Example = () => <button type="button" className="border-0 p-2">Save</button>', 'paper/button-recipe'],
  ['apps/webv3/src', 'unstyled-button', 'export const Example = () => <button type="button">Save</button>', 'paper/button-recipe'],
  ['apps/webv3/src', 'recipe-button', 'import {buttonClassName, cn} from "paper-ui"; export const Example = () => <><button type="button" className={buttonClassName({variant: "ghost"})}>Save</button><button type="button" className={cn(buttonClassName({variant: "outline"}), "w-full")}>Save</button></>', null],
  ...classCases,
  ...cleanupCases,
  ...moreCleanupCases,
  ['apps/webv3/src', 'slot-part-selector', 'import {Table} from "paper-ui"; export const Example = () => <Table tableClassName="[&_.paper-button]:hidden" rows={[]} columns={[]} />', 'paper/no-part-selectors'],
  ['apps/webv3/src', 'dark-stroke-width', 'export const Example = () => <svg className="dark:stroke-0" />', null],
  ['packages/paper-ui/src/catalog/examples', 'fixture-clock', 'export const today = () => [new Date(), Date.now(), Math.random()]', 'paper/deterministic-fixtures'],
  ['packages/paper-ui/src/catalog/examples', 'fixture-date', 'export const today = new Date("2026-05-01T00:00:00Z")', null],
  ['apps/paper-styleguide/src', 'catalogue-href', 'export const Example = () => <a href="/patterns/logging">Logging</a>', 'paper/no-catalogue-routes'],
  ['apps/paper-styleguide/src', 'catalogue-anchor-href', 'export const Example = () => <a href="/contributing#usage">Contribute</a>', 'paper/no-catalogue-routes'],
  ['packages/paper-ui/src/catalog/examples', 'fixture-window-crypto', 'export function Sample() { return <output>{window.crypto.randomUUID()}</output> }', 'paper/deterministic-fixtures'],
  ['packages/paper-ui/src/catalog/examples', 'fixture-uuid', 'export function Sample() { return <output>{crypto.randomUUID()}</output> }', 'paper/deterministic-fixtures'],
  ['apps/paper-styleguide/src', 'catalogue-governance-href', 'export const Example = () => <a href="/contributing">Contribute</a>', 'paper/no-catalogue-routes'],
  ['apps/paper-styleguide/src', 'catalog-definition', 'import type {CatalogDocument} from "paper-ui/catalog"; export const page = {} as unknown satisfies CatalogDocument', 'paper/no-catalog-definitions'],
  ['apps/paper-styleguide/src', 'catalog-typed-read', 'import type {CatalogDocument} from "paper-ui/catalog"; import {catalogRegistry} from "paper-ui/catalog"; export const first: CatalogDocument | undefined = catalogRegistry.documents[0]', null],
  ['apps/paper-styleguide/src', 'catalog-reader', 'import type {CatalogDocument} from "paper-ui/catalog"; export const title = (document: CatalogDocument) => <a href="https://paper.tadoku.app/">{document.name}</a>', null],
  ['apps/webv3/src/patterns', 'pattern-data', 'import {useQuery} from "@tanstack/react-query"; import {contestQuery} from "../lib/contest"; export const Rank = () => { useQuery(contestQuery); return null }', 'paper/pattern-imports'],
  ['apps/authv2/src/patterns', 'pattern-router', 'import {Link} from "@tanstack/react-router"; export const Back = () => <Link to="/">Back</Link>', 'paper/pattern-imports'],
  ['apps/webv3/src/patterns', 'pattern-screen', 'import {links} from "../components/router-link"; export const Back = () => <a href={links}>Back</a>', 'paper/pattern-imports'],
  ['apps/webv3/src/patterns', 'pattern-composition', 'import {Surface, cn} from "paper-ui"; import {iconClassName} from "paper-ui/icons"; import type {ReactNode} from "react"; import {Rank} from "./Rank"; export const Row = ({children, href}: {children: ReactNode, href: string}) => <Surface className={cn("grid", iconClassName("compact"))}><Rank /><a href={href}>{children}</a></Surface>', null],
  ['apps/webv3/src', 'zod-import', 'import {z} from "zod"; export const schema = z.string()', 'no-restricted-imports'],
  ['apps/webv3/src', 'zod-adapter', 'import {z} from "./lib/zod"; export const schema = z.string()', null],
  ['apps/webv3/src', 'admin-lib-in-member', 'import {usersQuery} from "./lib/admin-users"; export const query = usersQuery', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-component-in-member', 'import {AdminShell} from "./AdminShell"; export const Shell = AdminShell', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'announcement-editor-extension-in-member', 'import {AnnouncementEditor} from "./AnnouncementEditor.jsx"; export const Editor = AnnouncementEditor', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'announcement-editor-in-member', 'import {AnnouncementEditor} from "./AnnouncementEditor"; export const Editor = AnnouncementEditor', 'tadoku/admin-imports'],
  ['apps/webv3/src', 'admin-lib-loaded-in-member', 'export const load = () => import("./lib/admin-users")', 'tadoku/admin-imports'],
  ['apps/webv3/src/routes', 'admin-index-in-member', 'import {Route} from "./admin/index"; export const route = Route', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-index-extension-in-member', 'import {Route} from "../routes/admin/index.tsx"; export const route = Route', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-directory-in-member', 'import {Route} from "../routes/admin"; export const route = Route', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-template-prefix-loaded-in-member', 'export const load = page => import(`./admin/${page}`)', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-template-loaded-in-member', 'export const load = () => import(`./AdminShell`)', 'tadoku/admin-imports'],
  ['apps/webv3/src/components', 'admin-index-loaded-in-member', 'export const load = () => import("../routes/admin/index")', 'tadoku/admin-imports'],
  ['apps/webv3/src/routes', 'admin-route-in-member', 'import {Route} from "./admin/users"; export const route = Route', 'tadoku/admin-imports'],
  ['apps/webv3/src/lib', 'prettier-template-loaded-at-startup', 'export const loading = import(`prettier/standalone`)', 'tadoku/lazy-imports', 'admin-example.ts'],
  ['apps/webv3/src/lib', 'prettier-loaded-at-startup', 'export const loading = import("prettier/standalone")', 'tadoku/lazy-imports', 'admin-example.ts'],
  ['apps/webv3/src/routes/admin', 'admin-lib-in-admin-route', 'import {usersQuery} from "../../lib/admin-users"; export const query = usersQuery', null],
  ['apps/webv3/src/components', 'admin-lib-in-admin-component', 'import {usersQuery} from "../lib/admin-users"; export const query = usersQuery', null, 'AdminExample.tsx'],
  ['apps/webv3/src/components', 'zod-in-admin-component', 'import {z} from "zod"; export const schema = z.string()', 'no-restricted-imports', 'AdminExample.tsx'],
  ['apps/webv3/src/components', 'codemirror-in-admin-component', 'import {EditorView} from "@codemirror/view"; export const View = EditorView', 'tadoku/lazy-imports', 'AdminExample.tsx'],
  ['apps/webv3/src/lib', 'prettier-static', 'import {format} from "prettier/standalone"; export const print = format', 'tadoku/lazy-imports', 'admin-example.ts'],
  ['apps/webv3/src/lib', 'prettier-dynamic', 'export const load = () => import("prettier/standalone")', null, 'admin-example.ts'],
  ['apps/webv3/src/components', 'code-editor-static', 'import CodeEditor from "./CodeEditor"; export const Editor = CodeEditor', 'tadoku/lazy-imports', 'AdminExample.tsx'],
  ['apps/webv3/src/components', 'code-editor-static-extension', 'import CodeEditor from "./CodeEditor.jsx"; export const Editor = CodeEditor', 'tadoku/lazy-imports', 'AdminExample.tsx'],
  ['apps/webv3/src/components', 'code-editor-static-index', 'import CodeEditor from "./CodeEditor/index.tsx"; export const Editor = CodeEditor', 'tadoku/lazy-imports', 'AdminExample.tsx'],
  ['apps/webv3/src/components', 'code-editor-dynamic', 'export const load = () => import("./CodeEditor")', null, 'code-editor.ts'],
  ['apps/webv3/src/components', 'codemirror-in-code-editor', 'import {EditorView, basicSetup} from "codemirror"; export const setup = [EditorView, basicSetup]', null, 'CodeEditor.tsx'],
]

if (!process.argv.includes('--effects')) cases.push(
  ['apps/authv2/src', 'directive-string', 'export const text = "/* oxlint-disable */"', null],
  ['packages/paper-ui', 'octal', 'module.exports = 0755', 'legacy-syntax/no-octal', 'lint-acceptance.cjs'],
  ['packages/paper-ui', 'duplicate-args', 'module.exports = function(a,a) { return a }', 'legacy-syntax/no-dupe-args', 'lint-acceptance.cjs'],
  ['packages/api-client/test', 'focused-test', 'import {test} from "vitest"; test.only("focus", () => {})', 'no-focused-tests', 'lint-acceptance.test.ts'],
  ['packages/paper-ui/tests', 'vi-mock', 'import {vi} from "vitest"; vi.mock("../src/theme")', 'no-restricted-properties', 'lint-acceptance.test.ts'],
  ['apps/webv3/src/lib', 'vi-do-mock', 'import {vi} from "vitest"; vi.doMock("./urls")', 'no-restricted-properties', 'lint-acceptance.test.ts'],
  ['packages/api-client/test', 'vi-mock-destructured', 'import {vi} from "vitest"; const {mock} = vi; mock("../src/client")', 'no-restricted-properties', 'lint-acceptance.test.ts'],
  ['packages/api-client/test', 'vitest-mock', 'import {vitest} from "vitest"; vitest.mock("../src/client")', 'no-restricted-properties', 'lint-acceptance.test.ts'],
  ['packages/api-client/test', 'vi-stub-global', 'import {vi} from "vitest"; vi.stubGlobal("fetch", vi.fn())', null, 'lint-acceptance.test.ts'],
  ['packages/api-client/src/generated', 'generated', 'export const broken: any = missing()', null],
  ['packages/api-client/src', 'handwritten', 'export const broken: any = 1', 'no-explicit-any'],
  ['apps/authv2/src/nested', 'routeTree.gen', 'export const broken: any = missing()', null, 'routeTree.gen.ts'],
  ['apps/webv3/src', 'catch-nothing', 'export const run = (p: Promise<void>) => p.catch(() => {})', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-undefined', 'export const run = (p: Promise<number>) => p.catch(() => undefined)', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-null', 'export const run = (p: Promise<number>) => p.catch(function () { return null })', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-object', 'export const run = (p: Promise<object>) => p.catch(async error => ({}))', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-return', 'export const run = (p: Promise<void>) => p.catch(() => { return })', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'catch-handled', 'export const run = (p: Promise<number>, report: (error: unknown) => void) => p.catch(error => report(error))', null],
  ['apps/webv3/src', 'catch-explained', 'export const run = (p: Promise<number>) =>\n// oxlint-disable-next-line tadoku/no-swallowed-errors -- The caller renders an unavailable state for undefined.\n  p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-disabled-file', '/* oxlint-disable tadoku/no-swallowed-errors -- Nothing here matters enough to report. */\nexport const run = (p: Promise<number>) => p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-unexplained', 'export const run = (p: Promise<number>) =>\n// oxlint-disable-next-line tadoku/no-swallowed-errors\n  p.catch(() => undefined)', 'lint-directives'],
  ['apps/webv3/src', 'catch-test', 'export const run = (p: Promise<void>) => p.catch(() => {})', null, 'lint-acceptance.test.ts'],
  ['apps/webv3/src', 'empty-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch {} }', 'tadoku/no-swallowed-errors'],
  ['apps/authv2/src', 'empty-catch-binding', 'export const read = () => { try { return localStorage.getItem("x") } catch (error) {} }', 'tadoku/no-swallowed-errors'],
  ['apps/authv2/src', 'commented-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch { /* storage may be blocked */ } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'logged-catch', 'export const read = () => { try { return localStorage.getItem("x") } catch (error) { console.warn(error) } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'logged-promise', 'export const run = (p: Promise<void>) => p.catch(error => console.error(error))', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'then-rejected', 'export const run = (p: Promise<number>) => p.then(value => value, () => undefined)', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'then-handled', 'export const run = (p: Promise<number>) => p.then(value => ({ok: true, value}), (failure: unknown) => ({ok: false, failure}))', null],
  ['apps/webv3/src', 'bare-return-catch', 'export const run = (save: () => void) => { try { save() } catch { return } }', 'tadoku/no-swallowed-errors'],
  ['apps/webv3/src', 'handled-catch', 'export const read = (tell: (message: string) => void) => { try { return localStorage.getItem("x") } catch { tell("We could not read that."); return null } }', null],
  ['apps/webv3/src/lib', 'env-outside-reader', 'export const api = process.env.TADOKU_API_URL', 'no-process-env'],
  ['apps/webv3/src/lib', 'env-in-reader', 'export const api = process.env.TADOKU_API_URL', null, 'urls.server.ts'],
  ['apps/webv3/e2e', 'e2e-env-outside-reader', 'export const base = process.env.WEBV3_BASE_URL', 'no-process-env', 'spec-helper.ts'],
  ['apps/webv3/e2e', 'e2e-env-in-reader', 'export const base = process.env.WEBV3_BASE_URL', null, 'env.ts'],
  ['apps/webv3/src', 'empty-block', 'export const run = (ready: boolean) => { if (ready) {} }', 'no-empty'],
  ...tadokuCases,
  ...tadokuClockCases,
  ...tadokuDataCases,
  ...tadokuMoreCases,
)
try {
  runLintCases({ cases, fixture, root, writeConfig })
} finally {
  rmSync(fixture, {recursive: true})
}
