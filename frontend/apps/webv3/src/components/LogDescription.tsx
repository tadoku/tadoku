import { Spoiler } from 'paper-ui'
import type { ImmersionLog } from 'api-client'
import { isNsfw } from '../lib/format'
import { logText } from './log-text'

/** A log's description; one tagged NSFW stays blurred until the reader reveals it. */
export function LogDescription({ log, className }: {
  log: Pick<ImmersionLog, 'tags'> & { description: string; language: { code?: string | null } }
  className?: string
}) {
  const text = logText(log.description, log.language.code ?? undefined)
  return isNsfw(log)
    ? <Spoiler label="NSFW description" badge="NSFW" className={className}>{text}</Spoiler>
    : <span className={className}>{text}</span>
}
