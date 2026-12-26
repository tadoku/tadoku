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

export function checkBuildPaths({ workflows, fail, jobs, steps, script, mainOnlyIf }) {
  const wf = workflows['build-bazel.yaml']
  const filter = wf?.on?.pull_request?.paths
  // Without a filter the workflow starts for every pull request.
  if (wf && !filter) return
  const named = new Set()
  for (const [, job] of jobs(wf ?? {})) {
    for (const step of steps(job)) {
      // Pull requests never run a main-only step.
      if (mainOnlyIf(job.if) || mainOnlyIf(step.if)) continue
      for (const [, path] of script(step).matchAll(REPO_PATH)) named.add(path.replace(/[./]+$/, ''))
    }
  }
  // Anything else a script names, such as a path on the runner, is not a file of this repository.
  const found = [...named].map((path) => [path, statSync(join(root, path), { throwIfNoEntry: false })]).filter(([, stat]) => stat)
  if (!found.length) fail('build-bazel.yaml', 'ops-2667', 'found no step that names a path under scripts/ or tools/, so the path filter was not checked')
  for (const [path, stat] of found) {
    const [sample, entry] = stat.isDirectory() ? [`${path}/x`, `${path}/**`] : [path, path]
    if (!filter.some((glob) => matches(sample, glob))) {
      fail('build-bazel.yaml', 'ops-2667', `add "${entry}" to on.pull_request.paths: a step uses it, so a pull request that changes only it must start this workflow`)
    }
  }
}
