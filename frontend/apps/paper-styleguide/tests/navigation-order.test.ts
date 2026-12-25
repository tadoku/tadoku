import { describe, expect, it } from 'vitest'
import type { CatalogDocument } from 'paper-ui/catalog'
import { buildNavigationGroups } from '../src/app/catalogue'

function document(
  name: string,
  category: string,
  kind: CatalogDocument['kind'] = 'component',
): CatalogDocument {
  return {
    id: `${kind}.${name.toLocaleLowerCase().replace(/ /gu, '-')}`,
    route: `/${kind}/${name.toLocaleLowerCase().replace(/ /gu, '-')}`,
    name,
    kind,
    category,
  } as CatalogDocument
}

describe('catalogue navigation learning order', () => {
  it('teaches common form controls before specialized combinations', () => {
    const documents = [
      document('AmountWithUnit', 'forms'),
      document('TagsInput', 'forms'),
      document('DatePicker', 'forms'),
      document('Autocomplete', 'forms'),
      document('Checkbox', 'forms'),
      document('Input', 'forms'),
      document('TextArea', 'forms'),
      document('Select', 'forms'),
    ]

    expect(
      buildNavigationGroups(documents)[0]?.documents.map(({ name }) => name),
    ).toEqual([
      'Input',
      'TextArea',
      'Select',
      'Checkbox',
      'Autocomplete',
      'TagsInput',
      'AmountWithUnit',
      'DatePicker',
    ])
  })
})
