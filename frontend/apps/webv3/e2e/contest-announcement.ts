import { expect, test, type Page } from '@playwright/test'

/** Check a fresh addition to the existing live region, including when two actions say the same thing. */
export async function watchToast(page: Page, text: string, action: string, sequence: number) {
  const region = page.getByRole('region', { name: 'Notifications' })
  const message = region.getByText(text, { exact: true })
  await expect(region).toHaveAttribute('aria-live', 'polite')
  await expect(message).toHaveCount(0)
  const original = await region.evaluateHandle(node => node)

  return async () => {
    await expect(message).toBeVisible()
    await expect(region.getByRole('dialog').filter({ hasText: text })).toHaveAccessibleDescription(text)
    expect(await region.evaluate((node, before) => node === before, original)).toBe(true)
    await expect(region).toHaveAttribute('aria-live', 'polite')
    await expect(region).toHaveAttribute('aria-relevant', /\b(additions|all)\b/)
    const tree = await region.ariaSnapshot()
    expect(tree).toContain(text)
    const live = await region.getAttribute('aria-live')
    const relevant = await region.getAttribute('aria-relevant')
    await test.info().attach(`contest-${action}-${sequence}`, {
      body: JSON.stringify({ action, sequence, live, relevant, tree }, null, 2),
      contentType: 'application/json',
    })
    return message
  }
}
