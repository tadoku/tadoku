import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { usePaperForm } from '../src'

function Form({ control, id }: { control: 'textarea' | 'select' | 'checkbox'; id?: string }) {
  const form = usePaperForm({ defaultValues: { text: '', selected: 'a', checked: false } })
  return (
    <form.AppForm>
      {control === 'textarea' ? (
        <form.AppField name="text">{field => <field.TextArea id={id} label="Notes" hint="Keep your notes." />}</form.AppField>
      ) : control === 'select' ? (
        <form.AppField name="selected">{field => <field.Select id={id} label="Language" hint="Choose a language." options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />}</form.AppField>
      ) : (
        <form.AppField name="checked">{field => <field.Checkbox id={id} label="Remember" hint="Remember this choice." />}</form.AppField>
      )}
    </form.AppForm>
  )
}

for (const [control, label] of [['textarea', 'Notes'], ['select', 'Language'], ['checkbox', 'Remember']] as const) {
  describe(control, () => {
    it('preserves the field and accessible label when an explicit id is added and removed', async () => {
      const user = userEvent.setup()
      const view = render(<Form control={control} />)
      const input = screen.getByLabelText(label)
      const generatedId = input.id
      expect(generatedId).not.toBe('')
      if (control === 'textarea') await user.type(input, 'Saved notes')
      else if (control === 'select') await user.selectOptions(input, 'b')
      else await user.click(input)

      view.rerender(<Form control={control} id="explicit-control" />)
      expect(screen.getByLabelText(label)).toBe(input)
      expect(input).toHaveAttribute('id', 'explicit-control')
      expect(input).toHaveAttribute('aria-describedby', 'explicit-control-hint')

      view.rerender(<Form control={control} />)
      expect(screen.getByLabelText(label)).toBe(input)
      expect(input).toHaveAttribute('id', generatedId)
      expect(input).toHaveAttribute('aria-describedby', `${generatedId}-hint`)
      if (control === 'textarea') expect(input).toHaveValue('Saved notes')
      else if (control === 'select') expect(input).toHaveValue('b')
      else expect(input).toBeChecked()
    })
  })
}
