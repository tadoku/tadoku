import type { LastLogged } from './log-draft'

/**
 * The cookie that remembers the language and activity of the last log saved in this browser, as `jpn.2`. The server
 * writes it on a save, because Safari keeps a cookie that a script writes for only seven days.
 */
export const lastLoggedCookie = 'last_logged'

/** The longest lifetime browsers keep a cookie for. */
export const lastLoggedMaxAge = 400 * 86_400

export const formatLastLogged = ({ languageCode, activityId }: LastLogged) => `${languageCode}.${activityId}`

/** The remembered choices, or undefined for anything `formatLastLogged` doesn't write. */
export function parseLastLogged(value: string | undefined): LastLogged | undefined {
  const [, languageCode, activityId] = value?.match(/^([a-zA-Z0-9_-]{1,10})\.(\d{1,9})$/) ?? []
  return languageCode && activityId ? { languageCode, activityId } : undefined
}

/** The remembered choices as the browser holds them. The server reads the same cookie into the form's options. */
export function readLastLogged() {
  const entry = document.cookie.split('; ').find(cookie => cookie.startsWith(`${lastLoggedCookie}=`))
  return parseLastLogged(entry?.slice(lastLoggedCookie.length + 1))
}

// Where the choices were remembered before the cookie.
const languageKey = 'log-form-v2:last-logged-language'
const activityKey = 'log-form-v2:last-logged-activity'

/**
 * Moves choices remembered in browser storage into the cookie and returns them, or undefined when there are none. An
 * existing cookie is newer, so it is left alone.
 */
export function adoptStoredChoices(): LastLogged | undefined {
  if (readLastLogged()) return undefined
  try {
    const stored = parseLastLogged(`${localStorage.getItem(languageKey) ?? ''}.${localStorage.getItem(activityKey)}`)
    if (!stored) return undefined
    document.cookie = `${lastLoggedCookie}=${formatLastLogged(stored)}; path=/; max-age=${lastLoggedMaxAge}; samesite=lax; secure`
    localStorage.removeItem(languageKey)
    localStorage.removeItem(activityKey)
    return stored
  } catch {
    // Blocked storage holds no choice.
    return undefined
  }
}
