import { admin, api, expect, hydrated, test, webv3 } from './logging-fixtures'

for (const [path, label, query] of [
  ['/logs/new', /^Tags \(/, 'pod'],
  ['/contests/new', /^Allowed languages$/, 'Jap'],
  ['/admin/languages/new-language', /^Search ISO 639-3 languages$/, 'cym'],
] as const) {
  test(`the focused ${path} combobox keeps its name when suggestions open`, async ({ adminContext, browserName }, testInfo) => {
    test.skip(browserName !== 'chromium' || !webv3 || !api || !admin.email, 'Requires Chromium and the development admin')
    const page = await adminContext.newPage()
    await page.goto(path)
    await hydrated(page)
    const input = page.getByRole('combobox', { name: label })
    const session = await adminContext.newCDPSession(page)
    async function focusedName() {
      const { nodes } = await session.send('Accessibility.getFullAXTree')
      return nodes.find(node => node.role?.value === 'combobox'
        && node.properties?.some(property => property.name === 'focused' && property.value.value))?.name?.value
    }
    await expect.poll(async () => {
      await input.focus()
      return focusedName()
    }).toMatch(label)
    const name = await focusedName()
    await input.fill(query)
    const list = page.getByRole('listbox', { name, exact: true })
    await expect(list).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('suggestions.png') })
    await expect.poll(focusedName).toBe(name)
    await page.keyboard.press('Escape')
    await expect(list).toBeHidden()
    await expect.poll(focusedName).toBe(name)
  })
}
