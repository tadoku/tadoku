// check-lint.mjs acceptance cases for the tadoku/* rules in packages/lint: [directory, name, source, rule, filename].
const component = body => `export function Example() { ${body} }`

export const tadokuCases = [
  // tadoku/no-clock-in-render
  ['apps/webv3/src/components', 'clock-render', component('return <p>{new Date().getUTCFullYear()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-memo', 'import {useMemo} from "react"; ' + component('const today = useMemo(() => new Date().toISOString(), []); return <p>{today}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/routes', 'clock-helper', 'const yearOf = (segment: string) => Number(segment) || new Date().getUTCFullYear(); export const head = (year: string) => yearOf(year)', 'tadoku/no-clock-in-render'],
  ['apps/authv2/src/components', 'clock-now', component('return <p>{Date.now()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-today-helper', 'import {utcToday} from "../lib/format"; ' + component('return <p>{utcToday()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-state', 'import {useState} from "react"; ' + component('const [at] = useState(() => Date.now()); return <p>{at}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/routes', 'clock-loader', 'declare const route: (options: object) => object; export const Route = route({ loader: () => ({ year: new Date().getUTCFullYear() }), beforeLoad: () => Date.now() })', null],
  ['apps/webv3/src/lib', 'clock-server-fn', 'declare const fn: {handler: (f: () => number) => number}; export const now = fn.handler(() => Date.now())', null],
  ['apps/webv3/src/components', 'clock-handler', 'import {useState} from "react"; ' + component('const [at, setAt] = useState(0); const onReset = () => setAt(Date.now()); return <button type="button" onClick={() => setAt(Date.now())} onBlur={onReset}>{at}</button>'), null],
  ['apps/webv3/src/components', 'clock-async', 'export const save = async (send: (at: number) => Promise<void>) => { await send(Date.now()) }', null],
  ['apps/webv3/src/components', 'clock-argument', component('return <p>{new Date("2026-01-01T00:00:00Z").getUTCFullYear()}</p>'), null],
  ['apps/webv3/src/lib', 'clock-definition', 'export const utcToday = () => new Date().toISOString().slice(0, 10)', null, 'format.ts'],
  ['apps/webv3/src/lib', 'clock-server-module', component('return Date.now()'), null, 'home.server.ts'],
  ['apps/webv3/src/components', 'clock-handler-name-in-render', 'const handleTimestamp = () => Date.now(); ' + component('return <p>{handleTimestamp()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-helper-as-handler', 'const timestamp = () => Date.now(); ' + component('return <button type="button" onClick={timestamp}>x</button>'), null],

  // tadoku/import-owners
  ['apps/webv3/src/components', 'client-in-component', 'import {immersionLogGet} from "api-client"; export const read = immersionLogGet', 'tadoku/import-owners'],
  ['apps/webv3/src/lib', 'client-in-read-module', 'import {immersionLogGet, type ImmersionLog} from "api-client"; export const read: (log: ImmersionLog) => unknown = immersionLogGet', 'tadoku/import-owners', 'logs.ts'],
  ['apps/webv3/src/lib', 'client-reexport', 'export {immersionLogGet} from "api-client"', 'tadoku/import-owners', 'logs.ts'],
  ['apps/authv2/src/components', 'client-in-authv2', 'import * as api from "api-client"; export const client = api', 'tadoku/import-owners'],
  ['apps/webv3/src/lib', 'client-dynamic', 'export const load = () => import("api-client")', 'tadoku/import-owners', 'logs.ts'],
  ['apps/webv3/src/components', 'client-types', 'import type {ImmersionLog} from "api-client"; import {type ImmersionContest} from "api-client"; export type Read = [ImmersionLog, ImmersionContest]', null],
  ['apps/webv3/src/lib', 'client-adapter', 'import {immersionLogGet} from "api-client"; export const read = immersionLogGet', null, 'logs.server.ts'],
  ['apps/authv2/src/lib', 'client-identity-adapter', 'import {identitySessionGet} from "api-client"; export const read = identitySessionGet', null, 'identity.ts'],
  ['apps/webv3/src/routes', 'server-fn-in-route', 'import {createServerFn} from "@tanstack/react-start"; export const read = createServerFn({method: "GET"})', 'tadoku/import-owners'],
  ['apps/webv3/src/routes', 'start-in-route', 'import {useServerFn} from "@tanstack/react-start"; export const use = useServerFn', null],
  ['apps/webv3/src/components', 'cache-in-screen', 'import {useQueryClient} from "@tanstack/react-query"; export const useReset = () => useQueryClient()', 'tadoku/import-owners'],
  ['apps/authv2/src/routes', 'query-in-route', 'import {useQuery, type QueryClient} from "@tanstack/react-query"; export type Context = {queryClient: QueryClient}; export const use = useQuery', null],
  ['apps/webv3/src/components', 'raw-markdown', 'import rehypeRaw from "rehype-raw"; export const plugins = [rehypeRaw]', 'tadoku/import-owners'],
  ['apps/webv3/src/components', 'markdown-elsewhere', 'import ReactMarkdown from "react-markdown"; export const Example = () => <ReactMarkdown>x</ReactMarkdown>', 'tadoku/import-owners'],
  ['apps/webv3/src/components', 'markdown-owner', 'import ReactMarkdown from "react-markdown"; import rehypeSanitize from "rehype-sanitize"; import remarkGfm from "remark-gfm"; export default function Markdown() { return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>x</ReactMarkdown> }', null, 'Markdown.tsx'],
  ['apps/webv3/src/lib', 'log-recorder', 'import {recordSsrError} from "./log.server"; export const record = recordSsrError', 'tadoku/import-owners', 'contests.server.ts'],
  ['apps/webv3/src/lib', 'log-session-adapter', 'import {upstreamCall} from "./log.server"; export const call = upstreamCall', null, 'session.server.ts'],
  ['apps/webv3/src/components', 'hash-avatar', 'import md5 from "md5"; export const hash = md5', 'tadoku/import-owners'],
  ['apps/webv3/src/components', 'cache-namespace', 'import * as Query from "@tanstack/react-query"; export const useReset = () => Query.useQueryClient()', 'tadoku/import-owners'],

  // tadoku/no-raw-api-call
  ['apps/webv3/src/lib', 'raw-fetch', 'export const read = () => fetch("/api/internal/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/authv2/src/components', 'window-fetch', 'export const read = () => window.fetch("/identity/session")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/components', 'xhr', 'export const read = () => new XMLHttpRequest()', 'tadoku/no-raw-api-call'],
  ['apps/webv3/server/plugins', 'beacon', 'export const send = () => navigator.sendBeacon("/immersion/logs", "{}")', 'tadoku/no-raw-api-call', 'plugin.ts'],
  ['apps/webv3/src/lib', 'axios', 'import axios from "axios"; export const read = () => axios.get("/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/lib', 'fetch-alias', 'const request = fetch; export const read = () => request("/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/lib', 'fetch-type', 'export type Request = typeof fetch', null],
  ['apps/webv3/src/lib', 'own-fetch', 'export const read = (fetch: (path: string) => Promise<unknown>) => fetch("/x")', null],
  ['apps/webv3/src/lib', 'fetch-method', 'export const server = { fetch(request: Request) { return new Response(request.url) } }', null],
  ['apps/webv3/e2e', 'e2e-fetch', 'export const read = () => fetch("http://127.0.0.1/immersion/logs")', null, 'lint-acceptance.spec.ts'],

  // tadoku/query-keys
  ['apps/webv3/src/lib', 'literal-invalidate', 'import type {QueryClient} from "@tanstack/react-query"; export const reset = (queryClient: QueryClient) => queryClient.invalidateQueries({ queryKey: ["contests", "list"] })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-settle', 'declare const settleMutation: (...args: unknown[]) => unknown; export const save = (send: Promise<{ok: true}>) => settleMutation(null, send, { stale: [["log"]] })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-set-data', 'import type {QueryClient} from "@tanstack/react-query"; export const save = (queryClient: QueryClient) => queryClient.setQueryData(["log", "1"], 1)', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-type', 'type Changed = {stale?: unknown[]}; export const changed: Changed = { stale: [["log"]] }', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-variable', 'declare const settleMutation: (...args: unknown[]) => unknown; const changed = { stale: [["log"]] }; export const save = (send: Promise<{ok: true}>) => settleMutation(null, send, changed)', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'owned-invalidate', 'import type {QueryClient} from "@tanstack/react-query"; import {contestKeys} from "./contests"; declare const settleMutation: (...args: unknown[]) => unknown; const namespaceKey = (id: string) => ["admin", id]; export const reset = (queryClient: QueryClient, send: Promise<{ok: true}>) => [queryClient.invalidateQueries({ queryKey: contestKeys.lists }), settleMutation(queryClient, send, { stale: [contestKeys.lists, [...namespaceKey("x"), "list"]] })]', null],
  ['apps/webv3/src/lib', 'key-definition', 'import {queryOptions} from "@tanstack/react-query"; export const contestKeys = { all: ["contests"] }; export const latest = () => queryOptions({ queryKey: ["latest-board"], queryFn: () => 1 })', null],
  ['apps/webv3/src/lib', 'viewer-key', 'import {queryOptions} from "@tanstack/react-query"; export const editor = (viewerId: string) => queryOptions({ queryKey: ["editor", viewerId], queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'viewer-member-key', 'import {queryOptions} from "@tanstack/react-query"; export const cleared = (viewer: {userId: string}) => queryOptions({ queryKey: ["cleared", viewer.userId], queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'viewer-factory-key', 'import {queryOptions} from "@tanstack/react-query"; declare const keys: {options: (id: string) => string[]}; export const options = (viewerId: string) => queryOptions({ queryKey: keys.options(viewerId), queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'account-key', 'import {queryOptions} from "@tanstack/react-query"; declare const keys: {options: (id: string) => string[]}; export const options = (accountId: string) => queryOptions({ queryKey: keys.options(accountId), queryFn: () => 1 })', null],
  ['apps/webv3/src/lib', 'account-per-viewer', 'import {queryOptions} from "@tanstack/react-query"; import {perViewer} from "./session"; export const draft = (ownerId: string) => queryOptions({ queryKey: ["draft", ownerId], queryFn: () => 1, ...perViewer })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'per-viewer', 'import {queryOptions} from "@tanstack/react-query"; import {perViewer} from "./session"; export const contest = (contestId: string) => queryOptions({ queryKey: ["contest", contestId], queryFn: () => 1, ...perViewer })', null],
  ['apps/webv3/src/lib', 'derived-key', 'import type {QueryClient} from "@tanstack/react-query"; declare const scoringQuery: (contest: string, viewer: string) => {queryKey: string[]}; export const reset = (queryClient: QueryClient, viewerId: string) => queryClient.invalidateQueries({ queryKey: scoringQuery("c", viewerId).queryKey })', null],

  // tadoku/settle-mutation
  ['apps/webv3/src/lib', 'unsettled-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export const useSave = () => async () => save({})', 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'settled-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; declare const settleMutation: (...args: unknown[]) => unknown; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); const drop = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export const useSave = (create: boolean) => async () => settleMutation(null, create ? save({}) : drop({}))', null],
  ['apps/webv3/src/lib', 'unsettled-read', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<number>) => () => Promise<number>}; const read = createServerFn({ method: "GET" }).handler(async () => 1); export const run = () => read()', null],
  ['apps/webv3/src/lib', 'exported-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; export const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true}))', 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'exported-write-specifier', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export { save }', 'tadoku/settle-mutation'],

  // tadoku/server-fn-middleware
  ['apps/webv3/src/lib', 'admin-without-guard', 'import {createServerFn} from "@tanstack/react-start"; export const read = createServerFn({ method: "GET" }).handler(async () => 1)', 'tadoku/server-fn-middleware', 'admin-users.ts'],
  ['apps/webv3/src/lib', 'admin-guard-second', 'import {createServerFn} from "@tanstack/react-start"; declare const adminOnly: never; declare const audit: never; export const read = createServerFn({ method: "GET" }).middleware([audit, adminOnly]).handler(async () => 1)', 'tadoku/server-fn-middleware', 'admin-users.ts'],
  ['apps/webv3/src/lib', 'admin-guarded', 'import {createServerFn} from "@tanstack/react-start"; declare const adminOnly: never; export const read = createServerFn({ method: "GET" }).middleware([adminOnly]).handler(async () => 1)', null, 'admin-users.ts'],

  // tadoku/admin-code-split
  ['apps/webv3/src/routes/admin', 'admin-loader-unsplit', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ loader: () => 1, component: () => null })', 'tadoku/admin-code-split', 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-loader-other-split', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ codeSplitGroupings: [["loader"], ["component"]], loader: () => 1 })', 'tadoku/admin-code-split', 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-loader-split', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ codeSplitGroupings: [["loader", "component"]], loader: () => 1 })', null, 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-no-loader', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ component: () => null })', null, 'users.tsx'],

  // tadoku/owned-names
  ['apps/authv2/src/components', 'theme-cookie', 'export const read = (cookie: string) => cookie.includes("tadoku-theme=dark")', 'tadoku/owned-names'],
  ['packages/paper-ui/src/foundations', 'theme-owner', 'export const key = "tadoku-theme"', null, 'theme.ts'],
  ['apps/webv3/src/lib', 'forwarded-host', 'export const host = (headers: Headers) => headers.get("X-Forwarded-Host")', 'tadoku/owned-names', 'urls.server.ts'],
  ['apps/authv2', 'tls-off', 'export default { use: { ignoreHTTPSErrors: true } }', 'tadoku/owned-names', 'playwright.config.ts'],
  ['apps/webv3/e2e', 'tls-kept', 'export const options = { ignoreHTTPSErrors: false, rejectUnauthorized: true }', null, 'lint-acceptance.ts'],
  ['apps/webv3/e2e', 'tls-reject-off', 'export const agent = { rejectUnauthorized: false }', 'tadoku/owned-names', 'lint-acceptance.ts'],
  ['apps/webv3/e2e', 'theme-cookie-test', 'export const cookie = "tadoku-theme=dark"', null, 'lint-acceptance.ts'],
  ['scripts', 'tls-env', 'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"', 'tadoku/owned-names', 'lint-acceptance.mjs'],
  ['apps/webv3/src/components', 'own-number-format', 'export const rate = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 })', 'tadoku/owned-names'],
  ['apps/webv3/src/components', 'locale-string', 'export const total = (count: number) => count.toLocaleString("en")', 'tadoku/owned-names'],
  ['apps/webv3/src/lib', 'format-owner', 'export const numberFormat = new Intl.NumberFormat("en-US")', null, 'format.ts'],
  ['apps/authv2/src/routes', 'plain-script', 'export const Head = () => <script dangerouslySetInnerHTML={{ __html: "1" }} />', 'tadoku/owned-names'],
  ['apps/webv3/src/routes', 'script-once', 'import {ScriptOnce} from "@tanstack/react-router"; export const Head = () => <ScriptOnce>{"1"}</ScriptOnce>', null],
  ['apps/webv3/src/components', 'gravatar', 'export const avatar = (hash: string) => `https://gravatar.com/avatar/${hash}`', 'tadoku/owned-names'],
  ['apps/webv3/src/lib', 'interceptor', 'import {client} from "api-client"; client.interceptors.error.use(error => error)', 'tadoku/owned-names', 'contests.server.ts'],
  ['apps/webv3/src/lib', 'interceptor-owner', 'import {client} from "api-client"; client.interceptors.error.use(error => error)', null, 'log.server.ts'],

  // tadoku/markdown-plugins
  ['apps/webv3/src/components', 'markdown-bare', 'import ReactMarkdown from "react-markdown"; export default function Markdown() { return <ReactMarkdown>x</ReactMarkdown> }', 'tadoku/markdown-plugins', 'Markdown.tsx'],
  ['apps/webv3/src/components', 'markdown-schema', 'import ReactMarkdown from "react-markdown"; import rehypeSanitize from "rehype-sanitize"; import remarkGfm from "remark-gfm"; const schema = {}; export default function Markdown() { return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeSanitize, schema]]}>x</ReactMarkdown> }', 'tadoku/markdown-plugins', 'Markdown.tsx'],

  // tadoku/no-module-urls
  ['apps/webv2/app', 'module-urls', 'import {browserAppUrls} from "ui"; export const account = browserAppUrls().account', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-invoked', 'import {browserAppUrls} from "ui"; export const urls = (() => browserAppUrls())()', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-helper', 'import {browserAppUrls} from "ui"; const resolve = () => browserAppUrls(); export const urls = resolve()', 'tadoku/no-module-urls'],
  ['packages/ui', 'request-urls', 'import {useAppUrls} from "ui"; export const AccountLink = () => <a href={useAppUrls().account}>Account</a>', null, 'lint-acceptance.tsx'],

  // tadoku-lint: a paper/no-effect exception names a specific reason, not a generic one.
  ['apps/webv3/src', 'effect-generic-reason', 'import {useEffect} from "react"; export function Example() {\n// oxlint-disable-next-line paper/no-effect -- This effect is necessary.\nuseEffect(() => {}, []); return null }', 'lint-directives'],
]
