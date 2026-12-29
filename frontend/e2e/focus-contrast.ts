import { expect, type Locator, type TestInfo } from '@playwright/test'
import { captureScreenshot } from './capture'

/** Sample the painted ring and the adjacent fill, including any transparency over the page. */
export async function checkFocus(control: Locator, key: string, name: string, info: TestInfo) {
  const page = control.page()
  const position = (center = false) => control.evaluate((node, center) => {
    const target = node instanceof HTMLInputElement ? node.labels![0] : node
    if (center) target.scrollIntoView({ block: 'center' })
    const box = target.getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y), inset: node instanceof HTMLSelectElement }
  }, center)
  await expect(control).not.toBeFocused()
  const { x, y, inset } = await position(true)
  const clip = { x: x - 6, y: y - 5, width: 12, height: 14 }
  const capture = async () => (await captureScreenshot(page, { clip, animations: 'disabled', scale: 'css' })).toString('base64')
  const before = await capture()
  await page.keyboard.press(key)
  await expect(control).toBeFocused()
  await captureScreenshot(page, { path: info.outputPath(name + '.png'), animations: 'disabled' })
  expect(await position(), 'sample the same pixels before and after focus').toEqual({ x, y, inset })
  const after = await capture()
  const [unfocused, ring, fill] = await page.evaluate(async ({ before, after, inset }) => {
    const read = async (png: string) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob())
      const context = document.createElement('canvas').getContext('2d')!
      context.drawImage(image, 0, 0)
      return (y: number) => {
        const [r, g, b] = Array.from(context.getImageData(6, y, 1, 1).data, byte => {
          const c = byte / 255
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
    }
    // The radio outline is outside its label. Unit draws its outline inside the select.
    const y = inset ? 6 : 3
    const focused = await read(after)
    return [(await read(before))(y), focused(y), focused(11)]
  }, { before, after, inset })
  for (const [surface, other] of [['unfocused', unfocused], ['fill', fill]] as const) {
    const contrast = (Math.max(ring, other) + 0.05) / (Math.min(ring, other) + 0.05)
    info.annotations.push({ type: name + ' against ' + surface, description: contrast.toFixed(2) })
    expect(contrast, `${name} against ${surface}`).toBeGreaterThanOrEqual(3)
  }
}
