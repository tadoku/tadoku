// The perf lab worker's quiet window, as the perf-window section of the homelab GitHub runner runbook defines it.
// While a run holds the Lease, the worker carries homelab.io/perf-quiet=true, which keeps new CI runners, media and
// maintenance jobs and development Pods off it. Pods already on the worker stay as steady background.
import { spawnSync } from 'node:child_process'

const LABEL = 'homelab.io/perf-quiet'
const RUNNER_NAMESPACE = 'github-runner'
// Self-draining workloads besides runners, by Pod name.
const LISTED = /^(media-worker|media-e2e-nightly|forgejo-mirror-sync|tadoku-pr-branch-reconcile|tadoku-webv3-canary-dispatch)-/
// Runner pools that keep an idle runner waiting; only theirs may stay on the worker.
const WARM_POOLS = new Set(['homelab-light', 'tadoku-ci'])
const POLL_MS = 10000

const sleep = ms => new Promise(done => setTimeout(done, ms))
const cpu = quantity => (/m$/.test(quantity) ? Number(quantity.slice(0, -1)) / 1000 : Number(quantity ?? 0))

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
  const label = value => spawnSync('kubectl', ['--context', lab.context, 'label', 'node', node, value,
    ...(value.endsWith('-') ? [] : ['--overwrite'])], { stdio: 'ignore' }).status === 0

  let open = true
  const close = () => {
    if (!open) return
    open = false
    if (holdsLease() && !label(`${LABEL}-`)) log(`could not remove ${LABEL} from ${node}; remove it by hand`)
  }
  if (!label(`${LABEL}=true`)) {
    close()
    throw new Error(`could not label ${node} ${LABEL}=true`)
  }

  // The active Pods on the worker that matter to the window: listed workloads, and runners with whether they are idle.
  const scan = () => {
    const runners = new Map(get(['-n', RUNNER_NAMESPACE, 'get', 'ephemeralrunners.actions.github.com']).items
      .map(runner => [runner.metadata.name, runner]))
    return get(['get', 'pods', '-A', '--field-selector', `spec.nodeName=${node}`]).items
      .filter(pod => ['Pending', 'Running'].includes(pod.status.phase))
      .flatMap(pod => {
        const name = `${pod.metadata.namespace}/${pod.metadata.name}`
        if (LISTED.test(pod.metadata.name)) return [{ name, uid: pod.metadata.uid, idle: false }]
        if (pod.metadata.namespace !== RUNNER_NAMESPACE) return []
        const runner = runners.get(pod.metadata.name)
        const idle = WARM_POOLS.has(runner?.metadata.labels?.['actions.github.com/scale-set-name']) &&
          runner.status?.phase === 'Running' && runner.status.ready === true &&
          !runner.status.jobRepositoryName && !runner.status.jobId
        return [{ name, uid: pod.metadata.uid, idle }]
      })
  }

  let idle
  try {
    const deadline = Date.now() + waitSeconds * 1000
    let pods = scan()
    while (pods.some(pod => !pod.idle) && Date.now() < deadline) {
      log(`waiting for ${pods.filter(pod => !pod.idle).map(pod => pod.name).join(', ')} to leave ${node}`)
      await sleep(POLL_MS)
      pods = scan()
    }
    const busy = pods.filter(pod => !pod.idle).map(pod => pod.name)
    if (busy.length) throw new Error(`${node} did not go quiet within ${waitSeconds} s: ${busy.join(', ')}`)
    idle = new Map(pods.map(pod => [pod.uid, pod.name]))

    const requested = get(['get', 'pods', '-A', '--field-selector', `spec.nodeName=${node}`]).items
      .filter(pod => !['Succeeded', 'Failed'].includes(pod.status.phase))
      .flatMap(pod => [
        ...pod.spec.containers,
        ...(pod.spec.initContainers ?? []).filter(container => container.restartPolicy === 'Always'),
      ]).reduce((sum, container) => sum + cpu(container.resources?.requests?.cpu), 0)
    const free = cpu(get(['get', 'node', node]).status.allocatable.cpu) - requested
    if (free < needCpu) {
      throw new Error(`${node} has ${free.toFixed(2)} CPU unrequested in the quiet window; a run needs ${needCpu}`)
    }
    log(`${node} is quiet with ${free.toFixed(2)} CPU unrequested and ${idle.size} idle runners`)
  } catch (error) {
    close()
    throw error
  }

  const disturbed = new Set()
  return {
    // Records what disturbed the window: an idle runner that took a job or left (ARC deletes finished runners), or
    // a runner or listed Pod that arrived. Returns everything seen since the window opened.
    check() {
      const pods = scan()
      const now = new Map(pods.map(pod => [pod.uid, pod]))
      for (const [uid, name] of idle) {
        if (!now.has(uid)) disturbed.add(`${name} (left)`)
        else if (!now.get(uid).idle) disturbed.add(`${name} (took a job)`)
      }
      for (const pod of pods) if (!idle.has(pod.uid)) disturbed.add(pod.name)
      return [...disturbed]
    },
    close,
  }
}
