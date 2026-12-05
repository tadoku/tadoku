// Checks the GitHub Actions workflows' security and release rules. Each finding names its rule ID.
// Run: node tools/ci/workflowpolicy.mjs [workflow directory, default .github/workflows]
// Needs `pnpm install` in frontend/ for the YAML parser. Tests: node --test tools/ci/workflowpolicy*.test.mjs
//
// ops-1    verify-bazel-wrapper.yaml runs on every pull request, so a new hosted runner image is caught on the next one.
// ops-2    build-bazel.yaml regenerates the OpenAPI bundle and Go code unconditionally and fails on a diff.
// ops-9    A step that pushes a latest or prod tag, or Bazel's release images, runs only on main; off main, a push
//          uses only the commit tag.
// ops-10   Webv3's prod tag moves only to the digest the release gate tested.
// ops-86   pr-branch.yaml's authorize job uses no action and has only pull-requests and issues write.
// ops-87   No run or github-script script contains a ${{ }} expression; pass values through env.
// ops-88   Workflows reachable from pull_request_target use only allowlisted actions, with caching off.
// ops-89   Secrets and github.token reach steps only: none in workflow or job env, no secrets: inherit or
//          toJSON(secrets).
// ops-92   Only the deploy, teardown and reconcile jobs use tadoku-prod-branch and environment prod-branch; teardown and
//          reconcile check out main; the called deploy and teardown run only from pr-branch.yaml, which runs only
//          from main.
// ops-94   Teardown checks out main and cannot write packages.
// ops-95   The reconciler has no schedule, never runs dev cleanup, passes --owner gh to dev and switches only to
//          pr-$pr branches.
// ops-145  Only Webv3's gate job, on main and checking out its own commit, runs on tadoku-release-gate.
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
// A dev command anywhere on a script line; echo, printf and comment lines are prose.
const DEV = /(?<![\w.-])dev\s+([a-z-]+)((?:(?!(?<![\w.-])dev\s+[a-z-]).)*)/g
const PROSE = /^(#|echo\b|printf\b)/
// Actions allowed in workflows reachable from pull_request_target; none of them saves a cache when configured as
// ops-88 requires.
const PR_TARGET_ACTIONS = new Set(['actions/checkout', 'actions/setup-go', 'bazel-contrib/setup-bazel', 'docker/login-action'])
const PUSH =
  /\bdocker\s+(?:image\s+)?push\b|\bimagetools\s+create\b|(?:^|[;&|(]|\$\()\s*\S*publish-image\.sh\b|\bbazel\s+run\b.*\bpush|\b(?:docker|buildx)\s+(?:buildx\s+)?(?:build|bake)\b.*(?:--push\b|type=registry|push=true)/m
const RELEASE_TAG = /(?::|--tag[ =]+)["']?(?:latest|prod)\b/
const PROD_TAG = /(?::|--tag[ =]+)["']?prod\b/

const dir = resolve(process.argv[2] ?? '.github/workflows')
const findings = []
const fail = (where, rule, message) => findings.push(`${where}: ${rule}: ${message}`)

const files = readdirSync(dir).filter((file) => /\.ya?ml$/.test(file))
const sources = Object.fromEntries(files.map((file) => [file, readFileSync(join(dir, file), 'utf8')]))
const workflows = Object.fromEntries(files.map((file) => [file, YAML.parse(sources[file])]))
const triggers = (wf) => (typeof wf.on === 'string' ? [wf.on] : Array.isArray(wf.on) ? wf.on : Object.keys(wf.on ?? {}))
const jobs = (wf) => Object.entries(wf.jobs ?? {})
const steps = (job) => job.steps ?? []
// A run script with backslash line continuations joined.
const script = (step) => text(step.run).replace(/\\\n\s*/g, ' ')
const text = (value) => (value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value))
const condition = (value) => text(value).replace(/^\s*\$\{\{|\}\}\s*$/g, '')
// Whether `conjunct` must hold for the condition to hold: it is a top-level && term and there is no top-level ||.
function requires(value, conjunct) {
  let top = condition(value).replace(/\(\)/g, '')
  while (/\([^()]*\)/.test(top)) top = top.replace(/\([^()]*\)/g, '_')
  return !top.includes('||') && top.split('&&').some((part) => part.trim() === conjunct.replace(/\(\)/g, ''))
}
const mainOnlyIf = (value) => requires(value, MAIN)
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
  PUSH.test(script(step)) || (/^docker\/(build-push|bake)-action@/.test(step.uses ?? '') && !['undefined', 'false'].includes(String(step.with?.push)))

// Workflows that pull_request_target runs, directly or through local reusable workflow calls, from main's code.
const prTarget = new Set(files.filter((file) => triggers(workflows[file]).includes('pull_request_target')))
for (const file of prTarget) {
  for (const [, job] of jobs(workflows[file] ?? {})) {
    const local = /^\.\/\.github\/workflows\/(.+)$/.exec(job.uses ?? '')?.[1]
    if (local) prTarget.add(local)
  }
}
// A secret, the job token or the whole github context, which holds the token.
const SECRET = /\bsecrets\s*[.[]|\bgithub\.token\b|toJSON\(\s*(?:secrets|github)\s*\)/i

for (const [file, wf] of Object.entries(workflows)) {
  if (/toJSON\(\s*secrets\s*\)/i.test(sources[file])) fail(file, 'ops-89', 'never pass all secrets with toJSON(secrets)')
  // Workflow-level env reaches every step.
  for (const [key, value] of Object.entries(wf.env ?? {})) {
    if (SECRET.test(text(value))) fail(file, 'ops-89', `workflow env ${key} holds a secret; set it on the steps that need it`)
  }
  for (const [name, job] of jobs(wf)) {
    const where = `${file} ${name}`
    const perms = permissions(wf, job)
    if (perms === undefined) fail(where, 'ops-150', 'declare the job token permissions at workflow or job level')
    if (writesPackages(perms) && !PACKAGE_WRITERS.has(where)) fail(where, 'ops-150', 'only the allowlisted publishing jobs may write packages')
    for (const [key, value] of Object.entries({ ...job.env, ...job.container?.env })) {
      if (SECRET.test(text(value))) fail(where, 'ops-89', `job env ${key} holds a secret; set it on the steps that need it`)
    }
    if (job.secrets === 'inherit') fail(where, 'ops-89', 'pass each secret by name, not secrets: inherit')
    // The whole job, so a label in a matrix or expression counts too.
    const runsOn = text(job)
    const environment = typeof job.environment === 'string' ? job.environment : job.environment?.name
    if (environment === 'prod-branch' && !PROD_BRANCH_JOBS.has(where)) fail(where, 'ops-92', 'only the deploy, teardown and reconcile jobs may use environment prod-branch')
    if (runsOn.includes('tadoku-prod-branch') && !PROD_BRANCH_JOBS.has(where)) fail(where, 'ops-92', 'only the deploy, teardown and reconcile jobs may run on tadoku-prod-branch')
    if (runsOn.includes('tadoku-release-gate') && where !== 'build-frontend-webv3.yaml gate') fail(where, 'ops-145', "only build-frontend-webv3.yaml's gate job may run on tadoku-release-gate")
    const called = /^\.\/\.github\/workflows\/(pr-branch-called-[^/]+)$/.exec(job.uses ?? '')
    if (called && file !== 'pr-branch.yaml') fail(where, 'ops-92', `only pr-branch.yaml may call ${called[1]}`)
    for (const [index, step] of steps(job).entries()) {
      const at = `${where} step ${step.name ?? index + 1}`
      if (/\$\{\{/.test(text(step.run) + text(step.with?.script))) fail(at, 'ops-87', 'pass the expression through env instead of writing it into the script')
      const release = /\bbazel\s+run\b.*\bpush/.test(script(step)) || RELEASE_TAG.test(script(step) + text(step.with)) ||
        Object.values({ ...wf.env, ...job.env, ...step.env }).some((value) => /^(latest|prod)$/.test(text(value)) || RELEASE_TAG.test(text(value)))
      const onMain = (mainOnlyIf(step.if) || mainOnly(wf, name)) && !prTarget.has(file)
      if (pushes(step) && release && !onMain) fail(at, 'ops-9', `push latest, prod or release images only under if: ${MAIN}`)
      // Off main, only the immutable commit tag: every --tag/-t, docker tag or push target and with.tags entry names
      // it, and no latest or prod word appears anywhere in the step.
      const unquote = (ref) => ref.replace(/^["']|["']$/g, '')
      const refs = [
        ...[...script(step).matchAll(/(?:--tag|-t)[ =]+(\S+)/g)].map((m) => m[1]),
        ...[...script(step).matchAll(/\bdocker\s+(?:image\s+)?push\s+(\S+)/g)].map((m) => m[1]),
        ...[...script(step).matchAll(/\bdocker\s+(?:image\s+)?tag\s+\S+\s+(\S+)/g)].map((m) => m[1]),
        ...text(step.with?.tags).split(/[\n,]/).map((tag) => tag.trim()).filter(Boolean),
      ].map(unquote)
      const commit = /(^|:)(\$\{?GITHUB_SHA\}?|\$\{\{\s*github\.sha\s*\}\})$/
      const words = script(step) + text(step.with) + text(step.env)
      if (pushes(step) && !onMain && (refs.some((ref) => !commit.test(ref)) || /\b(latest|prod)\b/.test(words))) {
        fail(at, 'ops-9', 'off main, push only the commit tag "$GITHUB_SHA"')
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
  const strict = (x) => !x.if && !x['continue-on-error']
  const runs = jobs(wrapper ?? {}).some(
    ([, job]) =>
      strict(job) &&
      /^(ubuntu|macos|windows)-/.test(text(job['runs-on'])) &&
      steps(job).some((s) => strict(s) && text(s.run).includes(`tools/ci/${check}`) && !text(s.run).includes('||')),
  )
  if (!runs) fail('verify-bazel-wrapper.yaml', 'ops-1', `run tools/ci/${check} on a GitHub-hosted runner, in a step and job with no if, || or continue-on-error`)
}

// ops-2
{
  const job = workflows['build-bazel.yaml']?.jobs?.build
  const step = steps(job ?? {}).find((s) => /\.\/scripts\/generate-openapi\.sh/.test(text(s.run)))
  // The generator and the diff are the script's first two commands, so neither can sit inside a shell condition.
  const [generate, line = ''] = text(step?.run).split('\n').map((l) => l.trim()).filter(Boolean)
  const args = /^git diff --exit-code -- (.*)$/.exec(line)?.[1] ?? ''
  const diff = generate !== './scripts/generate-openapi.sh' || args.includes('||') ? [] : args.split(/\s+/)
  const covered = ['services/tadoku-api/spec/openapi.yaml', 'services/tadoku-api/generated/openapi'].every((path) => diff.includes(path))
  if (!step || job.if || job['continue-on-error'] || step.if || step['continue-on-error'] || !covered) {
    fail('build-bazel.yaml build', 'ops-2', 'run ./scripts/generate-openapi.sh, then git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi, in one step with no if or continue-on-error')
  }
}

// ops-10
{
  const wf = workflows['build-frontend-webv3.yaml'] ?? { jobs: {} }
  const promote = wf.jobs.promote ?? {}
  const decided = steps(promote).findIndex(
    (s) => !s.if && !s['continue-on-error'] && /\$TESTED != "\$CANDIDATE"/.test(text(s.run)) && /^\s*exit 1\b/m.test(text(s.run)),
  )
  // Every gate step up to the one that outputs tested_digest must fail the job when it fails.
  const gate = wf.jobs.gate ?? {}
  const verify = /steps\.([\w-]+)\.outputs/.exec(text(gate.outputs?.tested_digest))?.[1]
  const last = steps(gate).findIndex((s) => s.id === verify)
  const lenient = (x) => x['continue-on-error'] || /\b(always|failure|cancelled)\(/.test(condition(x.if))
  const swallowed = (st) => st.if || st['continue-on-error'] || /webv3-release-gate\.sh.*\|\|/.test(script(st))
  if (last < 0 || lenient(gate) || steps(gate).slice(0, last + 1).some(swallowed)) {
    fail('build-frontend-webv3.yaml gate', 'ops-10', 'output tested_digest from a step, and let no step up to it be skipped or continue after a failure')
  }
  if (!steps(promote).some((st) => pushes(st) && PROD_TAG.test(script(st) + text(st.with)))) {
    fail('build-frontend-webv3.yaml promote', 'ops-10', 'tag prod in promote with a literal :prod, so this check can see it')
  }
  for (const [name, job] of jobs(wf)) {
    for (const [index, step] of steps(job).entries()) {
      const prodEnv = Object.values({ ...wf.env, ...job.env, ...step.env }).some((value) => text(value) === 'prod' || PROD_TAG.test(text(value)))
      if (!pushes(step) || !(PROD_TAG.test(script(step) + text(step.with)) || prodEnv)) continue
      const ok =
        name === 'promote' &&
        needs(promote).includes('gate') &&
        /needs\.gate\.outputs\.tested_digest/.test(text(promote.env?.TESTED)) &&
        decided >= 0 &&
        decided < index &&
        // A status function in the condition drops the implicit success(), so it must be stated.
        (!/\b(always|failure|cancelled|success)\(/.test(condition(step.if)) || requires(step.if, 'success()')) &&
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
for (const target of prTarget) {
  for (const [name, job] of jobs(workflows[target] ?? {})) {
    if (job.uses && !job.uses.startsWith('./')) fail(`${target} ${name}`, 'ops-88', 'call only local reusable workflows, which this check follows')
    for (const [index, step] of steps(job).entries()) {
      const at = `${target} ${name} step ${step.name ?? index + 1}`
      const uses = step.uses ?? ''
      const off = (key) => String(step.with?.[key]) === 'false'
      if (uses && !PR_TARGET_ACTIONS.has(uses.split('@')[0])) fail(at, 'ops-88', `${uses.split('@')[0]} is not on the allowlist of actions that save no cache`)
      if (/^bazel-contrib\/setup-bazel@/.test(uses) && !off('cache-save')) fail(at, 'ops-88', 'set cache-save: false')
      if (/^actions\/setup-go@/.test(uses) && !off('cache')) fail(at, 'ops-88', 'set cache: false')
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
    if (where !== 'pr-branch-called-deploy.yaml deploy' && steps(job ?? {}).some((st) => /^actions\/checkout@/.test(st.uses ?? '') && st.with?.ref !== 'main')) {
      fail(where, 'ops-92', 'check out ref: main; only the deploy job checks out the pull request')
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
      // Each dev call on the line, with its arguments up to the next command separator.
      for (const [, command, rest] of PROSE.test(line.trim()) ? [] : line.matchAll(DEV)) {
        const args = rest.split(/\|\||&&|[;|]/)[0]
        if (command === 'cleanup') fail(`pr-branch-reconcile.yaml ${name}`, 'ops-95', "never run dev cleanup; it removes every owner's expired routes")
        else if (command !== 'version' && !/(^|\s)--owner gh(\s|$)/.test(args)) fail(`pr-branch-reconcile.yaml ${name}`, 'ops-95', `pass --owner gh to dev ${command}`)
      }
    }
  }
}

// ops-145
{
  const wf = workflows['build-frontend-webv3.yaml']
  if (wf?.jobs?.gate && (!mainOnly(wf, 'gate') || triggers(wf).includes('pull_request_target'))) {
    fail('build-frontend-webv3.yaml gate', 'ops-145', `run only on main: needs a job whose if has ${MAIN}, with no status function`)
  }
  const own = (ref) => ref === undefined || /^\$\{\{\s*github\.sha\s*\}\}$/.test(ref)
  if (steps(wf?.jobs?.gate ?? {}).some((st) => /^actions\/checkout@/.test(st.uses ?? '') && !own(st.with?.ref))) {
    fail('build-frontend-webv3.yaml gate', 'ops-145', "check out the workflow's own commit: no ref, or ref: ${{ github.sha }}")
  }
}

if (findings.length) {
  console.error(findings.join('\n'))
  process.exit(1)
}
console.log(`workflow policy: ${Object.keys(workflows).length} workflows pass`)
