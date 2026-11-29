import { EditorView, basicSetup } from 'codemirror'
import { EditorState, type Extension } from '@codemirror/state'
import { placeholder as placeholderText } from '@codemirror/view'
import { html } from '@codemirror/lang-html'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { useEffect, useRef } from 'react'

const languageExtensions: Record<'html' | 'markdown', Extension> = {
  html: html(),
  markdown: markdown({ codeLanguages: languages }),
}

// CodeMirror styles itself through this theme; the colours read Paper's tokens so both appearances follow.
const paperTheme = EditorView.theme({
  '&': { border: '1px solid var(--color-field-edge)', backgroundColor: 'var(--color-field)', color: 'var(--color-ink)', minHeight: '28rem' },
  '&.cm-focused': { outline: '2px solid var(--color-focus)', outlineOffset: '-1px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontSize: '0.875rem' },
  '.cm-content': { minHeight: '27rem', caretColor: 'var(--color-ink)' },
  '.cm-gutters': { backgroundColor: 'var(--color-paper)', color: 'var(--color-muted)', borderRight: '1px solid var(--color-rule-subtle)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--color-neutral-hover)' },
})

/**
 * A source editor for CMS HTML or Markdown. It owns the document while mounted and reports every change; a `value`
 * that differs from the document, such as after Format, replaces it. The default export lets editors load it lazily.
 */
export default function CodeEditor({ value, onChange, format, label, placeholder }: {
  value: string
  onChange: (value: string) => void
  format: 'html' | 'markdown'
  label: string
  placeholder?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef({ value, onChange })

  // oxlint-disable-next-line paper/no-effect -- Give CodeMirror's callbacks the latest props without recreating it.
  useEffect(() => {
    latest.current = { value, onChange }
  })

  // oxlint-disable-next-line paper/no-effect -- CodeMirror is an imperative widget that must mount into the DOM.
  useEffect(() => {
    const editor = new EditorView({
      parent: container.current!,
      state: EditorState.create({
        doc: latest.current.value,
        extensions: [
          basicSetup,
          languageExtensions[format],
          paperTheme,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          ...(placeholder ? [placeholderText(placeholder)] : []),
          EditorView.updateListener.of(update => {
            if (update.docChanged) latest.current.onChange(update.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = null
    }
  }, [format, label, placeholder])

  // oxlint-disable-next-line paper/no-effect -- Replace CodeMirror's document when the value changes from outside it.
  useEffect(() => {
    const editor = view.current
    const current = editor?.state.doc.toString()
    if (editor && current !== value) editor.dispatch({ changes: { from: 0, to: current!.length, insert: value } })
  }, [value])

  return <div ref={container} />
}
