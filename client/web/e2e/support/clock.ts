/**
 * The page's clock, for the cases that wait on the client's own timers. Not a
 * spec file (`testMatch` is `*.e2e.ts`).
 */
import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Waits for `failure`, what the page shows once a failed query has given up. The
 * client retries three times with back-off first (1 s, 2 s, 4 s): the page's clock
 * runs those timers out instead of the case waiting 7 s. The caller installs the
 * clock (`page.clock.install()`) before the navigation that starts the query.
 */
export const runOutRetries = (page: Page, failure: Locator, message: string) =>
  expect
    .poll(
      async () => {
        await page.clock.runFor(4000)
        return failure.isVisible()
      },
      { message, timeout: 20_000 },
    )
    .toBe(true)
