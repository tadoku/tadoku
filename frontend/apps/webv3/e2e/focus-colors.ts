import type { Locator } from '@playwright/test'
import { contrast } from './contrast'
import { expect } from './logging-fixtures'

async function systemColors(item: Locator, foreground: string, background: string) {
  return item.evaluate((node, [text, fill]) => {
    const probe = document.createElement('span')
    probe.style.cssText = `forced-color-adjust: none; color: ${text}; background: ${fill}`
    node.after(probe)
    const { color, backgroundColor } = getComputedStyle(probe)
    probe.remove()
    return { color, backgroundColor }
  }, [foreground, background])
}

export async function expectHighlight(item: Locator) {
  const colors = await systemColors(item, 'HighlightText', 'Highlight')
  await expect(item).toHaveCSS('color', colors.color)
  await expect(item).toHaveCSS('background-color', colors.backgroundColor)
  return colors.color
}

export async function expectFocusRing(item: Locator, forced = false) {
  await expect(item).toBeFocused()
  await expect(item).toHaveCSS('outline-style', 'solid')
  await expect(item).toHaveCSS('outline-width', '2px')
  const { ring, surface } = await item.evaluate(node => {
    let background = node
    while (/^rgba\(.+, 0\)$/.test(getComputedStyle(background).backgroundColor) && background.parentElement) {
      background = background.parentElement
    }
    return { ring: getComputedStyle(node).outlineColor, surface: getComputedStyle(background).backgroundColor }
  })
  if (forced) {
    const colors = await systemColors(item, 'Highlight', 'Canvas')
    expect(surface).toBe(colors.backgroundColor)
    expect(ring).toBe(colors.color)
  } else {
    expect(ring).toMatch(/^rgb\(/)
    expect(contrast(ring, surface), `${ring} on ${surface}`).toBeGreaterThanOrEqual(3)
  }
}
