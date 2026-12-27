import { expect, openForm, test } from './logging-fixtures'

test('the focused Tags input keeps its name when suggestions open', async ({ newcomer, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Uses the Chromium accessibility tree')
  const page = await newcomer.context.newPage()
  await openForm(page)
  const input = page.getByRole('combobox', { name: /^Tags \(/ })
  const session = await newcomer.context.newCDPSession(page)
  async function focusedName() {
    const { nodes } = await session.send('Accessibility.getFullAXTree')
    return nodes.find(node => node.role?.value === 'combobox'
      && node.properties?.some(property => property.name === 'focused' && property.value.value))?.name?.value
  }
  await expect.poll(async () => {
    await input.focus()
    return focusedName()
  }).toMatch(/^Tags \(/)
  const name = await focusedName()
  await input.fill('pod')
  const list = page.getByRole('listbox', { name, exact: true })
  await expect(list).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('suggestions.png') })
  await expect.poll(focusedName).toBe(name)
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expect.poll(focusedName).toBe(name)
})
