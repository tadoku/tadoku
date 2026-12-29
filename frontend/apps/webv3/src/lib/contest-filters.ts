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

/** The filters as the API reads them, with the contract's limits: language codes, activity IDs and tags. */
export const logFiltersSchema = z.object({
  language: z.array(z.string().min(1).max(10)).max(10),
  activity: z.array(z.int().min(1).max(32767)).max(10),
  tag: z.array(z.string().refine(tag => tag.length > 0 && [...tag].length <= 50)).max(20),
})

export type LogFilters = z.infer<typeof logFiltersSchema>

const values = (raw: unknown, normalize = (value: string) => value.trim()) =>
  (Array.isArray(raw) ? raw : [raw]).flatMap(value => (typeof value === 'string' ? [normalize(value)] : []))

const distinct = (items: string[], limit: number) => [...new Set(items)].slice(0, limit)

// Custom codes can contain punctuation such as the dot in zh.cn. They must still be valid language path segments.
const isLanguageCode = (code: string) =>
  code !== '.' && code !== '..' && !code.includes('\0') && /^[^/\\]{1,10}$/.test(code)

/**
 * Reads the filters from an address's search, dropping what the API would refuse or can't match: malformed language
 * codes, unknown activities, empty or overlong tags, repeats and values past each filter's limit. Tags are trimmed and
 * lower-cased, as the API stores them.
 */
export function parseFilters(search: Record<string, unknown>): ProfileFilters {
  return {
    language: distinct(values(search.language).filter(isLanguageCode), 10),
    activity: distinct(values(search.activity).filter(name => activityId(name) !== undefined), 10) as ActivitySlug[],
    tag: distinct(values(search.tag, normalizeTag).filter(tag => tag.length > 0 && [...tag].length <= 50), 20),
  }
}

export const toLogFilters = (filters: ProfileFilters): LogFilters => ({
  language: filters.language,
  activity: filters.activity.map(name => activityId(name)!),
  tag: filters.tag,
})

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
    return {
      id,
      label,
      selected: filters[id],
      values: values
        .filter((item, index) => values.findIndex(other => other.value === item.value) === index)
        .map(item => ({ ...item, points: points.get(item.value) ?? 0 })),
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
