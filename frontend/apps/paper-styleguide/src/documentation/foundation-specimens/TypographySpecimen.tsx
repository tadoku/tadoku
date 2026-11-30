import { typography } from 'paper-ui'
import { theme } from 'paper-ui/tokens'
import TypographyExample from '../foundation-examples/TypographyExample'
import TypographyExampleSource from '../foundation-examples/TypographyExample.tsx?raw'
import { GuideTable } from '../FoundationGuide'
import { FoundationCanvas, FoundationExample } from './FoundationPreview'

const typeRoles = [
  [
    'display',
    'A season of reading',
    'Rare landing-page display; allow wrapping.',
  ],
  ['page', 'Your reading', 'One page title.'],
  ['section', 'Recent activity', 'Major page sections.'],
  ['component', 'September Japanese', 'Component and card headings.'],
  [
    'body',
    'Make time for a few more pages.',
    'Reading copy and interface explanations.',
  ],
  [
    'label',
    'Reading language',
    'Field and control labels, in sentence case. Paper uppercases only small group titles, such as sidebar and footer groups, and the eyebrow above a page title.',
  ],
  [
    'metadata',
    'Updated September 5',
    'Supporting context; never essential instructions alone.',
  ],
] as const

type Role = (typeof typeRoles)[number][0]

const px = (rem: string) => `${parseFloat(rem) * 16}`

function sizeAndLeading(role: Role) {
  const size = theme.text[role]
  const leading = theme.leading[role]
  if (typeof size === 'string' && typeof leading === 'string')
    return `${px(size)} / ${px(leading)}`
  if (typeof size === 'string' || typeof leading === 'string')
    throw new Error(`Type role ${role} mixes fixed and density sizes`)
  return `${px(size.comfortable)} / ${px(leading.comfortable)}; compact ${px(size.compact)} / ${px(leading.compact)}`
}

function weight(role: Role) {
  const name = /\bfont-(regular|medium|semibold|bold)\b/u.exec(
    typography({ role }),
  )?.[1] as keyof (typeof theme)['font-weight'] | undefined
  if (!name) throw new Error(`Type role ${role} sets no font weight`)
  return theme['font-weight'][name]
}

export function TypographySpecimen() {
  return (
    <>
      <FoundationCanvas>
        <ul className="grid list-none gap-4 p-0 [&_li]:border-b [&_li]:border-rule-subtle [&_li]:pb-4 [&_li]:wrap-anywhere [&_code]:mt-2 [&_code]:block [&_code]:text-xs">
          {typeRoles.map(([role, text]) => (
            <li key={role}>
              <span className={typography({ role })}>{text}</span>
              <code>{`typography({ role: '${role}' })`}</code>
            </li>
          ))}
        </ul>
      </FoundationCanvas>
      <GuideTable
        label="Type roles at a 16px root"
        columns={['Recipe role', 'Size / line height (px)', 'Weight', 'Use']}
        rows={typeRoles.map(([role, , use]) => [
          `\`typography({ role: '${role}' })\``,
          sizeAndLeading(role),
          weight(role),
          use,
        ])}
      />
      <FoundationExample
        Example={TypographyExample}
        code={TypographyExampleSource}
      />
      <p>
        <code>paper-ui/theme.css</code> declares the bundled fonts: Merriweather
        ships at 700; Open Sans at 400, 600 and 700. Unshipped italics or
        weights may be synthesized by the browser. Japanese and other scripts
        use available fallback fonts. Test realistic multilingual titles rather
        than assuming every script shares Latin metrics.
      </p>
      <p>
        Type classes do not choose heading levels. Keep DOM headings sequential,
        use body text for instructions and let text wrap. The fixed scale uses
        rem units and follows browser zoom.
      </p>
    </>
  )
}
