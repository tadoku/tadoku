import { useEffect, useState } from 'react'

/** The value once it has stopped changing for `ms`; compares with `Object.is`, so pass primitives. */
export function useDebouncedValue<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  // oxlint-disable-next-line paper/no-effect -- Own the debounce subscription; cleanup cancels stale timers.
  useEffect(() => {
    // oxlint-disable-next-line paper/no-effect -- Owned timer; the enclosing effect cancels it on cleanup.
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
