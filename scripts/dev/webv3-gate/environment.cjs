const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { workload, service, seed, apiNamespace } = require('./manifests.cjs')

const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: source, CANDIDATE: digest } = process.env
const [action, evidence] = process.argv.slice(2)
const owner = run + '/' + attempt
const components = ['api', 'worker']
const selector = 'tadoku.app/webv3-gate'
const filename = join(evidence, 'gate.json')
const lease = () => execFileSync(process.execPath, [join(__dirname, 'gate-lease.mjs'), 'assert'], { stdio: 'inherit' })
const image = part => {
  const value = readFileSync(join(evidence, part + '.image'), 'utf8').trim()
  if (!value.startsWith('registry-dev.lab/tadoku-dev-cli/webv3-gate-' + part + '@') ||
      !/@sha256:[a-f0-9]{64}$/.test(value)) throw new Error('Missing digest for ' + part)
  return value
}

function kube(namespace, args, body) {
  const output = execFileSync('kubectl', [
    '--context', 'homelab-talos-prod', '-n', namespace, '--request-timeout=15s', ...args, '-o', 'json',
  ], { input: body && JSON.stringify(body), timeout: 25000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  return output.trim() ? JSON.parse(output) : null
}

function apply(resource) {
  lease()
  return kube(resource.metadata.namespace, ['apply', '--server-side', '--field-manager=webv3-gate', '-f', '-'], resource)
}

async function waitFor(description, check, seconds) {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    lease()
    const result = check()
    if (result) return result
    await delay(2000)
  }
  throw new Error('Timed out waiting for ' + description)
}

function pods(namespace, match) {
  return kube(namespace, ['get', 'pods', '-l', match]).items
    .filter(p => !['Succeeded', 'Failed'].includes(p.status?.phase))
}

async function reset() {
  // Wait for old processes to exit, including terminating Pods. A lost
  // workflow can leave a reset Job running after GitHub ends its attempt.
  for (const part of components) apply(workload(part, image(part), source, owner, 0))
  await waitFor('the previous gate to drain', () => {
    const deployments = kube(apiNamespace, ['get', 'deployments', '-l', selector]).items
    return deployments.length === components.length && deployments.every(d =>
      d.metadata.generation === d.status?.observedGeneration && d.spec.replicas === 0 && !d.status?.replicas) &&
      pods(apiNamespace, selector).length === 0 &&
      kube('tdk-dev-data', ['get', 'jobs', '-l', selector + '=reset']).items.every(job =>
        job.status?.conditions?.some(c => ['Complete', 'Failed'].includes(c.type) && c.status === 'True'))
  }, 300)
  const job = seed(image('tenant'), source, owner)
  lease()
  const created = kube(job.metadata.namespace, ['create', '-f', '-'], job)
  await waitFor('six fresh tenants', () => {
    const current = kube(job.metadata.namespace, ['get', 'job', job.metadata.name])
    if (current.metadata.uid !== created.metadata.uid || current.status?.failed ||
        current.status?.conditions?.some(c => c.type === 'Failed' && c.status === 'True')) {
      throw new Error('Tenant reset failed or changed')
    }
    return current.status?.conditions?.some(c => c.type === 'Complete' && c.status === 'True')
  }, 260)
}

function snapshot(part) {
  const base = part === 'frontend-webv3'
  const namespace = base ? 'tdk-dev-frontend-webv3' : apiNamespace
  const name = base ? part : 'webv3-gate-' + part
  const deployment = kube(namespace, ['get', 'deployment', name])
  const { spec, status, metadata } = deployment
  const count = spec.replicas
  const container = base ? part : 'tadoku-' + part
  const reference = spec.template.spec.containers.find(c => c.name === container)?.image
  if (!base && (metadata.annotations?.['tadoku.app/gate-owner'] !== owner ||
      metadata.annotations?.['tadoku.app/revision'] !== source || count !== 1 || reference !== image(part))) {
    throw new Error(name + ' belongs to a different release')
  }
  if (!count || metadata.generation !== status?.observedGeneration ||
      !['replicas', 'readyReplicas', 'updatedReplicas', 'availableReplicas'].every(k => status[k] === count) ||
      !reference?.endsWith('@' + (base ? digest : image(part).split('@')[1]))) return null
  const running = pods(namespace, base ? 'app=frontend-webv3' : selector + '=' + part)
  if (running.length !== count) return null
  const instances = []
  for (const pod of running) {
    const current = pod.status.containerStatuses?.find(c => c.name === container)
    if (pod.metadata.deletionTimestamp || !current?.ready || !current.containerID ||
        !current.imageID?.endsWith('@' + reference.split('@')[1])) return null
    if (!base && pod.metadata.annotations?.['tadoku.app/gate-owner'] !== owner) return null
    instances.push({ uid: pod.metadata.uid, container: current.containerID, restarts: current.restartCount })
  }
  return { uid: metadata.uid, generation: metadata.generation, reference,
    instances: instances.sort((a, b) => a.uid.localeCompare(b.uid)) }
}

function state() {
  const workloads = [...components, 'frontend-webv3'].map(snapshot)
  if (!workloads.every(Boolean)) return null
  const target = kube(apiNamespace, ['get', 'service', service.metadata.name])
  if (target.spec.selector?.[selector] !== 'api' || Object.keys(target.spec.selector).length !== 1 ||
      !target.spec.ports.some(p => p.port === 80 && p.targetPort === 'http')) throw new Error('Unexpected gate Service')
  return { source, owner, digest, workloads, service: target.metadata.uid }
}

async function main() {
  lease()
  if (action === 'prepare') {
    await reset()
    apply(service)
    for (const part of components) apply(workload(part, image(part), source, owner, 1))
    const before = await waitFor('the pinned Webv3, API and worker pods', state, 600)
    lease()
    writeFileSync(filename, JSON.stringify(before) + '\n')
  } else if (action === 'verify') {
    const before = readFileSync(filename, 'utf8').trim()
    const after = state()
    if (!after || JSON.stringify(after) !== before) throw new Error('Gate changed during the suite')
    lease()
  } else {
    throw new Error('Expected prepare or verify')
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
