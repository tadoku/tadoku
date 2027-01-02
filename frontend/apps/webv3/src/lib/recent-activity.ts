const dayMs = 86_400_000
const isoDate = /^\d{4}-\d{2}-\d{2}$/

const daysBefore = (date: string, count: number) => new Date(Date.parse(`${date}T00:00:00Z`) - count * dayMs).toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / dayMs)

/** A log can be dated up to a week before signup, so include December for accounts opened in the first week of January. */
export const firstPossibleLogYear = (createdAt: string) => new Date(Date.parse(createdAt) - 7 * dayMs).getUTCFullYear()

/** How many weeks the signed-in home's activity map shows. */
export const activityWeeks = 13

/** Search parameter selecting the activity-by-day drawer, optionally centered on an ISO date. */
export type ActivityDays = string | true | undefined

export function parseActivityDays(value: unknown): ActivityDays {
  if (value === true) return true
  if (typeof value !== 'string' || !isoDate.test(value)) return undefined
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value ? undefined : value
}

/** The Monday starting the `weeks`-week window that ends with `today`'s week, matching `RecentHeatmap`. */
export function recentActivityStart(today: string, weeks = activityWeeks) {
  const weekday = (new Date(Date.parse(`${today}T00:00:00Z`)).getUTCDay() + 6) % 7
  return daysBefore(today, weekday + (weeks - 1) * 7)
}

function currentStreak(scores: ReadonlyMap<string, number>, today: string) {
  let date = (scores.get(today) ?? 0) > 0 ? today : daysBefore(today, 1)
  let days = 0
  while ((scores.get(date) ?? 0) > 0) {
    days++
    date = daysBefore(date, 1)
  }
  return { days, firstMissing: date }
}

/** An earlier year matters while the map or an unbroken streak reaches past the loaded scores. */
export function needsEarlierActivity(scores: ReadonlyMap<string, number>, today: string, firstYear: number) {
  const first = `${firstYear}-01-01`
  return daysBetween(first, today) < activityWeeks * 7 || currentStreak(scores, today).firstMissing < first
}

export type GettingGoingSteps = {
  logged: boolean
  loggedToday: boolean
  joinedContest: boolean
  twoDaysInARow: boolean
}

/** What the signed-in home shows beside the contest board. */
export type HomeActivity =
  | { kind: 'getting-going'; activeDays: number; steps: GettingGoingSteps }
  | { kind: 'active'; total: number; today: number; streak: number; activeDays: number }

export const activeDaysGoal = 5
const windowDays = 30

const activeDates = (scores: ReadonlyMap<string, number>) =>
  [...scores].filter(([, score]) => score > 0).map(([date]) => date).sort()

/** A contest the learner registered for, by its UTC dates. */
export type ContestPeriod = { contest_start: string; contest_end: string }

/**
 * Whether `scores` show the learner has cleared the getting-going checklist: 5 active days within 30, or two active days
 * in a row inside one of `contests`, which is every step.
 */
export function clearedGettingGoing(scores: ReadonlyMap<string, number>, contests: readonly ContestPeriod[]) {
  const active = activeDates(scores)
  const inOneContest = (first: string, last: string) =>
    contests.some(contest => contest.contest_start <= first && last <= contest.contest_end)
  return active.some((date, index) => {
    const goal = active[index + activeDaysGoal - 1]
    return goal !== undefined && daysBetween(date, goal) < windowDays
  }) || active.some((date, index) => {
    const previous = active[index - 1]
    return previous !== undefined && daysBetween(previous, date) === 1 && inOneContest(previous, date)
  })
}

/**
 * The learner's past 30 UTC days, or the getting-going checklist until they've cleared it in `scores` and `contests` or,
 * as `clearedBefore` says, anywhere in their history. They keep the map from then on even after a quiet month.
 */
export function homeActivity(
  scores: ReadonlyMap<string, number>,
  today: string,
  contests: readonly ContestPeriod[],
  clearedBefore: boolean,
): HomeActivity {
  const active = activeDates(scores)
  const todayScore = scores.get(today) ?? 0
  const recent = active.filter(date => date > daysBefore(today, windowDays) && date <= today)

  const streak = currentStreak(scores, today).days

  if (!clearedBefore && !clearedGettingGoing(scores, contests)) {
    return {
      kind: 'getting-going',
      activeDays: recent.length,
      steps: {
        logged: active.length > 0,
        loggedToday: todayScore > 0,
        joinedContest: contests.length > 0,
        twoDaysInARow: streak >= 2,
      },
    }
  }

  return {
    kind: 'active',
    total: recent.reduce((sum, date) => sum + scores.get(date)!, 0),
    today: todayScore,
    streak,
    activeDays: recent.length,
  }
}
