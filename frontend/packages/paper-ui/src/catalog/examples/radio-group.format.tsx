import { Button, cluster, Flash, stack, usePaperForm } from 'paper-ui'
import { useState } from 'react'

export default function Example() {
  const [saved, setSaved] = useState(false)
  const methods = usePaperForm({
    defaultValues: { format: 'book' },
    onSubmit: () => setSaved(true),
  })

  return (
    <methods.AppForm>
      <methods.Form className={stack({ className: "max-w-form" })}>
        <methods.AppField
          name="format"
          validators={{
            onChange: ({ value }) => {
              if (!value) return 'Choose a reading format.'
            },
          }}
        >
          {field => (
            <field.RadioGroup
              label="Reading format"
              options={[
                {
                  value: 'book',
                  label: 'Book',
                  description: 'Printed or digital text',
                },
                {
                  value: 'audio',
                  label: 'Audio',
                  description: 'Narrated content',
                },
                {
                  value: 'other',
                  label: 'Other',
                  description: 'Another eligible format',
                  disabled: true,
                },
              ]}
            />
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
