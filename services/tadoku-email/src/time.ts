import { z } from 'zod'

// An RFC3339 timestamp. RFC3339 allows a lowercase t and z, which z.iso.datetime does not.
export const rfc3339 = z
  .string()
  .transform((value) => value.toUpperCase())
  .pipe(z.iso.datetime({ offset: true }))

const utc = new Intl.DateTimeFormat('en', {
  dateStyle: 'long',
  timeStyle: 'short',
  hourCycle: 'h23',
  timeZone: 'UTC',
})

// Formats an RFC3339 timestamp for an email body, in UTC because the recipient's time zone is unknown.
export function formatUtc(rfc3339: string) {
  return `${utc.format(new Date(rfc3339))} UTC`
}
