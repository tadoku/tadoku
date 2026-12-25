import { Flash } from 'paper-ui'
import { ExclamationCircleIcon, iconClassName } from 'paper-ui/icons'
import type { Problem } from '../lib/identity'

// An iPhone keyboard stays open after a refused submission; the margin clears it and the bars Safari floats above it.
const bringIntoView = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' })

export function FormProblem({ problem, reauthenticate }: { readonly problem?: Problem; readonly reauthenticate?: string }) {
  if (!problem) return null
  return (
    <div key={problem.message} ref={bringIntoView} className="scroll-mb-28">
      <Flash variant="danger" icon={<ExclamationCircleIcon className={iconClassName()} />}>
        {problem.message}
        {problem.reauthenticate && reauthenticate ? <> <a className="whitespace-nowrap" href={reauthenticate}>Log in again</a></> : null}
      </Flash>
    </div>
  )
}

export function ReturnTo({ value }: { readonly value?: string }) {
  return value ? <input type="hidden" name="return_to" value={value} /> : null
}
