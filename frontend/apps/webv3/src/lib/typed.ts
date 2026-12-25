/**
 * An empty object with a type, for `withPaperForm`: TanStack Form reads `defaultValues`, `onSubmitMeta` and `props`
 * there for their types, and the form and the props a component is rendered with replace them.
 */
// oxlint-disable-next-line typescript/consistent-type-assertions -- The one place that names a type without its value.
export const typed = <T extends object>() => ({}) as T
