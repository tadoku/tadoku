// check-lint.mjs acceptance cases for the tadoku/* data rules in packages/lint/data.mjs: [directory, name, source, rule, filename].
const component = body => `export function Example() { ${body} }`

export const tadokuDataCases = [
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
  ['apps/webv3/src/routes', 'clock-exported-helper', 'declare const route: (options: object) => object; export const currentYear = () => new Date().getUTCFullYear(); export const Route = route({ loader: () => currentYear() })', 'tadoku/no-clock-in-render'],

  // tadoku/query-keys
  ['apps/webv3/src/lib', 'literal-invalidate', 'import type {QueryClient} from "@tanstack/react-query"; export const reset = (queryClient: QueryClient) => queryClient.invalidateQueries({ queryKey: ["contests", "list"] })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-settle', 'declare const settleMutation: (...args: unknown[]) => unknown; export const save = (send: Promise<{ok: true}>) => settleMutation(null, send, { stale: [["log"]] })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-set-data', 'import type {QueryClient} from "@tanstack/react-query"; export const save = (queryClient: QueryClient) => queryClient.setQueryData(["log", "1"], 1)', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-type', 'type Changed = {stale?: unknown[]}; export const changed: Changed = { stale: [["log"]] }', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-variable', 'declare const settleMutation: (...args: unknown[]) => unknown; const changed = { stale: [["log"]] }; export const save = (send: Promise<{ok: true}>) => settleMutation(null, send, changed)', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-satisfies', 'type Changed = {stale?: unknown[]}; declare const settleMutation: (...args: unknown[]) => unknown; const changed = { stale: [["log"]] } satisfies Changed; export const save = (send: Promise<{ok: true}>) => settleMutation(null, send, changed)', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'literal-changed-returned', 'type Changed = {stale?: unknown[]}; export const changed = (id: string): Changed => { if (!id) return {}; return { stale: [["log", id]] } }', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'owned-invalidate', 'import type {QueryClient} from "@tanstack/react-query"; import {contestKeys} from "./contests"; declare const settleMutation: (...args: unknown[]) => unknown; const namespaceKey = (id: string) => ["admin", id]; export const reset = (queryClient: QueryClient, send: Promise<{ok: true}>) => [queryClient.invalidateQueries({ queryKey: contestKeys.lists }), settleMutation(queryClient, send, { stale: [contestKeys.lists, [...namespaceKey("x"), "list"]] })]', null],
  ['apps/webv3/src/lib', 'key-definition', 'import {queryOptions} from "@tanstack/react-query"; export const contestKeys = { all: ["contests"] }; export const latest = () => queryOptions({ queryKey: ["latest-board"], queryFn: () => 1 })', null],
  ['apps/webv3/src/lib', 'viewer-key', 'import {queryOptions} from "@tanstack/react-query"; export const editor = (viewerId: string) => queryOptions({ queryKey: ["editor", viewerId], queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'viewer-member-key', 'import {queryOptions} from "@tanstack/react-query"; export const cleared = (viewer: {userId: string}) => queryOptions({ queryKey: ["cleared", viewer.userId], queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'viewer-factory-key', 'import {queryOptions} from "@tanstack/react-query"; declare const keys: {options: (id: string) => string[]}; export const options = (viewerId: string) => queryOptions({ queryKey: keys.options(viewerId), queryFn: () => 1 })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'account-key', 'import {queryOptions} from "@tanstack/react-query"; declare const keys: {options: (id: string) => string[]}; export const options = (accountId: string) => queryOptions({ queryKey: keys.options(accountId), queryFn: () => 1 })', null],
  ['apps/webv3/src/lib', 'account-per-viewer', 'import {queryOptions} from "@tanstack/react-query"; import {perViewer} from "./session"; export const draft = (ownerId: string) => queryOptions({ queryKey: ["draft", ownerId], queryFn: () => 1, ...perViewer })', 'tadoku/query-keys'],
  ['apps/webv3/src/lib', 'per-viewer', 'import {queryOptions} from "@tanstack/react-query"; import {perViewer} from "./session"; export const contest = (contestId: string) => queryOptions({ queryKey: ["contest", contestId], queryFn: () => 1, ...perViewer })', null],
  ['apps/webv3/src/lib', 'derived-key', 'import type {QueryClient} from "@tanstack/react-query"; declare const scoringQuery: (contest: string, viewer: string) => {queryKey: string[]}; export const reset = (queryClient: QueryClient, viewerId: string) => queryClient.invalidateQueries({ queryKey: scoringQuery("c", viewerId).queryKey })', null],
  ['apps/webv3/src/lib', 'reviewer-key', 'import {queryOptions} from "@tanstack/react-query"; export const reviews = (reviewerId: string) => queryOptions({ queryKey: ["reviews", reviewerId], queryFn: () => 1 })', null],
  ['apps/webv3/src/components', 'inline-query', 'import {useQuery} from "@tanstack/react-query"; export const useThing = () => useQuery({ queryKey: ["thing"], queryFn: () => 1 })', 'tadoku/owned-names'],
  ['apps/authv2/src/routes', 'inline-ensure', 'declare const client: {ensureQueryData: (options: object) => unknown}; export const load = () => client.ensureQueryData({ queryKey: ["session"], queryFn: () => 1 })', 'tadoku/owned-names'],
  ['apps/webv3/src', 'router-query-key', 'export const options = { queryKey: ["viewer-session"], queryFn: () => 1 }', 'tadoku/owned-names', 'router.tsx'],

  // tadoku/settle-mutation
  ['apps/webv3/src/lib', 'unsettled-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export const useSave = () => async () => save({})', 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'settled-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; declare const settleMutation: (...args: unknown[]) => unknown; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); const drop = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export const useSave = (create: boolean) => async () => settleMutation(null, create ? save({}) : drop({}))', null],
  ['apps/webv3/src/lib', 'unsettled-read', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<number>) => () => Promise<number>}; const read = createServerFn({ method: "GET" }).handler(async () => 1); export const run = () => read()', null],
  ['apps/webv3/src/lib', 'exported-write', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; export const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true}))', 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'exported-write-specifier', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; const save = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export { save }', 'tadoku/settle-mutation'],
  ['apps/webv3/src/lib', 'write-returned', 'declare const createServerFn: (options: {method: string}) => {handler: (f: () => Promise<{ok: true}>) => (input: object) => Promise<{ok: true}>}; const write = createServerFn({ method: "POST" }).handler(async () => ({ok: true})); export const useSave = () => write', 'tadoku/settle-mutation'],

  // tadoku/server-fn-middleware
  ['apps/webv3/src/lib', 'admin-without-guard', 'import {createServerFn} from "@tanstack/react-start"; export const read = createServerFn({ method: "GET" }).handler(async () => 1)', 'tadoku/server-fn-middleware', 'admin-users.ts'],
  ['apps/webv3/src/lib', 'admin-guard-second', 'import {createServerFn} from "@tanstack/react-start"; declare const adminOnly: never; declare const audit: never; export const read = createServerFn({ method: "GET" }).middleware([audit, adminOnly]).handler(async () => 1)', 'tadoku/server-fn-middleware', 'admin-users.ts'],
  ['apps/webv3/src/lib', 'admin-guarded', 'import {createServerFn} from "@tanstack/react-start"; declare const adminOnly: never; export const read = createServerFn({ method: "GET" }).middleware([adminOnly]).handler(async () => 1)', null, 'admin-users.ts'],

  // tadoku/admin-code-split
  ['apps/webv3/src/routes/admin', 'admin-loader-unsplit', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ loader: () => 1, component: () => null })', 'tadoku/admin-code-split', 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-loader-other-split', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ codeSplitGroupings: [["loader"], ["component"]], loader: () => 1 })', 'tadoku/admin-code-split', 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-loader-split', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ codeSplitGroupings: [["loader", "component"]], loader: () => 1 })', null, 'users.tsx'],
  ['apps/webv3/src/routes/admin', 'admin-no-loader', 'declare const createFileRoute: (path: string) => (options: object) => object; export const Route = createFileRoute("/admin/users")({ component: () => null })', null, 'users.tsx'],
]
