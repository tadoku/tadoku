import type { ImmersionLog } from 'api-client'
import { isNsfw, logName } from '../lib/format'

/** A log can have an English note even when the learner was reading in another language. */
function textAttributes(text: string, code?: string) {
  if (!/(?!\p{Script_Extensions=Latin}|\p{Script=Common})\p{Letter}/u.test(text)) return
  const dir = 'auto' as const
  try {
    return { dir, lang: Intl.getCanonicalLocales(code)[0] }
  } catch {
    // A custom code need not be a language tag. Still isolate the title from its surroundings.
    return { dir }
  }
}

export function logText(text: string, code?: string) {
  const attributes = textAttributes(text, code)
  return attributes ? <bdi {...attributes}>{text}</bdi> : text
}

export function logBackLink(log: ImmersionLog) {
  const attributes = log.description && !isNsfw(log) ? textAttributes(log.description, log.language.code) : undefined
  return { href: `/logs/${log.id}`, label: logName(log), ...attributes }
}
