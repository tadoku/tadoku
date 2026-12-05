---
title: Paper styling
description: How Paper and its applications are styled with Tailwind CSS from one typed token source, how themes, density, breakpoints and reduced motion switch, the motion rules, and which checks keep styles on tokens.
---

# Styling with Paper tokens

Read this when you style or animate anything in `paper-ui`, webv3, authv2 or paper-styleguide, or add a design token.

Paper applications have no handwritten CSS. Every value comes from the typed tokens in `frontend/packages/paper-ui/src/tokens`, which Paper's build turns into the Tailwind CSS v4 theme, and components and screens use the utilities that theme defines: `color.paper` becomes `bg-paper`.

## Token tiers

| Tier | What it holds |
| --- | --- |
| Primitives | Colour ramps and scales. Screens never read the palette directly |
| Semantic | Surface, text, rule, action, focus, status, chart, heat and activity colours, each with a light and a dark value, and the type roles. Violet belongs to links and actions, so activity colours avoid it |
| Component | Knobs that one control needs and the semantic set does not name, such as the chip fill or the table scroll shade |
| Layout | Page widths, gutters, grids and brand sizes |

## Set up an application

A Paper application's only stylesheet, `src/styles.css`, reads:

```css
@import "paper-ui/theme.css";
@tailwind utilities;
@source "./";
```

`@tailwind utilities` keeps the utilities in the same file as the theme; a separate `@import` of Tailwind's utilities stylesheet is compiled on its own by the TanStack Start development server and loses the theme. Tailwind's Preflight reset is left out on purpose: Paper and the CMS content keep the browser's element defaults. An application that renders the catalogue adds `@source` for `paper-ui/dist/catalog.js`.

## Write styles

- Put static application classes directly in JSX, including repeated strings. Use `cn()` with complete class strings for conditional styling; do not store static app classes in JavaScript constants or construct fragments such as `` `p-${size}` ``. Paper recipes remain the owner of reusable variants.
- Component recipes are `tv()` calls from `paper-ui`'s `tv`, configured with Paper's token names so `cn()` and a component's `className` replace conflicting utilities instead of competing with them. A later `text-*` size also drops an earlier `leading-*`.
- A bespoke trigger whose content and responsive layout differ from Button can own its native button markup and use `buttonClassName()`; keep ordinary controls on Button.
- Use a recipe or component exported from `frontend/packages/paper-ui/src/index.ts` before repeating its utilities. Promote a pattern to Paper when a second application needs it.
- Arbitrary variants such as `[&_a]:underline` are fine; they select elements. Inside one, write `.class` names without underscores, because Tailwind reads `_` as a space.
- Colours switch with `data-theme`, so `bg-paper` needs no `dark:` twin. Use `dark:` only for content that differs per theme, such as a reversed logo.
- Add a token when a value is needed and none fits. Name it for its role, put it in the right tier and reuse it rather than adding a near duplicate.
- `paper-*` part names, such as `paper-button--outline`, are neither styling nor test hooks; tests select by role, label or text, as [Webv3 testing](webv3-testing.md) describes.

## Motion

Motion explains a change; it never decorates or delays one. The rules follow Emil Kowalski's [animation essays](https://emilkowal.ski/ui/you-dont-need-animations).

- Give a Base UI popup, dialog, toast or backdrop `motion({ enter })` from `frontend/packages/paper-ui/src/foundations/recipes.ts` instead of assembling transition utilities: `pop` for anchored popups, `rise` for dialogs, `slide` for toasts, `fade` for backdrops.
- Do not animate what people do many times a day or start from the keyboard: list highlights, tab switches, command menus. Hover colour changes may take `duration-quick`; nothing else on hover moves.
- A new movement token uses the `{ full, reduced }` shape, so it collapses to a fade under reduced motion without per-component overrides.
- A drag gesture writes `transform` on the dragged element, never a custom property on a parent; captures the pointer and ignores extra touches; and dismisses on distance or a flick.
- Check new motion at 2–5× slow motion in the browser's animation tools, and with reduced motion turned on.

## Guard rails

The Paper lint rules in `frontend/.oxlintrc.json` and `frontend/.oxlintrc.paper.json` and `pnpm check:paper-boundaries` keep styles on tokens. Add a `shadcn/no-unknown-classes` marker only when it names a test or tooling hook. Bare numeric utilities such as `z-10` still compile without a token; review catches those. The class checks validate only the literal strings they can extract, not imported recipes or runtime class values.
