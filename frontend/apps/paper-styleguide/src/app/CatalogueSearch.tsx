import { useStore } from '@tanstack/react-form'
import { Button, cn, focusRing, Modal, typography, usePaperForm } from 'paper-ui'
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
    defaultValues: ({ query: '' } as CatalogueSearchForm),
  })
  const query = useStore(methods.store, state => state.values['query'])
  const results = searchCatalog(documents, query)

  const changeOpen = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) methods.reset({ query: '' }, { keepDefaultValues: true })
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const commandSearch =
        event.key.toLocaleLowerCase() === 'k' && (event.metaKey || event.ctrlKey)
      const slashSearch = event.key === '/' && !isEditableTarget(event.target)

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
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? results.length - 1
          : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) +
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
      footer={null}
      trigger={
        <Button
          className="shell-search-trigger"
          variant="ghost"
          aria-label="Search Paper"
          leadingIcon={
            <MagnifyingGlassIcon
              aria-hidden="true"
              className={iconClassName('default')}
            />
          }
        >
          <span className="shell-search-trigger__label max-tablet:hidden">Search</span>
          <kbd className="shell-search-trigger__shortcut max-tablet:hidden" aria-hidden="true">
            /
          </kbd>
        </Button>
      }
    >
      <div className="catalogue-search">
        <methods.AppForm>
          <methods.AppField name="query">{field => <field.Input ref={inputRef} className="m-0" type="search" label="Search documents" placeholder="Try “color” or “foundations”" onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Enter' && results.length > 0) {
                event.preventDefault()
                resultRefs.current[0]?.click()
              } else if (event.key === 'ArrowDown' && results.length > 0) {
                event.preventDefault()
                resultRefs.current[0]?.focus()
              } else if (event.key === 'ArrowUp' && results.length > 0) {
                event.preventDefault()
                resultRefs.current[results.length - 1]?.focus()
              }
            }} />}</methods.AppField>
        </methods.AppForm>
        <p className={typography({ role: 'metadata' , className: 'm-0 py-3 text-muted' })} aria-live="polite">
          {results.length} {results.length === 1 ? 'result' : 'results'}
        </p>
        <ul className="search-results m-0 list-none p-0">
          {results.map((document, index) => (
            <li key={document.id}>
              <Link
                ref={(node) => {
                  resultRefs.current[index] = node
                }}
                className={cn(focusRing(), 'search-result flex justify-between gap-4 border-t border-rule-subtle px-0 py-3.4 text-ink no-underline hover:bg-raised motion-safe:transition-colors motion-safe:duration-quick [&_strong]:block [&_small]:mt-0.8 [&_small]:block [&_small]:text-muted')}
                to={document.route}
                onClick={() => changeOpen(false)}
                onKeyDown={(event) => moveResult(event, index)}
              >
                <span>
                  <strong>{document.name}</strong>
                  <small>{document.summary}</small>
                </span>
                <span className="lifecycle-badge self-start text-metadata text-information">{document.lifecycle}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}
