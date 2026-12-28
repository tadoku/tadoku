import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const { GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_SHA: sha, CANDIDATE: digest } = process.env
const name = 'webv3-shared-gate'
const namespace = 'tdk-dev-routing'
const holder = `${run}/${attempt}`
const ownerPattern = /^[1-9][0-9]*\/[1-9][0-9]*$/
const annotations = { 'tadoku.app/revision': sha, 'tadoku.app/candidate': digest }
if (process.env.GITHUB_REPOSITORY !== 'tadoku/tadoku' || process.env.GITHUB_REF !== 'refs/heads/main' ||
    !ownerPattern.test(holder) || !/^[a-f0-9]{40}$/.test(sha) || !/^sha256:[a-f0-9]{64}$/.test(digest)) {
  throw new Error('A main workflow attempt, source revision and Webv3 digest are required')
}

function kubectl(args, input) {
  return execFileSync('kubectl', [
    '--context', 'homelab-talos-prod', '-n', namespace, '--request-timeout=15s', ...args,
  ], { encoding: 'utf8', input, timeout: 25000 })
}

function read() {
  const raw = kubectl(['get', 'lease', name, '--ignore-not-found', '-o', 'json'])
  if (!raw.trim()) return null
  const lease = JSON.parse(raw)
  if (!lease.metadata?.resourceVersion || lease.metadata.deletionTimestamp || lease.metadata.name !== name ||
      lease.metadata.namespace !== namespace || lease.kind !== 'Lease' || lease.spec?.holderIdentity == null) {
    throw new Error('Unexpected Webv3 gate lease')
  }
  return lease
}

function owned() {
  const lease = read()
  if (lease?.spec.holderIdentity !== holder ||
      Object.entries(annotations).some(([key, value]) => lease.metadata.annotations?.[key] !== value)) {
    throw new Error('This workflow attempt no longer owns the gate for this revision and digest')
  }
  return lease
}

// Use the attempt, not the latest run status. Never take a live owner's gate
// on a timer. A lost runner releases its slot once GitHub ends that attempt.
function completed(previous) {
  if (!ownerPattern.test(previous)) throw new Error('Malformed gate owner')
  const [id, number] = previous.split('/')
  const result = JSON.parse(execFileSync('gh', [
    'api', `repos/tadoku/tadoku/actions/runs/${id}/attempts/${number}`,
  ], { encoding: 'utf8', timeout: 15000 }))
  if (String(result.id) !== id || String(result.run_attempt) !== number ||
      result.path !== '.github/workflows/build-frontend-webv3.yaml') throw new Error('Cannot identify gate owner')
  return result.status === 'completed'
}

function checkSource() {
  const cwd = fileURLToPath(new URL('../../../', import.meta.url))
  execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', 'refs/heads/main'], { cwd, timeout: 30000 })
  execFileSync('git', ['diff', '--quiet', sha, 'FETCH_HEAD', '--', 'frontend', 'scripts/webv3-release-gate.sh',
    'scripts/dev/webv3-gate', '.github/actions/webv3-*', '.github/workflows/build-frontend-webv3*.yaml'], { cwd })
}

async function acquire() {
  const deadline = Date.now() + 12 * 60_000
  while (Date.now() < deadline) {
    const lease = read()
    const previous = lease?.spec.holderIdentity
    if (previous === holder) throw new Error('Duplicate gate preparation for this attempt')
    if (previous && !completed(previous)) {
      console.log(`Gate held by ${previous}. Waiting for its release.`)
      await delay(15000)
      continue
    }
    checkSource()
    const next = {
      apiVersion: 'coordination.k8s.io/v1', kind: 'Lease',
      metadata: { name, namespace, annotations, resourceVersion: lease?.metadata.resourceVersion },
      spec: { holderIdentity: holder },
    }
    // replace compares resourceVersion. Losing a race cannot admit a second owner.
    try {
      kubectl([lease ? 'replace' : 'create', '-f', '-'], JSON.stringify(next))
    } catch (error) {
      if (!/Error from server \((AlreadyExists|Conflict)\)/.test(error.stderr)) throw error
      // A different attempt won after read(). Check that owner's status
      // before trying again with the new resourceVersion.
      await delay(500)
      continue
    }
    owned()
    console.log(`Acquired gate for ${holder} on ${sha} at ${digest}`)
    return
  }
  throw new Error('Timed out waiting for the Webv3 gate owner')
}

switch (process.argv[2]) {
  case 'acquire':
    await acquire()
    break
  case 'assert':
    owned()
    break
  case 'release': {
    const lease = owned()
    lease.spec.holderIdentity = ''
    kubectl(['replace', '-f', '-'], JSON.stringify(lease))
    break
  }
  default:
    throw new Error('Expected acquire, assert or release')
}
