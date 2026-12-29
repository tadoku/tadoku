import type { Page, PageScreenshotOptions } from '@playwright/test'

export async function captureScreenshot(page: Page, options: PageScreenshotOptions) {
  try {
    return await page.screenshot(options)
  } catch (error) {
    if (!(error instanceof Error) ||
      error.message.split('\n')[0] !== 'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot') throw error

    console.warn('Chromium could not capture the screenshot. Retrying once.')
    return page.screenshot(options)
  }
}
