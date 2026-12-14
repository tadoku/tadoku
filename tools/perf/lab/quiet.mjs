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
const WARM_POOLS = new Set(['homelab-light', 'tadoku-ci'])
const ACTIVE = new Set(['Pending', 'Running'])
const POLL_MS = 10000
const WATCH_RESTARTS = 5

const sleep = ms => new Promise(done => setTimeout(done, ms))
const cpu = quantity => (/m$/.test(quantity) ? Number(quantity.slice(0, -1)) / 1000 : Number(quantity ?? 0))
const watched = (namespace, name) => namespace === RUNNER_NAMESPACE || LISTED.test(name) || DEV_NAMESPACE.test(namespace)

// Opens the window on the worker selected by lab.nodeSelector. The caller must hold the Lease and call close() from
// its exit trap before it releases the Lease; close() removes the label only while holdsLease() is true. Waits up to
// waitSeconds for the self-draining workloads to leave, then throws, with the label removed, if they did not or the
// worker has less than needCpu unrequested. check() returns what disturbed the window since it opened.
export async function openQuietWindow(lab, { waitSeconds, needCpu, holdsLease, log }) {
  const get = args => {
    const result = spawnSync('kubectl', ['--context', lab.context, ...args, '-o', 'json'],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`kubectl ${args.join(' ')}: ${result.stderr.trim()}`)
    return JSON.parse(result.stdout)
  }
  const selector = Object.entries(lab.nodeSelector).map(([key, value]) => `${key}=${value}`).join(',')
  const nodes = get(['get', 'nodes', '-l', selector]).items
  if (nodes.length !== 1) throw new Error(`expected one node labelled ${selector}, found ${nodes.length}`)
  const node = nodes[0].metadata.name
  const onNode = ['--field-selector', `spec.nodeName=${node}`]
  const label = value => spawnSync('kubectl', ['--context', lab.context, 'label', 'node', node, value,
    ...(value.endsWith('-') ? [] : ['--overwrite'])], { stdio: 'ignore' }).status === 0

  // Every watched Pod that binds to the worker from here on, even one that finishes between two checks.
  const disturbed = new Set()
  let baseline
  let watch
  let restarts = 0
  let open = true
  const startWatch = () => {
    watch = spawn('kubectl', ['--context', lab.context, 'get', 'pods', '-A', ...onNode, '--watch',
      '--output-watch-events', '-o',
      'jsonpath={.object.metadata.uid} {.object.metadata.namespace} {.object.metadata.name}{"\\n"}'],
    { stdio: ['ignore', 'pipe', 'ignore'] })
    createInterface({ input: watch.stdout }).on('line', line => {
      const [uid, namespace, name] = line.split(' ')
      if (baseline && watched(namespace, name) && !baseline.has(uid)) disturbed.add(`${namespace}/${name}`)
    })
    watch.on('exit', () => {
      if (!open) return
      if (++restarts > WATCH_RESTARTS) disturbed.add(`the Pod watch on ${node} (it kept failing)`)
      else startWatch()
    })
  }
  const close = () => {
    if (!open) return
    open = false
    watch?.kill()
    if (holdsLease() && !label(`${LABEL}-`)) log(`could not remove ${LABEL} from ${node}; remove it by hand`)
  }
  if (!label(`${LABEL}=true`)) {
    close()
    throw new Error(`could not label ${node} ${LABEL}=true`)
  }
  startWatch()

  // Every Pod on the worker, with whether it keeps the worker from being quiet: an active listed workload, or a
  // runner that is not an idle runner of a warm pool.
  const scan = () => {
    const runners = new Map(get(['-n', RUNNER_NAMESPACE, 'get', 'ephemeralrunners.actions.github.com']).items
      .map(runner => [runner.metadata.name, runner]))
    return get(['get', 'pods', '-A', ...onNode]).items.map(pod => {
      const { uid, namespace, name } = pod.metadata
      const runner = namespace === RUNNER_NAMESPACE ? runners.get(name) : undefined
      const idle = WARM_POOLS.has(runner?.metadata.labels?.['actions.github.com/scale-set-name']) &&
        runner.status?.phase === 'Running' && runner.status.ready === true &&
        !runner.status.jobRepositoryName && !runner.status.jobId
      const noisy = ACTIVE.has(pod.status.phase) && (LISTED.test(name) || (namespace === RUNNER_NAMESPACE && !idle))
      return { uid, name: `${namespace}/${name}`, pod, noisy, idleRunner: idle && ACTIVE.has(pod.status.phase) }
    })
  }

  let idleRunners
  try {
    const deadline = Date.now() + waitSeconds * 1000
    let pods = scan()
    while (pods.some(pod => pod.noisy) && Date.now() < deadline) {
      log(`waiting for ${pods.filter(pod => pod.noisy).map(pod => pod.name).join(', ')} to leave ${node}`)
      await sleep(POLL_MS)
      pods = scan()
    }
    const busy = pods.filter(pod => pod.noisy).map(pod => pod.name)
    if (busy.length) throw new Error(`${node} did not go quiet within ${waitSeconds} s: ${busy.join(', ')}`)
    baseline = new Set(pods.map(pod => pod.uid))
    idleRunners = new Map(pods.filter(pod => pod.idleRunner).map(pod => [pod.uid, pod.name]))

    const requested = pods.filter(({ pod }) => !['Succeeded', 'Failed'].includes(pod.status.phase))
      .flatMap(({ pod }) => [
        ...pod.spec.containers,
        ...(pod.spec.initContainers ?? []).filter(container => container.restartPolicy === 'Always'),
      ]).reduce((sum, container) => sum + cpu(container.resources?.requests?.cpu), 0)
    const free = cpu(get(['get', 'node', node]).status.allocatable.cpu) - requested
    if (free < needCpu) {
      throw new Error(`${node} has ${free.toFixed(2)} CPU unrequested in the quiet window; a run needs ${needCpu}`)
    }
    log(`${node} is quiet with ${free.toFixed(2)} CPU unrequested and ${idleRunners.size} idle runners`)
  } catch (error) {
    close()
    throw error
  }

  return {
    // Adds the idle runners that took a job or left (ARC deletes finished runners) to the watched Pods that arrived;
    // returns everything seen since the window opened.
    check() {
      const now = new Map(scan().map(pod => [pod.uid, pod]))
      for (const [uid, name] of idleRunners) {
        if (!ACTIVE.has(now.get(uid)?.pod.status.phase)) disturbed.add(`${name} (left)`)
        else if (!now.get(uid).idleRunner) disturbed.add(`${name} (took a job)`)
      }
      for (const pod of now.values()) {
        if (!baseline.has(pod.uid) && watched(...pod.name.split('/'))) disturbed.add(pod.name)
      }
      return [...disturbed]
    },
    close,
  }
}
