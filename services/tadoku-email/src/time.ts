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
