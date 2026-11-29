import { Button, cn } from 'paper-ui'
import Prism from 'prismjs'
import 'prismjs/components/prism-jsx'
import 'prismjs/components/prism-typescript'
import 'prismjs/components/prism-tsx'
import 'prismjs/components/prism-bash'
import { useState, type ReactNode } from 'react'

function tokens(
  content: string | Prism.Token | (string | Prism.Token)[],
): ReactNode {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content.map((token, index) => (
      <span key={index}>{tokens(token)}</span>
    ))
  return (
    <span className={cn('token', content.type)}>{tokens(content.content)}</span>
  )
}

type CopyState = 'idle' | 'copied' | 'failed'

/** Highlighted source with a Copy code button. Give it a `key` that changes with the code to reset the copy status. */
export function CodeBlock({
  code,
  language = 'tsx',
  label,
}: {
  code: string
  language?: string
  label?: string
}) {
  const [copy, setCopy] = useState<CopyState>('idle')

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <div className="min-w-0 border border-rule bg-canvas">
      <div className="flex flex-wrap items-center justify-end gap-x-3 border-b border-rule-subtle px-2">
        <span role="status" className="text-metadata text-muted">
          {copy === 'copied'
            ? 'Code copied.'
            : copy === 'failed'
              ? 'Copy failed. Select the code and copy it manually.'
              : ''}
        </span>
        <Button variant="ghost" onClick={copyCode}>
          Copy code
        </Button>
      </div>
      <pre
        className="paper-code-block m-0 max-h-code max-w-full overflow-auto whitespace-pre p-4 font-mono text-fine leading-165 [&&_code]:text-ink [&&_code]:wrap-normal [&_.token.comment]:text-muted [&_.token.keyword]:text-action [&_.token.tag]:text-action [&_.token.string]:text-success [&_.token.attr-value]:text-success [&_.token.function]:text-link [&_.token.class-name]:text-link [&_.token.number]:text-link [&_.token.attr-name]:text-danger [&_.token.operator]:text-danger"
        tabIndex={0}
        aria-label={label}
      >
        <code>
          {tokens(
            Prism.tokenize(
              code,
              Prism.languages[language] ?? Prism.languages.tsx,
            ),
          )}
        </code>
      </pre>
    </div>
  )
}
