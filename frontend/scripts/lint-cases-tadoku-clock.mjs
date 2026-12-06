// check-lint.mjs acceptance cases for tadoku/no-clock-in-render in packages/lint/data.mjs: [directory, name, source, rule, filename].
const component = body => `export function Example() { ${body} }`

export const tadokuClockCases = [
  ['apps/webv3/src/components', 'clock-render', component('return <p>{new Date().getUTCFullYear()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-memo', 'import {useMemo} from "react"; ' + component('const today = useMemo(() => new Date().toISOString(), []); return <p>{today}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/routes', 'clock-helper', 'const yearOf = (segment: string) => Number(segment) || new Date().getUTCFullYear(); export const head = (year: string) => yearOf(year)', 'tadoku/no-clock-in-render'],
  ['apps/authv2/src/components', 'clock-now', component('return <p>{Date.now()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-today-helper', 'import {utcToday} from "../lib/format"; ' + component('return <p>{utcToday()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-state', 'import {useState} from "react"; ' + component('const [at] = useState(() => Date.now()); return <p>{at}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/routes', 'clock-loader', 'declare const route: (options: object) => object; export const Route = route({ loader: () => ({ year: new Date().getUTCFullYear() }), beforeLoad: () => Date.now() })', null],
  ['apps/webv3/src/lib', 'clock-server-fn', 'declare const fn: {handler: (f: () => number) => number}; export const now = fn.handler(() => Date.now())', null],
  ['apps/webv3/src/components', 'clock-handler', 'import {buttonClassName} from "paper-ui"; import {useState} from "react"; ' + component('const [at, setAt] = useState(0); const onReset = () => setAt(Date.now()); return <button type="button" className={buttonClassName({variant: "ghost"})} onClick={() => setAt(Date.now())} onBlur={onReset}>{at}</button>'), null],
  ['apps/webv3/src/components', 'clock-async', 'export const save = async (send: (at: number) => Promise<void>) => { await send(Date.now()) }', null],
  ['apps/webv3/src/components', 'clock-argument', component('return <p>{new Date("2026-01-01T00:00:00Z").getUTCFullYear()}</p>'), null],
  ['apps/webv3/src/lib', 'clock-definition', 'export const utcToday = () => new Date().toISOString().slice(0, 10)', null, 'format.ts'],
  ['apps/webv3/src/lib', 'clock-server-module', component('return Date.now()'), null, 'home.server.ts'],
  ['apps/webv3/src/components', 'clock-handler-name-in-render', 'const handleTimestamp = () => Date.now(); ' + component('return <p>{handleTimestamp()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-helper-as-handler', 'import {buttonClassName} from "paper-ui"; const timestamp = () => Date.now(); ' + component('return <button type="button" className={buttonClassName({variant: "ghost"})} onClick={timestamp}>x</button>'), null],
  ['apps/webv3/src/routes', 'clock-exported-helper', 'declare const route: (options: object) => object; export const currentYear = () => new Date().getUTCFullYear(); export const Route = route({ loader: () => currentYear() })', 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-lazy-state', 'import {useState} from "react"; ' + component('const [at] = useState(Date.now); return <p>{at}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-lazy-today', 'import {useState} from "react"; import {utcToday} from "../lib/format"; ' + component('const [today] = useState(utcToday); return <p>{today}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-callback-handler', 'import {buttonClassName} from "paper-ui"; import {useCallback, useState} from "react"; ' + component('const [at, setAt] = useState(0); const reset = useCallback(() => setAt(Date.now()), []); return <button type="button" className={buttonClassName({variant: "ghost"})} onClick={reset}>{at}</button>'), null],
  ['apps/webv3/src/components', 'clock-callback-called', 'import {useCallback} from "react"; ' + component('const label = useCallback(() => new Date().toISOString(), []); return <time>{label()}</time>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-map-today', 'import {utcToday} from "../lib/format"; ' + component('return <p>{["a"].map(utcToday).join()}</p>'), 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-today-alias', 'import {utcToday as today} from "../lib/format"; export function Stamp() { return <time>{today()}</time> }', 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/components', 'clock-date-call', 'export function Timestamp() { return <time>{Date()}</time> }', 'tadoku/no-clock-in-render'],
  ['apps/webv3/src/lib', 'clock-date-schema', 'declare const instanceOf: (type: unknown) => unknown; export const stamp = instanceOf(Date)', null],
]
