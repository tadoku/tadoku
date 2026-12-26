// The path-filter rule, ops-2667, as listed in workflowpolicy.mjs, which calls checkBuildPaths with the parsed
// workflows and its helpers.
import { statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
// A path under scripts/ or tools/, bare, as ./path or as a //Bazel label, but not the tail of a longer path.
const REPO_PATH = /(?<![\w./-])(?:\.\/|\/\/)?((?:scripts|tools)\/[\w./-]+)/g
// GitHub's filter syntax as far as this filter uses it: * stops at a slash, ** does not, and both match dotfiles.
const matches = (path, glob) =>
  new RegExp(`^${glob.replace(/[.+^$()|[\]{}\\?]/g, '\\$&').replace(/\*\*\/?|\*/g, (m) => (m === '*' ? '[^/]*' : m === '**' ? '.*' : '(?:.*/)?'))}$`).test(path)

// Entries apply in order, as on GitHub: a later ! entry takes a path out again.
const covered = (path, filter) => filter.reduce((on, glob) => (glob.startsWith('!') ? on && !matches(path, glob.slice(1)) : on || matches(path, glob)), false)

export function checkBuildPaths({ workflows, fail, jobs, steps, script, requires, mainOnlyIf }) {
  const wf = workflows['build-bazel.yaml']
  const pr = wf?.on?.pull_request ?? {}
  if (pr['paths-ignore']) fail('build-bazel.yaml', 'ops-2667', 'filter pull requests with paths, which this rule checks, not paths-ignore')
  // Without a filter the workflow starts for every pull request.
  if (wf && !pr.paths) return
  const filter = pr.paths ?? []
  // Pull requests never run a main-only step, or one that excludes them.
  const skipped = (value) => mainOnlyIf(value) || requires(value, "github.event_name != 'pull_request'")
  const named = new Set()
  for (const [, job] of jobs(wf ?? {})) {
    for (const step of steps(job)) {
      if (skipped(job.if) || skipped(step.if)) continue
      // A comment line names no command.
      for (const [, path] of script(step).replace(/^\s*#.*$/gm, '').matchAll(REPO_PATH)) named.add(path.replace(/[./]+$/, ''))
    }
  }
  // Anything else a script names, such as a path on the runner, is not a file of this repository.
  const found = [...named].map((path) => [path, statSync(join(root, path), { throwIfNoEntry: false })]).filter(([, stat]) => stat)
  if (!found.length) fail('build-bazel.yaml', 'ops-2667', 'found no step that names a path under scripts/ or tools/, so the path filter was not checked')
  for (const [path, stat] of found) {
    // A directory's entry has to reach its files at any depth, which dir/* and dir/*/** do not.
    const [samples, entry] = stat.isDirectory() ? [[`${path}/x`, `${path}/x/y`], `${path}/**`] : [[path], path]
    if (!samples.every((sample) => covered(sample, filter))) {
      fail('build-bazel.yaml', 'ops-2667', `on.pull_request.paths does not cover "${entry}": a step uses it, so a pull request that changes only it must start this workflow`)
    }
  }
}
