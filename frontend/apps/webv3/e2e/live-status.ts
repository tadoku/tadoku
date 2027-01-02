import type { Locator } from '@playwright/test'

/**
 * Watches `role="status"` elements inside `root` from before an action starts.
 * `updated` records non-empty announcements written into an already-mounted live region;
 * `insertedWithText` records any live region inserted into the DOM already populated.
 */
export async function watchLiveRegions(root: Locator) {
  const handle = await root.evaluateHandle(container => {
    const existing = new WeakSet<Element>(container.querySelectorAll('[role="status"]'))
    const updated: string[] = []
    const insertedWithText: string[] = []
    const observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') {
          for (const added of record.addedNodes) {
            if (!(added instanceof Element)) continue
            const regions = added.matches('[role="status"]') ? [added] : [...added.querySelectorAll('[role="status"]')]
            for (const region of regions) {
              const text = region.textContent?.trim() ?? ''
              if (text) insertedWithText.push(text)
              existing.add(region)
            }
          }
        }
        const target = record.target instanceof Element ? record.target : record.target.parentElement
        const region = target?.closest('[role="status"]')
        if (region && container.contains(region) && existing.has(region)) {
          const text = region.textContent?.trim() ?? ''
          if (text && updated.at(-1) !== text) updated.push(text)
        }
      }
    })
    observer.observe(container, { childList: true, subtree: true, characterData: true })
    return {
      updated,
      insertedWithText,
      stop: () => observer.disconnect(),
    }
  })
  return {
    result: () => handle.evaluate(state => ({ updated: [...state.updated], insertedWithText: [...state.insertedWithText] })),
    stop: async () => {
      await handle.evaluate(state => state.stop())
      await handle.dispose()
    },
  }
}
