import { useState } from 'react'
import { Surface, Table, Tabs } from 'paper-ui'
import type { CatalogDocument, CatalogFixture } from 'paper-ui/catalog'
import { ExampleCanvas } from './ExampleCanvas'
import { CatalogText } from './CatalogText'
import { CodeBlock } from './CodeBlock'
import { ItemList } from './ItemList'

const VIEWS = ['preview', 'code', 'api'] as const
type View = (typeof VIEWS)[number]

function label(view: View): string {
  if (view === 'api') return 'API'
  return `${view.charAt(0).toUpperCase()}${view.slice(1)}`
}

export function ComponentWorkbench({
  document,
  fixtures,
}: {
  document: CatalogDocument
  fixtures: readonly CatalogFixture[]
}) {
  const [fixtureId, setFixtureId] = useState(fixtures[0]?.id ?? '')
  const fixture =
    fixtures.find(candidate => candidate.id === fixtureId) ?? fixtures[0]

  return (
    <Surface
      as="section"
      className="overflow-clip p-0"
      aria-label={`${document.name} examples`}
    >
      <Tabs.Root defaultValue="preview">
        <div className="component-workbench__tabs min-w-0 px-3">
          <Tabs.List aria-label="Example views">
            {VIEWS.map(candidate => (
              <Tabs.Tab key={candidate} value={candidate}>
                {label(candidate)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </div>

        <Tabs.Panel value="preview" className="min-w-0 p-0">
          {fixture ? (
            <ExampleCanvas
              fixtures={fixtures}
              onFixtureChange={next => setFixtureId(next.id)}
            />
          ) : null}
        </Tabs.Panel>

        <Tabs.Panel value="code" className="min-w-0 p-0">
          <div className="p-5 [&_h3]:mt-0">
            <h3>{fixture?.name ?? 'Example'}</h3>
            <p>
              <CatalogText text={fixture?.description ?? ''} />
            </p>
            {fixture?.code ? (
              <CodeBlock
                key={fixture.id}
                code={fixture.code}
                label={`${fixture.name} source`}
              />
            ) : (
              <p>No copyable example is registered.</p>
            )}
          </div>
        </Tabs.Panel>

        <Tabs.Panel value="api" className="min-w-0 p-0">
          <div className="grid gap-8 p-5 [&_code]:wrap-normal [&_code]:break-normal">
            {document.api.props?.length ? (
              <Table
                caption={`${document.name} props`}
                tableClassName="table-fixed"
                rows={document.api.props}
                getRowKey={prop => prop.name}
                minWidth="34rem"
                columns={[
                  {
                    id: 'name',
                    header: 'Prop / Type',
                    rowHeader: true,
                    width: '40%',
                    cell: prop => (
                      <>
                        <code>{prop.name}</code>
                        <span className="mt-1.5 block text-fine font-regular">
                          <code>{prop.type}</code>
                        </span>
                      </>
                    ),
                  },
                  {
                    id: 'description',
                    header: 'Usage',
                    cell: prop => (
                      <>
                        <p className="mb-2 mt-0 text-fine">
                          {prop.required ? (
                            <strong>Required</strong>
                          ) : (
                            <>
                              Default: <code>{prop.defaultValue ?? '—'}</code>
                            </>
                          )}
                        </p>
                        <CatalogText text={prop.description} />
                      </>
                    ),
                  },
                ]}
              />
            ) : null}
            <div className="grid grid-cols-1 gap-6 p-5 [&_li]:wrap-anywhere [&_code]:wrap-normal">
              <ItemList
                headingLevel="h4"
                heading="CSS classes and helpers"
                items={document.api.cssClasses}
                code
              />
              <ItemList
                headingLevel="h4"
                heading="React exports"
                items={document.api.react}
                code
              />
              <ItemList
                headingLevel="h4"
                heading="Public types"
                items={document.api.publicTypes}
                code
              />
              <ItemList
                headingLevel="h4"
                heading="Defaults"
                items={document.api.defaults}
              />
              <ItemList
                headingLevel="h4"
                heading="Invalid combinations"
                items={document.api.invalidCombinations}
              />
            </div>
          </div>
        </Tabs.Panel>
      </Tabs.Root>
    </Surface>
  )
}
