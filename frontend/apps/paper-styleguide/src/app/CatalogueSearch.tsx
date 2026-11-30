import { useStore } from '@tanstack/react-form'
import {
  accentRail,
  Button,
  cn,
  Modal,
  typography,
  usePaperForm,
} from 'paper-ui'
import type { CatalogDocument } from 'paper-ui/catalog'
import { MagnifyingGlassIcon, iconClassName } from 'paper-ui/icons'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { Link, useLocation } from 'react-router-dom'
import { searchCatalog } from './catalogue'

interface CatalogueSearchProps {
  documents: readonly CatalogDocument[]
}

interface CatalogueSearchForm {
  query: string
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName))
  )
}

export function CatalogueSearch({ documents }: CatalogueSearchProps) {
  const location = useLocation()
  return <CatalogueSearchDialog key={location.key} documents={documents} />
}

function CatalogueSearchDialog({ documents }: CatalogueSearchProps) {
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const resultRefs = useRef<Array<HTMLAnchorElement | null>>([])
  const methods = usePaperForm({
    defaultValues: { query: '' } as CatalogueSearchForm,
  })
  const query = useStore(methods.store, state => state.values['query'])
  const results = searchCatalog(documents, query)
  const [selection, setSelection] = useState({ query: '', index: 0 })
  if (selection.query !== query) setSelection({ query, index: 0 })
  const selected =
    selection.query === query && selection.index < results.length
      ? selection.index
      : 0

  const changeOpen = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      methods.reset({ query: '' }, { keepDefaultValues: true })
      setSelection({ query: '', index: 0 })
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const commandSearch =
        event.key.toLocaleLowerCase() === 'k' &&
        (event.metaKey || event.ctrlKey)
      const slashSearch =
        event.key === '/' && !isEditableTarget(document.activeElement)

      if (commandSearch || slashSearch) {
        event.preventDefault()
        setOpen(true)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function moveResult(
    event: ReactKeyboardEvent<HTMLElement>,
    currentIndex: number,
  ) {
    const typing =
      (event.key.length === 1 || event.key === 'Backspace') &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    if (typing) {
      inputRef.current?.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if (results.length === 0) return
    event.preventDefault()
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? results.length - 1
          : (currentIndex +
              (event.key === 'ArrowDown' ? 1 : -1) +
              results.length) %
            results.length
    resultRefs.current[nextIndex]?.focus()
  }

  return (
    <Modal
      title="Search Paper"
      closeLabel="Close search"
      open={open}
      onOpenChange={changeOpen}
      initialFocus={inputRef}
      footer={{ kind: 'none' }}
      trigger={
        <Button
          variant="ghost"
          aria-label="Search Paper"
          leadingIcon={
            <MagnifyingGlassIcon
              aria-hidden="true"
              className={iconClassName('default')}
            />
          }
        >
          <span className="shell-search-trigger__label max-tablet:hidden">
            Search
          </span>
          <kbd
            className="shell-search-trigger__shortcut ms-2 inline-block min-w-5 rounded-chip border border-rule px-1 py-0.5 text-center font-mono text-fine font-regular leading-100 text-muted max-tablet:hidden"
            aria-hidden="true"
          >
            /
          </kbd>
        </Button>
      }
    >
      <div>
        <methods.AppForm>
          <methods.AppField name="query">
            {field => (
              <field.Input
                ref={inputRef}
                className="m-0"
                type="search"
                label="Search documents"
                placeholder="Try “color” or “foundations”"
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229)
                    return
                  if (event.key === 'Enter' && results.length > 0) {
                    event.preventDefault()
                    resultRefs.current[selected]?.click()
                  } else if (event.key === 'ArrowDown' && results.length > 0) {
                    event.preventDefault()
                    resultRefs.current[selected]?.focus()
                  } else if (event.key === 'ArrowUp') {
                    moveResult(event, selected)
                  }
                }}
              />
            )}
          </methods.AppField>
        </methods.AppForm>
        <p
          className={typography({
            role: 'metadata',
            className: 'm-0 py-3 text-muted',
          })}
          aria-live="polite"
        >
          {results.length === 0
            ? `No pages match “${query.trim()}”. Try a component name, such as Button, or a topic, such as spacing.`
            : `${results.length} ${results.length === 1 ? 'result' : 'results'}`}
        </p>
        <ul className="-mx-5 my-0 list-none p-0">
          {results.map((document, index) => (
            <li key={document.id}>
              <Link
                ref={node => {
                  resultRefs.current[index] = node
                }}
                data-selected={index === selected ? '' : undefined}
                className={cn(
                  'search-result flex justify-between gap-4 border-t border-rule-subtle px-5 py-3.5 text-ink no-underline outline-none hover:bg-raised [&_strong]:block [&_small]:mt-1 [&_small]:block [&_small]:text-muted',
                  index === selected && [
                    accentRail(),
                    'bg-action-soft hover:bg-current-row-hover',
                  ],
                )}
                to={document.route}
                onClick={() => changeOpen(false)}
                onFocus={() => setSelection({ query, index })}
                onKeyDown={event => {
                  if (event.key === 'ArrowUp' && index === 0) {
                    event.preventDefault()
                    inputRef.current?.focus()
                  } else {
                    moveResult(event, index)
                  }
                }}
              >
                <span>
                  <strong>{document.name}</strong>
                  <small>{document.summary}</small>
                </span>
                {document.lifecycle ? (
                  <span className="self-start text-metadata text-information">
                    {document.lifecycle}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
