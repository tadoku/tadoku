/**
 * An empty object with a type, for `withPaperForm`: TanStack Form reads `defaultValues` and `props` there for their
 * types, and the form and the props a component is rendered with replace them.
 */
export const typed = <T extends object>() => ({}) as T
