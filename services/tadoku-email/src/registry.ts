export type RenderedEmail = { subject: string; html: string; text: string }

export type Template = (data: Record<string, string>) => Promise<RenderedEmail>

// Keyed by the spec's TemplateName.
export const registry: Partial<Record<string, Template>> = {}
