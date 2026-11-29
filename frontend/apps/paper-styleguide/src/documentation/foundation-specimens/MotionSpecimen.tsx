import { useState } from 'react'
import { cn, Button } from 'paper-ui'
import { GuideCode, GuideTable } from '../FoundationGuide'
import { FoundationCanvas } from './FoundationPreview'

const durations = {
  quick: 'duration-quick',
  standard: 'duration-standard',
  deliberate: 'duration-deliberate',
} as const

export function MotionSpecimen() {
  const [moved, setMoved] = useState(false)
  return (
    <>
      <FoundationCanvas>
        <div className="grid gap-4" data-moved={moved}>
          <div>
            <Button variant="outline" onClick={() => setMoved(!moved)}>
              {moved ? 'Move markers back' : 'Compare motion'}
            </Button>
          </div>
          {(
            [
              ['Quick feedback', 'quick', '120ms'],
              ['Standard transition', 'standard', '180ms'],
              ['Deliberate movement', 'deliberate', '240ms'],
            ] as const
          ).map(([label, role, duration]) => (
            <div key={role}>
              <strong>
                {label} · {duration}
              </strong>
              <div
                className="@container relative h-8 border border-rule bg-canvas"
                aria-hidden="true"
              >
                <span
                  className={cn(
                    'absolute inset-y-1 start-1 w-5 bg-action transition-transform ease-in-out motion-reduce:transition-none [[data-moved=true]_&]:translate-x-motion-end rtl:[[data-moved=true]_&]:-translate-x-motion-end',
                    durations[role],
                  )}
                />
              </div>
              <code>duration-{role}</code>
            </div>
          ))}
        </div>
      </FoundationCanvas>
      <p>
        Activate the button to compare durations. Nothing moves automatically.
        With reduced motion enabled, markers change position immediately. Motion
        explains a change that already happened; it must never delay the result
        or be the only indication of status.
      </p>
      <GuideCode
        label="A popup that enters and leaves with Paper motion (JSX)"
        code={
          '<Popover.Popup className={cn(surface({ tone: "overlay" }), motion({ enter: "pop" }))}>'
        }
      />
      <p>
        Give a Base UI popup, dialog or toast <code>motion()</code> instead of
        assembling transition utilities. It eases out over opacity and
        transform, keeps only the fade under reduced motion and skips the
        animation when Base UI marks a change <code>data-instant</code>, such as
        a menu opened from the keyboard. <code>pop</code> grows from the
        trigger, <code>rise</code> suits dialogs, <code>slide</code> suits
        toasts and <code>fade</code> suits backdrops.
      </p>
      <p>
        For anything else, animate only <code>transform</code> and{' '}
        <code>opacity</code> with transitions, never keyframes, so a reversed
        change starts from where it is. Use <code>ease-out</code> for entering
        and leaving, <code>ease-in-out</code> for moving something already on
        screen and plain <code>ease</code> only for colour changes. Do not
        animate actions people repeat many times a day or start from the
        keyboard.
      </p>
      <GuideTable
        label="Choosing a duration"
        columns={['Duration utility', 'Use', 'Avoid']}
        rows={[
          [
            '`duration-quick` · 120ms',
            'Hover/pressed feedback and small emphasis changes.',
            'Large spatial movement.',
          ],
          [
            '`duration-standard` · 180ms',
            'A small user-triggered reveal or position change.',
            'Animating every list item when the page loads.',
          ],
          [
            '`duration-deliberate` · 240ms',
            'Rare larger movement that helps orientation.',
            'Delaying a confirmation or blocking the next action.',
          ],
        ]}
      />
    </>
  )
}
