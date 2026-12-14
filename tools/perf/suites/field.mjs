// Field suite: A1, E1 and G1 from production telemetry in the homelab Prometheus, over a trailing window.
// Reads only; sends nothing to production.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verdict } from '../verdict.mjs'

const production = 'deployment_environment_name="production"'

export async function field({ root, budgets, prometheusUrl }) {
  const { windowDays, minSamples, latency, memory, jobWait } = budgets.field
  const query = async promql => {
    const url = `${prometheusUrl.replace(/\/+$/, '')}/api/v1/query?query=${encodeURIComponent(promql)}`
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
    const body = await response.json().catch(() => ({ error: `HTTP ${response.status}, not JSON` }))
    if (body.status !== 'success') throw new Error(`Prometheus: ${body.error ?? response.status} for ${promql}`)
    return body.data.result
  }
  const window = `${windowDays}d`
  const measures = []

  const signedIn = signedInRoutes(root)
  const buckets = await query(`sum by (route, le) (increase(tadoku_api_proxy_request_duration_seconds_bucket{${production}, tenant_kind="production"}[${window}]))`)
  const classes = {}
  for (const { metric, value } of buckets) {
    if (!/^[A-Z]+ \//.test(metric.route ?? '')) continue
    const name = routeClass(metric.route, signedIn)
    const le = Number(metric.le === '+Inf' ? Infinity : metric.le)
    classes[name] ??= new Map()
    classes[name].set(le, (classes[name].get(le) ?? 0) + Number(value[1]))
  }
  for (const [name, budget] of Object.entries(latency)) {
    const histogram = [...(classes[name] ?? new Map())].sort(([a], [b]) => a - b)
    const samples = Math.max(0, ...histogram.map(([, count]) => count))
    for (const q of ['p95', 'p99']) {
      if (budget[q] === undefined) continue
      const value = quantile(Number(q.slice(1)) / 100, histogram)
      measures.push({ id: 'A1', name: `${name} ${q}`, unit: 's', samples: Math.round(samples),
        ...verdict({ kind: 'field', value, samples, budget: { max: budget[q], minSamples } }) })
    }
  }
  const unclassified = Object.keys(classes).filter(name => !latency[name])
  if (unclassified.length) throw new Error(`routes without a latency budget: ${unclassified.join(', ')}`)

  for (const [service, budget] of Object.entries(memory)) {
    const [series] = await query(`max(max_over_time(process_resident_memory_bytes{${production}, service_name="${service}"}[${window}]))`)
    const value = series ? Number(series.value[1]) : NaN
    measures.push({ id: 'E1', name: `${service} peak resident memory`, unit: 'bytes', limit: budget.limit,
      ...verdict({ kind: 'field', value, budget: { max: budget.max } }) })
  }

  const [age] = await query(`max(max_over_time(tadoku_worker_oldest_due_age_seconds{${production}}[${window}]))`)
  measures.push({ id: 'G1', name: 'peak oldest due job age', unit: 's',
    ...verdict({ kind: 'field', value: age ? Number(age.value[1]) : NaN, budget: { max: jobWait.max } }) })
  const [handled] = await query(`sum(increase(tadoku_worker_handler_duration_seconds_count{${production}}[${window}]))`)
  measures.push({ id: 'G1', name: 'jobs handled', unit: 'jobs',
    ...verdict({ kind: 'exact', value: handled ? Math.round(Number(handled.value[1])) : NaN }) })

  return { environment: `production telemetry, trailing ${window}`, measures, limits: [
    'Percentiles are interpolated between the API histogram\'s default buckets.',
    'Requests the API could not route ("unmatched") are left out.',
    'Webv3 exports no process memory, so E1 covers the API and worker only.',
  ] }
}

// The five A1 classes. Signed-in reads are the GET operations the API contract marks with a session cookie. Any
// other method is its own class, which has no budget and so fails the suite until someone classifies it.
export function routeClass(route, signedIn) {
  const [method, path = ''] = route.split(' ')
  if (route === 'GET /immersion/logs/export') return 'export'
  if (path.startsWith('/identity/')) return 'identity'
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return 'write'
  if (method !== 'GET') return method
  return signedIn.has(route) ? 'signed-in-read' : 'anonymous-read'
}

function signedInRoutes(root) {
  const sdk = readFileSync(join(root, 'frontend/packages/api-client/src/generated/sdk.gen.ts'), 'utf8')
  const routes = new Set()
  for (const operation of sdk.split('\nexport const ').slice(1)) {
    const method = operation.match(/\)\.(get|post|put|patch|delete)</)?.[1]
    const url = operation.match(/\burl: '([^']+)'/)?.[1]
    if (method && url && operation.includes('security: [')) routes.add(`${method.toUpperCase()} ${url}`)
  }
  if (!routes.size) throw new Error('no secured operations found in the generated API client')
  return routes
}

// Prometheus' histogram_quantile: buckets made monotonic, then linear interpolation inside the bucket that holds the
// rank. Like Prometheus, it needs a finite bucket and the +Inf bucket.
function quantile(q, histogram) {
  if (histogram.length < 2 || histogram.at(-1)[0] !== Infinity) return NaN
  histogram = histogram.map(([le], i) => [le, Math.max(...histogram.slice(0, i + 1).map(([, count]) => count))])
  const total = histogram.at(-1)[1]
  if (!total) return NaN
  const rank = q * total
  let [lower, below] = [0, 0]
  for (const [le, count] of histogram) {
    if (count >= rank) return le === Infinity ? lower : lower + (le - lower) * (rank - below) / (count - below)
    ;[lower, below] = [le, count]
  }
  return NaN
}
