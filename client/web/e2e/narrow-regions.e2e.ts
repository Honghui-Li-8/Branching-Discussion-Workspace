/**
 * A12a — the narrow-screen region model in a real browser.
 *
 * `a11y-reflow.e2e.ts` measures reflow at every width and reaches each region
 * through the region bar. This file holds the narrow claims that need a layout
 * engine and are not reflow: the keyboard-safe composer (spec §8, item 8), and
 * from A12a/6 preservation, keyboard-only moves and rotation (items 4, 7, 9).
 *
 * Signed in without a server through `support/shellMocks.ts`, on the same
 * populated tree the reflow harness renders.
 */
import { expect, test, type Page } from '@playwright/test'

import { PATHS } from '../src/routePaths'
import { LONG_NODE_TITLE, POPULATED, TREE_FIXTURES, mockAuthenticated, trpcError } from './support/shellMocks'

const PANEL = { name: 'Conversation' } as const
const SEND_FAILED = 'Assistant generation failed.'
const MERGE_UNAVAILABLE = "This branch has no recorded branch point, so it can't be merged."

/**
 * Signs in at `size`, chooses the workspace from the list landing and opens the
 * long-title node: the worst-case chrome of spec §8. Its title is the 220-character
 * topic; it has a parent (the provenance bar) and no branch point (the merge
 * reason caption). A send the server refuses then adds a status line and the
 * Runtime row, and leaves the composer in place.
 */
const openWorstCaseConversation = async (page: Page, size: { width: number; height: number }) => {
  await mockAuthenticated(page, {
    workspaces: POPULATED,
    fixtures: { ...TREE_FIXTURES, conversationSend: () => trpcError(SEND_FAILED) },
  })
  await page.setViewportSize(size)
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')

  await page.getByRole('button', { name: new RegExp(`^${POPULATED[0].title}`) }).click()
  await page.getByRole('tree', { name: 'Discussion tree' }).getByRole('button', { name: `Open ${LONG_NODE_TITLE}`, exact: true }).click()

  const panel = page.getByRole('complementary', PANEL)
  await expect(panel).toBeVisible()
  await expect(panel.getByText(LONG_NODE_TITLE, { exact: true }).first()).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  await expect(panel.getByText(MERGE_UNAVAILABLE, { exact: true })).toBeVisible()

  const message = panel.getByRole('textbox', { name: 'Message' })
  await message.fill('How should we price it?')
  await message.press('Enter')
  await expect(panel.getByText(`Error: ${SEND_FAILED}`, { exact: true })).toBeVisible()
  await expect(panel.getByText('Runtime', { exact: true })).toBeVisible()
  return { panel, message, send: panel.getByRole('button', { name: 'Send', exact: true }) }
}

/** No page-level scrolling on either axis: the shell is the viewport's height and clips. */
const pageOverflow = (page: Page) =>
  page.evaluate(() => {
    const doc = document.documentElement
    return { x: doc.scrollWidth - doc.clientWidth, y: doc.scrollHeight - doc.clientHeight }
  })

/** The control's centre is the control itself, not something painted over it. */
const isHitAtCentre = (control: ReturnType<Page['getByRole']>) =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && (hit === el || el.contains(hit))
  })

test.describe('keyboard-safe composer (A12a spec §8, item 8)', () => {
  // Desktop Chromium has no soft keyboard, so the cases below shrink the viewport
  // instead; what makes a real Android keyboard do that is this meta (C3).
  test('the viewport meta resizes content for the keyboard and leaves the safe areas to the browser', async ({ page }) => {
    await page.goto(PATHS.root)
    const content = await page.locator('meta[name="viewport"]').getAttribute('content')
    const entries = (content ?? '').split(',').map((entry) => entry.trim())
    expect(entries).toContain('interactive-widget=resizes-content')
    expect(entries).toContain('width=device-width')
    expect(entries.some((entry) => entry.startsWith('viewport-fit')), 'no viewport-fit=cover').toBe(false)
  })

  // The soft-keyboard assumption (spec Terms): an open keyboard is a shorter
  // viewport. Each case opens the conversation at the device's full height, then
  // shrinks the viewport, as `interactive-widget=resizes-content` does on Android.
  const CASES = [
    { name: 'portrait 390 × 400', device: { width: 390, height: 844 }, keyboardOpen: { width: 390, height: 400 } },
    { name: 'landscape 844 × 200', device: { width: 844, height: 390 }, keyboardOpen: { width: 844, height: 200 } },
  ] as const

  for (const { name, device, keyboardOpen } of CASES) {
    test(`${name}: with worst-case chrome the focused composer and Send stay on screen`, async ({ page }) => {
      const { panel, message, send } = await openWorstCaseConversation(page, device)

      // The composer kept focus after the send, as a phone keeps it while the
      // keyboard is up; the region then shrinks under it.
      await page.setViewportSize(keyboardOpen)
      await message.focus()
      await message.pressSequentially('A draft')

      await expect(message).toBeFocused()
      await expect(message, 'the message box is wholly inside the viewport').toBeInViewport({ ratio: 1 })
      await expect(send, 'Send is wholly inside the viewport').toBeInViewport({ ratio: 1 })
      await expect(send).toBeEnabled()
      expect(await isHitAtCentre(send), 'Send is not covered').toBe(true)
      expect(await pageOverflow(page), 'no page-level overflow').toEqual({ x: 0, y: 0 })

      // Following the latest reply scrolls the list's bottom anchor into view; in
      // one scrolling column it must not take the composer below the fold.
      await panel.locator('[aria-hidden="true"].h-px').last().evaluate((anchor) => anchor.scrollIntoView({ block: 'end' }))
      await expect(send, 'Send after the list follows its latest reply').toBeInViewport({ ratio: 1 })
    })
  }
})
