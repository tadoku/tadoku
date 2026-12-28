// Keep the runtime evidence requirement unless only standalone comments before Paper token declarations changed.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../frontend/packages/paper-ui/package.json', import.meta.url))
let ts
try {
  ts = require('typescript')
} catch (error) {
  // A local check may run before the frontend dependencies have been installed.
  if (error.code !== 'MODULE_NOT_FOUND') throw error
  console.error('TypeScript unavailable. Requiring evidence for all Paper changes. Run: cd frontend && pnpm --filter paper-ui install')
}

const compilerDirective = /^\/\/\/|@(?:ts-|jsx|internal\b)/i
const bundlerAnnotation = /^\/[*/]!|[@#](?:__\w+__|\s*source(?:Mapping)?URL\s*=)|@(?:vite-ignore|license|preserve)\b/i

function withoutDocs(path, blob) {
  const text = execFileSync('git', ['cat-file', 'blob', blob], { encoding: 'utf8' })
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest)
  if (file.parseDiagnostics.length) return text

  // Only inspect leading trivia. The same characters inside templates are visible output.
  let start = 0
  let code = ''
  for (const statement of file.statements) {
    for (const { pos, end } of ts.getLeadingCommentRanges(text, statement.pos) ?? []) {
      const line = text.lastIndexOf('\n', pos) + 1
      const next = text.indexOf('\n', end)
      if (next < 0 || text.slice(line, pos).trim() || text.slice(end, next).trim()) continue
      const comment = text.slice(pos, end)
      if (compilerDirective.test(comment) || bundlerAnnotation.test(comment)) continue
      code += text.slice(start, line)
      start = next + 1
    }
  }
  return code + text.slice(start)
}

const changes = JSON.parse(readFileSync(0, 'utf8'))
if (!changes.length) throw new Error('Expected Paper source changes')
const runtime = changes.filter(([path, before, after]) => !ts || withoutDocs(path, before) !== withoutDocs(path, after))
console.log(JSON.stringify(runtime.map(([path]) => path)))
