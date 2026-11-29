import { useStore } from '@tanstack/react-form'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  bodyClassName,
  cn,
  documentClassName,
  typography,
  usePaperForm,
} from 'paper-ui'
import type {
  CatalogFixture,
  FixtureDensity,
  FixtureTheme,
} from 'paper-ui/catalog'

// ponytail: content sized by the frame's own height (vh units) would grow Fit forever; the cap stops it.
const FIT_MAX_HEIGHT = 1600

interface ExampleCanvasProps {
  /** At least one fixture; the first is shown first. */
  readonly fixtures: readonly CatalogFixture[]
  readonly onFixtureChange?: (fixture: CatalogFixture) => void
}

function preferredTheme(themes: readonly FixtureTheme[]): FixtureTheme {
  return themes.includes('light') ? 'light' : themes[0]
}

function preferredDensity(
  densities: readonly FixtureDensity[],
): FixtureDensity {
  return densities.includes('comfortable') ? 'comfortable' : densities[0]
}

function titleCase(value: string): string {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`
}

function copyPaperStyles(target: Document) {
  const sources = document.querySelectorAll('style, link[rel="stylesheet"]')
  for (const source of sources) {
    target.head.append(source.cloneNode(true))
  }
}

function applyPreferences(
  target: Document,
  theme: FixtureTheme,
  density: FixtureDensity,
  fit: boolean,
) {
  target.documentElement.className = cn(
    documentClassName,
    fit && 'overflow-y-auto',
  )
  target.body.className = bodyClassName
  target.documentElement.dataset.theme = theme
  target.documentElement.dataset.density = density
}

export function ExampleCanvas({
  fixtures,
  onFixtureChange,
}: ExampleCanvasProps) {
  const methods = usePaperForm({
    defaultValues: {
      fixtureId: fixtures[0].id,
      theme: preferredTheme(fixtures[0].themes),
      density: preferredDensity(fixtures[0].densities),
      viewportId: 'fit',
    },
  })
  const settingsTitleId = useId()
  const { fixtureId, theme, density, viewportId } = useStore(
    methods.store,
    state => state.values,
  )
  const fixture =
    fixtures.find(candidate => candidate.id === fixtureId) ?? fixtures[0]
  const [previewRoot, setPreviewRoot] = useState<HTMLElement | null>(null)
  const frameDocumentRef = useRef<Document | null>(null)
  const [contentHeight, setContentHeight] = useState(150)
  const [previewDestination, setPreviewDestination] = useState<string | null>(
    null,
  )
  const viewport = fixture.viewports.find(
    candidate => candidate.id === viewportId,
  )
  const isFit = !viewport
  const width = viewport?.width
  const height =
    viewport?.height ??
    Math.min(Math.max(contentHeight, fixture.minHeight ?? 0), FIT_MAX_HEIGHT)

  function selectFixture(nextId: string) {
    const next = fixtures.find(candidate => candidate.id === nextId)
    if (!next) return
    const current = methods.state.values
    if (!next.themes.includes(current.theme)) {
      methods.setFieldValue('theme', preferredTheme(next.themes))
    }
    if (!next.densities.includes(current.density)) {
      methods.setFieldValue('density', preferredDensity(next.densities))
    }
    if (
      !next.viewports.some(candidate => candidate.id === current.viewportId)
    ) {
      methods.setFieldValue('viewportId', 'fit')
    }
    setPreviewDestination(null)
    onFixtureChange?.(next)
  }

  useEffect(() => {
    const frameDocument = frameDocumentRef.current
    if (frameDocument) applyPreferences(frameDocument, theme, density, isFit)
  }, [density, isFit, theme])

  return (
    <methods.AppForm>
      <section
        className="@container min-w-0 [&_iframe]:block [&_iframe]:max-w-none [&_iframe]:border-0"
        aria-label="Isolated component preview"
      >
        <div
          className="canvas-controls flex flex-wrap items-end gap-x-3 gap-y-2 px-3 py-3 [&_.paper-field]:min-w-0"
          data-density="compact"
          role="group"
          aria-labelledby={settingsTitleId}
        >
          <h3
            id={settingsTitleId}
            className={cn(
              'canvas-controls__title',
              typography({ role: 'label' }),
              'sr-only',
            )}
          >
            Preview settings
          </h3>
          {fixtures.length > 1 ? (
            <div className="canvas-controls__fixture w-full min-w-0">
              <methods.AppField
                name="fixtureId"
                listeners={{ onChange: ({ value }) => selectFixture(value) }}
              >
                {field => (
                  <field.Select
                    label="Fixture"
                    options={fixtures.map(candidate => ({
                      value: candidate.id,
                      label: candidate.name,
                    }))}
                  />
                )}
              </methods.AppField>
            </div>
          ) : null}
          <div className="canvas-controls__theme min-w-0 flex-1 @panel:flex-none">
            <methods.AppField name="theme">
              {field => (
                <field.Select
                  label="Theme"
                  options={fixture.themes.map(candidate => ({
                    value: candidate,
                    label: titleCase(candidate),
                  }))}
                />
              )}
            </methods.AppField>
          </div>
          <div className="canvas-controls__density min-w-0 flex-1 @panel:flex-none">
            <methods.AppField name="density">
              {field => (
                <field.Select
                  label="Density"
                  options={fixture.densities.map(candidate => ({
                    value: candidate,
                    label: titleCase(candidate),
                  }))}
                />
              )}
            </methods.AppField>
          </div>
          <div className="canvas-controls__viewport min-w-0 basis-full @panel:basis-auto">
            <methods.AppField name="viewportId">
              {field => (
                <field.Select
                  label="Viewport"
                  options={[
                    { value: 'fit', label: 'Fit' },
                    ...fixture.viewports.map(option => ({
                      value: option.id,
                      label: `${option.label} · ${option.width} × ${option.height}`,
                    })),
                  ]}
                />
              )}
            </methods.AppField>
          </div>
        </div>
        {previewDestination ? (
          <p
            className={typography({
              role: 'metadata',
              className: 'm-0 px-4 pb-3 pt-0 text-muted',
            })}
            role="status"
          >
            Preview destination: {previewDestination}. Navigation stays in this
            example.
          </p>
        ) : null}
        <div className="max-w-full overflow-auto p-2 max-tablet:p-1">
          <iframe
            title="Paper responsive component preview"
            width={width ?? '100%'}
            height={height}
            data-fixture-id={fixture.id}
            srcDoc={
              '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="paper-preview-root"></div></body></html>'
            }
            data-preview-width={width}
            data-preview-height={viewport?.height}
            style={{
              inlineSize: width ? `${width}px` : '100%',
              blockSize: `${height}px`,
            }}
            className="box-content border-0"
            onLoad={event => {
              const targetDocument = event.currentTarget.contentDocument
              if (!targetDocument) return
              copyPaperStyles(targetDocument)
              applyPreferences(targetDocument, theme, density, isFit)
              frameDocumentRef.current = targetDocument
              const root = targetDocument.getElementById('paper-preview-root')
              const FrameResizeObserver =
                targetDocument.defaultView?.ResizeObserver
              if (root && FrameResizeObserver) {
                new FrameResizeObserver(() =>
                  setContentHeight(
                    Math.ceil(root.getBoundingClientRect().height),
                  ),
                ).observe(root)
              }
              setPreviewRoot(root)
            }}
          />
        </div>
        {previewRoot
          ? createPortal(
              <div
                key={fixture.id}
                className="paper-fixture-stage min-h-full p-2 text-ink [&_form]:grid [&_form]:gap-4"
                onClick={event => {
                  const link = (event.target as Element).closest?.('a[href]')
                  if (!link || event.defaultPrevented) return
                  event.preventDefault()
                  const href = link.getAttribute('href')!
                  setPreviewDestination(href)
                  if (href.startsWith('#')) {
                    try {
                      link.ownerDocument
                        .getElementById(decodeURIComponent(href.slice(1)))
                        ?.scrollIntoView?.({ block: 'nearest' })
                    } catch {
                      /* A malformed example fragment has no scroll target. */
                    }
                  }
                }}
              >
                {fixture.render()}
              </div>,
              previewRoot,
            )
          : null}
      </section>
    </methods.AppForm>
  )
}
