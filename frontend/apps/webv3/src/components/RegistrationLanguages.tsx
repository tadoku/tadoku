import type { ImmersionLanguage } from 'api-client'
import { withPaperForm } from 'paper-ui'
import { matchesLanguage } from '../lib/contest-form'

const props: { options: ImmersionLanguage[]; disabled: boolean; minLanguages: number; maxLanguages?: number } =
  { options: [], disabled: false, minLanguages: 0 }

export const RegistrationLanguages = withPaperForm({
  defaultValues: { languages: props.options },
  props,
  render: ({ form, options, disabled, minLanguages, maxLanguages }) => {
    function validateLanguages({ value }: { value: ImmersionLanguage[] }) {
      if (value.length < minLanguages) return minLanguages === 1 ? 'Select at least one language.' : `Select at least ${minLanguages} languages.`
      return undefined
    }
    return (
      <form.AppField name="languages" validators={{ onChange: validateLanguages, onSubmit: validateLanguages }}>
        {field => (
          <field.AutocompleteMultiInput
            label={maxLanguages ? `Languages (up to ${maxLanguages})` : 'Languages'}
            required={minLanguages > 0}
            maxSelections={maxLanguages}
            options={options}
            maxResults={options.length}
            format={language => language.name}
            match={matchesLanguage}
            getId={language => language.code}
            placeholder="Add a language"
            disabled={disabled}
          />
        )}
      </form.AppField>
    )
  },
})
