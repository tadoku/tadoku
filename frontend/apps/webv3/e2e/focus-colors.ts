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

type Colors = { color: string; backgroundColor: string }

export async function expectColors(item: Locator, colors: Colors) {
  await expect(item).toHaveCSS('color', colors.color)
  await expect(item).toHaveCSS('background-color', colors.backgroundColor)
}

export async function expectHighlight(item: Locator) {
  const colors = await systemColors(item, 'HighlightText', 'Highlight')
  await expectColors(item, colors)
  return colors.color
}

/** The item's colors, which must not be the system highlight. */
export async function restingColors(item: Locator): Promise<Colors> {
  const highlight = await systemColors(item, 'HighlightText', 'Highlight')
  await expect(item).not.toHaveCSS('color', highlight.color)
  await expect(item).not.toHaveCSS('background-color', highlight.backgroundColor)
  return item.evaluate(node => {
    const { color, backgroundColor } = getComputedStyle(node)
    return { color, backgroundColor }
  })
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
