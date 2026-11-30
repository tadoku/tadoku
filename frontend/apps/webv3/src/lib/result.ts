/** A read: the validated answer, or `ok: false` when the API failed or answered something unreadable. */
export type Read<T> = { ok: true; data: T } | { ok: false }

/** A read of one item: the parsed item, `not-found` when the API has none there, or `unavailable`. */
export type Content<T> = { kind: 'found'; data: T } | { kind: 'not-found' } | { kind: 'unavailable' }

/** A change's outcome: its answer, or why it failed. Each module names its own reasons. */
export type Result<T, R extends string> = { ok: true; data: T } | { ok: false; reason: R }
