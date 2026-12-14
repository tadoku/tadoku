// Web suite. D1: gzip-compressed JavaScript and CSS each route loads before it renders, read from the TanStack Start
// manifest of a built app (frontend/apps/<app>/.output). Exact; compared with the baseline build when one is given.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { verdict } from '../verdict.mjs'

export async function web({ root, budgets, baseline: baselineRoot }) {
  const { apps, increase, learnerJsMax } = budgets.web.bundle
  const measures = []
  for (const app of apps) {
    const candidate = await routeBytes(root, app)
    const baseline = baselineRoot ? await routeBytes(baselineRoot, app) : {}
    for (const [route, bytes] of Object.entries(candidate)) {
      for (const type of ['js', 'css']) {
        const max = type === 'js' && !route.startsWith('/admin') ? learnerJsMax[app] : undefined
        measures.push({ id: 'D1', name: `${app} ${route} ${type}`, unit: 'bytes',
          ...verdict({ kind: 'exact', value: bytes[type], baseline: baseline[route]?.[type], budget: { max, increase } }) })
      }
    }
  }
  return { environment: 'build output', measures,
    limits: ['gzip level 9 of each file, not the encoding the edge serves; scripts loaded later on demand are not counted.'] }
}

async function routeBytes(root, app) {
  const output = join(root, 'frontend/apps', app, '.output')
  const server = join(output, 'server')
  const manifestFile = readdirSync(server).find(name => name.startsWith('_tanstack-start-manifest') && name.endsWith('.mjs'))
  if (!manifestFile) throw new Error(`no TanStack Start manifest in ${server}; build ${app} first`)
  const { routes } = (await import(pathToFileURL(join(server, manifestFile)))).tsrStartManifest()

  const parent = {}
  for (const [id, route] of Object.entries(routes)) for (const child of route.children ?? []) parent[child] = id
  const size = {}
  const gz = asset => (size[asset] ??= gzipSync(readFileSync(join(output, 'public', asset)), { level: 9 }).length)

  const result = {}
  for (const [id, route] of Object.entries(routes)) {
    if (route.children?.length) continue
    const assets = new Set()
    for (let at = id; at; at = parent[at]) {
      for (const asset of [...(routes[at].preloads ?? []), ...(routes[at].css ?? [])]) assets.add(asset)
    }
    const sum = suffix => [...assets].filter(a => a.endsWith(suffix)).reduce((total, a) => total + gz(a), 0)
    result[id] = { js: sum('.js'), css: sum('.css') }
  }
  return result
}
