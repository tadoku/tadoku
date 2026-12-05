// check-lint.mjs acceptance cases for the tadoku/* boundary rules in packages/lint/boundaries.mjs: [directory, name, source, rule, filename].

export const tadokuCases = [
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
  ['apps/webv3/src/components', 'cache-dynamic', 'export const load = async () => { const { useQueryClient } = await import("@tanstack/react-query"); return useQueryClient }', 'tadoku/import-owners'],
  ['apps/webv3/src/components', 'cache-namespace', 'import * as Query from "@tanstack/react-query"; export const useReset = () => Query.useQueryClient()', 'tadoku/import-owners'],

  // tadoku/no-raw-api-call
  ['apps/webv3/src/lib', 'raw-fetch', 'export const read = () => fetch("/api/internal/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/authv2/src/components', 'window-fetch', 'export const read = () => window.fetch("/identity/session")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/components', 'xhr', 'export const read = () => new XMLHttpRequest()', 'tadoku/no-raw-api-call'],
  ['apps/webv3/server/plugins', 'beacon', 'export const send = () => navigator.sendBeacon("/immersion/logs", "{}")', 'tadoku/no-raw-api-call', 'plugin.ts'],
  ['apps/webv3/src/lib', 'axios', 'import axios from "axios"; export const read = () => axios.get("/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/lib', 'fetch-alias', 'const request = fetch; export const read = () => request("/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/webv3/src/lib', 'fetch-type', 'export type Request = typeof fetch', null],
  ['apps/webv3/src/lib', 'fetch-satisfies', 'const request = fetch satisfies typeof fetch; export const read = () => request("/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/webv2/app', 'legacy-js-fetch', 'export const read = () => fetch("/immersion/logs")', 'tadoku/no-raw-api-call', 'lint-acceptance.js'],
  ['apps/webv2/app', 'legacy-fetch', 'export const read = () => fetch("/api/internal/immersion/logs")', 'tadoku/no-raw-api-call'],
  ['apps/styleguide', 'styleguide-fetch', 'export const read = () => fetch("/immersion/logs")', 'tadoku/no-raw-api-call', 'lint-acceptance.tsx'],
  ['packages/ui', 'ui-fetch', 'export const read = () => fetch("/immersion/logs")', 'tadoku/no-raw-api-call', 'lint-acceptance.tsx'],
  ['apps/webv3/src/lib', 'own-fetch', 'export const read = (fetch: (path: string) => Promise<unknown>) => fetch("/x")', null],
  ['apps/webv3/src/lib', 'fetch-method', 'export const server = { fetch(request: Request) { return new Response(request.url) } }', null],
  ['apps/webv3/e2e', 'e2e-fetch', 'export const read = () => fetch("http://127.0.0.1/immersion/logs")', null, 'lint-acceptance.spec.ts'],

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
  ['apps/webv3/src/components', 'markdown-default-alias', 'import { default as ReactMarkdown } from "react-markdown"; export default function Markdown() { return <ReactMarkdown>x</ReactMarkdown> }', 'tadoku/markdown-plugins', 'Markdown.tsx'],
  ['apps/webv3/src/components', 'markdown-spread', 'import ReactMarkdown, { type Options } from "react-markdown"; import rehypeSanitize from "rehype-sanitize"; import remarkGfm from "remark-gfm"; export default function Markdown(props: Options) { return <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} {...props} /> }', 'tadoku/markdown-plugins', 'Markdown.tsx'],

  // tadoku/no-module-urls
  ['apps/webv2/app', 'module-urls', 'import {browserAppUrls} from "ui"; export const account = browserAppUrls().account', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-invoked', 'import {browserAppUrls} from "ui"; export const urls = (() => browserAppUrls())()', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-helper', 'import {browserAppUrls} from "ui"; const resolve = () => browserAppUrls(); export const urls = resolve()', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-map', 'import {appUrlsForHost} from "ui"; export const urls = ["tadoku.app"].map(host => appUrlsForHost(host))', 'tadoku/no-module-urls'],
  ['apps/webv3/src/lib', 'module-urls-handler', 'import {appUrlsForHost} from "ui"; declare const fn: {handler: (f: () => unknown) => unknown}; export const read = fn.handler(() => appUrlsForHost("tadoku.app"))', null],
  ['packages/ui', 'request-urls', 'import {useAppUrls} from "ui"; export const AccountLink = () => <a href={useAppUrls().account}>Account</a>', null, 'lint-acceptance.tsx'],

  // tadoku-lint: a paper/no-effect exception names a specific reason, not a generic one.
  ['apps/webv3/src', 'effect-generic-reason', 'import {useEffect} from "react"; export function Example() {\n// oxlint-disable-next-line paper/no-effect -- This effect is necessary.\nuseEffect(() => {}, []); return null }', 'lint-directives'],
]
