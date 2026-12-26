import type { Page } from '@playwright/test'

// Chromium can fail a single capture even though it can immediately save
// the failure screenshot. Repeat only that capture, never the journey.
export async function captureFullPage(page: Page, path: string) {
  const capture = () => page.screenshot({ path, fullPage: true })
  try {
    await capture()
  } catch (error) {
    if (!(error instanceof Error) ||
      error.message.split('\n')[0] !== 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot') throw error

    console.warn('Chromium could not capture the full page. Retrying the screenshot once.')
    await capture()
  }
}
