import type { Page } from '@playwright/test'
import { captureScreenshot } from '../../../e2e/capture'

export function captureFullPage(page: Page, path: string) {
  return captureScreenshot(page, { path, fullPage: true })
}
