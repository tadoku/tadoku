import { Button, cluster, Flash, stack, Surface, typography, usePaperForm } from 'paper-ui'
import { useEffect, useRef, useState } from 'react'

export default function LoggingExperimentFixture() {
  const title = useRef<HTMLInputElement>(null)
  const methods = usePaperForm({
    defaultValues: { title: 'コンビニ人間', pages: 48 },
    onSubmit: () => setReviewing(true),
  })
  const [reviewing, setReviewing] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  // oxlint-disable-next-line paper/no-effect -- Restore focus when the catalog form replaces its review screen.
  useEffect(() => {
    if (reviewing) heading.current?.focus()
    else if (methods.state.submissionAttempts > 0) title.current?.focus()
  }, [reviewing, methods])
  return (
    <methods.AppForm>
      {reviewing ? (
        <Surface className={stack()}>
          <h3 ref={heading} tabIndex={-1} className={typography({ role: 'component' })}>
            Review reading
          </h3>
          <p>
            {methods.getFieldValue('pages')} pages of{' '}
            {methods.getFieldValue('title')}
          </p>
          <Flash title="Preview only">
            Nothing has been saved or submitted to a contest.
          </Flash>
          <div>
            <Button variant="outline" onClick={() => setReviewing(false)}>
              Edit entry
            </Button>
          </div>
        </Surface>
      ) : (
        <methods.Form className={stack()}>
          <Flash title="Experimental flow">
            Review the entry before considering a separate contest step.
          </Flash>
          <methods.AppField
            name="title"
            validators={{
              onChange: ({ value }) => {
                if (!value) return 'This field is required.'
                if (!value.trim()) return 'Enter a work title.'
              },
            }}
          >
            {field => <field.Input label="Work" ref={title} required />}
          </methods.AppField>
          <methods.AppField
            name="pages"
            validators={{
              onChange: ({ value }) => {
                if (!Number.isFinite(value)) return 'This field is required.'
                if (value < 1) return 'Enter at least one page.'
              },
            }}
          >
            {field => (
              <field.Input
                className="max-w-field-short"
                label="Pages"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                required
              />
            )}
          </methods.AppField>
          <div className={cluster()}>
            <Button type="submit">Review entry</Button>
          </div>
        </methods.Form>
      )}
    </methods.AppForm>
  )
}
