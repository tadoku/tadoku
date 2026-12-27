import { usePaperForm } from 'paper-ui'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Both screens always supply a selection. Render the same Paper controls with a submission error.
// Playwright transforms JSX into component-test descriptors, so use React elements for server rendering.
function InvalidRadios() {
  const form = usePaperForm({ defaultValues: { theme: '', client: '' } })
  const defaultMeta = { errorMap: { onSubmit: 'Choose an option.' }, errors: ['Choose an option.'] }
  return createElement(form.AppForm, null,
    createElement(form.AppField, {
      name: 'theme', defaultMeta,
      children: field => createElement(field.RadioSelect, {
        label: 'Theme', variant: 'segmented',
        options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }],
      }),
    }),
    createElement(form.AppField, {
      name: 'client', defaultMeta,
      children: field => createElement(field.RadioGroup, {
        label: 'Client type',
        options: [
          { value: 'device', label: 'Device', description: 'Runs on the device' },
          { value: 'server', label: 'Server', description: 'Runs on a server' },
        ],
      }),
    }),
  )
}

export const invalidRadios = () => renderToStaticMarkup(createElement(InvalidRadios))
