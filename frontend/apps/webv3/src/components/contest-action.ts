import { useToast } from 'paper-ui'

/** Announce each success and return focus near the action when its trigger disappears. */
export function useContestActionSuccess() {
  const toast = useToast()
  return (description: string, ...targetIds: string[]) => {
    toast.add({ variant: 'success', description })
    // oxlint-disable-next-line paper/no-effect -- Let the closing dialog finish restoring focus first.
    requestAnimationFrame(() => {
      for (const id of targetIds) {
        const target = document.getElementById(id)
        if (!target) continue
        target.tabIndex = -1
        target.focus()
        return
      }
    })
  }
}
