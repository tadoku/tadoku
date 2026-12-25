import { EditorView, basicSetup } from 'codemirror'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { placeholder as placeholderText } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { html } from '@codemirror/lang-html'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { tags } from '@lezer/highlight'
import { useEffect, useRef } from 'react'

const languageExtensions: Record<'html' | 'markdown', Extension> = {
  html: html(),
  markdown: markdown({ codeLanguages: languages }),
}

// CodeMirror styles itself through this theme; every colour reads Paper's tokens so both appearances follow.
const paperTheme = (minHeight: string) => EditorView.theme({
  '&': { border: '1px solid var(--color-field-edge)', backgroundColor: 'var(--color-field)', color: 'var(--color-ink)', minHeight },
  '&.cm-focused': { outline: '2px solid var(--color-focus)', outlineOffset: '-1px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontSize: '0.875rem' },
  '.cm-content': { minHeight, caretColor: 'var(--color-ink)' },
  '.cm-gutters': { backgroundColor: 'var(--color-paper)', color: 'var(--color-muted)', borderRight: '1px solid var(--color-rule-subtle)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': { backgroundColor: 'var(--color-neutral-hover)' },
  '.cm-placeholder': { color: 'var(--color-muted)' },
})

// A flat editor is part of the surface around it: no frame, no gutters and no focus ring beyond the caret.
const flatTheme = EditorView.theme({
  '&': { border: '0', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { padding: '0' },
  '.cm-line': { padding: '0' },
  '.cm-gutters': { display: 'none' },
})

// Syntax colours from Paper's semantic tokens, readable on the field in both appearances.
const paperHighlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.tagName, tags.heading], color: 'var(--color-link)', fontWeight: '600' },
  { tag: [tags.attributeName, tags.propertyName], color: 'var(--color-information)' },
  { tag: [tags.string, tags.attributeValue, tags.url, tags.link], color: 'var(--color-success)' },
  { tag: [tags.comment, tags.meta, tags.angleBracket, tags.processingInstruction], color: 'var(--color-muted)' },
  { tag: [tags.emphasis], fontStyle: 'italic' },
  { tag: [tags.strong], fontWeight: '700' },
  { tag: [tags.keyword, tags.list, tags.quote], color: 'var(--color-warning)' },
  { tag: [tags.invalid], color: 'var(--color-danger)' },
]))

const minHeights = { default: '27rem', short: '12rem' }

/** Stops typing and every editing command, such as undo and drops, not just focus. */
const lock = (readOnly: boolean) => [EditorView.editable.of(!readOnly), EditorState.readOnly.of(readOnly)]

/**
 * A source editor for CMS HTML or Markdown. It owns the document while mounted and reports every change; a `value`
 * that differs from the document, such as after Format, replaces it. The default export lets editors load it lazily.
 */
export default function CodeEditor({ value, onChange, format, label, placeholder, size = 'default', flat = false, readOnly = false }: {
  value: string
  onChange: (value: string) => void
  format: 'html' | 'markdown'
  label: string
  placeholder?: string
  /** `short` for a few lines of text, such as an announcement. */
  size?: 'default' | 'short'
  /** Blends into the surface it fills, such as the CMS editor's. */
  flat?: boolean
  /** Ignores typing, pasting and dropping while true, such as while the document is being saved. */
  readOnly?: boolean
}) {
  const container = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const latest = useRef({ value, onChange, readOnly })
  const editable = useRef(new Compartment())

  // oxlint-disable-next-line paper/no-effect -- Give CodeMirror's callbacks the latest props without recreating it.
  useEffect(() => {
    latest.current = { value, onChange, readOnly }
  })

  // oxlint-disable-next-line paper/no-effect -- CodeMirror is an imperative widget that must mount into the DOM.
  useEffect(() => {
    const editor = new EditorView({
      parent: container.current ?? undefined,
      state: EditorState.create({
        doc: latest.current.value,
        extensions: [
          basicSetup,
          languageExtensions[format],
          // Earlier extensions take precedence, so the flat theme comes before the one it overrides.
          ...(flat ? [flatTheme] : []),
          paperTheme(minHeights[size]),
          paperHighlighting,
          EditorView.lineWrapping,
          editable.current.of(lock(latest.current.readOnly)),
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
  }, [format, label, placeholder, size, flat])

  // oxlint-disable-next-line paper/no-effect -- CodeMirror holds whether it is editable.
  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(lock(readOnly)) })
  }, [readOnly])

  // oxlint-disable-next-line paper/no-effect -- Replace CodeMirror's document when the value changes from outside it.
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const current = editor.state.doc.toString()
    if (current !== value) editor.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [value])

  return <div ref={container} />
}
