import { cn, focusRing, typography } from 'paper-ui'
import { ChevronDownIcon, iconClassName } from 'paper-ui/icons'
import {
  type ComponentPropsWithoutRef,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

interface OutlineItem {
  id: string
  label: string
}

// Outline entries are the article's direct children that have an id and an h2,
// so each entry reads exactly as its section heading.
function readOutline(article: HTMLElement): OutlineItem[] {
  return Array.from(article.querySelectorAll<HTMLElement>(':scope > [id]'))
    .map(section => ({
      id: section.id,
      label: section.querySelector(':scope > h2')?.textContent ?? '',
    }))
    .filter(item => item.label)
}

function useCurrentSection(items: readonly OutlineItem[]): string | undefined {
  const [current, setCurrent] = useState<string>()

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return

    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id)
          else visible.delete(entry.target.id)
        }
        const first = items.find(item => visible.has(item.id))
        if (first) setCurrent(first.id)
      },
      { rootMargin: '0px 0px -70% 0px' },
    )
    for (const item of items) {
      const section = document.getElementById(item.id)
      if (section) observer.observe(section)
    }
    return () => observer.disconnect()
  }, [items])

  return current
}

function OutlineLinks({
  items,
  current,
  onNavigate,
}: {
  items: readonly OutlineItem[]
  current: string | undefined
  onNavigate?: () => void
}) {
  return (
    <nav aria-label="On this page">
      <ol className="m-0 list-none border-s border-rule-subtle p-0">
        {items.map(item => (
          <li key={item.id}>
            <a
              className={cn(
                focusRing(),
                '-ms-px block border-s-edge border-transparent py-1 ps-3 text-metadata text-muted no-underline hover:text-ink max-lg:flex max-lg:min-h-target max-lg:items-center aria-[current=location]:border-link aria-[current=location]:text-ink',
              )}
              href={`#${item.id}`}
              aria-current={item.id === current ? 'location' : undefined}
              onClick={onNavigate}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function DocumentLayout({
  masthead,
  children,
}: {
  masthead: ReactNode
  children: ReactNode
}) {
  const articleRef = useRef<HTMLElement>(null)
  const disclosureRef = useRef<HTMLDetailsElement>(null)
  const [items, setItems] = useState<readonly OutlineItem[]>([])
  const current = useCurrentSection(items)

  useLayoutEffect(() => {
    if (articleRef.current) setItems(readOutline(articleRef.current))
  }, [])

  return (
    <div className="grid grid-cols-document justify-center gap-docs-y max-lg:grid-cols-document-narrow">
      <article ref={articleRef}>
        {masthead}
        {items.length > 0 ? (
          <details
            ref={disclosureRef}
            className="group mb-10 border-y border-rule-subtle lg:hidden"
          >
            <summary
              className={cn(
                focusRing(),
                'flex min-h-target cursor-pointer items-center justify-between font-semibold',
              )}
            >
              On this page
              <ChevronDownIcon
                className={iconClassName('compact', 'group-open:rotate-flip')}
                aria-hidden="true"
              />
            </summary>
            <div className="pb-3">
              <OutlineLinks
                items={items}
                current={current}
                onNavigate={() => {
                  if (disclosureRef.current) disclosureRef.current.open = false
                }}
              />
            </div>
          </details>
        ) : null}
        {children}
      </article>
      {items.length > 0 ? (
        <aside className="sticky top-24 self-start max-lg:hidden">
          <h2 className={cn(typography({ role: 'metadata' }), 'mb-2 mt-0')}>
            On this page
          </h2>
          <OutlineLinks items={items} current={current} />
        </aside>
      ) : null}
    </div>
  )
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 text-metadata font-semibold tracking-caps text-link uppercase">
      {children}
    </p>
  )
}

export function DocumentSection({
  wide = false,
  className,
  ...props
}: ComponentPropsWithoutRef<'section'> & { wide?: boolean }) {
  return (
    <section
      {...props}
      className={cn(
        'max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-2.5 [&>h3]:mt-7 [&>h2+h3]:mt-0 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure',
        wide && 'max-w-none',
        className,
      )}
    />
  )
}
