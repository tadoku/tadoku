const LAST_LOGGED_LANGUAGE_STORAGE_KEY = 'log-form-v2:last-logged-language'
const LAST_LOGGED_ACTIVITY_STORAGE_KEY = 'log-form-v2:last-logged-activity'

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

const getLocalStorage = (): StorageLike | undefined => {
  if (typeof window === 'undefined') {
    return undefined
  }

  try {
    return window.localStorage
  } catch (error) {
    console.warn('Local storage is unavailable, so the log form forgets its last choices.', error)
    return undefined
  }
}

export const getLastLoggedLanguage = (
  storage: StorageLike | undefined = getLocalStorage(),
) => {
  try {
    return storage?.getItem(LAST_LOGGED_LANGUAGE_STORAGE_KEY) ?? null
  } catch (error) {
    console.warn('Could not read the last logged language.', error)
    return null
  }
}

export const getLastLoggedActivityId = (
  activities: ReadonlyArray<{ id: number }>,
  storage: StorageLike | undefined = getLocalStorage(),
) => {
  let storedActivityId: string | null
  try {
    storedActivityId =
      storage?.getItem(LAST_LOGGED_ACTIVITY_STORAGE_KEY) ?? null
  } catch (error) {
    console.warn('Could not read the last logged activity.', error)
    return null
  }

  return (
    activities.find(activity => activity.id.toString() === storedActivityId)
      ?.id ?? null
  )
}

export const storeLastLoggedPreferences = (
  languageCode: string,
  activityId: number,
  storage: StorageLike | undefined = getLocalStorage(),
) => {
  if (storage === undefined) {
    return
  }

  try {
    storage.setItem(LAST_LOGGED_LANGUAGE_STORAGE_KEY, languageCode)
    storage.setItem(LAST_LOGGED_ACTIVITY_STORAGE_KEY, activityId.toString())
  } catch (error) {
    console.warn('Could not remember the logged language and activity for the next log.', error)
  }
}
