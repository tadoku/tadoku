import { useQuery } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-form'
import type { ImmersionLanguage } from 'api-client'
import { Button, EmptyState, PageHeader, Table, usePaperForm } from 'paper-ui'
import { PlusIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useState } from 'react'
import { languagesQuery } from '../lib/admin-languages'

// The dialog carries the ISO 639-3 list, so it loads only when an administrator opens it.
const LanguageDialog = lazy(() => import('./LanguageDialog'))

/** What the language dialog is open for. */
export type LanguageDialogTarget = { kind: 'add' } | { kind: 'rename'; language: ImmersionLanguage }

const matches = (language: ImmersionLanguage, filter: string) => {
  const query = filter.trim().toLowerCase()
  return !query || language.name.toLowerCase().includes(query) || language.code.toLowerCase().includes(query)
}

/** The languages learners can log, filterable by name or code, with adding and renaming. */
export function AdminLanguages() {
  const languages = useQuery(languagesQuery())
  const [target, setTarget] = useState<LanguageDialogTarget | null>(null)
  const filterForm = usePaperForm({ defaultValues: { filter: '' } })
  const filter = useStore(filterForm.store, state => state.values.filter)

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Languages"
        className="mb-0"
        actions={<Button leadingIcon={<PlusIcon className={iconClassName()} />} onClick={() => setTarget({ kind: 'add' })}>Add language</Button>}
      />
      <filterForm.AppForm>
        <filterForm.Form role="search" aria-label="Languages">
          <filterForm.AppField name="filter">
            {field => <field.Input label="Filter by name or code" type="search" className="max-w-filter-search-max" />}
          </filterForm.AppField>
        </filterForm.Form>
      </filterForm.AppForm>
      {languages.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          title="Languages couldn’t be loaded"
          description="Try loading them again."
          actions={<Button loading={languages.isFetching} onClick={() => void languages.refetch()}>Try again</Button>}
        />
      ) : languages.data ? (
        <Table
          caption="Languages"
          captionVisibility="screen-reader"
          rows={languages.data.data.filter(language => matches(language, filter))}
          getRowKey={language => language.code}
          emptyMessage="No languages match this filter."
          minWidth="0"
          className="border border-rule bg-paper"
          tableClassName="border-y-0 [&_tbody_tr:last-child>*]:border-b-0"
          columns={[
            { id: 'name', header: 'Name', rowHeader: true, cellClassName: 'align-middle wrap-anywhere', cell: language => language.name },
            {
              id: 'code',
              header: 'Code',
              cellClassName: 'align-middle',
              cell: language => (
                <a
                  className="font-mono text-muted hover:text-link"
                  href={`https://en.wikipedia.org/wiki/ISO_639:${language.code}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="ISO 639 on Wikipedia, in a new tab"
                >
                  {language.code}
                </a>
              ),
            },
            {
              id: 'actions',
              header: 'Actions',
              align: 'end',
              cellClassName: 'align-middle',
              cell: language => (
                <Button variant="ghost" aria-label={`Edit ${language.name}`} onClick={() => setTarget({ kind: 'rename', language })}>Edit</Button>
              ),
            },
          ]}
        />
      ) : null}
      {target ? (
        <Suspense fallback={null}>
          <LanguageDialog
            target={target}
            existingCodes={new Set(languages.data?.ok ? languages.data.data.map(language => language.code) : [])}
            onClose={() => setTarget(null)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
