import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { apiPort, fixture, learner } from './smoke-webv3-fixture.mjs'

const usage = `Usage: node scripts/smoke-webv3-heap.mjs <image>

Replays page requests against a Webv3 image and fails when finished requests stay on the JavaScript heap. Per route, it
compares the heap after forced collections before and after a batch of requests, read through the Node inspector, and
fails when the average growth per request is over the limit in two batches in a row: a healthy route can read high once,
a leak reads high every time. It retains the measurements and container log under PLAYWRIGHT_OUTPUT_DIR
(default /tmp/tadoku-webv3-image). The API is the synthetic one smoke-webv3-image.mjs uses, so it proves nothing about
production traffic. It needs Docker on Linux and Node 22, and removes only its own container.
build-frontend-webv3.yaml runs it on Webv3 pull requests unless they are drafts. From frontend/:

  docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:check .
  PLAYWRIGHT_OUTPUT_DIR=/tmp/webv3-evidence node scripts/smoke-webv3-heap.mjs webv3:check`
const image = process.argv[2]
if (!image || image === '--help') {
  console[image ? 'log' : 'error'](usage)
  process.exit(image ? 0 : 2)
}

/** One route per kind of server work: the home page's reads, a sanitized CMS page and a profile's parallel reads. */
const routes = { home: '/', page: '/pages/dev-welcome', profile: `/profile/${learner.id}/statistics/2026` }
/** Requests before measuring: caches and compiled code keep growing until about this many. */
const warmUpRequests = 1_500
const measuredRequests = 400
/** Longer than the 10-second upstream timeout, so no abort timer still holds a finished request. */
const settleMs = 11_000
/**
 * Average heap growth per request over a route's batch. A leak has kept 7 KiB or more in every batch. A healthy route
 * reads under 1 KiB on an idle host and up to about 2.4 KiB on one CPU or less, depending on the route measured before it.
 */
const limitBytes = 3 * 1024

const artifacts = resolve(process.env.PLAYWRIGHT_OUTPUT_DIR || '/tmp/tadoku-webv3-image')
await mkdir(artifacts, { recursive: true })
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()

const containers = []
let outcome = 'failed'
const retainedBytesPerRequest = {}

async function measureRoute(name, path) {
  const container = docker('run', '-d', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--memory', '512m',
    '--label', `tadoku.check=webv3-heap-${name}`, '--add-host', 'host.docker.internal:host-gateway',
    '-p', '127.0.0.1::3000', '-p', '127.0.0.1::9229', '-e', `TADOKU_API_URL=http://host.docker.internal:${apiPort}`,
    image, 'node', '--inspect=0.0.0.0:9229', 'server/index.mjs')
  containers.push({ name, id: container })
  const ports = JSON.parse(docker('inspect', container))[0].NetworkSettings.Ports
  const base = `http://127.0.0.1:${ports['3000/tcp'][0].HostPort}`
  const inspector = `http://127.0.0.1:${ports['9229/tcp'][0].HostPort}`
  for (let attempt = 0; ; attempt++) {
    const healthy = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2_000) }).then(response => response.ok, () => false)
    if (healthy) break
    assert(attempt < 60, `The ${name} container did not become healthy`)
    await pause(500)
  }

  const [{ webSocketDebuggerUrl }] = await (await fetch(`${inspector}/json/list`)).json()
  const socket = new WebSocket(webSocketDebuggerUrl)
  await new Promise((opened, failed) => {
    socket.onopen = opened
    socket.onerror = failed
  })
  const answers = new Map()
  socket.onmessage = ({ data }) => {
    const { id, result } = JSON.parse(data)
    answers.get(id)?.(result)
    answers.delete(id)
  }
  let commands = 0
  const command = method => new Promise((answered, failed) => {
    setTimeout(() => failed(new Error(`${name}: ${method} got no answer; the server stalled or exited`)), 60_000).unref()
    answers.set(++commands, answered)
    socket.send(JSON.stringify({ id: commands, method }))
  })
  async function settledHeap() {
    await pause(settleMs)
    await command('HeapProfiler.collectGarbage')
    await command('HeapProfiler.collectGarbage')
    return (await command('Runtime.getHeapUsage')).usedSize
  }
  async function replay(count) {
    for (let sent = 0; sent < count; sent += 10) {
      await Promise.all(Array.from({ length: 10 }, async () => {
        const response = await fetch(base + path, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(30_000) })
        await response.arrayBuffer()
        assert.equal(response.status, 200, `${path} answered ${response.status}`)
      }))
    }
  }

  await replay(Math.ceil(warmUpRequests / Object.keys(routes).length))
  let heap = await settledHeap()
  const batches = []
  for (let batch = 0; batch < 2 && !(batches.at(-1) < limitBytes); batch++) {
    await replay(measuredRequests)
    const after = await settledHeap()
    batches.push(Math.round((after - heap) / measuredRequests))
    heap = after
  }
  socket.close()
  return [name, batches]
}

try {
  // Measure all routes in parallel containers so the 11-second abort-timer settle windows overlap instead of stacking.
  const results = await Promise.all(Object.entries(routes).map(([name, path]) => measureRoute(name, path)))
  for (const [name, batches] of results) retainedBytesPerRequest[name] = batches
  for (const [name, batches] of Object.entries(retainedBytesPerRequest)) {
    assert(batches.at(-1) < limitBytes,
      `Finished ${name} requests kept ${batches.join(' then ')} bytes each on the heap on average; the limit is ${limitBytes}`)
  }
  outcome = 'passed'
} finally {
  for (const { name, id } of containers) {
    try {
      execFileSync('sh', ['-c', 'docker logs "$1" > "$2" 2>&1', 'sh', id, `${artifacts}/heap-${name}-container.log`])
    } finally {
      docker('rm', '-f', id)
    }
  }
  fixture.close()
  fixture.closeAllConnections()
  await writeFile(`${artifacts}/heap.json`, JSON.stringify({ outcome, image, nodeVersion: process.version,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    command: `node scripts/smoke-webv3-heap.mjs ${image}`, warmUpRequests, measuredRequests, limitBytes,
    retainedBytesPerRequest, fixture: 'Synthetic local read-only API; production traffic unverified' }, null, 2))
}
console.log(`Webv3 heap check ${outcome}: ${JSON.stringify(retainedBytesPerRequest)} bytes kept per finished request, averaged per batch`)
