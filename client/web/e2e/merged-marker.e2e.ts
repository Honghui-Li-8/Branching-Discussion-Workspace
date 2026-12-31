/**
 * The merged branch's marker leads to its parent, at the conclusion it brought
 * there, from the keyboard. Real scrolling on the mocked shell, over a parent
 * whose thread has gone on past the merge.
 */
import { expect, test } from '@playwright/test'

import { openNode } from './support/reflow'
import { PANEL_LOCATOR } from './support/regions'
import { POPULATED, createMergeFixtures, messageRow, mockAuthenticated, nodeIdOf } from './support/shellMocks'

const AFTER_MERGE = Array.from({ length: 6 }, (_, i) =>
  messageRow(
    `a1b2c3d4-0000-4000-8000-${String(400 + i).padStart(12, '0')}`,
    'n-root',
    i % 2 === 0 ? 'user' : 'assistant',
    `After the merge ${i + 1}. ${'The parent discussion carries on from the conclusion. '.repeat(10)}`,
    40 + i,
  ),
)

for (const size of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`"Go to parent" on the merged marker lands on the merged conclusion at ${size.width} × ${size.height}`, async ({
    page,
  }) => {
    const merge = createMergeFixtures()
    let carriedOn = false
    await mockAuthenticated(page, {
      workspaces: POPULATED,
      fixtures: {
        ...merge.fixtures,
        messagesByNode: async (input) => {
          const rows = (await merge.fixtures.messagesByNode(input)) as unknown[]
          return carriedOn && nodeIdOf(input) === 'n-root' ? [...rows, ...AFTER_MERGE] : rows
        },
      },
    })
    await page.setViewportSize(size)
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await openNode(page, size.width, 'Pricing branch')
    const panel = page.getByRole('region', PANEL_LOCATOR)
    await panel.getByRole('button', { name: 'Merge branch back to parent', exact: true }).click()
    await panel.getByRole('button', { name: 'Approve and bring back', exact: true }).click()
    await expect(panel.getByText('Just brought back', { exact: true })).toBeVisible()

    // A later visit, once the parent has moved on.
    carriedOn = true
    await page.reload()
    await page.waitForLoadState('networkidle')
    await openNode(page, size.width, 'Pricing branch')
    const link = panel.getByRole('button', { name: 'Go to parent: Pricing strategy', exact: true })
    await expect(link).toBeInViewport({ ratio: 1 })
    await link.focus()
    await page.keyboard.press('Enter')

    await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
    await expect(panel).toBeFocused()
    // Past every late scroll: a pin to the bottom would have hidden it by now.
    await page.waitForTimeout(300)
    await expect(panel.getByText('↩ Merged from: Pricing branch', { exact: true })).toBeInViewport({ ratio: 1 })
    await expect(panel.getByText(/^After the merge 6\./).last()).not.toBeInViewport()
    await expect(panel.getByText('Just brought back', { exact: true })).toHaveCount(0)
  })
}
