import { tv } from './variants'

/** Vertical flow. Children lose their block margins at zero specificity, so a child's own spacing still wins. */
export const stack = tv({
  base: 'paper-stack flex min-w-0 flex-col [:where(&>*)]:my-0 [:where(&>*)]:min-w-0',
  variants: {
    gap: { 2: 'gap-2', 3: 'gap-3', 4: 'gap-4', 6: 'gap-6', 8: 'gap-8' },
  },
  defaultVariants: { gap: 4 },
})

/** A wrapping row of actions or tags with the density-aware inline gap. */
export const cluster = tv({ base: 'paper-cluster flex min-w-0 flex-wrap items-center gap-inline' })

/** A readable line length; long words break instead of overflowing. */
export const measure = tv({ base: 'paper-measure max-w-measure wrap-anywhere' })

/** Paper's leading accent rail, drawn over the host's own perimeter when it has one. */
export const accentRail = tv({
  base: [
    'relative before:pointer-events-none before:absolute before:z-lift before:w-rail before:bg-action',
    'before:inset-y-0 before:start-0 forced-colors:before:bg-forced-ink forced-colors:before:forced-color-adjust-none',
  ],
  variants: {
    bordered: { true: 'before:-inset-y-rail-outset before:-start-rail-outset' },
  },
})

/** Surface perimeter, fill and elevation. */
export const surface = tv({
  base: 'border border-rule text-ink',
  variants: {
    tone: { paper: 'bg-paper', raised: 'bg-raised', overlay: 'bg-overlay' },
    elevation: {
      flat: 'shadow-none',
      floating: 'border-surface-edge shadow-floating',
      showcase: 'border-surface-edge shadow-showcase',
    },
  },
  defaultVariants: { tone: 'paper', elevation: 'flat' },
})

/** The field edge: a soft hairline on every side. */
export const fieldEdge = tv({ base: 'rounded-none border border-field-edge' })

/** The filled action edge. */
export const actionEdge = tv({ base: 'rounded-none border border-b-edge border-button-shade' })

/** Paper's type roles. Display roles use the serif; the rest use the body face. */
export const typography = tv({
  variants: {
    role: {
      display: 'paper-type-display my-0 font-display text-display leading-display font-bold tracking-display',
      page: 'paper-type-page my-0 font-display text-page leading-page font-bold tracking-page',
      section: 'paper-type-section my-0 font-display text-section leading-section font-bold tracking-section',
      component: 'paper-type-component font-body text-component leading-component font-bold',
      body: 'paper-type-body font-body text-body leading-body font-regular',
      label: 'paper-type-label font-body text-label leading-label font-semibold tracking-label',
      metadata: 'paper-type-metadata font-body text-metadata leading-metadata font-regular text-muted',
    },
  },
})

export const pressable = tv({
  base: 'transition-feedback duration-quick ease-out',
  variants: {
    scale: { true: 'motion-safe:not-disabled:not-aria-disabled:active:scale-press' },
  },
})

/**
 * On a touch screen, stretches a standalone link's hit area to the target height around its text without moving anything.
 * Not for a link whose overlay covers a positioned parent, such as a linked table row.
 */
export const touchTarget = tv({
  base: 'pointer-coarse:relative pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-target pointer-coarse:before:-translate-y-1/2',
})

/** The keyboard focus ring for custom interactive elements. */
export const focusRing = tv({
  base: 'focus-visible:outline-ring focus-visible:outline-focus focus-visible:outline-offset-ring',
})

/** Menus and comboboxes mark the active item even when focus stays on the input. */
export const forcedHighlight = [
  'forced-colors:data-highlighted:bg-forced-highlight forced-colors:data-highlighted:text-forced-on-highlight',
  'forced-colors:data-highlighted:forced-color-adjust-none',
]

/**
 * An application's frame: a full-height column with a header band, a content column within the frame width and
 * the side gutter, and a container for full-bleed bands such as the footer. Pair the header with `Navbar contained`.
 */
export const appFrame = tv({
  slots: {
    root: 'flex min-h-svh flex-col',
    header: 'sticky top-0 z-header border-b border-rule bg-paper pt-safe-top',
    content: 'mx-auto w-full min-w-0 max-w-frame flex-1 px-gutter pb-frame-bottom pt-frame-top focus:outline-none',
    container: 'mx-auto max-w-content',
  },
})

/**
 * An administration frame: a full-width header band over a sidebar and a content column with no maximum width, so
 * tables and editors use the whole window. Put a `contained` Navbar in the header; below `lg` the sidebar hides, so
 * offer its navigation in the Navbar's menu. Give forms and other reading content their own measure inside the content column.
 */
export const adminFrame = tv({
  slots: {
    root: 'flex min-h-svh flex-col',
    header: 'sticky top-0 z-header border-b border-rule bg-paper pt-safe-top',
    body: 'grid flex-1 grid-cols-admin-shell max-lg:grid-cols-single',
    sidebar: [
      'sticky top-admin-header h-admin-sidebar self-start overflow-y-auto border-e border-rule bg-paper',
      'px-4 pb-frame-bottom pt-5 max-lg:hidden',
    ],
    content: 'min-w-0 px-gutter pb-frame-bottom pt-frame-top focus:outline-none',
  },
  variants: {
    /** The column holds a Sidebar with a `rail`, which owns its insets and its collapse control at the foot. */
    rail: { true: { sidebar: 'overflow-x-hidden px-0 pb-0' } },
    /** The rail is collapsed to its icons, so the column narrows to match. */
    collapsed: { true: { body: 'grid-cols-admin-shell-rail' } },
  },
})

/**
 * How a Base UI popup, dialog or toast enters and leaves. Put it on the element that carries `data-starting-style`.
 * Travel collapses to a fade under reduced motion, and a change Base UI marks `data-instant`, such as a menu opened
 * from the keyboard, does not animate. `pop` grows from the trigger, so use it only on anchored popups.
 */
export const motion = tv({
  base: [
    'transition-enter ease-out data-instant:transition-none',
    'data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-quick',
  ],
  variants: {
    enter: {
      fade: 'duration-standard',
      pop: [
        'origin-(--transform-origin) duration-quick',
        'data-starting-style:scale-enter data-ending-style:scale-enter',
      ],
      rise: 'duration-standard data-starting-style:translate-y-enter data-ending-style:translate-y-enter',
      slide: [
        'duration-standard data-starting-style:translate-x-enter data-ending-style:translate-x-enter',
        'rtl:data-starting-style:-translate-x-enter rtl:data-ending-style:-translate-x-enter',
      ],
    },
  },
  defaultVariants: { enter: 'fade' },
})
