// The perf lab worker's quiet window, as the perf-window section of the homelab GitHub runner runbook defines it.
// While a run holds the Lease, the worker carries homelab.io/perf-quiet=true, which keeps new CI runners, media and
// maintenance jobs and development Pods off it. Pods already on the worker stay as steady background.
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'

const LABEL = 'homelab.io/perf-quiet'
const RUNNER_NAMESPACE = 'github-runner'
// Self-draining workloads besides runners, by Pod name.
const LISTED = /^(media-worker|media-e2e-nightly|forgejo-mirror-sync|tadoku-pr-branch-reconcile|tadoku-webv3-canary-dispatch)-/
// Development Pods; the ones already on the worker stay, and the label keeps new ones off it.
const DEV_NAMESPACE = /^tdk-dev/
// Runner pools that keep an idle runner waiting; only theirs may stay on the worker.
const WARM_POOLS = new Set(['homelab-light', 'homelab-node', 'tadoku-ci'])
const ACTIVE = new Set(['Pending', 'Running'])
const POLL_MS = 10000
// Consecutive failed connections of the Pod watch tolerated, with a growing pause, before the run is discarded.
const WATCH_RESTARTS = 5
const WATCH_BACKOFF_MS = 2000
const WATCH_SETTLE_MS = 2000
// Consecutive failed scans of the worker tolerated before the window gives up.
const SCAN_FAILURES = 3

const sleep = ms => new Promise(done => setTimeout(done, ms))
const millicores = quantity => (quantity === undefined ? 0
  : /m$/.test(quantity) ? Number(quantity.slice(0, -1)) : Math.round(Number(quantity) * 1000))
// The CPU the scheduler reserves for a Pod: its containers and sidecars, or its largest init step, plus overhead.
function podMillicores(pod) {
  const request = container => millicores(container.resources?.requests?.cpu)
  let sidecars = 0
  let initPeak = 0
  for (const container of pod.spec.initContainers ?? []) {
    if (container.restartPolicy === 'Always') sidecars += request(container)
    else initPeak = Math.max(initPeak, sidecars + request(container))
  }
  const running = sidecars + pod.spec.containers.reduce((sum, container) => sum + request(container), 0)
  return Math.max(initPeak, running) + millicores(pod.spec.overhead?.cpu)
}
const watched = (namespace, name) => namespace === RUNNER_NAMESPACE || LISTED.test(name) || DEV_NAMESPACE.test(namespace)

// Opens the window on the worker selected by lab.nodeSelector. The caller must hold the Lease. onOpen receives close
// before the label is set; the caller's exit trap must call it before releasing the Lease, and close() removes the
// label only while holdsLease() is true. Waits up to waitSeconds for the self-draining workloads to leave, then throws,
// with the label removed, if they did not or the worker has less than needCpu cores unrequested. check() returns what
// disturbed the window since it opened, or null when the worker could not be read or the Pod watch is reconnecting.
export async function openQuietWindow(lab, { waitSeconds, needCpu, holdsLease, onOpen, log }) {
  const get = args => {
    const result = spawnSync('kubectl', ['--context', lab.context, ...args, '-o', 'json'],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    if (result.status !== 0) {
      throw new Error(`kubectl ${args.join(' ')}: ${(result.stderr ?? result.error?.message ?? '').trim()}`)
    }
    return JSON.parse(result.stdout)
  }
  const selector = Object.entries(lab.nodeSelector).map(([key, value]) => `${key}=${value}`).join(',')
  const nodes = get(['get', 'nodes', '-l', selector]).items
  if (nodes.length !== 1) throw new Error(`expected one node labelled ${selector}, found ${nodes.length}`)
  const node = nodes[0].metadata.name
  const allocatable = millicores(nodes[0].status.allocatable.cpu)
  const onNode = ['--field-selector', `spec.nodeName=${node}`]
  const label = value => spawnSync('kubectl', ['--context', lab.context, 'label', 'node', node, value,
    ...(value.endsWith('-') ? [] : ['--overwrite'])], { stdio: 'ignore' }).status === 0

  const disturbed = new Set()
  let watch
  let restartTimer
  let settleTimer
  let open = true
  const close = () => {
    if (!open) return
    open = false
    clearTimeout(restartTimer)
    clearTimeout(settleTimer)
    watch?.kill()
    if (!holdsLease()) {
      log(`left ${LABEL} on ${node} because this run no longer holds the Lease; once no run holds it, remove the ` +
        'label by hand')
    } else if (!label(`${LABEL}-`)) {
      log(`could not remove ${LABEL} from ${node}; remove it by hand`)
    }
  }
  onOpen(close)
  if (!label(`${LABEL}=true`)) {
    close()
    throw new Error(`could not label ${node} ${LABEL}=true`)
  }

  // Every Pod on the worker, with whether it keeps the worker from being quiet: an active listed workload, or a
  // runner that is not an idle runner of a warm pool.
  const scan = () => {
    const runners = new Map(get(['-n', RUNNER_NAMESPACE, 'get', 'ephemeralrunners.actions.github.com']).items
      .map(runner => [runner.metadata.name, runner]))
    const list = get(['get', 'pods', '-A', ...onNode])
    const pods = list.items.map(pod => {
      const { uid, namespace, name } = pod.metadata
      const runner = namespace === RUNNER_NAMESPACE ? runners.get(name) : undefined
      const idle = WARM_POOLS.has(runner?.metadata.labels?.['actions.github.com/scale-set-name']) &&
        runner.status?.phase === 'Running' && runner.status.ready === true &&
        !runner.status.jobRepositoryName && !runner.status.jobId
      const noisy = ACTIVE.has(pod.status.phase) && (LISTED.test(name) || (namespace === RUNNER_NAMESPACE && !idle))
      return { uid, name: `${namespace}/${name}`, pod, noisy, idleRunner: idle && ACTIVE.has(pod.status.phase) }
    })
    return Object.assign(pods, { resourceVersion: list.metadata.resourceVersion })
  }
  let failures = 0
  const tryScan = () => {
    try {
      const pods = scan()
      failures = 0
      return pods
    } catch (error) {
      if (++failures > SCAN_FAILURES) throw error
      log(`could not read ${node}, trying again: ${error.message}`)
      return null
    }
  }

  // Follows every change to the worker's Pods after the baseline snapshot, resuming from the last change seen, so a
  // watched Pod that binds and finishes between two checks still disturbs the window.
  let baseline
  let idleRunners
  let failedStarts = 0
  let reconnecting = false
  const watchFrom = resourceVersion => {
    const query = new URLSearchParams({ watch: 'true', allowWatchBookmarks: 'true',
      fieldSelector: `spec.nodeName=${node}`, resourceVersion })
    reconnecting = true
    const child = spawn('kubectl', ['--context', lab.context, 'get', '--raw', `/api/v1/pods?${query}`],
      { stdio: ['ignore', 'pipe', 'pipe'] })
    watch = child
    let stderr = ''
    child.stderr.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-2000) })
    let lost = false
    let ended = false
    let events = 0
    let settled = false
    // A connection is trusted once it has stayed up long enough to replay what it missed and has delivered an event;
    // a quiet watch still gets a bookmark about once a minute.
    const trust = () => {
      if (!settled || events === 0 || ended || lost || watch !== child) return
      reconnecting = false
      failedStarts = 0
    }
    createInterface({ input: child.stdout }).on('line', line => {
      if (lost) return
      let event
      try {
        event = JSON.parse(line)
      } catch {}
      if (event?.type !== 'ERROR' && !event?.object?.metadata?.resourceVersion) {
        event = { type: 'ERROR', object: { message: `unreadable event: ${line.slice(0, 200)}` } }
      }
      const { type, object } = event
      events++
      if (type === 'ERROR') {
        clearTimeout(settleTimer)
        child.kill()
        lost = true
        disturbed.add(`the Pod watch on ${node} (${object?.message ?? 'error'})`)
        return
      }
      resourceVersion = object.metadata.resourceVersion
      trust()
      if (type === 'BOOKMARK') return
      const { uid, namespace, name } = object.metadata
      if (!baseline.has(uid) && watched(namespace, name)) disturbed.add(`${namespace}/${name}`)
      else if (type === 'DELETED' && idleRunners.has(uid)) disturbed.add(`${namespace}/${name} (left)`)
    })
    // The server ends a healthy watch after a while, so that resumes at once; a stream that failed, was empty or ended
    // before it settled backs off, so a broken connection cannot spin.
    const restart = code => {
      if (ended || !open || lost) return
      ended = true
      clearTimeout(settleTimer)
      if ((code !== 0 || events === 0 || reconnecting) && ++failedStarts > WATCH_RESTARTS) {
        disturbed.add(`the Pod watch on ${node} (it kept failing: ${stderr.trim() || 'no output'})`)
        return
      }
      reconnecting = true
      restartTimer = setTimeout(() => open && !lost && watchFrom(resourceVersion), WATCH_BACKOFF_MS * failedStarts)
    }
    child.on('spawn', () => {
      if (!open || ended || lost) return
      settleTimer = setTimeout(() => {
        settled = true
        trust()
      }, WATCH_SETTLE_MS)
    })
    child.on('error', error => {
      stderr += error.message
      restart(null)
    })
    child.on('close', restart)
  }

  try {
    const deadline = Date.now() + waitSeconds * 1000
    let pods = tryScan()
    while ((!pods || pods.some(pod => pod.noisy)) && Date.now() < deadline) {
      if (pods) log(`waiting for ${pods.filter(pod => pod.noisy).map(pod => pod.name).join(', ')} to leave ${node}`)
      await sleep(POLL_MS)
      pods = tryScan()
    }
    if (!pods) throw new Error(`could not read ${node} before the wait ended`)
    const busy = pods.filter(pod => pod.noisy).map(pod => pod.name)
    if (busy.length) throw new Error(`${node} did not go quiet within ${waitSeconds} s: ${busy.join(', ')}`)
    baseline = new Set(pods.map(pod => pod.uid))
    idleRunners = new Map(pods.filter(pod => pod.idleRunner).map(pod => [pod.uid, pod.name]))
    const requested = pods.filter(({ pod }) => !['Succeeded', 'Failed'].includes(pod.status.phase))
      .reduce((sum, { pod }) => sum + podMillicores(pod), 0)
    const free = allocatable - requested
    if (!(free >= needCpu * 1000)) {
      throw new Error(`${node} has ${free / 1000} CPU unrequested in the quiet window; a run needs ${needCpu}`)
    }
    log(`${node} is quiet with ${free / 1000} CPU unrequested and ${idleRunners.size} idle runners`)
    watchFrom(pods.resourceVersion)
  } catch (error) {
    close()
    throw error
  }

  return {
    // Adds the idle runners that took a job or left (ARC deletes finished runners) to the watched Pods that arrived;
    // returns everything seen since the window opened.
    check() {
      const pods = tryScan()
      if (!pods) return disturbed.size ? [...disturbed] : null
      const now = new Map(pods.map(pod => [pod.uid, pod]))
      for (const [uid, name] of idleRunners) {
        if (!ACTIVE.has(now.get(uid)?.pod.status.phase)) disturbed.add(`${name} (left)`)
        else if (!now.get(uid).idleRunner) disturbed.add(`${name} (took a job)`)
      }
      for (const pod of now.values()) {
        if (!baseline.has(pod.uid) && watched(...pod.name.split('/'))) disturbed.add(pod.name)
      }
      if (reconnecting && !disturbed.size) return null
      return [...disturbed]
    },
    close,
  }
}
