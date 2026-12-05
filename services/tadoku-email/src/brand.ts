// Light-mode values copied from frontend/packages/paper-ui/src/tokens/palette.ts and theme.ts, converted to
// pixels because email clients do not all support rem. Each value names its Paper token. Fonts are system
// stacks: email clients cannot load Paper's web fonts.
export const color = {
  canvas: '#e8e8e8', // color.canvas = palette.graphite[100]
  raised: '#ffffff', // color.raised = palette.white
  ink: '#1c1c1c', // color.ink = palette.graphite[850]
  muted: '#565656', // color.muted = palette.graphite[550]
  link: '#5747b8', // color.link = palette.violet[600]
  action: '#5747b8', // color.action = palette.violet[600]
  onAction: '#ffffff', // color.on-action = palette.white
  rule: '#d2d2d2', // color.rule-subtle = palette.graphite[200]
  surfaceEdge: '#808080', // color.surface-edge = palette.graphite[400]
} as const

export const space = {
  2: '8px', // space[2] = 0.5rem
  4: '16px', // space[4] = 1rem
  6: '24px', // space[6] = 1.5rem
  8: '32px', // space[8] = 2rem
  buttonX: '15px', // spacing.button-x comfortable = 0.9375rem
  buttonTop: '9px', // spacing.button-top comfortable = 0.5625rem
  buttonBottom: '8px', // spacing.button-bottom comfortable = 0.5rem
} as const

export const width = {
  container: '576px', // container.panel-narrow = 36rem
} as const

// Paper buttons and surfaces are square (rounded-none).
export const radius = '0'

export const border = {
  hairline: '1px', // borderWidth.hairline
  edge: '2px', // borderWidth.edge
} as const

export const text = {
  section: { fontSize: '24px', lineHeight: '30px' }, // text.section, leading.section
  component: { fontSize: '18px', lineHeight: '24px' }, // text.component, leading.component
  body: { fontSize: '16px', lineHeight: '26px' }, // text.body, leading.body comfortable
  metadata: { fontSize: '14px', lineHeight: '20px' }, // text.metadata, leading.metadata
} as const

export const fontWeight = {
  semibold: 600, // fontWeight.semibold
  bold: 700, // fontWeight.bold
} as const

export const font = {
  // font.display without Merriweather.
  display: 'Georgia, "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Serif CJK JP", "Times New Roman", serif',
  // font.body without Open Sans and Inter, plus Helvetica and Arial for clients without system-ui.
  body:
    'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Yu Gothic UI", ' +
    '"Noto Sans JP", "Noto Sans CJK JP", "Helvetica Neue", Helvetica, Arial, sans-serif',
} as const
