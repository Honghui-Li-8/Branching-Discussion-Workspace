/**
 * A branch's inherited history: its toggle is in reach while the latest messages
 * are on screen, and using it does not move them. Real layout and scrolling, on
 * the mocked shell (`support/shellMocks.ts`); jsdom has neither.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'

import { openNode } from './support/reflow'
import { PANEL_LOCATOR } from './support/regions'
import { POPULATED, ROOT_MESSAGES, TREE_FIXTURES, messageRow, mockAuthenticated, nodeIdOf } from './support/shellMocks'

/** Longer than any list here, so the history alone overflows it. */
const LONG_HISTORY = [
  ...ROOT_MESSAGES,
  ...Array.from({ length: 6 }, (_, i) =>
    messageRow(
      `a1b2c3d4-0000-4000-8000-${String(300 + i).padStart(12, '0')}`,
      'n-root',
      i % 2 === 0 ? 'user' : 'assistant',
      `History ${i + 1}. ${'Price on the value a team gets, not on what it costs to run. '.repeat(8)}`,
      5 + i,
    ),
  ),
]

const openBranch = async (page: Page, size: { width: number; height: number }) => {
  await mockAuthenticated(page, {
    workspaces: POPULATED,
    fixtures: {
      ...TREE_FIXTURES,
      inheritedMessagesByNode: (input) => (nodeIdOf(input) === 'n-branch' ? LONG_HISTORY : []),
    },
  })
  await page.setViewportSize(size)
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await openNode(page, size.width, 'Pricing branch')
  const panel = page.getByRole('region', PANEL_LOCATOR)
  const latest = panel.locator('.r6o-annotatable').last()
  return { panel, latest, toggle: panel.getByRole('button', { name: /^Inherited history/ }) }
}

/** The element's bottom edge once every late scroll (frames, resize callbacks) has run. */
const settledBottom = async (page: Page, element: Locator) => {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 50)))),
  )
  return element.evaluate((el) => el.getBoundingClientRect().bottom)
}

test.describe('inherited history toggle', () => {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1440, height: 1500 },
    { width: 390, height: 844 },
  ]) {
    test(`is in reach at the latest messages, and hiding or showing does not move them at ${size.width} × ${size.height}`, async ({
      page,
    }) => {
      const { panel, latest, toggle } = await openBranch(page, size)
      const before = await settledBottom(page, latest)
      await expect(latest).toBeInViewport()
      await expect(toggle).toBeInViewport({ ratio: 1 })
      // Under the messages, over none of them.
      const list = (await toggle.locator('xpath=preceding-sibling::*[1]').boundingBox())!
      expect((await toggle.boundingBox())!.y).toBeGreaterThanOrEqual(list.y + list.height)

      // From the keyboard: focusing the toggle must not scroll the thread either.
      await toggle.focus()
      expect(Math.abs((await settledBottom(page, latest)) - before), 'focused').toBeLessThanOrEqual(1)

      for (const [state, expanded] of [
        ['Hide', 'false'],
        ['Show', 'true'],
      ] as const) {
        await expect(toggle).toContainText(state)
        await page.keyboard.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', expanded)
        await expect(panel.getByText(/^History 6\./)).toHaveCount(expanded === 'true' ? 1 : 0)
        expect(Math.abs((await settledBottom(page, latest)) - before), `after ${state}`).toBeLessThanOrEqual(1)
        await expect(toggle).toBeInViewport({ ratio: 1 })
        await expect(toggle).toBeFocused()
      }
    })
  }

  // The chrome outgrows the region, so the panel scrolls as one column, toggle included.
  test('in one scrolling column, hiding or showing does not move the latest messages, 844 × 300', async ({ page }) => {
    const { panel, latest, toggle } = await openBranch(page, { width: 844, height: 300 })
    await expect(panel).toHaveAttribute('data-compact', 'true')
    await toggle.scrollIntoViewIfNeeded()
    const before = await settledBottom(page, latest)
    for (const expanded of ['false', 'true']) {
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', expanded)
      expect(Math.abs((await settledBottom(page, latest)) - before)).toBeLessThanOrEqual(1)
      await expect(toggle).toBeInViewport({ ratio: 1 })
    }
  })
})
