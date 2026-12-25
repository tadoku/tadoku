---
title: Paper styling
description: How Paper and its applications are styled with Tailwind CSS from one typed token source, how themes, density, breakpoints and reduced motion switch, and the motion rules.
---

# Styling with Paper tokens

Read this when you style or animate anything in `paper-ui`, webv3, authv2 or paper-styleguide, or add a design token.

Paper's build turns the typed tokens in `frontend/packages/paper-ui/src/tokens` into the Tailwind CSS v4 theme, and components and screens use the utilities that theme defines: `color.paper` becomes `bg-paper`.

## Write styles

- Add a token when a value is needed and none fits. Name it for its role and put it in the right tier.
- `hover:` also applies while an element is pressed, which is the only feedback a touch screen gives, so give every control a `hover:` style and no `active:` twin. A menu or list item that follows `data-highlighted` takes `active:` instead. Compact controls such as an icon button or chip add `pressable()`.

## Motion

Motion explains a change; it never decorates or delays one. The rules follow Emil Kowalski's [animation essays](https://emilkowal.ski/ui/you-dont-need-animations).

- Give a Base UI popup, dialog, toast or backdrop `motion({ enter })` from `frontend/packages/paper-ui/src/foundations/recipes.ts` instead of assembling transition utilities: `pop` for anchored popups, `rise` for dialogs, `slide` for toasts, `fade` for backdrops.
- Do not animate what people do many times a day or start from the keyboard: list highlights, tab switches, command menus. Hover colour changes may take `duration-quick`; nothing else on hover moves.
- A new movement token uses the `{ full, reduced }` shape, so it collapses to a fade under reduced motion without per-component overrides.
- A drag gesture writes `transform` on the dragged element, never a custom property on a parent; captures the pointer and ignores extra touches; and dismisses on distance or a flick.
- Check new motion at 2–5× slow motion in the browser's animation tools, and with reduced motion turned on.
