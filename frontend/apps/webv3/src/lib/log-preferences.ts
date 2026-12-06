import type { LastLogged } from './log-draft'

// The legacy keys, so choices already remembered on the same host carry over.
const languageKey = 'log-form-v2:last-logged-language'
const activityKey = 'log-form-v2:last-logged-activity'

/**
 * The browser's remembered choices; nothing when storage is blocked, since saving a log then says it couldn't
 * remember them. Read it only after hydration.
 */
export function readLastLogged(): LastLogged {
  try {
    return { languageCode: localStorage.getItem(languageKey), activityId: localStorage.getItem(activityKey) }
  } catch {
    return { languageCode: null, activityId: null }
  }
}

/** Remembers a saved log's language and activity. Throws when the browser blocks storage. */
export function rememberLastLogged(languageCode: string, activityId: number) {
  localStorage.setItem(languageKey, languageCode)
  localStorage.setItem(activityKey, String(activityId))
}
