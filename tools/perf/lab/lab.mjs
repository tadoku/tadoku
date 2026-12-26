// Runs one perf lab Job in tdk-perf and owns its whole lifecycle: take the Lease, sweep what an earlier run left,
// create the Job and the ConfigMap it reads, wait for its results, copy them out, delete the Job, and confirm the
// namespace holds nothing but its quota afterwards. The Job owns the ConfigMap and the Lease, so garbage collection
// removes them with it; its time-to-live and the Lease's duration clean up after a driver that died.
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openQuietWindow } from './quiet.mjs'

export const lab = {
  context: process.env.PERF_KUBE_CONTEXT || 'homelab-talos-prod',
  namespace: process.env.PERF_NAMESPACE || 'tdk-perf',
  registry: process.env.PERF_REGISTRY || 'registry-dev.lab',
  nodeSelector: { 'homelab.io/perf-lab': 'true' },
  lease: 'perf-lab',
  // How long a run waits for CI and other bursty work to leave the worker before it gives up.
  quietWaitSeconds: Number(process.env.PERF_QUIET_WAIT_SECONDS || 900),
}

// Objects Kubernetes itself keeps in every namespace, and the namespace's own quota.
const PERMANENT = new Set([
  'resourcequota/perf-lab',
  'configmap/kube-root-ca.crt',
  'serviceaccount/default',
])
const TTL_SECONDS = 600
const POLL_MS = 5000

const kubectl = (args, input) => execFileSync('kubectl', ['--context', lab.context, '-n', lab.namespace, ...args], {
  encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024,
})
const kubectlJSON = args => JSON.parse(kubectl([...args, '-o', 'json']))
const sleep = ms => new Promise(done => setTimeout(done, ms))
const log = message => console.error(`[lab] ${new Date().toISOString().slice(11, 19)} ${message}`)

// Every namespaced object a user can list, minus events, which expire on their own.
function inventory() {
  const kinds = execFileSync('kubectl', ['--context', lab.context, 'api-resources', '--verbs=list,delete',
    '--namespaced', '-o', 'name'], { encoding: 'utf8' }).split('\n').filter(k => k && !/^events(\.|$)/.test(k))
  const items = kubectlJSON(['get', kinds.join(','), '--ignore-not-found']).items ?? []
  return items.map(item => ({
    name: `${item.kind.toLowerCase()}/${item.metadata.name}`,
    ref: `${item.kind}${item.apiVersion.includes('/') ? `.${item.apiVersion.split('/')[0]}` : ''}/${item.metadata.name}`,
    owners: item.metadata.ownerReferences ?? [],
    item,
  })).filter(entry => !PERMANENT.has(entry.name))
}

function takeLease(runId, seconds) {
  const now = new Date()
  const lease = {
    apiVersion: 'coordination.k8s.io/v1', kind: 'Lease',
    metadata: { name: lab.lease, labels: { 'app.kubernetes.io/part-of': 'tadoku-perf' } },
    spec: { holderIdentity: runId, leaseDurationSeconds: seconds, acquireTime: now.toISOString().replace(/\.\d+Z$/, '.000000Z'),
      renewTime: now.toISOString().replace(/\.\d+Z$/, '.000000Z') },
  }
  const create = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'create', '-f', '-', '-o', 'json'],
    { input: JSON.stringify(lease), encoding: 'utf8' })
  if (create.status === 0) return JSON.parse(create.stdout)

  const held = kubectlJSON(['get', 'lease', lab.lease])
  const expires = Date.parse(held.spec?.renewTime) + held.spec?.leaseDurationSeconds * 1000
  if (!(expires <= Date.now())) {
    throw new Error(`perf lab busy: Lease ${lab.lease} held by ${held.spec?.holderIdentity} until ` +
      `${Number.isFinite(expires) ? new Date(expires).toISOString() : 'an unreadable time'}`)
  }
  log(`taking over expired Lease from ${held.spec.holderIdentity}`)
  lease.metadata.resourceVersion = held.metadata.resourceVersion
  return JSON.parse(kubectl(['replace', '-f', '-', '-o', 'json'], JSON.stringify(lease)))
}

const ownedBy = job => ({
  ownerReferences: [{ apiVersion: 'batch/v1', kind: 'Job', name: job.metadata.name, uid: job.metadata.uid,
    blockOwnerDeletion: true }],
})

// Refuses a namespace without the lab's quota, so a mistaken PERF_NAMESPACE creates and deletes nothing, and returns
// the CPU the quota allows a run.
function checkNamespace() {
  const quota = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'get', 'resourcequota/perf-lab',
    '-o', 'jsonpath={.spec.hard.limits\\.cpu}'], { encoding: 'utf8' })
  if (quota.status !== 0) {
    throw new Error(`${lab.namespace} has no resourcequota/perf-lab, so it is not a perf lab namespace`)
  }
  const cores = /m$/.test(quota.stdout) ? Number(quota.stdout.slice(0, -1)) / 1000 : Number(quota.stdout)
  if (!quota.stdout || !(cores > 0)) throw new Error(`resourcequota/perf-lab has no usable limits.cpu: ${quota.stdout}`)
  return cores
}

// The run's Pod as the kubelet left it: each container's state, the Pod's events, and each container's last log
// lines, read one container at a time so one that is gone does not hide the others.
function failureReport(runId) {
  const run = args => {
    const result = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, ...args], { encoding: 'utf8' })
    return `${result.stdout ?? ''}${result.stderr ?? ''}`
  }
  const list = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'get', 'pods', '-l',
    `tadoku.app/perf-run=${runId}`, '-o', 'json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  let pods
  try {
    pods = JSON.parse(list.stdout).items
  } catch {
    return `Could not list the run's Pod: ${list.stderr ?? list.error?.message}\n`
  }
  if (!pods.length) return 'The run\'s Pod is gone.\n'
  return pods.map(pod => {
    const statuses = [...(pod.status.initContainerStatuses ?? []), ...(pod.status.containerStatuses ?? [])]
    return [
      `Pod ${pod.metadata.name}: ${pod.status.phase} ${pod.status.reason ?? ''} ${pod.status.message ?? ''}`,
      ...statuses.map(s => {
        const [state, detail] = Object.entries(s.state ?? {})[0] ?? ['unknown', {}]
        return `  ${s.name}: ${state} ${detail.reason ?? ''} exit ${detail.exitCode ?? '-'} restarts ${s.restartCount}`
      }),
      '', run(['get', 'events', '--field-selector', `involvedObject.name=${pod.metadata.name}`,
        '--sort-by=.lastTimestamp']),
      ...statuses.map(s => `--- ${s.name}\n${run(['logs', pod.metadata.name, '-c', s.name, '--tail=40'])}`),
    ].join('\n')
  }).join('\n')
}

// Deletes everything an earlier run left behind, except this run's Lease, and returns what it deleted.
function sweep() {
  const leftovers = inventory().filter(entry => entry.name !== `lease/${lab.lease}`)
  for (const entry of leftovers) kubectl(['delete', entry.ref, '--ignore-not-found', '--timeout=120s'])
  return leftovers.map(entry => entry.name)
}

// True only while this run is the holder and the Lease has not expired, so a stalled driver never undoes the work of
// the run that took the Lease over.
function holdsLease(runId) {
  let result
  for (let attempt = 0; attempt < 3; attempt++) {
    result = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'get', 'lease', lab.lease,
      '--ignore-not-found', '-o', 'json'], { encoding: 'utf8' })
    if (result.status === 0) break
  }
  if (result.status !== 0 || !result.stdout) return false
  const { spec } = JSON.parse(result.stdout)
  return spec?.holderIdentity === runId && Date.parse(spec.renewTime) + spec.leaseDurationSeconds * 1000 > Date.now()
}

// Deletes the Lease if this run still holds it; garbage collection does the same once the Job that owns it is gone.
function releaseLease(runId) {
  if (holdsLease(runId)) {
    spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'delete', 'lease', lab.lease,
      '--ignore-not-found'], { stdio: 'ignore' })
  }
}

// Waits for garbage collection after the Job ends, then lists what remains.
async function leftoverCheck(jobName, timeoutMs = 300000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    let remaining
    try {
      remaining = inventory().map(entry => entry.name)
    } catch {
      remaining = ['unknown (could not list resources)']
    }
    if (!remaining.length) return []
    if (Date.now() >= deadline) {
      log(`leftovers after ${jobName}: ${remaining.join(', ')}`)
      return remaining
    }
    await sleep(POLL_MS)
  }
}

// pod is the Job's pod spec without volumes for the ConfigMap; files become /lab/<name> in every container that
// mounts the "lab" volume. The pod's main container signals results by writing /results/done and then keeps running
// until the driver deletes the Job. results lists the file names to copy into out/<name>. The run measures only in
// the worker's quiet window (quiet.mjs) and is discarded if CI work reached the worker during it. Returns { dir,
// finished, reason, files, sweep, leftovers }; it throws only when the namespace is not a lab or another run holds
// the lab.
export async function runInLab({ name, pod, files, results, out, deadlineSeconds }) {
  const runId = `${name}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
  if (!Number.isInteger(lab.quietWaitSeconds) || lab.quietWaitSeconds < 0) {
    throw new Error('PERF_QUIET_WAIT_SECONDS must be a whole number of seconds')
  }
  const dir = join(out, name)
  mkdirSync(dir, { recursive: true })
  const needCpu = checkNamespace()
  takeLease(runId, deadlineSeconds + TTL_SECONDS + lab.quietWaitSeconds + 300)
  const outcome = { runId, dir, finished: false, reason: '', files: [], sweep: [], leftovers: [] }
  let job
  let window
  let closeWindow
  let cleaned = false
  // Closes the window while the Lease is still there: deleting the Job lets garbage collection delete the Lease.
  const cleanup = wait => {
    if (cleaned) return
    cleaned = true
    closeWindow?.()
    if (job) {
      spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'delete', 'job', runId,
        '--cascade=background', '--ignore-not-found', `--wait=${wait}`], { stdio: 'ignore' })
    }
    releaseLease(runId)
  }
  const trap = () => cleanup(false)
  const onSignal = signal => process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[signal])
  process.on('exit', trap)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, onSignal)
  try {
    outcome.sweep = sweep()
    if (outcome.sweep.length) log(`swept ${outcome.sweep.join(', ')}`)
    window = await openQuietWindow(lab, {
      waitSeconds: lab.quietWaitSeconds, needCpu, holdsLease: () => holdsLease(runId),
      onOpen: close => { closeWindow = close }, log,
    })
    job = createJob(runId, pod, deadlineSeconds)
    log(`created Job ${runId}`)
    kubectl(['create', '-f', '-'], JSON.stringify({
      apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: runId, ...ownedBy(job) }, data: files,
    }))
    kubectl(['patch', 'lease', lab.lease, '--type=merge', '-p', JSON.stringify({ metadata: ownedBy(job) })])
    Object.assign(outcome, await collect(runId, results, dir, window))
  } catch (error) {
    outcome.reason = error.message
  } finally {
    if (!outcome.finished && job) {
      try {
        writeFileSync(join(dir, 'lab-failure.log'), failureReport(runId))
        outcome.reason += '; the Pod\'s state, events and last logs are in lab-failure.log'
      } catch (error) {
        outcome.reason += `; could not write lab-failure.log: ${error.message}`
      }
    }
    cleanup(true)
    process.off('exit', trap)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(signal, onSignal)
    outcome.leftovers = await leftoverCheck(runId)
  }
  return outcome
}

function createJob(runId, pod, deadlineSeconds) {
  return JSON.parse(kubectl(['create', '-f', '-', '-o', 'json'], JSON.stringify({
    apiVersion: 'batch/v1', kind: 'Job',
    metadata: { name: runId, labels: { 'app.kubernetes.io/part-of': 'tadoku-perf', 'tadoku.app/perf-run': runId } },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: deadlineSeconds,
      ttlSecondsAfterFinished: TTL_SECONDS,
      template: {
        metadata: { labels: { 'app.kubernetes.io/part-of': 'tadoku-perf', 'tadoku.app/perf-run': runId } },
        spec: {
          restartPolicy: 'Never',
          automountServiceAccountToken: false,
          enableServiceLinks: false,
          nodeSelector: lab.nodeSelector,
          terminationGracePeriodSeconds: 5,
          ...pod,
          volumes: [...(pod.volumes ?? []), { name: 'lab', configMap: { name: runId, defaultMode: 0o555 } }],
        },
      },
    },
  })))
}

// A finished run counts only once a window check after its results were written succeeded and found nothing.
async function collect(runId, results, out, window) {
  const discarded = disturbed => ({ reason: `discarded: ${disturbed.join(', ')} ran on the perf lab worker` })
  let failures = 0
  for (;;) {
    await sleep(POLL_MS)
    const disturbed = window.check()
    if (disturbed?.length) return discarded(disturbed)
    let job
    try {
      job = kubectlJSON(['get', 'job', runId])
      failures = 0
    } catch (error) {
      if (++failures > 3) throw error
      continue
    }
    const ended = (job.status.conditions ?? []).find(c => ['Failed', 'Complete'].includes(c.type) && c.status === 'True')
    if (ended?.type === 'Failed') return { reason: `Job failed: ${ended.reason} ${ended.message ?? ''}`.trim() }
    if (ended) return { reason: 'the main container exited before writing its results' }
    const done = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'exec', `job/${runId}`, '-c',
      'main', '--', 'test', '-f', '/results/done'], { stdio: 'ignore' })
    if (done.status !== 0) continue
    // Lets the Pod watch deliver what arrived while the checks above blocked.
    await sleep(1000)
    const final = window.check()
    if (final === null) continue
    if (final.length) return discarded(final)

    const files = []
    for (const file of results) {
      const copy = spawnSync('kubectl', ['--context', lab.context, '-n', lab.namespace, 'exec', `job/${runId}`, '-c',
        'main', '--', 'cat', `/results/${file}`], { maxBuffer: 1024 * 1024 * 1024 })
      if (copy.status !== 0) return { reason: `could not copy ${file}` }
      writeFileSync(join(out, file), copy.stdout)
      files.push(file)
    }
    return { finished: true, files }
  }
}
