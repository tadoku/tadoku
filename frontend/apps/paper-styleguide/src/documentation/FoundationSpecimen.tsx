import { useStore } from '@tanstack/react-form'
import { usePaperForm } from 'paper-ui'
import type { CatalogDocument } from 'paper-ui/catalog'
import { PrinciplesSpecimen } from './foundation-specimens/PrinciplesSpecimen'
import { ColorSpecimen } from './foundation-specimens/ColorSpecimen'
import { TypographySpecimen } from './foundation-specimens/TypographySpecimen'
import { SpacingSpecimen } from './foundation-specimens/SpacingSpecimen'
import { LayoutSpecimen } from './foundation-specimens/LayoutSpecimen'
import { ShapeSpecimen } from './foundation-specimens/ShapeSpecimen'
import { ElevationSpecimen } from './foundation-specimens/ElevationSpecimen'
import { IconographySpecimen } from './foundation-specimens/IconographySpecimen'
import { MotionSpecimen } from './foundation-specimens/MotionSpecimen'
import { BrandSpecimen } from './foundation-specimens/BrandSpecimen'
import { PreviewSettings } from './foundation-specimens/preview-settings'

const specimens: Readonly<Record<string, () => JSX.Element>> = {
  'foundation.principles': PrinciplesSpecimen,
  'foundation.color': ColorSpecimen,
  'foundation.typography': TypographySpecimen,
  'foundation.spacing-and-density': SpacingSpecimen,
  'foundation.layout': LayoutSpecimen,
  'foundation.shape-and-borders': ShapeSpecimen,
  'foundation.elevation': ElevationSpecimen,
  'foundation.iconography': IconographySpecimen,
  'foundation.motion': MotionSpecimen,
  'foundation.brand': BrandSpecimen,
}

/** Specimens that show every theme and density they discuss side by side, so preview settings would change nothing. */
const selfContained = new Set([
  'foundation.color',
  'foundation.brand',
  'foundation.spacing-and-density',
])

export function FoundationSpecimen({
  document,
}: {
  document: CatalogDocument
}) {
  const Specimen = specimens[document.id]
  const methods = usePaperForm({
    defaultValues: { theme: 'light', density: 'comfortable' },
  })
  const theme = useStore(methods.store, state => state.values['theme'])
  const density = useStore(methods.store, state => state.values['density'])
  return (
    <section
      className="min-w-0 [&&_h3]:mb-3 [&&_h3]:mt-6 [&&&&_.paper-stack>h3]:my-0 [&&&>h3]:mt-8 [&_a]:text-link [&_a]:underline-offset-link [&_p]:max-w-measure [&_code]:wrap-anywhere"
      aria-label={`${document.name} specimen`}
      data-foundation-specimen={document.id}
    >
      {selfContained.has(document.id) ? null : (
        <>
          <methods.AppForm>
            <div
              className="grid grid-cols-guide-cards gap-6"
              role="group"
              aria-label="Foundation preview settings"
            >
              <methods.AppField name="theme">
                {field => (
                  <field.Select
                    label="Example theme"
                    options={[
                      { value: 'light', label: 'Light' },
                      { value: 'dark', label: 'Dark' },
                    ]}
                  />
                )}
              </methods.AppField>
              <methods.AppField name="density">
                {field => (
                  <field.Select
                    label="Example density"
                    options={[
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'compact', label: 'Compact' },
                    ]}
                  />
                )}
              </methods.AppField>
            </div>
          </methods.AppForm>
          <p className="text-sm text-muted">
            Preview the examples below in another theme or density.{' '}
            <a href="/setup">Setup</a> shows how an application sets both.
          </p>
        </>
      )}
      <PreviewSettings.Provider value={{ theme, density }}>
        {Specimen ? <Specimen /> : null}
      </PreviewSettings.Provider>
    </section>
  )
}
