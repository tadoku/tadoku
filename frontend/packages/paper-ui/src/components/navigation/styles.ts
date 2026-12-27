import { motion, pressable } from "../../foundations/recipes";
import { tv } from "../../foundations/variants";

export const navigationIcon = "paper-navigation__icon grid size-icon flex-none place-items-center *:size-full";

const mobileTrigger = pressable({
  className: "hidden size-target min-h-target min-w-target flex-none cursor-pointer place-items-center border-0 bg-transparent p-0 text-ink not-disabled:active:bg-neutral-hover max-lg:grid",
});

const barLink = [
  pressable(),
  "inline-flex min-h-control cursor-pointer select-none items-center gap-inline border-0 bg-transparent px-field-x",
  "font-semibold text-ink no-underline aria-disabled:cursor-default aria-disabled:opacity-faded",
  "not-aria-disabled:hover:bg-neutral-hover not-aria-disabled:active:bg-neutral-hover",
  "aria-[current=page]:shadow-current-bar forced-colors:aria-[current=page]:underline",
];

export const navbar = tv({
  slots: {
    root: "paper-navbar relative z-header border-b border-rule bg-paper",
    inner: "paper-navbar__inner flex min-h-control items-center justify-between gap-inline px-field-x",
    brand: "paper-navbar__brand flex items-center",
    brandLink: "inline-flex items-center font-bold text-ink no-underline",
    links: "paper-navbar__desktop-links ms-auto flex items-stretch gap-1 max-lg:hidden",
    link: ["paper-navbar__link", ...barLink],
    trigger: ["paper-navbar__dropdown-trigger", ...barLink],
    actions: "paper-navbar__actions flex items-center gap-inline",
    mobileTrigger: ["paper-navbar__mobile-trigger disabled:cursor-progress", mobileTrigger],
    /** Before hydration: a link to the panel, which `:target` opens without JavaScript. */
    mobileFallback: ["paper-navbar__mobile-fallback select-none", mobileTrigger],
    positioner: "paper-navbar__positioner z-popover outline-none",
    dropdown: [
      "paper-navbar__dropdown min-w-menu py-1.5",
      motion({ enter: "pop" }),
    ],
    item: [
      pressable(),
      "paper-navbar__dropdown-item flex min-h-control cursor-default items-center gap-inline px-field-x py-field-y",
      "text-ink no-underline outline-none data-highlighted:bg-action data-highlighted:text-on-action",
      "not-data-disabled:active:bg-action-active not-data-disabled:active:text-on-action",
      "data-disabled:cursor-default data-disabled:opacity-faded",
    ],
    panel: [
      "paper-navbar__mobile-panel hidden border-t border-rule-subtle p-2",
      "transition-enter duration-standard ease-out starting:opacity-0 starting:-translate-y-enter",
    ],
    mobileLink: [
      "paper-navbar__mobile-link w-full", ...barLink,
      "aria-[current=page]:shadow-current-bar-start aria-[current=page]:text-link",
    ],
    groupTitle: "mx-field-x mb-1 mt-4 text-metadata leading-metadata text-muted uppercase",
    loading: [
      "paper-navbar__loading absolute inset-x-0 -bottom-px h-0.5 overflow-hidden bg-rule-subtle",
      "transition-opacity duration-quick ease-out delay-loading starting:opacity-0",
      "after:block after:h-full after:w-2/5 after:animate-progress after:bg-action",
      "motion-reduce:after:w-full motion-reduce:after:animate-none",
    ],
  },
  variants: {
    open: { true: { panel: "max-lg:block" } },
    fallback: { true: { panel: "max-lg:target:block" } },
    alone: { true: { actions: "ms-auto" } },
    /** Inside an application frame's header band: the bar keeps to the frame width and its gutter. */
    contained: {
      true: {
        root: "static mx-auto max-w-frame border-0 px-gutter",
        inner: "px-0 py-2 max-lg:gap-2",
        brand: "max-lg:shrink-0",
        brandLink: "gap-brand-gap",
        actions: "max-lg:ms-auto max-lg:[&_.paper-button]:min-h-target",
        panel: [
          "border-t-0 px-gutter pb-3 pt-1 max-lg:absolute max-lg:inset-x-0 max-lg:top-full max-lg:z-header",
          "max-lg:max-h-mobile-menu max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:border-b max-lg:border-rule max-lg:bg-paper",
        ],
        mobileLink: "max-lg:min-h-target",
      },
    },
  },
});

export type NavbarSlot = keyof typeof navbar.slots;

export const sidebar = tv({
  slots: {
    root: "paper-sidebar grid gap-6 compact:gap-4",
    section: "paper-sidebar__section grid gap-1",
    title: "paper-sidebar__title mb-1 mt-0 font-body text-label leading-label uppercase",
    titleText: "",
    list: "paper-sidebar__list m-0 grid list-none gap-1 p-0",
    link: [
      "paper-sidebar__link group/link relative flex min-h-control select-none items-center gap-inline pe-field-x ps-rail-inset",
      "text-muted no-underline before:absolute before:inset-y-0 before:start-0 before:w-rail before:bg-transparent",
      "not-aria-disabled:not-aria-[current=page]:hover:bg-raised not-aria-disabled:hover:text-ink",
      "aria-[current=page]:bg-action-soft aria-[current=page]:text-ink forced-colors:aria-[current=page]:underline",
      "aria-[current=page]:before:bg-link aria-disabled:cursor-default aria-disabled:opacity-faded",
    ],
    icon: navigationIcon,
    label: "",
    toggle: "",
    tip: "",
  },
  variants: {
    /**
     * A sidebar that collapses to its icons. Icons sit at the same inset in both states, centred in the collapsed
     * column, and the current-page edge and hover band run to the column's edge.
     */
    rail: {
      true: {
        root: "flex h-full flex-col",
        title: [
          "relative overflow-hidden ps-rail-icon",
          "after:absolute after:inset-x-3 after:top-px after:h-px after:bg-rule after:opacity-0 after:transition-opacity after:duration-quick",
        ],
        titleText: "transition-opacity duration-quick",
        // Labels never widen the column, so the collapsed rail keeps its width.
        list: "grid-cols-single",
        link: "ps-rail-icon transition-colors duration-quick before:transition-opacity before:duration-quick",
        // A tile around the icon that takes only the icon's width, so the label keeps its gap.
        icon: "paper-sidebar__icon grid size-10 -mx-2.5 flex-none place-items-center transition-colors duration-quick *:size-icon",
        label: "min-w-0 overflow-hidden whitespace-nowrap transition-opacity duration-quick",
        toggle: [
          "paper-sidebar__toggle group/link relative mb-1 mt-auto flex min-h-control w-full cursor-pointer items-center gap-inline",
          "border-0 bg-transparent pe-field-x ps-rail-icon text-start font-body text-body text-muted hover:bg-raised hover:text-ink",
        ],
        tip: [
          "paper-sidebar__tip whitespace-nowrap border border-rule-strong bg-overlay px-2 py-1",
          "font-body text-metadata leading-metadata text-ink",
        ],
      },
    },
    /** Collapsed: titles give way to dividers, labels to tooltips, and the current page's edge and band to a tile. */
    collapsed: {
      true: {
        title: "after:opacity-100",
        titleText: "opacity-0",
        link: "not-aria-disabled:not-aria-[current=page]:hover:bg-transparent aria-[current=page]:bg-transparent aria-[current=page]:before:opacity-0",
        icon: [
          "group-hover/link:bg-raised group-aria-[current=page]/link:bg-action-soft group-aria-[current=page]/link:text-link",
          "forced-colors:group-aria-[current=page]/link:border",
        ],
        label: "opacity-0",
        toggle: "hover:bg-transparent",
      },
    },
  },
});

export const breadcrumb = tv({
  slots: {
    list: "paper-breadcrumb__list m-0 flex min-w-0 list-none flex-wrap items-center gap-1 p-0",
    item: "paper-breadcrumb__item flex items-center gap-1.5",
    /** Phones keep the parent and the current page. */
    distant: "max-tablet:hidden",
    link: "paper-breadcrumb__link flex items-center gap-1.5 text-link underline underline-offset-link",
    current: "paper-breadcrumb__current flex items-center gap-1.5 text-muted",
    separator: "paper-breadcrumb__separator mx-1 text-rule-strong",
  },
});

export const tabbar = tv({
  slots: {
    root: "paper-tabbar",
    list: "paper-tabbar__list m-0 list-none p-0",
    link: [
      pressable(),
      "paper-tabbar__link relative flex min-h-control cursor-pointer items-center gap-inline whitespace-nowrap",
      "border-0 bg-transparent px-field-x font-semibold text-muted no-underline max-sm:px-2",
      "not-aria-disabled:not-aria-[current=page]:hover:bg-tab-hover",
      "not-aria-disabled:not-aria-[current=page]:hover:text-ink",
      "not-aria-disabled:active:bg-tab-hover not-aria-disabled:active:text-ink",
      "aria-[current=page]:text-ink forced-colors:aria-[current=page]:underline aria-disabled:cursor-default aria-disabled:opacity-faded",
    ],
  },
  variants: {
    orientation: {
      horizontal: {
        // The scroll padding keeps a focused or current tab clear of the faded edge.
        list: "paper-tabbar__list--horizontal flex scroll-px-6 overflow-x-auto shadow-rule-bottom",
        link: "aria-[current=page]:shadow-current-bar",
      },
      vertical: {
        root: "paper-tabbar--vertical",
        list: "paper-tabbar__list--vertical grid shadow-rule-start",
        link: "aria-[current=page]:shadow-current-bar-start",
      },
    },
  },
});

export type TabbarSlot = keyof typeof tabbar.slots;

const paginationItem = [
  pressable(),
  "inline-flex min-h-control min-w-control cursor-pointer items-center justify-center gap-1.5",
  "border-0 bg-transparent px-2 text-ink no-underline",
];

export const pagination = tv({
  slots: {
    root: "paper-pagination",
    list: [
      "paper-pagination__list m-0 flex list-none items-center justify-end gap-1 p-0 max-tablet:justify-between",
    ],
    /** Phones keep only the current page, as "2 of 5", between Previous and Next. */
    otherPage: "max-tablet:hidden",
    control: [
      "paper-pagination__control",
      ...paginationItem,
      "not-aria-disabled:hover:bg-neutral-hover not-aria-disabled:active:bg-neutral-hover aria-disabled:cursor-default aria-disabled:text-muted",
    ],
    page: [
      "paper-pagination__page",
      ...paginationItem,
      "not-aria-[current=page]:hover:bg-neutral-hover not-aria-[current=page]:active:bg-neutral-hover",
      "aria-[current=page]:cursor-default aria-[current=page]:font-semibold aria-[current=page]:text-ink",
      "aria-[current=page]:shadow-current-bar",
    ],
    of: "paper-pagination__of hidden font-regular max-tablet:inline",
    gap: "paper-pagination__gap grid w-control place-items-center text-muted max-tablet:hidden",
    edgeLabel: "paper-pagination__edge-label",
  },
  variants: {
    /** One line at any width: icon-only Previous and Next around "Page 2 of 5", for a narrow column. */
    compact: {
      true: {
        list: "justify-between",
        page: "whitespace-nowrap tabular-nums aria-[current=page]:font-regular aria-[current=page]:shadow-none",
        edgeLabel: "sr-only",
      },
    },
  },
});

export type PaginationSlot = keyof typeof pagination.slots;
