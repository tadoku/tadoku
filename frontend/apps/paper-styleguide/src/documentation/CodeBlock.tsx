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
    // Code renders in Paper's dark theme on every page so it stands apart from prose; raised lifts it off a dark canvas.
    <div data-theme="dark" className="min-w-0 bg-raised text-ink">
      <div className="flex flex-wrap items-center justify-end gap-x-3 border-b border-rule-subtle bg-code-header px-2">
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
        className="paper-code-block m-0 max-h-code max-w-full overflow-auto whitespace-pre p-4 font-mono text-fine leading-165 [&&_code]:wrap-normal [&_.token.comment]:text-muted [&_.token.keyword]:text-syntax-keyword [&_.token.tag]:text-syntax-keyword [&_.token.string]:text-syntax-string [&_.token.attr-value]:text-syntax-string [&_.token.function]:text-syntax-name [&_.token.class-name]:text-syntax-name [&_.token.number]:text-syntax-name [&_.token.attr-name]:text-syntax-attribute"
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
