---
title: Paper composition
description: How Tadoku Paper splits UI into paper-ui controls, documented product patterns and application-owned screens, and when to extract or share a component.
---

# Composing Tadoku Paper

Read this when you build or review a screen in a Paper application or change `paper-ui`.

Paper uses three levels of composition. They describe ownership, not mandatory directory names.

| Level | Owns | Location |
| --- | --- | --- |
| Controls | Reusable appearance, semantics, and interaction without Tadoku business state | `frontend/packages/paper-ui/src/components/` |
| Product patterns | The content order, states, and actions of a recognizable Tadoku task section | Documented in the Paper catalogue; code starts beside its consuming screen |
| Screens | Routes, data fetching, permissions, form state, mutations, and arrangement of task sections | The consuming application |

Screens may import local pattern components and `paper-ui` controls. Pattern components may import `paper-ui`. `paper-ui` must not import an application, router, API client, or product service. An application passes data, links, and callbacks into any extracted pattern component; it still owns their effects.

## Form composition

Paper screens use `usePaperForm` from `paper-ui`, built with TanStack Form's
`createFormHookContexts` and `createFormHook`. Wrap the native form with
`form.AppForm`, use `form.Form` for validated submission and error focus, and
bind each control through `form.AppField` and its `field.Input`, `field.Select`
or other control. `form.Form` ignores a submission while the previous one is
still running, so a repeated submit can't send the operation twice. The screen supplies typed default values, validators and
`onSubmit`; controls own accessible labels, hints, errors and interaction.
Validation is configured on the field or form, including required values and
numeric bounds. The native `required`, `min` and `max` props describe the control.

`AmountWithUnit` binds the amount field and takes a separate `unitField` from a
nested `AppField`. Both names stay explicit in the screen's typed values.
A number pasted with surrounding whitespace into `AmountWithUnit` or a
`type="number"` `Input` is entered trimmed, because Firefox would otherwise
leave the input empty. A caller's `onPaste` runs first
and can cancel it; a disabled or read-only control, and text that is not a
number once trimmed, are left to the browser.
Autocomplete values are selected objects or arrays, and `ToggleSelect` stores
an empty array or one selected value. Disabled controls retain their values;
submission handlers own which values belong in the operation.

## When to extract and share

Keep a section in its screen while it has one consumer and a clear local shape. Extract a named component when the section repeats, has meaningful independent states, or becomes hard to understand inside the screen. Name it for the user task or domain concept rather than its layout.

A catalogue pattern describes a product convention; it does not require a React export. Publish a component from `paper-ui` only after the same stable appearance and interaction contract is needed by more than one consumer and its API does not encode application data, routing, permissions, or business rules. Keep product-specific shared code outside `paper-ui` until there is an actual cross-application consumer and an agreed owner.

Put a component in its own file when its API, examples, tests, or consumers warrant it. Small related helpers can share a file. Folder structure should follow responsibility and stay easy to navigate as the application grows.

## Page structure controls

`paper-ui` provides the parts that every Paper screen repeats, so screens compose them instead of restyling headings, facts and states:

| Need | Control |
| --- | --- |
| The page title, with an optional back link, lead, status and page actions | `PageHeader`, the page's only `h1`. Pass `renderLink` to render the back link with the application router |
| A region heading with an optional description, status and actions | `SectionHeading` with an explicit `level` from 2 to 6. Pass `id` and label the section with `aria-labelledby` |
| The current state of a contest, record or service | `StatusTag`, which requires visible text and maps its tone to the status colours |
| An empty, filtered, failed or not-found state | `EmptyState` with an explicit `headingLevel`; `surface` stands alone and `plain` sits inside a container |
| Headline figures | `StatGrid`; `variant="sheet"` boxes them in one ruled row, such as a summary above a chart |
| Points per day across a date range, stacked by series, with an optional running total | `StackedBarChart`, which renders on the server and carries an accessible name and description |
| Facts about one subject | `DescriptionList`, `stacked` or `inline` |
| Filters for one list | `FilterMenu` beside the section heading, and `AppliedFilters` with `variant="removable"` below it. See [Filters](#filters) |
| Page links for a long list | `Pagination`, once, below the list it pages. It isn't designed to sit above a list. In a narrow column, such as a list beside its detail, pass `compact` for one line of Previous, Page X of Y and Next |

These controls own semantics, spacing and type roles, not page layout: screens keep page grids, columns, breakpoints, a main column beside an aside, and page-specific typography, and pass `className`, or `classNames` keyed by part, for them. [Paper styling](paper-styling.md) explains the tokens and utilities they use.

When a group pairs a quiet action (ghost, destructive ghost or a Cancel) with a filled or outline one, the quiet action comes first so the stronger action ends the row.

A destructive action opens its confirmation from a `destructive-ghost` button whose label names the verb and object and ends in an ellipsis, such as Delete page…; it gets no fill, outline or "Danger zone" heading. Only the button that commits it, inside the dialog, uses `destructive`, and repeats the verb, such as Delete page. A change that one click can undo, such as unpublishing, needs no dialog.

A dialog's actions go in `Modal`'s required `footer`. A confirmation uses `kind: 'confirm'`: `Modal` renders Cancel and the action, runs `onConfirm` once, and while it is pending disables both buttons and ignores every dismissal. `onConfirm` resolves to `null` on success, which closes the dialog, or to the failure message the dialog shows; the screen keeps its copy and any navigation after success inside `onConfirm`. Use `kind: 'custom'` for actions the screen owns, such as a form's submit button, which names the form with the `form` attribute so Enter and the button submit the same validated form, and `kind: 'none'` when the content holds its own actions. The implementation is in `frontend/packages/paper-ui/src/components/overlays/Modal/Modal.tsx`.

`PageHeader` and `SectionHeading` wrap according to their content at every width. Status tags stay beside the title while they fit. Actions share the row while the text, status and actions fit together; otherwise actions move below the text without squeezing the title into a narrow column. Long titles still wrap within the available width.

### Page actions

Webv3 page headers take their actions through `PageActions` in
`frontend/apps/webv3/src/components/PageActions.tsx`, with header slot classes
written directly at each call site. Callers split
them into primary and secondary actions. Container queries on `PageHeader` pick
the layout from the header's width alone, so server HTML is already right: from
the `actions-full` container token every action is a button, from
`actions-split` the primary ones stay beside an ellipsis menu of the rest, and
below that the menu holds them all. The actions stay on the title's row, centred
on its first line, instead of moving below the text as other `PageHeader`
actions do.

## Menu triggers

`ActionMenu` accepts either its standard labelled or icon trigger, or an
application-owned button through `trigger`. A supplied trigger owns its markup
and appearance; Paper adds the accessible menu name, open state, keyboard
behavior and focus return while preserving its ref. Do not combine it with
`iconOnly`, `triggerIcon` or `triggerVariant`.

Style the supplied button and its owned children through hover and
`data-popup-open` state. Never reach through Paper's internal wrappers with
descendant selectors. The implementation is in
`frontend/packages/paper-ui/src/components/overlays/ActionMenu/ActionMenu.tsx`.

## Filters

The Filter bar catalogue pattern, in `frontend/packages/paper-ui/src/catalog/examples/pattern.filter-bar.tsx`, shows the composition. The screen owns the selection and the filtering; `FilterMenu` and `AppliedFilters` only report choices.

- The entry point is `FilterMenu` in the actions of the heading of the section it filters. When nothing is applied, its Filters button is the only trace. Applied values sit under the heading as removable chips with the result count.
- Values within a filter combine with "or", and filters combine with "and".
- Menus list only values that still have results under the other filters. A chosen value stays listed even when it has none.
- Removing a value can still leave nothing to show, as can an address with stale filters. Show a plain `EmptyState` that explains the filters, with a Clear filters action.
- There is one Clear all action, which resets every filter and returns focus to the Filters trigger. After clearing from the chips, focus it through the `FilterMenu` ref.
- Filters are URL search parameters, so a filtered view can be shared and reloaded. Pagination resets when a filter changes.
- Filters narrow one view, while tabs switch between views.
- Phones get a full-screen sheet below the tablet breakpoint: `FilterMenu` opens `Drawer` with `size="full"`, with larger rows and a footer that names the result.

## Documenting a pattern

For each catalogue pattern, record:

- The task it helps with, when to use it, and when to avoid it.
- Its anatomy and content order, including what each action does.
- Relevant loading, empty, error, unavailable, permission-limited, and success states. Show only states that the task can actually reach.
- Responsive, keyboard, and assistive-technology behavior.
- Which data and effects belong to the consuming screen, and whether the example is guidance or an exported component.
- The controls it composes and at least one consuming screen or journey.

Use realistic, deterministic catalogue fixtures to illustrate the contract. Verify application behavior through the real screen; a fixture alone cannot prove data flow or persistence. When reviewing a new Paper page, ask whether each section is a control, a documented pattern, or screen-owned composition, and whether its current owner matches its data and reuse needs.
