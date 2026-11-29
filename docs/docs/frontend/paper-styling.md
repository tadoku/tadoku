---
title: Paper styling
description: How Paper and its applications are styled with Tailwind CSS from one typed token source, how themes, density, breakpoints and reduced motion switch, the motion rules, and which checks keep styles on tokens.
---

# Styling with Paper tokens

Read this when you style or animate anything in `paper-ui`, webv3, authv2, paper-playground or paper-styleguide, or add a design token.

Paper applications have no handwritten CSS. Every value comes from the typed tokens in `frontend/packages/paper-ui/src/tokens`, which Paper's build turns into the Tailwind CSS v4 theme, and components and screens use the utilities that theme defines.

## Token tiers

| Tier | Where | What it holds |
| --- | --- | --- |
| Primitives | `frontend/packages/paper-ui/src/tokens/palette.ts` and the scales in `theme.ts` | Colour ramps and the spacing, type, line-height, radius, border, shadow, motion, z-index and breakpoint steps. Screens never read the palette directly |
| Semantic | `theme.ts` | Surface, text, rule, action, focus, status, chart, heat and activity colours, each with a light and a dark value, and the type roles. Violet belongs to links and actions, so activity colours avoid it |
| Component | `theme.ts` and `effects.ts` | Knobs that one control needs and the semantic set does not name, such as the footer band colours or the table scroll shade |
| Layout | `layout.ts` | Page widths, gutters, grids and brand sizes that the applications use |

Each key is a Tailwind theme namespace, so `color.paper` becomes `bg-paper`, `spacing['field-x']` becomes `px-field-x` and `container.measure` becomes `max-w-measure`. Spacing steps follow Tailwind's quarter-rem names: `p-3` is 12px. A value can be a string, `{ light, dark }`, `{ comfortable, compact }`, `{ full, reduced }` for movement that collapses under reduced motion, or a breakpoint map such as `{ base, tablet, sm }`, and may read other tokens with `var(--…)`.

`frontend/packages/paper-ui/scripts/build-assets.mjs` writes `dist/theme.css` from `themeCss()` in `frontend/packages/paper-ui/src/tokens/css.ts`. That file registers the tokens with `@theme reference` after `--*: initial`, so only Paper's utilities exist; declares every token on `:root`; re-declares what a `data-theme`, `data-density`, breakpoint or `prefers-reduced-motion: reduce` changes, including tokens that read those, inside each scope; registers Paper's built components as a Tailwind source; declares the `dark:` and `compact:` variants; and loads the bundled fonts. The generator fails the build when a token reads an unknown token or a container or height key would be hidden by a spacing key of the same name.

## Set up an application

Each Paper application has exactly one stylesheet, `src/styles.css`, and adds `@tailwindcss/vite` to its Vite plugins:

```css
@import "paper-ui/theme.css";
@tailwind utilities;
@source "./";
```

`@tailwind utilities` keeps the utilities in the same file as the theme; a separate `@import` of Tailwind's utilities stylesheet is compiled on its own by the TanStack Start development server and loses the theme. Tailwind's Preflight reset is left out on purpose: Paper and the CMS content keep the browser's element defaults. Instead the root element takes `documentClassName` and the body `bodyClassName` from `paper-ui`; their zero-specificity utilities set the page surface, type, box sizing, link hover and focus ring, so any component utility overrides them. Set `data-theme` and `data-density` on `<html>`. An application that renders the catalogue adds `@source` for `paper-ui/dist/catalog.js`.

## Write styles

- Put static application classes directly in JSX, including repeated strings. Use `cn()` with complete class strings for conditional styling; do not store static app classes in JavaScript constants or construct fragments such as `` `p-${size}` ``. Paper recipes remain the owner of reusable variants.
- Component recipes are `tv()` calls from `paper-ui`'s `tv`, configured with Paper's token names so `cn()` and a component's `className` replace conflicting utilities instead of competing with them. A later `text-*` size also drops an earlier `leading-*`, as Tailwind's font-size utilities set line height.
- A bespoke trigger can own its native button markup and use the public `buttonClassName()` recipe. Use that composition when its content and responsive layout differ from Button; keep ordinary controls on Button and its variants.
- Components with several parts take `classNames` keyed by part, such as `PageHeader classNames={{ actions: 'gap-2' }}`.
- Shared compositions are exported as recipes and components: `stack()`, `cluster()`, `measure()`, `surface()`, `accentRail()`, `typography({ role })`, `motion({ enter })`, `appFrame()`, `adminFrame()`, `prose()`, `entryList()`, `listRows()`, `entryLink()`, `metaLine()`, `listFooter()`, `formFooter()`, `IconTile`, `SkipLink`, `SiteFooter` and `Navbar contained`. Promote a pattern to Paper when a second application needs it.
- Arbitrary variants such as `[&_a]:underline` or `has-[>input:focus-visible]:outline-halo` are fine; they select elements. Inside one, write `.class` names without underscores, because Tailwind reads `_` as a space.
- Colours switch with `data-theme`, so `bg-paper` needs no `dark:` twin. Use `dark:` only for content that differs per theme, such as a reversed logo.
- Add a token when a value is needed and none fits. Name it for its role, put it in the right tier and reuse it rather than adding a near duplicate.
- Elements keep their `paper-*` part names, such as `paper-button--outline`, as stable hooks for tests and tooling. Never style them from CSS.

## Motion

Motion explains a change; it never decorates or delays one. These rules follow Emil Kowalski's
[You Don't Need Animations](https://emilkowal.ski/ui/you-dont-need-animations),
[7 Practical Animation Tips](https://emilkowal.ski/ui/7-practical-animation-tips),
[Good vs Great Animations](https://emilkowal.ski/ui/good-vs-great-animations),
[Great Animations](https://emilkowal.ski/ui/great-animations),
[Building a Toast Component](https://emilkowal.ski/ui/building-a-toast-component) and
[Building a Drawer Component](https://emilkowal.ski/ui/building-a-drawer-component).

- Give a Base UI popup, dialog, toast or backdrop `motion({ enter })` from `frontend/packages/paper-ui/src/foundations/recipes.ts` instead of assembling transition utilities: `pop` for anchored popups, which grow from the trigger through `--transform-origin`; `rise` for dialogs; `slide` for toasts; `fade` for backdrops. It eases out over opacity and transform, keeps only the fade under reduced motion and does not animate when Base UI sets `data-instant`, as it does for a menu opened from the keyboard or closed with Escape.
- Do not animate what people do many times a day or start from the keyboard: list highlights, tab switches, command menus. Hover colour changes may take `duration-quick`; nothing else on hover moves.
- Stay at or under `duration-deliberate` (240ms). Use the `ease-out` token to enter and leave, `ease-in-out` to move something already on screen, `ease-sheet` for full-height sheets and the default `ease` only for colour changes. Never ease in.
- Animate only `transform` and `opacity` (`transition-enter`), plus colours for feedback (`transition-feedback`). Never animate size, position or `inset`.
- Use transitions for interactive state so a reversed change continues from where it is. Keyframes (`animate-*`) are only for indefinite loops such as spinners, which stop under `motion-reduce:`.
- Never grow from nothing: entrances start at `scale-enter` (0.98) or `translate-*-enter` (0.5rem). Pressed controls shrink to `scale-press` (0.97).
- Movement comes from `{ full, reduced }` tokens, so it collapses to a fade under reduced motion without per-component overrides. A new movement token uses that shape.
- A drag gesture writes `transform` on the dragged element, never a custom property on a parent; captures the pointer and ignores extra touches; and dismisses on distance or a flick.
- Check new motion at 2–5× slow motion in the browser's animation tools, and with reduced motion turned on.

## Guard rails

| Check | Rejects |
| --- | --- |
| The `--*: initial` theme reset | Tailwind's default scale: `bg-slate-500` or `max-w-2xl` compile to nothing |
| `paper/no-arbitrary-values` in `frontend/.oxlintrc.json` | Arbitrary values such as `p-[13px]` or `bg-[#fff]`. The only arbitrary values allowed read a Paper token or a Base UI runtime property, such as `w-(--anchor-width)` or `[background:var(--effect-table-scroll)]`; `frontend/packages/paper-ui/src/foundations/document.ts` is exempt because it styles elements Paper does not render |
| `shadcn/no-unknown-classes` | Utilities and variants that generate no CSS in the built Paper theme. Explicit marker allowlists in `frontend/.oxlintrc.paper.json` permit non-styling hooks; add a marker only when it names a test or tooling hook |
| `shadcn/no-raw-colors` | Colors outside the generated Paper theme |
| `shadcn/no-restyle` | Application overrides of Button appearance and internal spacing. Placement utilities remain allowed; Surface padding remains caller-controlled, including zero |
| `paper/no-literal-styles` | Literal values in a JSX `style` object; computed values such as a measured width stay allowed |
| `paper/motion-tokens` | Bare durations and delays such as `duration-150`, and `transition-all` |
| `pnpm check:paper-boundaries` | Any `.css` file in `paper-ui` outside `dist`, a second stylesheet in a Paper application, or an entry stylesheet with anything other than `@import`, `@tailwind`, `@source`, `@layer`, `@custom-variant` and `@font-face`, or one that does not import `paper-ui/theme.css` |

Other utilities with bare numeric values, such as `z-10`, still compile without a token. Review catches those.

`pnpm lint`, `pnpm check:lint` and each Paper package’s lint script build Paper first so lint reads the same generated theme as the applications. `frontend/packages/paper-ui/components.json` points lint at that theme inside the package. The pinned `@shadcn/lint` dependency has a pnpm patch in `frontend/patches/@shadcn__lint@0.2.5.patch` for Tailwind directive discovery and non-color theme namespaces. `pnpm check:lint` exercises the installed CLI against valid Paper tokens, invalid utilities and variants, raw colors, and component contracts.

The plugin cannot resolve every imported recipe or runtime class value. Static-class inlining is a source convention; `require-static-classes` is not enabled because it also rejects supported Paper recipe calls. The class checks validate the literal strings they can extract, not all runtime styling.
