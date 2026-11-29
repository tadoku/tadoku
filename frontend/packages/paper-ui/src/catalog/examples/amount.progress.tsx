import { Button, cluster, Flash, stack, usePaperForm } from 'paper-ui'
import { useState } from 'react'

export default function Example() {
  const [saved, setSaved] = useState(false)
  const methods = usePaperForm({
    defaultValues: { progressValue: 48, progressUnit: 'pages' },
    onSubmit: () => setSaved(true),
  })

  return (
    <methods.AppForm>
      <methods.Form className={stack({ className: "max-w-form" })}>
        <methods.AppField name="progressUnit">
          {unitField => (
            <methods.AppField
              name="progressValue"
              validators={{
                onChange: ({ value }) => {
                  if (!Number.isFinite(value)) return 'Enter an amount.'
                  if (value < 1) return 'Enter at least 1.'
                },
              }}
            >
              {field => (
                <div className="max-w-field-short">
                  <field.AmountWithUnit
                    label="Progress"
                    hint="Enter a positive amount; choose pages or minutes."
                    min={1}
                    required
                    units={[
                      { value: 'pages', label: 'pages' },
                      { value: 'minutes', label: 'minutes' },
                    ]}
                    unitField={unitField}
                  />
                </div>
              )}
            </methods.AppField>
          )}
        </methods.AppField>
        <div className={cluster()}>
          <Button type="submit">Save entry</Button>
        </div>
        {saved ? <Flash variant="success" title="Entry saved" /> : null}
      </methods.Form>
    </methods.AppForm>
  )
}
