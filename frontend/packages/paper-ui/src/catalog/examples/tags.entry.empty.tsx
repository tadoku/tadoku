import { Button, cluster, Flash, stack, usePaperForm } from 'paper-ui'
import { useState } from 'react'

export default function Example() {
  const [saved, setSaved] = useState(false)
  const methods = usePaperForm({
    defaultValues: { tags: [] as string[] },
    onSubmit: () => setSaved(true),
  })

  return (
    <methods.AppForm>
      <methods.Form className={stack({ className: "max-w-form" })}>
        <methods.AppField
          name="tags"
          validators={{
            onChange: ({ value }) => {
              if (!value.length) return 'Add at least one tag.'
            },
          }}
        >
          {field => (
            <field.TagsInput
              label="Tags"
              hint="Choose a suggestion or type a new tag and press Enter. Add up to four tags."
              required
              options={['fiction', 'history', 'manga', 'nonfiction']}
              maxSelections={4}
              placeholder="Add tag"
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
