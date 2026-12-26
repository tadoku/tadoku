import type { ImmersionContest, ImmersionLog } from 'api-client'

// Contest dates are UTC calendar days. Formatting them by hand keeps server (Node ICU) and browser markup identical.
export const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']

/** The one locale for numbers and plurals, so the server and every browser render the same text. */
export const numberLocale = 'en-US'

/** Amounts, durations and counts, to at most one decimal, for example `2.3`. */
export const numberFormat = new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 1 })
const amountPlural = new Intl.PluralRules(numberLocale, { maximumFractionDigits: 1 })

/** A log's UTC date. The time in created_at can come from a later save. */
export const logDay = (createdAt: string) => new Date(createdAt).toISOString().slice(0, 10)

/** Today's UTC date, `YYYY-MM-DD`. Read it in a loader, never while rendering, so server and browser agree. */
export const utcToday = () => new Date().toISOString().slice(0, 10)

const relativeTime = new Intl.RelativeTimeFormat(numberLocale, { numeric: 'auto' })

/** How long before `today`, from `utcToday`, a timestamp's UTC day was, such as `today`, `3 days ago` or `2 years ago`. */
export function timeAgo(timestamp: string, today: string) {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(new Date(timestamp).toISOString().slice(0, 10))) / 86_400_000))
  // The limits start months and years at 2: `last month` and `last year` would say less than the days or months do.
  if (days < 61) return relativeTime.format(-days, 'day')
  if (days < 731) return relativeTime.format(-Math.floor(days / 30.4), 'month')
  return relativeTime.format(-Math.floor(days / 365.25), 'year')
}

/** A timestamp to the minute in UTC, such as `2025-04-09 18:22 UTC`. */
export const utcMinute = (timestamp: string) => `${new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ')} UTC`

export const dayAndMonth = (date: string) => `${Number(date.slice(8, 10))} ${months[Number(date.slice(5, 7)) - 1]}`
const dayFormat = new Intl.DateTimeFormat(numberLocale, { dateStyle: 'medium', timeZone: 'UTC' })

/** For example `Nov 4, 2026` for `2026-11-04`, as heatmap tooltips name a day. */
export const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`))
export const formatDate = (date: string) => `${dayAndMonth(date)} ${date.slice(0, 4)}`
export const formatPeriod = ({ contest_start: start, contest_end: end }: Pick<ImmersionContest, 'contest_start' | 'contest_end'>) =>
  `${start.slice(0, 4) === end.slice(0, 4) ? dayAndMonth(start) : formatDate(start)} – ${formatDate(end)}`

/** An amount in its unit, plural as the amount is shown: `1 page`, `2.3 pages`, `0 pages`. */
export const formatAmount = (amount: number, unitName: string) =>
  `${numberFormat.format(amount)} ${unitName.toLowerCase()}${amountPlural.select(amount) === 'one' ? '' : 's'}`

/** A duration: minutes to at most one decimal under an hour, then hours and whole minutes, for example `1.7 min`, `1 hr` or `1 hr 30 min`. */
export function formatDuration(seconds: number) {
  // Rounded before the comparison, so 59.97 minutes are an hour rather than `60 min`.
  if (Math.round(seconds / 6) < 600) return `${numberFormat.format(seconds / 60)} min`
  const minutes = Math.round(seconds / 60)
  const rest = minutes % 60
  return `${numberFormat.format(Math.floor(minutes / 60))} hr${rest ? ` ${rest} min` : ''}`
}

/** A log's amount in its unit and its duration, for example `12 pages · 30 min`. */
export function formatTracking(log: Pick<ImmersionLog, 'amount' | 'unit_name' | 'duration_seconds'>) {
  const values = []
  if (log.unit_name) values.push(formatAmount(log.amount, log.unit_name))
  if (log.duration_seconds !== undefined) values.push(formatDuration(log.duration_seconds))
  return values.join(' · ')
}

/** Whether the log is tagged NSFW, ignoring case; such a description stays hidden until the reader chooses to see it. */
export const isNsfw = (log: Pick<ImmersionLog, 'tags'>) => log.tags.some(tag => tag.toLowerCase() === 'nsfw')

/** What links and titles call a log: its description, or its language and activity when it has none or is NSFW. */
export const logName = (log: Pick<ImmersionLog, 'description' | 'tags' | 'language' | 'activity'>) =>
  log.description && !isNsfw(log) ? log.description : `${log.language.name} ${log.activity.name.toLowerCase()}`

/** Every score and point total, always to one decimal, for example `12.5` or `12.0`. */
export const scoreFormat = new Intl.NumberFormat(numberLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const scorePlural = new Intl.PluralRules(numberLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Scoring multipliers, to three significant digits. */
export const rateFormat = new Intl.NumberFormat(numberLocale, { maximumSignificantDigits: 3 })

/** The unit word for a score as `scoreFormat` shows it: `1.0 points` takes the plural, as English does. */
export const pointsUnit = (score: number) => (scorePlural.select(score) === 'one' ? 'point' : 'points')

/** A whole count with its noun, for example `1 log` or `1,204 logs`. */
export const countLabel = (count: number, noun: string) => `${numberFormat.format(count)} ${noun}${count === 1 ? '' : 's'}`

const ordinal = new Intl.PluralRules('en', { type: 'ordinal' })
const ordinalSuffix: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' }

/** A rank in words, for example `1st`. */
export const place = (rank: number) => `${rank}${ordinalSuffix[ordinal.select(rank)]}`
