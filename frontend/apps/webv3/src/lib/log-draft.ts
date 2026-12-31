import { z } from './zod'
import { trimSpace } from './trim-space'
import type { ImmersionLog, LogOptions, Registration } from './logs'

/**
 * What the activity form holds. Amount activities use `amount`, `unitKey` and optionally `minutes`, timed ones
 * `minutes`; `toNewLog` and `toLogUpdate` send only the measure that applies.
 */
export type LogDraft = {
  languageCode: string
  activityId: string
  amount: number
  amountOptional: boolean
  unitKey: string
  minutes: number
  description: string
  tags: string[]
}

// Go returns the shortest decimal that reads back as the same float32 (at most nine significant digits).
// Comparing directly with Math.fround would reject amounts such as 1048576.1 that the API returns unchanged.
function savedAmount(amount: number) {
  const stored = Math.fround(amount)
  if (!Number.isFinite(stored)) return
  // From 2^20 on, every float32 is a multiple of 1/8. Exact thousandths keep a value just
  // above halfway from looking like a tie when JavaScript shortens it to a decimal.
  const thousandths = BigInt(stored * 1000)
  const length = thousandths.toString().length
  for (let precision = 1; precision <= 9; precision++) {
    const places = length - precision
    const step = 10n ** BigInt(places)
    const lower = thousandths / step
    const twiceRemainder = 2n * (thousandths % step)
    // Go rounds ties to even. At powers of two, only the higher decimal may round back.
    const roundDown = twiceRemainder < step || (twiceRemainder === step && lower % 2n === 0n)
    for (const digits of roundDown ? [lower, lower + 1n] : [lower + 1n]) {
      const candidate = Number(`${digits}e${places - 3}`)
      if (Math.fround(candidate) === stored) return candidate
    }
  }
}

const languageRule = z.string().min(1, 'Choose a language.')
const amountRule = z.number({ error: 'Enter an amount.' }).positive('Enter an amount greater than zero.')
  .superRefine((amount, context) => {
    // At 2^20 adjacent float32 values become 0.125 apart, wider than the tenth shown on log detail.
    if (amount < 2 ** 20) return
    const saved = savedAmount(amount)
    if (saved !== amount) context.addIssue({
      code: 'custom',
      message: saved === undefined ? 'Enter a smaller amount.' : `This amount would round to ${saved}.`,
    })
  })
const unitRule = z.string().min(1, 'Choose a unit.')
// Time spent has no upper limit beyond the API's int32 seconds.
const secondsRule = z.int32().positive()
const minutesRule = z.number({ error: 'Enter minutes.' })
  .positive('Enter minutes greater than zero.')
  .refine(minutes => Math.round(minutes * 60) > 0, 'Enter at least one second.')
  .refine(minutes => secondsRule.safeParse(Math.round(minutes * 60)).success, 'Enter less than 35,791,394.125 minutes.')

// The API counts Unicode code points in descriptions and normalized tags.
const descriptionRule = z.string()
  .refine(description => [...description].length <= 255, 'Use a description of at most 255 characters.')

export const tagRule = z.string()
  .min(1)
  .refine(tag => [...tag].length <= 50, 'Use at most 50 characters per tag.')
const tagsRule = z.array(tagRule).max(10, 'Use at most 10 different tags.')

/**
 * The activity a viewer saves, as the API receives it. An amount may also record the time spent. `idempotencyKey` names
 * the draft: saving it again returns the log its first save made.
 */
export const newLogSchema = z.object({
  viewerId: z.guid(),
  idempotencyKey: z.guid(),
  languageCode: languageRule,
  activityId: z.int().positive(),
  measure: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('amount'), amount: amountRule, unitKey: unitRule, seconds: secondsRule.optional() }),
    z.object({ kind: z.literal('duration'), seconds: secondsRule }),
  ]),
  description: descriptionRule,
  tags: tagsRule,
})

export type NewLog = z.infer<typeof newLogSchema>

/**
 * A change to a saved log. Its activity and contest submissions stay as they are; `languageCode` is sent only for a
 * log submitted to no contest, because the API refuses to change the language of one that is.
 */
export const logUpdateSchema = newLogSchema
  .pick({ viewerId: true, measure: true, description: true, tags: true })
  .extend({ logId: z.guid(), languageCode: newLogSchema.shape.languageCode.optional() })

export type LogUpdate = z.infer<typeof logUpdateSchema>

/** The registrations a saved log is submitted to among the viewer's ongoing ones. */
export const logContestsUpdateSchema = z.object({ viewerId: z.guid(), logId: z.guid(), registrationIds: z.array(z.guid()) })

export type LogContestsUpdate = z.infer<typeof logContestsUpdateSchema>

/** What the API needs to estimate a draft's score. */
export const scorePreviewSchema = newLogSchema.pick({ languageCode: true, activityId: true, measure: true, tags: true })

export type ScorePreviewInput = z.infer<typeof scorePreviewSchema>

/**
 * Validates the form's values with the API's rules, reporting each problem on the field that holds it. Only the
 * measure that applies to the chosen activity is checked.
 */
export function logDraftSchema(options: LogOptions) {
  return z.custom<LogDraft>().superRefine((draft, context) => {
    const check = (field: keyof LogDraft, rule: z.ZodType, value: unknown) => {
      const result = rule.safeParse(value)
      if (!result.success) context.addIssue({ code: 'custom', path: [field], message: result.error.issues[0]?.message })
    }

    check('languageCode', languageRule, draft.languageCode)
    if (usesDuration(draft, isTimed(options, draft.activityId))) {
      check('minutes', minutesRule, draft.minutes)
    } else {
      check('amount', amountRule, draft.amount)
      // AmountWithUnit shows one error for the amount and its unit, so a missing unit is reported on the amount.
      check('amount', unitRule, draft.unitKey)
      if (!Number.isNaN(draft.minutes)) check('minutes', minutesRule, draft.minutes)
    }
    check('description', descriptionRule, draft.description.trim())
    check('tags', tagsRule, parseTags(draft.tags))
  })
}

/** The language and activity of the last log saved in this browser. */
export type LastLogged = Pick<LogDraft, 'languageCode' | 'activityId'>

/**
 * A new draft: the last logged language and activity when they are still offered, otherwise the viewer's first own
 * language, or no language for the viewer to choose, and the first activity; the activity's first unit and `amount` if
 * given. A remembered timed activity starts without an amount.
 */
export function firstDraft(options: LogOptions, amount = Number.NaN, last?: LastLogged): LogDraft {
  const { languages, activities, user_language_codes: ownLanguages = [] } = options.configuration
  const offered = (code: string | undefined) => languages.some(language => language.code === code)
  const languageCode = (offered(last?.languageCode) ? last?.languageCode : ownLanguages.find(offered)) ?? ''
  const remembered = activities.find(activity => String(activity.id) === last?.activityId)
  const activity = remembered ?? activities[0]
  if (!activity) throw new Error('Log configuration must include an activity')
  const activityId = String(activity.id)
  const timed = isTimed(options, activityId)

  return {
    languageCode,
    activityId,
    amount: remembered && timed ? Number.NaN : amount,
    amountOptional: false,
    unitKey: timed ? '' : unitFor(options, languageCode, activityId),
    minutes: Number.NaN,
    description: '',
    tags: [],
  }
}

/** The unit to select again after the language or activity changes. */
export function unitFor(options: LogOptions, languageCode: string, activityId: string) {
  return unitsFor(options, languageCode, activityId)[0]?.unit_key ?? ''
}

/**
 * The draft of a saved log. Timed logs saved before durations were recorded hold their minutes as the amount; they are
 * edited and saved as a duration.
 */
export function draftFromLog(options: LogOptions, log: ImmersionLog): LogDraft {
  const languageCode = log.language.code
  const activityId = String(log.activity.id)
  const timed = isTimed(options, activityId)
  const seconds = log.duration_seconds ?? (timed ? log.amount * 60 : undefined)
  const amountOptional = !log.unit_key && log.duration_seconds !== undefined

  return {
    languageCode,
    activityId,
    amount: timed || amountOptional ? Number.NaN : log.amount,
    amountOptional,
    unitKey: (timed ? undefined : log.unit_key) ?? unitsFor(options, languageCode, activityId)[0]?.unit_key ?? '',
    minutes: seconds === undefined ? Number.NaN : seconds / 60,
    description: log.description ?? '',
    tags: log.tags,
  }
}

export function toNewLog(draft: LogDraft, options: LogOptions, viewerId: string, idempotencyKey: string): NewLog {
  return { ...toScorePreview(draft, options), viewerId, idempotencyKey, description: draft.description.trim() }
}

export function toLogUpdate(draft: LogDraft, options: LogOptions, viewerId: string, log: ImmersionLog): LogUpdate {
  const { measure, tags } = toScorePreview(draft, options)
  const languageCode = languageEditable(log) ? draft.languageCode : undefined
  return { viewerId, logId: log.id, languageCode, measure, description: draft.description.trim(), tags }
}

/** Whether an edit may change the log's language: only while it is submitted to no contest, ongoing or ended. */
export function languageEditable(log: ImmersionLog) {
  return !log.registrations?.length
}

/** The estimate request for a draft that passes `logDraftSchema`. */
export function toScorePreview(draft: LogDraft, options: LogOptions): ScorePreviewInput {
  const seconds = Math.round(draft.minutes * 60)

  return {
    languageCode: draft.languageCode,
    activityId: Number(draft.activityId),
    measure: usesDuration(draft, isTimed(options, draft.activityId))
      ? { kind: 'duration', seconds }
      : { kind: 'amount', amount: draft.amount, unitKey: draft.unitKey, ...(Number.isNaN(seconds) ? {} : { seconds }) },
    tags: parseTags(draft.tags),
  }
}

/** A saved time-only Reading or Writing log keeps its duration measure until the editor supplies an amount. */
export function usesDuration(draft: LogDraft, timed: boolean) {
  return timed || (draft.amountOptional && Number.isNaN(draft.amount))
}

export function isTimed(options: LogOptions, activityId: string) {
  const activity = options.configuration.activities.find(activity => String(activity.id) === activityId)
  return activity?.input_type === 'time_primary'
}

/** The activity's units, where a unit specific to the language replaces the general unit with the same key. */
export function unitsFor(options: LogOptions, languageCode: string, activityId: string) {
  const units = options.configuration.units.filter(unit => String(unit.log_activity_id) === activityId)
  const specific = new Set(units.filter(unit => unit.language_code === languageCode).map(unit => unit.unit_key))

  return units.filter(unit => unit.language_code === languageCode || (!unit.language_code && !specific.has(unit.unit_key)))
}

export const languageMismatch = 'Language not registered'

/** An ongoing registration a saved log can be submitted to, or why it cannot. */
export type ContestChoice =
  | { kind: 'eligible'; registration: Registration }
  | { kind: 'ineligible'; registration: Registration; reason: string }

/**
 * The rules for submitting a saved log, in order. `today` is the UTC date: a contest accepts submissions through
 * the end of its last UTC day.
 */
export function contestChoices(log: ImmersionLog, registrations: Registration[], today: string): ContestChoice[] {
  return registrations.map(registration => {
    const reason = !registration.contest.allowed_activities.some(activity => activity.id === log.activity.id)
      ? 'Activity not allowed'
      : !registration.languages.some(language => language.code === log.language.code)
        ? languageMismatch
        : registration.contest.contest_end < today ? 'Ended' : undefined

    return reason ? { kind: 'ineligible', registration, reason } : { kind: 'eligible', registration }
  })
}

/**
 * A tag as the API stores it. Go's strings.TrimSpace and strings.ToLower trim Unicode white space and lowercase each
 * character on its own, so 'İ' becomes 'i' and 'Σ' always becomes 'σ', unlike String.toLowerCase.
 */
export function normalizeTag(tag: string) {
  return [...trimSpace(tag)]
    .map(character => String.fromCodePoint(character.toLowerCase().codePointAt(0)!))
    .join('')
}

/** Tags as the API stores them. */
export function parseTags(tags: string[]) {
  return [...new Set(tags.map(normalizeTag).filter(Boolean))]
}
