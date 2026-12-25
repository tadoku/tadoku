// More paper/effect-cleanup cases; lint-cases-cleanup.mjs is at the file size limit.
const store = 'store: {subscribe: (f: () => void) => () => void}, on: () => void'
const effect = body => `import {useEffect} from "react"; export function Example({store, on}: {${store}}) {\n// oxlint-disable-next-line paper/no-effect -- Follow the store for the chart.\nuseEffect(() => { ${body} }, [store, on]); return null }`

export const moreCleanupCases = [
  ['apps/webv3/src', 'effect-bound-subscribe-leak', effect('const watch = store.subscribe.bind(store); watch(on)'), 'paper/effect-cleanup'],
  ['apps/webv3/src', 'effect-bound-subscribe-returned', effect('const watch = store.subscribe.bind(store); return watch(on)'), null],
  ['apps/webv3/src', 'effect-subscribe-call-leak', effect('store.subscribe.call(store, on)'), 'paper/effect-cleanup'],
  ['apps/webv3/src', 'effect-subscribe-apply-returned', effect('return store.subscribe.apply(store, [on])'), null],
  ['apps/webv3/src', 'effect-alias-call-leak', effect('const watch = store.subscribe; watch.call(store, on)'), 'paper/effect-cleanup'],
  ['apps/webv3/src', 'effect-alias-call-returned', effect('const watch = store.subscribe; return watch.call(store, on)'), null],
  // React Compiler hook rules, in an app and in paper-ui.
  ['packages/paper-ui/src', 'paper-dependencies', 'import {useMemo} from "react"; export function Example({value}: {value: number}) { return useMemo(() => value, []) }', 'exhaustive-deps'],
  ['apps/webv3/src', 'unsupported-syntax', 'export function Example({code}: {code: string}) { const value = eval(code); return <div>{value}</div> }', 'unsupported-syntax'],
  ['packages/paper-ui/src', 'paper-unsupported-syntax', 'export function Example({code}: {code: string}) { const value = eval(code); return <div>{value}</div> }', 'unsupported-syntax'],
  ['apps/webv3/src', 'incompatible-library', 'import {useVirtualizer} from "@tanstack/react-virtual"; export function Example() { const rows = useVirtualizer({count: 1}); return <div>{rows.getTotalSize()}</div> }', 'incompatible-library'],
  ['packages/paper-ui/src', 'paper-incompatible-library', 'import {useVirtualizer} from "@tanstack/react-virtual"; export function Example() { const rows = useVirtualizer({count: 1}); return <div>{rows.getTotalSize()}</div> }', 'incompatible-library'],
]
