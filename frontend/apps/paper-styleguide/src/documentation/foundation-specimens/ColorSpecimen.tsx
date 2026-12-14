import { Button, Flash, stack } from 'paper-ui'
import { theme } from 'paper-ui/tokens'
import { CatalogText, DocumentLink } from '../CatalogText'
import { GuideCode, ReferenceTable } from '../FoundationGuide'
import { FoundationCanvas } from './FoundationPreview'

type ColorToken = keyof typeof theme.color

/** Each colour token's job. Families share the description on their group heading. */
const usage: Partial<Record<ColorToken, string>> = {
  canvas: 'Page background.',
  paper: 'Ordinary content surface.',
  raised: 'Small nested emphasis.',
  overlay: 'Transient panels.',
  field: 'Text fields and pickers, a step lighter than the card.',
  scrim: 'Translucent backdrop behind a modal; the dialog owns dismissal.',
  'scrim-solid':
    'The scrim over the canvas as one opaque colour, for the page’s scrollbar gutter while a dialog is open.',
  ink: 'Primary text on neutral surfaces.',
  muted: 'Supporting copy, not disabled state.',
  inverse:
    'Light foreground on a suitable dark background; not an automatic contrast guarantee.',
  link: 'Links with an underline.',
  'link-hover': 'Hovered links.',
  'rule-subtle': 'Low-emphasis division within related content.',
  rule: 'Ordinary one-pixel separator.',
  skeleton: 'Loading placeholders: text-shaped blocks and the lines between their rows.',
  'rule-strong': 'Floating surface boundary.',
  'scrollbar-thumb':
    'Scrollbar thumb on a transparent track; `documentClassName` applies it.',
  'scrollbar-thumb-hover': 'Hovered scrollbar thumb, where the browser allows it.',
  'surface-edge':
    'The edge of a surface lifted by a hard offset shadow; the shadow carries the weight.',
  'field-edge': 'The border of text fields and pickers.',
  'field-edge-hover': 'Hovered field borders.',
  'button-edge': 'The border of outline buttons.',
  'button-edge-hover': 'Hovered outline button borders.',
  'button-shade':
    'The translucent edge of filled buttons, deeper at the bottom.',
  action: 'Filled action background; pair with `on-action`.',
  'action-hover': 'Hover of filled actions.',
  'action-active': 'Pressed action feedback.',
  'action-soft': 'Quiet selected background; use ink text.',
  'neutral-hover': 'Hover background for outline and ghost actions.',
  'on-action': 'Foreground paired with filled action backgrounds.',
  destructive: 'Destructive button background; pair with `on-destructive`.',
  'destructive-hover': 'Hover background for destructive actions.',
  'on-destructive': 'Foreground paired with destructive backgrounds.',
  disabled: 'An unavailable filled action; holds muted text above 4.5:1.',
  information: 'Status icon or rail plus an explicit label.',
  success: 'A successful outcome plus text.',
  warning: 'A condition needing attention plus text.',
  danger: 'Error text and icons; destructive buttons use `destructive`.',
  focus: 'Keyboard focus, not selection.',
  'focus-offset': 'Separation between a control and its focus ring.',
  'focus-halo': 'The soft ring around a focused field.',
  'danger-halo': 'The soft ring around a focused field with an error.',
  shadow: 'The hard offset shadow of floating surfaces.',
  'shadow-inverted': 'The same offset under an inverted (ink) layer, such as a chart tooltip, in its own faint ink.',
  'table-shade': 'Scroll shadow at the edge of a table on paper.',
  'canvas-table-shade': 'Scroll shadow at the edge of a table on the canvas.',
  'tab-hover': 'Hovered tabs.',
  'toggle-hover': 'Hovered toggle options.',
  chip: 'A selected value inside a field.',
  'chip-remove-hover': 'Hovered chip remove button.',
  'destructive-soft': 'Hover and press of destructive ghost actions.',
  'current-row-hover': 'Hovered current row in a list.',
  'checkbox-disabled-edge': 'The edge of an unavailable checkbox.',
  'code-header': 'The header row above highlighted code.',
}

const listed: readonly {
  heading: string
  tokens: readonly ColorToken[]
}[] = [
  {
    heading: 'Surfaces and text',
    tokens: [
      'canvas',
      'paper',
      'raised',
      'overlay',
      'field',
      'scrim',
      'scrim-solid',
      'ink',
      'muted',
      'inverse',
      'link',
      'link-hover',
    ],
  },
  {
    heading: 'Rules and edges',
    tokens: [
      'rule-subtle',
      'rule',
      'skeleton',
      'rule-strong',
      'scrollbar-thumb',
      'scrollbar-thumb-hover',
      'surface-edge',
      'field-edge',
      'field-edge-hover',
      'button-edge',
      'button-edge-hover',
      'button-shade',
    ],
  },
  {
    heading: 'Actions',
    tokens: [
      'action',
      'action-hover',
      'action-active',
      'action-soft',
      'neutral-hover',
      'on-action',
      'destructive',
      'destructive-hover',
      'on-destructive',
      'disabled',
    ],
  },
  {
    heading: 'Status, focus and elevation',
    tokens: [
      'information',
      'success',
      'warning',
      'danger',
      'focus',
      'focus-offset',
      'focus-halo',
      'danger-halo',
      'shadow',
      'shadow-inverted',
    ],
  },
  {
    heading: 'Component tints: use only in the control that names them',
    tokens: [
      'table-shade',
      'canvas-table-shade',
      'tab-hover',
      'toggle-hover',
      'chip',
      'chip-remove-hover',
      'destructive-soft',
      'current-row-hover',
      'checkbox-disabled-edge',
      'code-header',
    ],
  },
]

const families = [
  [
    /^chart-/u,
    'Data series: keep a series’ index stable across views and add a legend or labels',
  ],
  [
    /^activity-/u,
    'One colour per immersion activity; never violet, so an activity does not read as a link',
  ],
  [/^heat-/u, 'Heatmap steps from future and empty days to the most activity'],
  [
    /podium-/u,
    'Leaderboard marks behind the top three ranks, each with its foreground',
  ],
  [
    /^syntax-/u,
    'Code highlighting for keywords, strings, names and attributes; comments use `muted`',
  ],
  [/^forced-/u, 'System colours for `forced-colors:` variants'],
] as const

const tokens = Object.keys(theme.color) as ColorToken[]
const colorGroups = [
  ...listed,
  ...families.map(([pattern, heading]) => ({
    heading,
    tokens: tokens.filter(token => pattern.test(token)),
  })),
]

const colorClasses: Partial<Record<ColorToken, string>> = {
  canvas: 'bg-canvas',
  paper: 'bg-paper',
  raised: 'bg-raised',
  overlay: 'bg-overlay',
  field: 'bg-field',
  scrim: 'bg-scrim',
  'scrim-solid': 'bg-scrim-solid',
  'link-hover': 'hover:text-link-hover',
  'rule-subtle': 'border-rule-subtle',
  rule: 'border-rule',
  skeleton: 'bg-skeleton',
  'rule-strong': 'border-rule-strong',
  'surface-edge': 'border-surface-edge',
  'field-edge': 'border-field-edge',
  'field-edge-hover': 'hover:border-field-edge-hover',
  'button-edge': 'border-button-edge',
  'button-edge-hover': 'hover:border-button-edge-hover',
  'button-shade': 'border-button-shade',
  action: 'bg-action',
  'action-hover': 'hover:bg-action-hover',
  'action-active': 'active:bg-action-active',
  'action-soft': 'bg-action-soft',
  'neutral-hover': 'hover:bg-neutral-hover',
  destructive: 'bg-destructive',
  'destructive-hover': 'hover:bg-destructive-hover',
  disabled: 'disabled:bg-disabled',
  focus: 'outline-focus',
  'focus-offset': 'outline-focus-offset',
  'focus-halo': 'outline-focus-halo',
  'danger-halo': 'outline-danger-halo',
  shadow: 'shadow-floating',
  'shadow-inverted': 'drop-shadow-inverted',
  'tab-hover': 'hover:bg-tab-hover',
  'toggle-hover': 'hover:bg-toggle-hover',
  chip: 'bg-chip',
  'chip-remove-hover': 'hover:bg-chip-remove-hover',
  'destructive-soft': 'hover:bg-destructive-soft',
  'current-row-hover': 'hover:bg-current-row-hover',
  'checkbox-disabled-edge': 'outline-checkbox-disabled-edge',
  'code-header': 'bg-code-header',
}

function utility(token: ColorToken) {
  if (token in colorClasses) return colorClasses[token]
  if (/shade$|^scrollbar-/u.test(token)) return null
  if (/^(heat|podium|chart)-/u.test(token)) return `bg-${token}`
  if (token.startsWith('forced-')) return `forced-colors:text-${token}`
  return `text-${token}`
}

export function ColorSpecimen() {
  return (
    <>
      <FoundationCanvas>
        <div className="grid grid-cols-guide-cards gap-6">
          {(['light', 'dark'] as const).map(theme => (
            <section
              key={theme}
              data-theme={theme}
              className={stack({
                className: 'border border-rule bg-paper p-4 text-ink',
              })}
            >
              <h3>{theme === 'light' ? 'Light paper' : 'Dark paper'}</h3>
              <p>Read in ink. Keep details muted.</p>
              <p className="text-muted">Japanese · 48 pages</p>
              <div>
                <Button>Save reading</Button>
              </div>
              <Flash variant="success" title="Reading saved">
                48 pages added to your history.
              </Flash>
            </section>
          ))}
        </div>
      </FoundationCanvas>
      <p>
        Use <code>bg-canvas</code> for the page, <code>bg-paper</code> for
        content, <code>text-ink</code> for primary text and{' '}
        <code>text-muted</code> for supporting text from{' '}
        <code>paper-ui/theme.css</code>. These classes follow the nearest theme
        automatically. Use{' '}
        <DocumentLink id="component.button">Button</DocumentLink> and{' '}
        <DocumentLink id="component.flash">Flash</DocumentLink> for complete
        action and status treatments; the reference gives utilities first and
        the token's custom property for computed values, as in a chart.
      </p>
      <p>
        Choose colors by job, not by their current hex value. In dark mode,
        link/focus violet is lighter than the filled-action violet. Using{' '}
        <code>text-action</code> for paragraph text is therefore incorrect.
      </p>
      <ReferenceTable
        label="Semantic color reference"
        className="[&_td_p]:mb-0 [&_td_p]:mt-1.5 [&_code]:text-fine"
      >
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col">Light / dark</th>
            <th scope="col">Tailwind class, variable and use</th>
          </tr>
        </thead>
        {colorGroups.map(({ heading, tokens }) => (
          <tbody key={heading}>
            <tr>
              <th scope="colgroup" colSpan={3}>
                <CatalogText text={heading} />
              </th>
            </tr>
            {tokens.map(token => (
              <tr key={token}>
                <th scope="row">
                  <code>{token}</code>
                </th>
                <td>
                  <span className="flex gap-2">
                    {(['light', 'dark'] as const).map(theme => (
                      <span
                        key={theme}
                        data-theme={theme}
                        className="block h-8 w-12 flex-none border border-rule"
                        style={{ background: `var(--color-${token})` }}
                        aria-label={`${token} in ${theme} theme`}
                      />
                    ))}
                  </span>
                </td>
                <td>
                  {utility(token) ? <code>{utility(token)}</code> : null}
                  {usage[token] ? (
                    <p>
                      <CatalogText text={usage[token]} />
                    </p>
                  ) : null}
                  <small>
                    <code>{`--color-${token}`}</code>
                  </small>
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </ReferenceTable>
      <GuideCode
        label="Semantic colors (JSX)"
        code={
          '<section className="border border-rule bg-paper text-ink">\n  <a className="text-link underline" href="/logs">Reading log</a>\n  <p className="text-muted">Updated today</p>\n</section>'
        }
      />
      <h3>Chart and action pairs</h3>
      <p>
        <code>chart-1</code> through <code>chart-8</code> identify series, not
        success or warning. Keep a series’ index stable across views and add a
        legend, labels or patterns. Use <code>text-on-action</code> on filled
        actions; <code>text-inverse</code> alone does not choose a suitable
        background. Prefer Button and Flash so interaction colors and semantics
        remain consistent.
      </p>
    </>
  )
}
