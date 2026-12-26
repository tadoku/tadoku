import BrandLinkExample from '../foundation-examples/BrandLinkExample'
import BrandLinkExampleSource from '../foundation-examples/BrandLinkExample.tsx?raw'
import cutMeterUrl from 'paper-ui/assets/brand/cut-meter.svg?no-inline'
import cutMeterReversedUrl from 'paper-ui/assets/brand/cut-meter-reversed.svg?no-inline'
import { GuideTable } from '../FoundationGuide'
import { FoundationCanvas, FoundationExample } from './FoundationPreview'
import { stack, Wordmark } from 'paper-ui'

export function BrandSpecimen() {
  return (
    <>
      <FoundationCanvas>
        <div className="grid grid-cols-guide-cards gap-6 [&_img]:block [&_img]:h-auto [&_img]:max-w-full [&_figure]:m-0 [&_figcaption]:mt-0">
          {(['light', 'dark'] as const).map(theme => (
            <figure
              key={theme}
              data-theme={theme}
              className={stack({
                className: 'border border-rule bg-paper p-4 text-ink',
              })}
            >
              <Wordmark />
              <img
                src={theme === 'light' ? cutMeterUrl : cutMeterReversedUrl}
                width={64}
                height={64}
                alt=""
              />
              <figcaption>
                {theme === 'light' ? 'On light paper' : 'On dark paper'}
              </figcaption>
            </figure>
          ))}
        </div>
      </FoundationCanvas>
      <GuideTable
        label="Choose the packaged artwork"
        columns={['Asset', 'Use']}
        rows={[
          [
            '`Wordmark`',
            'Primary identity where the full Tadoku name fits: the Cut Meter in the link colour, the word in ink. It follows the theme and names itself. Resize it by height, no smaller than 20px.',
          ],
          [
            '`wordmark.svg`',
            'The same artwork in its light colours, for places without Paper, such as email.',
          ],
          [
            '`cut-meter.svg` / `cut-meter-reversed.svg`',
            'Compact identity when the name is already nearby or an accessible label supplies it.',
          ],
          [
            '`favicon.svg`; `favicon-16.svg`, `-32.svg`, `-48.svg`',
            'Small browser identity with the approved small-size geometry.',
          ],
          [
            '`apple-touch-icon.svg`',
            'Opaque 180px source; rasterize when the target platform requires PNG.',
          ],
        ]}
      />
      <FoundationExample
        Example={BrandLinkExample}
        label="Brand link"
        code={BrandLinkExampleSource}
      />
      <p>
        External SVG images do not inherit the page’s currentColor. For the Cut
        Meter alone, choose the reversed asset on dark surfaces instead of
        applying a CSS filter.
      </p>
      <p>
        Keep artwork unstretched and preserve its view box. Supply one
        accessible name per link: if the link already says “Tadoku home,” pass{' '}
        <code>aria-hidden</code> to the wordmark. A formal clear-space
        specification remains a brand decision.
      </p>
    </>
  )
}
