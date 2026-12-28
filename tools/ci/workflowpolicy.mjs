// Checks the GitHub Actions workflows' security and release rules. Each finding names its rule ID.
// Run: node tools/ci/workflowpolicy.mjs [workflow directory, default .github/workflows]
// Needs `pnpm install` in frontend/ for the YAML parser. Tests: node --test tools/ci/workflowpolicy*.test.mjs
//
// ops-1    verify-bazel-wrapper.yaml runs on a daily schedule (to catch hosted runner image drift) and on pull requests
//          touching Bazel wrapper inputs, with unconditional probes on a GitHub-hosted runner.
// ops-2    build-bazel.yaml regenerates the OpenAPI bundle and Go code unconditionally and fails on a diff.
// ops-9    A step that pushes a latest or prod tag, or Bazel's release images, runs only on main; off main, a push
//          uses only the commit tag.
// ops-10   Webv3's prod tag moves only to the published digest that the container journeys, the heap check and the
//          release gate all passed on.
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
// ops-145  Only Webv3's gate and shadow jobs, on main and checking out its own commit, runs on tadoku-release-gate.
// ops-150  Every job declares its token permissions; only the jobs below write packages or publish images.
// ops-2667 build-bazel.yaml's path filter covers every scripts/ and tools/ path its pull request steps name.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { checkBuildPaths } from './workflowpolicy_paths.mjs'
import { checkPrBranch } from './workflowpolicy_prbranch.mjs'

const YAML = createRequire(import.meta.url)('../../frontend/node_modules/yaml')

const gateJobs = new Set(['gate', 'prepare-shadow', 'shadow'].map(name => 'build-frontend-webv3.yaml ' + name))
const PACKAGE_WRITERS = new Set([
  'build-bazel.yaml build',
  'release-bazel.yaml release',
  'build-frontend-authv2.yaml publish',
  'build-frontend-paper-styleguide.yaml publish',
  'build-frontend-webv3.yaml publish',
  'build-frontend-webv3.yaml promote',
  'clean-branch-images.yaml clean',
  'pr-branch.yaml deploy',
  'pr-branch-called-deploy.yaml deploy',
])
const PROD_BRANCH_JOBS = new Set(['pr-branch-called-deploy.yaml deploy', 'pr-branch-called-teardown.yaml teardown', 'pr-branch-reconcile.yaml reconcile'])
const MAIN = "github.ref == 'refs/heads/main'"
const PUSH =
  /\bdocker\s+(?:image\s+)?push\b|\bimagetools\s+create\b|(?:^|[;&|(]|\$\()\s*\S*publish-image\.sh\b|\bbazel\s+run\b.*\bpush|\b(?:docker|buildx)\s+(?:buildx\s+)?(?:build|bake)\b.*(?:--push\b|(?:--output|-o)[ =]+\S*(?:type=registry|push=true))/m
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
const SECRET = /\bsecrets\s*[.[]|\bgithub\s*(?:\.\s*token\b|\[\s*['"]token['"]\s*\])|toJSON\(\s*(?:secrets|github)\s*\)/i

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
    if (runsOn.includes('tadoku-release-gate') && !gateJobs.has(where)) fail(where, 'ops-145', 'only Webv3 gates can run here')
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
        // A buildx registry output names its image with name=, possibly several comma-separated.
        ...[...script(step).matchAll(/(?:--output|-o)[ =]+(\S+)/g)].flatMap((m) => [...unquote(m[1]).matchAll(/name=([^,]+)/g)].map((n) => n[1])),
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
const wrapperSchedules = Array.isArray(wrapper?.on?.schedule) ? wrapper.on.schedule : []
const hasDailySchedule = wrapperSchedules.some((entry) => /^\S+\s+\S+\s+\*\s+\*\s+\*$/.test(String(entry?.cron ?? '').trim()))
const wrapperPr = wrapper?.on?.pull_request ?? {}
const wrapperPaths = Array.isArray(wrapperPr.paths) ? wrapperPr.paths : []
const wrapperCoversCore = ['tools/bazel', '.bazelversion', 'tools/ci/check_bazel_*.py', '.github/workflows/verify-bazel-wrapper.yaml']
  .every((path) => wrapperPaths.includes(path))
if (!wrapper || !triggers(wrapper).includes('pull_request') || !hasDailySchedule || wrapperPr.branches || wrapperPr.types || !wrapperCoversCore) {
  fail('verify-bazel-wrapper.yaml', 'ops-1', 'run on a daily schedule and on pull requests covering tools/bazel, .bazelversion, tools/ci/check_bazel_*.py and the workflow itself, with no branches or types filter')
}
for (const check of ['check_bazel_wrapper.py', 'check_bazel_publish.py']) {
  const strict = (x) => !x.if && !x['continue-on-error']
  const runs = jobs(wrapper ?? {}).some(
    ([, job]) =>
      // A needed job can be skipped on pull requests, which skips the probes too.
      strict(job) &&
      !job.needs &&
      /^(ubuntu|macos|windows)-/.test(text(job['runs-on'])) &&
      // The probe is the whole script, one command, so no shell condition, pipe or earlier exit can hide its status.
      steps(job).some((s) => strict(s) && new RegExp(`^python3 tools/ci/${check.replace('.', '\\.')}(?: [^|;&\n]*)?$`).test(text(s.run).trim())),
  )
  if (!runs) fail('verify-bazel-wrapper.yaml', 'ops-1', `run tools/ci/${check} on a GitHub-hosted runner, as a step's whole one-command script, in a step with no if or continue-on-error and a job with no if, continue-on-error or needs`)
}

// ops-2
{
  const job = workflows['build-bazel.yaml']?.jobs?.build
  const step = steps(job ?? {}).find((s) => /\.\/scripts\/generate-openapi\.sh/.test(text(s.run)))
  // The generator and the diff are the script's first two commands, so neither can sit inside a shell condition, and
  // the diff stands alone: without pipefail a pipe after it reports the pipe's status instead.
  const [generate, line = ''] = script(step ?? {}).split('\n').map((l) => l.trim()).filter(Boolean)
  const args = /^git diff --exit-code -- (.*)$/.exec(line)?.[1] ?? ''
  const diff = generate !== './scripts/generate-openapi.sh' || /[|;&]/.test(args) ? [] : args.split(/\s+/)
  const covered = ['services/tadoku-api/spec/openapi.yaml', 'services/tadoku-api/generated/openapi'].every((path) => diff.includes(path))
  if (!step || job.if || job['continue-on-error'] || step.if || step['continue-on-error'] || !covered) {
    fail('build-bazel.yaml build', 'ops-2', 'run ./scripts/generate-openapi.sh, then git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi, as its own command, in one step with no if or continue-on-error')
  }
}

// ops-10
{
  const wf = workflows['build-frontend-webv3.yaml'] ?? { jobs: {} }
  const promote = wf.jobs.promote ?? {}
  const published = '${{ needs.publish.outputs.digest }}'
  const calledFile = (name) => `build-frontend-webv3-called-${name}.yaml`
  if (
    text(promote.env?.CHECK) !== '${{ needs.check.result }}' ||
    text(promote.env?.HEAP) !== '${{ needs.heap.result }}' ||
    ['check', 'heap'].some((name) => text(wf.jobs[name]?.with?.digest) !== published || wf.jobs[name]?.uses !== `./.github/workflows/${calledFile(name)}`)
  ) {
    fail('build-frontend-webv3.yaml promote', 'ops-10', "let check and heap call their own workflow with the published digest, and pass their results to promote as CHECK and HEAP")
  }
  // Both checks pull that digest, build only without one, run their smoke script on it, and hide no failure.
  const pullsImage = 'docker pull "ghcr.io/tadoku/tadoku/frontend-webv3@$CANDIDATE"\ndocker tag "ghcr.io/tadoku/tadoku/frontend-webv3@$CANDIDATE" webv3:ci'
  const undrafted = "github.event_name != 'pull_request' || !github.event.pull_request.draft"
  for (const [name, smoke, when] of [
    ['check', 'smoke-webv3-image.mjs', undrafted],
    ['heap', 'smoke-webv3-heap.mjs', ''],
  ]) {
    const file = calledFile(name)
    const job = workflows[file]?.jobs?.[name] ?? {}
    if (text(job.env?.CANDIDATE) !== '${{ inputs.digest }}') fail(`${file} ${name}`, 'ops-10', 'set CANDIDATE to inputs.digest')
    const ran = steps(job).findIndex((s) => text(s.run).trim() === `node scripts/${smoke} webv3:ci` && condition(s.if).trim() === when)
    const pulled = steps(job).findIndex((s) => text(s.run).trim() === pullsImage && requires(s.if, "env.CANDIDATE != ''"))
    const builds = steps(job).filter((s) => /^docker\/(build-push|bake)-action@/.test(s.uses ?? '') || /\bdocker (buildx )?(build|bake)\b/.test(script(s)))
    if (pulled < 0 || ran < pulled || builds.some((s) => !requires(s.if, "env.CANDIDATE == ''"))) {
      fail(`${file} ${name}`, 'ops-10', `pull $CANDIDATE as webv3:ci, build only when it is empty, then run node scripts/${smoke} webv3:ci`)
    }
    if (job['continue-on-error'] || steps(job).some((s) => s['continue-on-error'])) {
      fail(`${file} ${name}`, 'ops-10', 'let no step continue after a failure; promote reads this job\'s result')
    }
  }
  const decided = steps(promote).findIndex(
    (s) => !s.if && !s['continue-on-error'] && text(s.run).includes('if [[ $CHECK != success || $HEAP != success ]]; then') && /\$GATE != success\b/.test(text(s.run)) && /\$TESTED != "\$CANDIDATE"/.test(text(s.run)) && /^\s*exit 1\b/m.test(text(s.run)),
  )
  // Every gate step up to the one that outputs tested_digest must fail the job when it fails.
  const gate = wf.jobs.gate ?? {}
  const last = steps(gate).findIndex((s) => s.id === 'verify')
  // tested_digest comes only from the verify step, which only webv3-release-gate.sh verify writes, through the gate's
  // output into promote's TESTED.
  const verifyRun = /^scripts\/webv3-release-gate\.sh verify [^|;&\n]*$/.test(text(steps(gate)[last]?.run).trim())
  const otherWrites = steps(gate).some((st, i) => i !== last && /tested_digest/.test(script(st)))
  if (
    text(gate.outputs?.tested_digest) !== '${{ steps.verify.outputs.tested_digest }}' ||
    text(promote.env?.TESTED) !== '${{ needs.gate.outputs.tested_digest }}' ||
    !verifyRun ||
    otherWrites
  ) {
    fail('build-frontend-webv3.yaml gate', 'ops-10', 'wire tested_digest only from step verify (scripts/webv3-release-gate.sh verify) through the gate output into TESTED')
  }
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
        ['check', 'heap', 'gate'].every((need) => needs(promote).includes(need)) &&
        decided >= 0 &&
        decided < index &&
        // A status function in the condition drops the implicit success(), so it must be stated.
        (!/\b(always|failure|cancelled|success)\(/.test(condition(step.if)) || requires(step.if, 'success()')) &&
        /@\$CANDIDATE\b/.test(text(step.run))
      if (!ok) fail(`build-frontend-webv3.yaml ${name}`, 'ops-10', 'tag prod only in promote, which needs check, heap and gate, after an unconditional step without continue-on-error that fails unless $CHECK, $HEAP and $GATE are success and $TESTED (the gate\'s tested_digest) equals $CANDIDATE, on $CANDIDATE')
    }
  }
}

checkPrBranch({ workflows, prTarget, fail, text, triggers, jobs, steps, writesPackages, PROD_BRANCH_JOBS })

checkBuildPaths({ workflows, fail, jobs, steps, script, requires, mainOnlyIf })

// ops-145
for (const where of gateJobs) {
  const [file, name] = where.split(' ')
  const wf = workflows[file]
  const job = wf?.jobs?.[name]
  if (!job) continue
  if (!mainOnly(wf, name) || prTarget.has(file)) fail(where, 'ops-145', 'gate jobs require main')
  if (steps(job).some(s => /^actions\/checkout@/.test(s.uses ?? '') && s.with?.ref !== undefined && !/^\$\{\{\s*github\.sha\s*\}\}$/.test(s.with.ref))) {
    fail(where, 'ops-145', "check out the workflow's own commit")
  }
  if (name !== 'gate' && (job['continue-on-error'] || /\b(always|cancelled|failure)\s*\(/i.test(job.if) ||
      ![MAIN, "github.event_name == 'workflow_dispatch'", 'inputs.shadow', 'inputs.dry_run', '!inputs.rebuild'].every(term => requires(job.if, term)))) {
    fail(where, 'ops-145', 'shadow jobs require a dry dispatch without rebuild')
  }
}

if (findings.length) {
  console.error(findings.join('\n'))
  process.exit(1)
}
console.log(`workflow policy: ${Object.keys(workflows).length} workflows pass`)
