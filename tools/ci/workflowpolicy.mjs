// Checks the GitHub Actions workflows' security and release rules. Each finding names its rule ID.
// Run: node tools/ci/workflowpolicy.mjs [workflow directory, default .github/workflows]
// Needs `pnpm install` in frontend/ for the YAML parser. Tests: node --test tools/ci/workflowpolicy.test.mjs
//
// ops-1    verify-bazel-wrapper.yaml runs on every pull request, so a new hosted runner image is caught on the next one.
// ops-2    build-bazel.yaml regenerates the OpenAPI bundle and Go code unconditionally and fails on a diff.
// ops-9    A step that pushes a latest or prod tag, or Bazel's release images, runs only on main.
// ops-10   Webv3's prod tag moves only to the digest the release gate tested.
// ops-86   pr-branch.yaml's authorize job uses no action and has only pull-requests and issues write.
// ops-87   No run script contains a ${{ }} expression; pass values through env.
// ops-88   Nothing reachable from pull_request_target saves a cache or uploads an artifact.
// ops-89   Secrets reach steps only: none in workflow or job env, never secrets: inherit.
// ops-92   Only the deploy, teardown and reconcile jobs run on tadoku-prod-branch, in environment prod-branch; the
//          called deploy and teardown run only from pr-branch.yaml, which runs only from main.
// ops-94   Teardown checks out main and cannot write packages.
// ops-95   The reconciler has no schedule, never runs dev cleanup, passes --owner gh to dev and switches only to
//          pr-$pr branches.
// ops-145  Only Webv3's gate job, on main, runs on tadoku-release-gate.
// ops-150  Every job declares its token permissions; only the jobs below write packages or publish images.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const YAML = createRequire(import.meta.url)('../../frontend/node_modules/yaml')

const PACKAGE_WRITERS = new Set([
  'build-bazel.yaml build',
  'build-frontend-authv2.yaml publish',
  'build-frontend-paper-styleguide.yaml publish',
  'build-frontend-styleguide.yaml publish',
  'build-frontend-webv2.yaml publish',
  'build-frontend-webv3.yaml publish',
  'build-frontend-webv3.yaml promote',
  'clean-branch-images.yaml clean',
  'pr-branch.yaml deploy',
  'pr-branch-called-deploy.yaml deploy',
])
const PROD_BRANCH_JOBS = new Set(['pr-branch-called-deploy.yaml deploy', 'pr-branch-called-teardown.yaml teardown', 'pr-branch-reconcile.yaml reconcile'])
const MAIN = "github.ref == 'refs/heads/main'"
// A dev command at a command position: a line start, after $( or a separator, or after env -u NAME.
const DEV = /(?:^|\$\(|[;&|]\s*|\benv(?:\s+-u\s+\S+)+\s+)dev\s+([a-z-]+)(.*)/
const PUSH =
  /\bdocker\s+(?:image\s+)?push\b|\bimagetools\s+create\b|publish-image\.sh|\bbazel\s+run\b.*\bpush|\bbuildx\s+(?:build|bake)\b.*(?:--push\b|type=registry|push=true)/
const RELEASE_TAG = /(?::|--tag[ =]+)["']?(?:latest|prod)\b/

const dir = resolve(process.argv[2] ?? '.github/workflows')
const findings = []
const fail = (where, rule, message) => findings.push(`${where}: ${rule}: ${message}`)

const workflows = Object.fromEntries(
  readdirSync(dir)
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => [file, YAML.parse(readFileSync(join(dir, file), 'utf8'))]),
)
const triggers = (wf) => (typeof wf.on === 'string' ? [wf.on] : Array.isArray(wf.on) ? wf.on : Object.keys(wf.on ?? {}))
const jobs = (wf) => Object.entries(wf.jobs ?? {})
const steps = (job) => job.steps ?? []
const text = (value) => (value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value))
const condition = (value) => text(value).replace(/^\s*\$\{\{|\}\}\s*$/g, '')
// Whether a condition holds only on main: `github.ref == 'refs/heads/main'` is a top-level conjunct.
function mainOnlyIf(value) {
  let top = condition(value)
  while (/\([^()]*\)/.test(top)) top = top.replace(/\([^()]*\)/g, '_')
  return !top.includes('||') && top.split('&&').some((part) => part.trim() === MAIN)
}
const needs = (job) => [job.needs ?? []].flat()
// A job runs only on main when its condition says so, or when it needs a job that does and no status function
// (always, cancelled, failure) lets it run after that job was skipped.
function mainOnly(wf, name, seen = new Set()) {
  const job = wf.jobs[name]
  if (!job || seen.has(name)) return false
  if (mainOnlyIf(job.if)) return true
  if (/\b(always|cancelled|failure)\(/.test(condition(job.if))) return false
  return needs(job).some((need) => mainOnly(wf, need, new Set([...seen, name])))
}
const permissions = (wf, job) => job.permissions ?? wf.permissions
const writesPackages = (perms) => perms === 'write-all' || perms?.packages === 'write'
const pushes = (step) =>
  PUSH.test(text(step.run)) || (/^docker\/build-push-action@/.test(step.uses ?? '') && String(step.with?.push) === 'true')

for (const [file, wf] of Object.entries(workflows)) {
  // Workflow-level env reaches every step.
  for (const [key, value] of Object.entries(wf.env ?? {})) {
    if (/\bsecrets\./.test(text(value))) fail(file, 'ops-89', `workflow env ${key} holds a secret; set it on the steps that need it`)
  }
  for (const [name, job] of jobs(wf)) {
    const where = `${file} ${name}`
    const perms = permissions(wf, job)
    if (perms === undefined) fail(where, 'ops-150', 'declare the job token permissions at workflow or job level')
    if (writesPackages(perms) && !PACKAGE_WRITERS.has(where)) fail(where, 'ops-150', 'only the allowlisted publishing jobs may write packages')
    for (const [key, value] of Object.entries(job.env ?? {})) {
      if (/\bsecrets\./.test(text(value))) fail(where, 'ops-89', `job env ${key} holds a secret; set it on the steps that need it`)
    }
    if (job.secrets === 'inherit') fail(where, 'ops-89', 'pass each secret by name, not secrets: inherit')
    const runsOn = text(job['runs-on'])
    if (runsOn.includes('tadoku-prod-branch') && !PROD_BRANCH_JOBS.has(where)) fail(where, 'ops-92', 'only the deploy, teardown and reconcile jobs may run on tadoku-prod-branch')
    if (runsOn.includes('tadoku-release-gate') && where !== 'build-frontend-webv3.yaml gate') fail(where, 'ops-145', "only build-frontend-webv3.yaml's gate job may run on tadoku-release-gate")
    const called = /^\.\/\.github\/workflows\/(pr-branch-called-[^/]+)$/.exec(job.uses ?? '')
    if (called && file !== 'pr-branch.yaml') fail(where, 'ops-92', `only pr-branch.yaml may call ${called[1]}`)
    for (const [index, step] of steps(job).entries()) {
      const at = `${where} step ${step.name ?? index + 1}`
      if (/\$\{\{/.test(text(step.run))) fail(at, 'ops-87', 'pass the expression through env instead of writing it into the script')
      const release = /\bbazel\s+run\b.*\bpush/.test(text(step.run)) || RELEASE_TAG.test(text(step.run) + text(step.with)) ||
        /^(latest|prod)$/m.test(Object.values({ ...wf.env, ...job.env, ...step.env }).map(text).join('\n'))
      if (pushes(step) && release && (!(mainOnlyIf(step.if) || mainOnly(wf, name)) || triggers(wf).includes('pull_request_target'))) {
        fail(at, 'ops-9', `push latest, prod or release images only under if: ${MAIN}`)
      }
      if (pushes(step) && !writesPackages(perms)) fail(at, 'ops-150', 'publishes an image outside the allowlisted publishing jobs')
    }
  }
}

// ops-1
const wrapper = workflows['verify-bazel-wrapper.yaml']
if (!wrapper || !triggers(wrapper).includes('pull_request') || Object.keys(wrapper.on.pull_request ?? {}).length) {
  fail('verify-bazel-wrapper.yaml', 'ops-1', 'run on every pull request, with no paths, branches or types filter')
}
for (const check of ['check_bazel_wrapper.py', 'check_bazel_publish.py']) {
  const runs = jobs(wrapper ?? {}).some(([, job]) => !job.if && steps(job).some((s) => !s.if && text(s.run).includes(`tools/ci/${check}`)))
  if (!runs) fail('verify-bazel-wrapper.yaml', 'ops-1', `run tools/ci/${check} in a step and job with no if`)
}

// ops-2
{
  const job = workflows['build-bazel.yaml']?.jobs?.build
  const step = steps(job ?? {}).find((s) => /\.\/scripts\/generate-openapi\.sh/.test(text(s.run)))
  const diff = /git diff --exit-code -- (.*)/.exec(text(step?.run))?.[1].split(/\s+/) ?? []
  const covered = ['services/tadoku-api/spec/openapi.yaml', 'services/tadoku-api/generated/openapi'].every((path) => diff.includes(path))
  if (!step || job.if || step.if || step['continue-on-error'] || !covered) {
    fail('build-bazel.yaml build', 'ops-2', 'run ./scripts/generate-openapi.sh, then git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi, in one step with no if or continue-on-error')
  }
}

// ops-10
{
  const wf = workflows['build-frontend-webv3.yaml'] ?? { jobs: {} }
  const promote = wf.jobs.promote ?? {}
  const decided = steps(promote).findIndex(
    (s) => !s.if && !s['continue-on-error'] && /\$TESTED != "\$CANDIDATE"/.test(text(s.run)) && /exit 1/.test(text(s.run)),
  )
  for (const [name, job] of jobs(wf)) {
    for (const [index, step] of steps(job).entries()) {
      if (!pushes(step) || !/:prod\b/.test(text(step.run) + text(step.with))) continue
      const ok =
        name === 'promote' &&
        needs(promote).includes('gate') &&
        /needs\.gate\.outputs\.tested_digest/.test(text(promote.env?.TESTED)) &&
        decided >= 0 &&
        decided < index &&
        !/\b(always|failure)\(/.test(condition(step.if)) &&
        /@\$CANDIDATE\b/.test(text(step.run))
      if (!ok) fail(`build-frontend-webv3.yaml ${name}`, 'ops-10', 'tag prod only in promote, which needs gate, after an unconditional step without continue-on-error that fails unless $TESTED (the gate\'s tested_digest) equals $CANDIDATE, on $CANDIDATE')
    }
  }
}

// ops-86
{
  const authorize = workflows['pr-branch.yaml']?.jobs?.authorize
  const perms = authorize?.permissions ?? {}
  if (!authorize || JSON.stringify(Object.entries(perms).sort()) !== JSON.stringify([['issues', 'write'], ['pull-requests', 'write']])) {
    fail('pr-branch.yaml authorize', 'ops-86', 'permissions must be exactly pull-requests: write and issues: write')
  }
  if (steps(authorize ?? {}).some((s) => s.uses)) fail('pr-branch.yaml authorize', 'ops-86', 'use no action: no checkout, cache or other uses')
}

// ops-88: pull_request_target workflows and the workflows they call.
for (const [file, wf] of Object.entries(workflows)) {
  if (!triggers(wf).includes('pull_request_target')) continue
  const reached = new Set([file])
  for (const target of reached) {
    for (const [, job] of jobs(workflows[target] ?? {})) {
      const local = /^\.\/\.github\/workflows\/(.+)$/.exec(job.uses ?? '')?.[1]
      if (local) reached.add(local)
    }
  }
  for (const target of reached) {
    for (const [name, job] of jobs(workflows[target] ?? {})) {
      for (const [index, step] of steps(job).entries()) {
        const at = `${target} ${name} step ${step.name ?? index + 1}`
        const uses = step.uses ?? ''
        const off = (key) => String(step.with?.[key]) === 'false'
        if (/^actions\/(upload-artifact|cache)\b/.test(uses)) fail(at, 'ops-88', `${uses.split('@')[0]} is not allowed`)
        if (/^bazel-contrib\/setup-bazel@/.test(uses) && !off('cache-save')) fail(at, 'ops-88', 'set cache-save: false')
        if (/^actions\/setup-go@/.test(uses) && !off('cache')) fail(at, 'ops-88', 'set cache: false')
        if (/^actions\/setup-(node|python|java)@/.test(uses) && step.with?.cache) fail(at, 'ops-88', 'remove cache')
      }
    }
  }
}

// ops-92
{
  const caller = workflows['pr-branch.yaml']
  const target = caller?.on?.pull_request_target
  if (!caller || triggers(caller).join() !== 'pull_request_target' || [target?.branches ?? []].flat().join() !== 'main') {
    fail('pr-branch.yaml', 'ops-92', 'trigger only on pull_request_target with branches: [main], so it always runs main')
  }
  for (const where of PROD_BRANCH_JOBS) {
    const [file, name] = where.split(' ')
    const wf = workflows[file]
    const job = wf?.jobs?.[name]
    const environment = typeof job?.environment === 'string' ? job.environment : job?.environment?.name
    if (!job || text(job['runs-on']) !== 'tadoku-prod-branch' || environment !== 'prod-branch') {
      fail(where, 'ops-92', 'run on tadoku-prod-branch in environment prod-branch')
    }
    if (file.startsWith('pr-branch-called-') && wf && triggers(wf).join() !== 'workflow_call') {
      fail(file, 'ops-92', 'trigger only on workflow_call, from pr-branch.yaml')
    }
  }
}

// ops-94
{
  if (writesPackages(workflows['pr-branch.yaml']?.jobs?.teardown?.permissions)) fail('pr-branch.yaml teardown', 'ops-94', 'teardown must not write packages')
  for (const [name, job] of jobs(workflows['pr-branch-called-teardown.yaml'] ?? {})) {
    if (writesPackages(job.permissions)) fail(`pr-branch-called-teardown.yaml ${name}`, 'ops-94', 'teardown must not write packages')
    for (const step of steps(job)) {
      if (/^actions\/checkout@/.test(step.uses ?? '') && step.with?.ref !== 'main') {
        fail(`pr-branch-called-teardown.yaml ${name}`, 'ops-94', 'check out ref: main')
      }
    }
  }
}

// ops-95
{
  const wf = workflows['pr-branch-reconcile.yaml']
  if (!wf || triggers(wf).join() !== 'workflow_dispatch') fail('pr-branch-reconcile.yaml', 'ops-95', 'trigger only on workflow_dispatch; the homelab CronJob dispatches it')
  for (const [name, job] of jobs(wf ?? {})) {
    for (const line of steps(job).flatMap((s) => text(s.run).split('\n'))) {
      if (/\bgit\s+(switch|checkout)\b/.test(line) && !line.includes('"pr-$pr"')) {
        fail(`pr-branch-reconcile.yaml ${name}`, 'ops-95', 'switch only to the branch "pr-$pr" before running dev')
      }
      const dev = DEV.exec(line.trim())
      if (!dev || dev[1] === 'version') continue
      if (dev[1] === 'cleanup') fail(`pr-branch-reconcile.yaml ${name}`, 'ops-95', 'never run dev cleanup; it removes every owner\'s expired routes')
      else if (!/--owner gh\b/.test(dev[2])) fail(`pr-branch-reconcile.yaml ${name}`, 'ops-95', `pass --owner gh to dev ${dev[1]}`)
    }
  }
}

// ops-145
{
  const wf = workflows['build-frontend-webv3.yaml']
  if (wf?.jobs?.gate && (!mainOnly(wf, 'gate') || triggers(wf).includes('pull_request_target'))) {
    fail('build-frontend-webv3.yaml gate', 'ops-145', `run only on main: needs a job whose if has ${MAIN}, with no status function`)
  }
}

if (findings.length) {
  console.error(findings.join('\n'))
  process.exit(1)
}
console.log(`workflow policy: ${Object.keys(workflows).length} workflows pass`)
