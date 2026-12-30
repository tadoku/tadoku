import type { FilterMenuSection, FilterMenuValue } from 'paper-ui'
import { z } from './zod'
import { normalizeTag } from './log-draft'
import { activityId, activitySlug, type ActivitySlug } from './activity'
import type { ImmersionContestProfileSummary } from 'api-client'

/**
 * A contest profile's filters as its address holds them: language codes, lower-case activity names such as
 * `listening`, and tags. Values in one filter match any of them; filters combine.
 */
export type ProfileFilters = { language: string[]; activity: ActivitySlug[]; tag: string[] }

export const noFilters: ProfileFilters = { language: [], activity: [], tag: [] }

// The query accepts 1–10 characters, including punctuation. An encoded NUL makes the API return 400.
const validLanguageFilter = (code: string) => code.length > 0 && [...code].length <= 10 && !code.includes('\0')

/** The most values the API accepts in each filter. */
export const filterLimits = { language: 10, activity: 10, tag: 20 } as const

/** The filters as the API reads them, with the contract's limits: language codes, activity IDs and tags. */
export const logFiltersSchema = z.object({
  language: z.array(z.string().refine(validLanguageFilter)).max(filterLimits.language),
  activity: z.array(z.int().min(1).max(32767)).max(filterLimits.activity),
  tag: z.array(z.string().refine(tag => tag.length > 0 && [...tag].length <= 50)).max(filterLimits.tag),
})

export type LogFilters = z.infer<typeof logFiltersSchema>

const values = (raw: unknown, normalize = (value: string) => value.trim()) =>
  (Array.isArray(raw) ? raw : [raw]).flatMap(value => (typeof value === 'string' ? [normalize(value)] : []))

const distinct = (items: string[]) => [...new Set(items)]

const limited = (filters: ProfileFilters, extra: 0 | 1): ProfileFilters => ({
  language: filters.language.slice(0, filterLimits.language + extra),
  activity: filters.activity.slice(0, filterLimits.activity + extra),
  tag: filters.tag.slice(0, filterLimits.tag + extra),
})

/**
 * Reads the filters from an address's search, dropping what the API would refuse or can't match: malformed language
 * codes, unknown activities, empty or overlong tags and repeats. Tags are trimmed and lower-cased, as the API stores
 * them. Keep one extra choice per filter so the page can show the overflow and let the user correct it.
 */
export function parseFilters(search: Record<string, unknown>): ProfileFilters {
  return limited({
    language: distinct(values(search.language).filter(validLanguageFilter)),
    activity: distinct(values(search.activity).filter(name => activityId(name) !== undefined)) as ActivitySlug[],
    tag: distinct(values(search.tag, normalizeTag).filter(tag => tag.length > 0 && [...tag].length <= 50)),
  }, 1)
}

export function toLogFilters(filters: ProfileFilters): LogFilters {
  const { language, activity, tag } = limited(filters, 0)
  return { language, activity: activity.map(name => activityId(name)!), tag }
}

const plurals = { language: 'languages', activity: 'activities', tag: 'tags' }

/** One error per filter holding more values than it accepts, as a plain form submission can. */
export const limitErrors = (filters: ProfileFilters) => (Object.keys(filterLimits) as (keyof ProfileFilters)[])
  .filter(id => filters[id].length > filterLimits[id])
  .map(id => `Choose up to ${filterLimits[id]} ${plurals[id]}. Only the first ${filterLimits[id]} apply.`)

export const filterCount = (filters: ProfileFilters) => filters.language.length + filters.activity.length + filters.tag.length

/**
 * Personal profiles always offer Language. Contest profiles only need it for multilingual registrations.
 * Each value carries its points under the other filters. Given the unfiltered `whole`, values keep its order and a
 * value the filters rule out stays at 0, so choosing one never moves the others; a chosen value stays listed too.
 */
export function filterSections(summary: Breakdown | undefined, filters: ProfileFilters, languages: { code: string; name: string }[], showLanguage = languages.length > 1, whole = summary): FilterMenuSection[] {
  const languageName = (code: string) => languages.find(language => language.code === code)?.name ?? code
  const breakdown = (from: Breakdown | undefined): Record<keyof ProfileFilters, FilterMenuValue[]> => ({
    language: (from?.languages ?? []).map(item => ({ value: item.code, label: languageName(item.code), points: item.score })),
    activity: (from?.activities ?? []).flatMap(item => {
      const slug = activitySlug(item.id)
      return slug ? [{ value: slug, label: item.name, points: item.score }] : []
    }),
    tag: (from?.tags ?? []).map(item => ({ value: item.tag, label: item.tag, points: item.score })),
  })
  const current = breakdown(summary)
  const listing = breakdown(whole)
  const section = (id: keyof ProfileFilters, label: string, name = (value: string) => value): FilterMenuSection => {
    const points = new Map(current[id].map(item => [item.value, item.points]))
    const values = [...listing[id], ...current[id], ...filters[id].map(value => ({ value, label: name(value), points: 0 }))]
    const labels = new Map<string, string>()
    for (const item of values) if (!labels.has(item.value)) labels.set(item.value, item.label)
    return {
      id,
      label,
      max: filterLimits[id],
      selected: filters[id],
      values: Array.from(labels, ([value, label]) => ({ value, label, points: points.get(value) ?? 0 })),
    }
  }

  return [
    ...(showLanguage ? [section('language', 'Language', languageName)] : []),
    section('activity', 'Activity', capitalized),
    section('tag', 'Tag'),
  ]
}

type Breakdown = Pick<ImmersionContestProfileSummary, 'languages' | 'activities' | 'tags'>

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

/** The filters the API reads, leaving out empty ones. */
export const filterQuery = (filters?: LogFilters) =>
  Object.fromEntries(Object.entries(filters ?? {}).filter(([, values]) => values.length)) as Partial<LogFilters>
