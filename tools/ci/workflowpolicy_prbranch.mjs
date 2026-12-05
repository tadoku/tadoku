// The rules for the pull-request deploy workflows, pr-branch*.yaml: ops-86, ops-88, ops-92, ops-94 and ops-95, as
// listed in workflowpolicy.mjs, which calls checkPrBranch with the parsed workflows and its helpers.

// A dev command anywhere on a script line; echo, printf and comment lines are prose.
const DEV = /(?<![\w.-])dev\s+([a-z-]+)((?:(?!(?<![\w.-])dev\s+[a-z-]).)*)/g
const PROSE = /^(#|echo\b|printf\b)/
// Actions allowed in workflows reachable from pull_request_target; none of them saves a cache when configured as
// ops-88 requires.
const PR_TARGET_ACTIONS = new Set(['actions/checkout', 'actions/setup-go', 'bazel-contrib/setup-bazel', 'docker/login-action'])

export function checkPrBranch({ workflows, prTarget, fail, text, triggers, jobs, steps, writesPackages, PROD_BRANCH_JOBS }) {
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
}
