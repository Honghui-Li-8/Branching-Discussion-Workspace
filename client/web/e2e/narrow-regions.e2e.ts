/**
 * A12a — the narrow-screen region model in a real browser.
 *
 * `a11y-reflow.e2e.ts` measures reflow at every width and reaches each region
 * through the region bar. This file holds the narrow claims that need a layout
 * engine and are not reflow (A12a spec, Testing Decisions):
 *   - item 8, the keyboard-safe composer (spec §8);
 *   - item 4, the draft, the conversation's scroll, the tree's pan, the
 *     workspace, the node and the docked width across region moves and
 *     390 → 1440 → 390, at 390 and 360 (C9: 360 here only, not in ADR-0004's widths);
 *   - item 7, keyboard only: Branch → Explore → Approve → Resume through the
 *     region model, with Tab confined to the region on screen and its bar;
 *   - item 9, rotation 390 × 844 ↔ 844 × 390 mid-flow.
 * jsdom has no layout, scroll, `visibility` or `inert` focus behaviour (review
 * H4, M6), so these are the only proof of "hidden, never unmounted".
 *
 * Signed in without a server through `support/shellMocks.ts`, on the same
 * populated tree and merge backend the reflow harness renders.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'

import { PATHS } from '../src/routePaths'
import {
  BRANCH_REPLY_PARAGRAPH,
  LONG_NODE_TITLE,
  POPULATED,
  TREE_FIXTURES,
  TREE_NODES,
  TREE_WORKSPACE_ID,
  createMergeFixtures,
  messageRow,
  mockAuthenticated,
  nodeIdOf,
  nodeRow,
  trpcError,
  type MockWorkspace,
  type TrpcFixtures,
  armAnnotationsAnswer,
  BRANCH_FOLLOWUP,
  BRANCHED_REPLY_ID,
  ROOT_MESSAGES,
  createBranchingBackend,
} from './support/shellMocks'
import {
  BAR_TO_CONVERSATION,
  BAR_TO_TREE,
  BAR_TO_WORKSPACES,
  LIST_HEADING,
  PANEL_LOCATOR,
  POPULATED_ROW,
  TREE_LOCATOR,
  expectFocusPlaced,
  expectRegionModel,
  type ShellRegion,
} from './support/regions'
import { expectNoShellOverflow, isHitAtCentre } from './support/reflow'
import { auditAfterEach } from './support/axe'
import { landmarkOutline } from './support/landmarks'

const PANEL = { name: 'Conversation' } as const
const SEND_FAILED = 'Assistant generation failed.'
const MERGE_UNAVAILABLE = "This branch has no recorded branch point, so it can't be merged."

/**
 * Signs in at `size`, chooses the workspace from the list landing and opens the
 * long-title node: the worst-case chrome of spec §8. Its title is the 220-character
 * topic; it has a parent (the provenance bar) and no branch point (the merge
 * reason caption). A send the server refuses then adds a status line and the
 * Runtime row, and leaves the composer in place. The status line's copy is
 * A11d's (C6): "Couldn't send: <reason>", with "Not sent" on the message.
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

  const panel = page.getByRole('region', PANEL)
  await expect(panel).toBeVisible()
  await expect(panel.getByText(LONG_NODE_TITLE, { exact: true }).first()).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  await expect(panel.getByText(MERGE_UNAVAILABLE, { exact: true })).toBeVisible()

  const message = panel.getByRole('textbox', { name: 'Message' })
  await message.fill('How should we price it?')
  await message.press('Enter')
  await expect(panel.locator('p', { hasText: `Couldn't send: ${SEND_FAILED}` }).filter({ visible: true })).toBeVisible()
  await expect(panel.getByText('Not sent', { exact: true })).toBeVisible()
  await expect(panel.getByText('Runtime', { exact: true })).toBeVisible()
  return { panel, message, send: panel.getByRole('button', { name: 'Send', exact: true }) }
}

/** No page-level scrolling on either axis: the shell is the viewport's height and clips. */
const pageOverflow = (page: Page) =>
  page.evaluate(() => {
    const doc = document.documentElement
    return { x: doc.scrollWidth - doc.clientWidth, y: doc.scrollHeight - doc.clientHeight }
  })

// A13 stage 2 (slice 5): the opt-in browser audit of each case's final state at
// 360, 390 and 1440. Returns at once unless A13_BROWSER_AXE=1; asserts nothing.
test.afterEach(auditAfterEach)

/**
 * A13 stage 2 (A12a impl review L3; A-T3e §4): the tree is a named region only
 * while the tree region is on screen. In the list state the tree view's only
 * exposed content is its status region, so a name there lists an empty
 * landmark. Read from `main`'s accessibility snapshot, which is what a screen
 * reader's landmark list is built from (a role query cannot tell a named
 * `section` from an unnamed one the way AT does).
 *
 * Review M1: each state's whole landmark outline, with the landmark each one
 * sits in, so a region nested in another fails (at 1440 the conversation was
 * inside the tree's region, and VoiceOver read it as part of the tree).
 */
test.describe('landmark outline: no empty landmark, none nested (A13 stage 2)', () => {
  const TREE_VIEW_REGION = 'region "Discussion tree view"'
  const OUTLINE: Record<ShellRegion, string[]> = {
    workspaces: ['navigation "Workspace navigation" in (top)', 'main "Workspace" in (top)'],
    tree: ['main "Workspace" in (top)', 'region "Discussion tree view" in main "Workspace"'],
    conversation: ['main "Workspace" in (top)', 'region "Conversation" in main "Workspace"'],
  }

  test('1440 × 900, a node open: navigation, main, and the tree and conversation as siblings in main', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing strategy', exact: true }).click()
    await expect(page.getByRole('region', PANEL)).toBeVisible()

    expect(await landmarkOutline(page)).toEqual([
      'navigation "Workspace navigation" in (top)',
      'main "Workspace" in (top)',
      'region "Discussion tree view" in main "Workspace"',
      'region "Conversation" in main "Workspace"',
    ])
  })

  for (const region of ['workspaces', 'tree', 'conversation'] as const) {
    test(`390 × 844, ${region} region: the tree view is a named region only while the tree is shown`, async ({
      page,
    }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      if (region === 'workspaces') {
        await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
      } else {
        await page.getByRole('button', POPULATED_ROW).click()
        if (region === 'conversation') {
          await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing strategy', exact: true }).click()
        }
      }
      await expectRegionModel(page, region, `landmarks, ${region} at 390 × 844`)

      const snapshot = await page.getByRole('main').ariaSnapshot()
      if (region === 'tree') expect(snapshot).toContain(TREE_VIEW_REGION)
      else expect(snapshot, `${region}: no empty or hidden tree landmark`).not.toContain(TREE_VIEW_REGION)
      expect(await landmarkOutline(page), `${region}: the whole landmark outline`).toEqual(OUTLINE[region])
    })
  }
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
      // A12/3 (S15): the region floor, not only the document.
      await expectNoShellOverflow(page, `keyboard-safe composer, ${name}`)

      // Following the latest reply scrolls the list's bottom anchor into view; in
      // one scrolling column it must not take the composer below the fold.
      await panel.locator('[aria-hidden="true"].h-px').last().evaluate((anchor) => anchor.scrollIntoView({ block: 'end' }))
      await expect(send, 'Send after the list follows its latest reply').toBeInViewport({ ratio: 1 })
    })
  }
})

// ---------------------------------------------------------------------------
// A12a/6: items 4, 7 and 9 — what "hidden, never unmounted" keeps.
// ---------------------------------------------------------------------------

/**
 * Evidence screenshots for the ticket, written only when `E2E_SCREENSHOT_DIR` is
 * set (a normal run writes nothing), named by state and viewport.
 */
const evidence = async (page: Page, state: string) => {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir) return
  const { width, height } = page.viewportSize()!
  await page.screenshot({ path: `${dir}/a12a-narrow-${state}-${width}x${height}.png` })
}

const PORTRAIT_390 = { width: 390, height: 844 }
const PORTRAIT_360 = { width: 360, height: 800 }
const LANDSCAPE_844 = { width: 844, height: 390 }
const DESKTOP = { width: 1440, height: 900 }

/** A10/A11a: the docked panel's default width, which a narrow open must not overwrite (L3). */
const DEFAULT_DOCKED_WIDTH = 560

const DRAFT = 'A draft about seat prices that must survive the move'

/**
 * Resizes and waits for the page to take it: the document has the new width,
 * and two frames have passed, so a resize listener's re-render has committed
 * before anything is read. Without the wait, an assertion that already holds
 * can pass before a remount the resize sets off has happened.
 */
const resizeTo = async (page: Page, size: { width: number; height: number }) => {
  await page.setViewportSize(size)
  await page.waitForFunction((width) => document.documentElement.clientWidth === width, size.width)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
}

/**
 * Listed first, so it is the workspace the shell auto-selects: the populated one
 * staying active after a resize is then the user's choice surviving, not the
 * default being re-picked.
 */
const OTHER_WORKSPACE: MockWorkspace = { id: 'e2e-w0', title: 'Another workspace', summary: null }

/**
 * The populated tree, grown so the canvas pans on both axes at 390 × 844 and at
 * 844 × 390: ten more siblings of Pricing branch below the root, and a chain four
 * deep under the first of them.
 */
const PANNABLE_TREE_NODES = [
  ...TREE_NODES,
  ...Array.from({ length: 10 }, (_, i) => nodeRow(`n-sib-${i}`, 'n-root', 1, `Pricing question ${i + 1}`, 'open', 10 + i)),
  nodeRow('n-deep-1', 'n-sib-0', 2, 'Annual discount size', 'open', 30),
  nodeRow('n-deep-2', 'n-deep-1', 3, 'Discount for nonprofits', 'open', 31),
  nodeRow('n-deep-3', 'n-deep-2', 4, 'Proof of nonprofit status', 'open', 32),
]

const PANNABLE_FIXTURES: TrpcFixtures = {
  ...TREE_FIXTURES,
  nodesByWorkspace: (input) =>
    (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID ? PANNABLE_TREE_NODES : [],
}

/**
 * Signs in at `size` on the pannable tree, chooses the populated workspace from
 * the list landing and opens Pricing branch from its card. Pointer moves are taps
 * (the describes below emulate touch).
 */
const openPricingBranch = async (page: Page, size: { width: number; height: number }) => {
  await mockAuthenticated(page, { workspaces: [OTHER_WORKSPACE, ...POPULATED], fixtures: PANNABLE_FIXTURES })
  await page.setViewportSize(size)
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
  await page.getByRole('button', POPULATED_ROW).tap()
  const tree = page.getByRole('tree', TREE_LOCATOR)
  await tree.getByRole('button', { name: 'Open Pricing branch', exact: true }).tap()
  await expectRegionModel(page, 'conversation', `${size.width} × ${size.height}, Pricing branch opened`)
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  return {
    tree,
    panel,
    message: panel.getByRole('textbox', { name: 'Message' }),
    branchCard: tree.getByRole('treeitem', { name: 'Pricing branch' }),
  }
}

type Pan = { left: number; top: number }

/**
 * The tree canvas's scroller (the 2-D pan), found from the tree by structure and
 * marked, because while another region is on screen the tree is `visibility:
 * hidden` and drops out of role queries; its box and offsets are still there. A
 * remount drops the mark, so a later read fails loudly instead of reading a new
 * scroller at zero.
 */
const CANVAS_SCROLLER = '[data-e2e="canvas-scroller"]'
const markCanvasScroller = (page: Page) =>
  page.locator('[role="tree"][aria-label="Discussion tree"]').evaluate((tree) => {
    let scroller = tree.parentElement
    while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) {
      scroller = scroller.parentElement
    }
    if (!scroller) throw new Error('the tree has no canvas scroller')
    scroller.dataset.e2e = 'canvas-scroller'
  })

const readPan = (page: Page) =>
  page.locator(CANVAS_SCROLLER).evaluate((el): Pan => ({ left: Math.round(el.scrollLeft), top: Math.round(el.scrollTop) }))

const panRange = (page: Page) =>
  page.locator(CANVAS_SCROLLER).evaluate((el): Pan => ({
    left: el.scrollWidth - el.clientWidth,
    top: el.scrollHeight - el.clientHeight,
  }))

const panTo = async (page: Page, pan: Pan) => {
  await page.locator(CANVAS_SCROLLER).evaluate((el, { left, top }) => el.scrollTo({ left, top, behavior: 'instant' }), pan)
  return readPan(page)
}

/**
 * The pan once the page has settled: two reads 150 ms apart agree. Waits out a
 * follow's smooth scroll, and anything a resize or region move sets off after
 * its first frame, so a reset that lands late is still read.
 */
const settledPan = async (page: Page) => {
  let last = await readPan(page)
  for (let tries = 0; tries < 20; tries += 1) {
    await page.waitForTimeout(150)
    const next = await readPan(page)
    if (next.left === last.left && next.top === last.top) return next
    last = next
  }
  throw new Error(`the tree's pan never settled (last ${JSON.stringify(last)})`)
}

/**
 * Pans so `card` sits 12 px in from the canvas's top-left corner: a pan away
 * from where the follow left it that still keeps the open card wholly in view
 * (spec §6: entering the tree follows the open card at its nearest edge, so a
 * card already in view does not move).
 */
const panKeepingInView = async (page: Page, card: Locator) => {
  const box = (await card.boundingBox())!
  const view = (await page.locator(CANVAS_SCROLLER).boundingBox())!
  const from = await readPan(page)
  return panTo(page, {
    left: Math.round(from.left + box.x - view.x - 12),
    top: Math.round(from.top + box.y - view.y - 12),
  })
}

/** The open conversation's message list (the panel's own vertical scroller), marked as the canvas is. */
const MESSAGE_LIST = '[data-e2e="message-list"]'
const markMessageList = (panel: Locator) =>
  panel.evaluate((el) => {
    const list = [...el.querySelectorAll<HTMLElement>('*')].find(
      (child) => getComputedStyle(child).overflowY === 'auto' && child.scrollHeight > child.clientHeight,
    )
    if (!list) throw new Error('the message list does not scroll')
    list.dataset.e2e = 'message-list'
  })

const readListScroll = (page: Page) => page.locator(MESSAGE_LIST).evaluate((el) => Math.round(el.scrollTop))
const scrollListTo = async (page: Page, top: number) => {
  await page.locator(MESSAGE_LIST).evaluate((el, to) => el.scrollTo({ top: to, behavior: 'instant' }), top)
  return readListScroll(page)
}

test.describe('preservation across region moves and resizes (A12a spec item 4)', () => {
  test.use({ hasTouch: true })

  for (const size of [PORTRAIT_390, PORTRAIT_360]) {
    const at = `${size.width} × ${size.height}`

    test(`${at}: the draft, the conversation's scroll and the tree's pan survive ‹ Tree and Conversation ›`, async ({
      page,
    }) => {
      const { panel, message, branchCard } = await openPricingBranch(page, size)
      // A12/3 (S15): the region floor in this run's conversation and tree.
      await expectNoShellOverflow(page, `${at}, conversation`)
      await message.fill(DRAFT)
      await markMessageList(panel)
      const listTop = await scrollListTo(page, 300)
      expect(listTop, 'the message list scrolled').toBe(300)

      // ‹ Tree: the conversation is hidden, not unmounted.
      await page.getByRole('button', BAR_TO_TREE).tap()
      await expectRegionModel(page, 'tree', `${at}, ‹ Tree`)
      await expectNoShellOverflow(page, `${at}, tree`)
      await expect(branchCard).toHaveAttribute('aria-selected', 'true')
      await markCanvasScroller(page)
      const followed = await settledPan(page)
      const range = await panRange(page)
      expect(range.left, 'the canvas pans sideways').toBeGreaterThan(0)
      expect(range.top, 'the canvas pans vertically').toBeGreaterThan(0)

      // Pan both axes, keeping the open card in view.
      const pan = await panKeepingInView(page, branchCard)
      expect(pan.left, 'panned sideways').toBeGreaterThan(0)
      expect(pan.top, 'panned vertically').toBeGreaterThan(0)
      expect(pan, 'the pan moved the canvas').not.toEqual(followed)
      await expect(branchCard).toBeInViewport({ ratio: 1 })

      // Conversation ›: the same panel, its draft and its place in the thread.
      await page.getByRole('button', BAR_TO_CONVERSATION).tap()
      await expectRegionModel(page, 'conversation', `${at}, Conversation ›`)
      await expect(message).toHaveValue(DRAFT)
      expect(await readListScroll(page), 'the message list kept its place').toBe(listTop)

      // ‹ Tree again: the canvas where the user left it.
      await page.getByRole('button', BAR_TO_TREE).tap()
      await expectRegionModel(page, 'tree', `${at}, ‹ Tree again`)
      expect(await settledPan(page), 'the pan after a round trip').toEqual(pan)
    })

    test(`${at} → 1440 → ${size.width}: the draft, workspace, node and docked width survive`, async ({ page }) => {
      const { panel, message, branchCard } = await openPricingBranch(page, size)
      await message.fill(DRAFT)

      // Wide: every region on screen, the user's workspace and node, the draft, and the
      // docked width the narrow open did not overwrite (L3).
      await resizeTo(page, DESKTOP)
      await expect(page.getByRole('button', BAR_TO_TREE)).toHaveCount(0)
      await expect(page.getByRole('button', POPULATED_ROW)).toHaveAttribute('aria-current', 'true')
      await expect(branchCard).toHaveAttribute('aria-selected', 'true')
      await expect(panel).toBeVisible()
      await expect(message).toHaveValue(DRAFT)
      const separator = page.getByRole('separator', { name: 'Resize conversation panel' })
      await expect(separator).toHaveAttribute('aria-valuenow', String(DEFAULT_DOCKED_WIDTH))
      await evidence(page, 'wide-after-narrow')

      // The user docks it at another width, then goes back to typing.
      await separator.focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      const chosen = Number(await separator.getAttribute('aria-valuenow'))
      expect(chosen, 'the separator moved').not.toBe(DEFAULT_DOCKED_WIDTH)
      expect(Math.round((await panel.boundingBox())!.width)).toBe(chosen)
      await message.focus()

      // Narrow: the conversation (the region holding the focused draft), full width.
      await resizeTo(page, size)
      await expectRegionModel(page, 'conversation', `${at} after 1440`)
      await expect(message).toHaveValue(DRAFT)
      await expect(message).toBeFocused()
      await expect(page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })).toBeVisible()
      expect(Math.round((await panel.boundingBox())!.width), 'full width at narrow').toBe(size.width)

      // Wide again: the chosen docked width, not the narrow one, and nothing else moved.
      await resizeTo(page, DESKTOP)
      await expect(separator).toHaveAttribute('aria-valuenow', String(chosen))
      expect(Math.round((await panel.boundingBox())!.width)).toBe(chosen)
      await expect(message).toHaveValue(DRAFT)
      await expect(page.getByRole('button', POPULATED_ROW)).toHaveAttribute('aria-current', 'true')

      // And narrow once more.
      await resizeTo(page, size)
      await expectRegionModel(page, 'conversation', `${at} after the second 1440`)
      await expect(message).toHaveValue(DRAFT)
      await page.getByRole('button', BAR_TO_TREE).tap()
      await expect(branchCard).toHaveAttribute('aria-selected', 'true')
      await expectFocusPlaced(page, `${at}, ‹ Tree after the resizes`)
    })
  }
})

test.describe('rotation mid-flow (A12a spec item 9)', () => {
  test.use({ hasTouch: true })

  test('390 × 844 ↔ 844 × 390 keeps the region, the draft and the offsets', async ({ page }) => {
    const { panel, message } = await openPricingBranch(page, PORTRAIT_390)
    await expectNoShellOverflow(page, 'rotation, portrait 390 × 844, conversation')
    await message.fill(DRAFT)
    await markMessageList(panel)
    const listTop = await scrollListTo(page, 300)
    expect(listTop, 'the message list scrolled').toBe(300)

    // In the conversation, typing: rotate and back. 844 stays below lg, so the region holds.
    await resizeTo(page, LANDSCAPE_844)
    await expectRegionModel(page, 'conversation', 'landscape, conversation')
    await expectNoShellOverflow(page, 'rotation, landscape 844 × 390, conversation')
    await expect(message).toHaveValue(DRAFT)
    await expect(message).toBeFocused()
    await evidence(page, 'rotated-conversation')
    await resizeTo(page, PORTRAIT_390)
    await expectRegionModel(page, 'conversation', 'portrait again, conversation')
    await expectNoShellOverflow(page, 'rotation, portrait 390 × 844 again, conversation')
    await expect(message).toHaveValue(DRAFT)
    await expect(message).toBeFocused()
    // The thread reflows while landscape; back in portrait the reading position is where it was.
    await expect.poll(() => readListScroll(page), { message: 'the message list after rotating back' }).toBe(listTop)

    // In the tree, panned: rotate and back. Nothing follows on a resize that stays narrow (row 16).
    await page.getByRole('button', BAR_TO_TREE).tap()
    await expectRegionModel(page, 'tree', 'portrait, tree')
    await expectNoShellOverflow(page, 'rotation, portrait 390 × 844, tree')
    await markCanvasScroller(page)
    await settledPan(page)
    const pan = await panTo(page, { left: 120, top: 60 })
    expect(pan, 'the pan is inside the portrait range').toEqual({ left: 120, top: 60 })

    await resizeTo(page, LANDSCAPE_844)
    await expectRegionModel(page, 'tree', 'landscape, tree')
    await expectNoShellOverflow(page, 'rotation, landscape 844 × 390, tree')
    expect(await settledPan(page), 'the pan in landscape').toEqual(pan)
    await expect(page.getByRole('button', BAR_TO_CONVERSATION)).toBeVisible()
    await evidence(page, 'rotated-tree')

    await resizeTo(page, PORTRAIT_390)
    await expectRegionModel(page, 'tree', 'portrait again, tree')
    await expectNoShellOverflow(page, 'rotation, portrait 390 × 844 again, tree')
    expect(await settledPan(page), 'the pan back in portrait').toEqual(pan)

    // The draft was kept in the hidden conversation through both rotations.
    await page.getByRole('button', BAR_TO_CONVERSATION).tap()
    await expectRegionModel(page, 'conversation', 'portrait, back in the conversation')
    await expect(message).toHaveValue(DRAFT)
  })
})

// ---------------------------------------------------------------------------
// Item 7: keyboard only, through the region model.
// ---------------------------------------------------------------------------

const ARRIVAL_MARK = 'Just brought back'

/** Pauses the body-frame probe while Tab walks: the order wraps through `body` at the document's end. */
const pauseBodyProbe = (page: Page, paused: boolean) =>
  page.evaluate((value) => ((window as unknown as { __bodyProbePaused?: boolean }).__bodyProbePaused = value), paused)

/**
 * Presses `key` until `target` holds focus: real sequential focus order, never
 * `.focus()`. Walking is not a region move, so the body-frame probe is paused.
 */
const keyTo = async (page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab', max = 60) => {
  const focused = () => target.evaluate((el) => el === document.activeElement).catch(() => false)
  await pauseBodyProbe(page, true)
  for (let presses = 0; presses < max && !(await focused()); presses += 1) {
    await page.keyboard.press(key)
  }
  await expect(target).toBeFocused()
  await pauseBodyProbe(page, false)
}

/**
 * Logs the selection popup's mounts and every focus move from the key press on,
 * and a failure carries that log (kept from the flake hunt, `e7d6e45`): if the
 * follow-up menu goes missing again, the log says whether it never opened or
 * opened and closed.
 */
const watchFollowupMenu = (page: Page) =>
  page.evaluate(() => {
    const start = performance.now()
    const log: string[] = []
    const at = () => `${Math.round(performance.now() - start)}ms`
    const describe = (el: Element | null) =>
      !el || el === document.body
        ? 'body'
        : `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.getAttribute('placeholder') ?? el.textContent?.trim().slice(0, 30) ?? ''}]`
    const popups = (nodes: NodeList) =>
      [...nodes].filter((node) => node instanceof Element && (node.matches('.r6o-popup') || node.querySelector('.r6o-popup'))).length
    new MutationObserver((records) => {
      for (const record of records) {
        if (popups(record.addedNodes)) log.push(`${at()} popup mounted`)
        if (popups(record.removedNodes)) log.push(`${at()} popup removed`)
      }
    }).observe(document.body, { childList: true, subtree: true })
    document.addEventListener('focusin', (event) => log.push(`${at()} focus → ${describe(event.target as Element)}`), true)
    document.addEventListener('focusout', (event) => {
      if (!event.relatedTarget) log.push(`${at()} focus left ${describe(event.target as Element)} for nothing`)
    }, true)
    ;(window as unknown as { __followupMenuLog: string[] }).__followupMenuLog = log
  })

const followupMenuLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __followupMenuLog?: string[] }).__followupMenuLog ?? [])

/** The bar's controls, by name; they sit in `main` outside every region container. */
const BAR_CONTROL_NAME = /^(Workspaces|Tree|Open conversation: .+)$/
/** The signed-in shell's skip link (A13 stage 2). */
const SKIP_LINK_NAME = 'Skip to content'

type TabStop = { id: number; region: string | null; name: string; inMain: boolean }

/** The focused element, with a stable id per element so a Tab cycle can tell it came round. */
const tabStop = (page: Page) =>
  page.evaluate((): TabStop => {
    const probe = window as unknown as { __stopIds?: WeakMap<Element, number>; __nextStopId?: number }
    probe.__stopIds ??= new WeakMap()
    probe.__nextStopId ??= 0
    const active = document.activeElement
    if (!active || active === document.body) return { id: -1, region: null, name: '', inMain: false }
    if (!probe.__stopIds.has(active)) probe.__stopIds.set(active, probe.__nextStopId++)
    return {
      id: probe.__stopIds.get(active)!,
      region: active.closest('[data-region]')?.getAttribute('data-region') ?? null,
      name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim().slice(0, 80),
      inMain: active.closest('main') !== null,
    }
  })

/**
 * Tabs once round the page's whole sequential focus order and asserts every
 * stop is in `region` or is one of the region bar's controls (spec item 7: "Tab
 * reaches only the active region, its bar and the guide slot" — A09's guide strip
 * has not landed, so there is no slot to reach). The cycle passes `body` once,
 * where the order wraps; the frame probe is paused for it.
 */
const expectTabConfinedTo = async (page: Page, region: ShellRegion, label: string) => {
  await pauseBodyProbe(page, true)
  const stops: TabStop[] = []
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press('Tab')
    const stop = await tabStop(page)
    if (stop.id !== -1 && stops.some((seen) => seen.id === stop.id)) break
    stops.push(stop)
  }
  await pauseBodyProbe(page, false)
  const reached = stops.filter((stop) => stop.id !== -1)
  const isBarControl = (stop: TabStop) => stop.region === null && stop.inMain && BAR_CONTROL_NAME.test(stop.name)
  // A13 stage 2: the shell's skip link, first in the order and outside every region (A-T3e §4).
  const isSkipLink = (stop: TabStop) => stop.region === null && !stop.inMain && stop.name === SKIP_LINK_NAME
  const stray = reached.filter((stop) => stop.region !== region && !isBarControl(stop) && !isSkipLink(stop))
  expect(stray, `${label}: Tab stops outside the ${region} region and its bar`).toEqual([])
  expect(reached.some((stop) => stop.region === region), `${label}: Tab reaches the ${region} region`).toBe(true)
  if (region !== 'workspaces') {
    expect(reached.some(isBarControl), `${label}: Tab reaches the region bar`).toBe(true)
  }
}

/** Counts animation frames with focus on `body` from now on, except while a Tab cycle runs. */
const startBodyFrameProbe = (page: Page) =>
  page.evaluate(() => {
    const probe = window as unknown as { __framesOnBody: number; __bodyProbePaused?: boolean }
    probe.__framesOnBody = 0
    const sample = () => {
      const active = document.activeElement
      if (!probe.__bodyProbePaused && (!active || active === document.body)) probe.__framesOnBody += 1
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
const framesOnBody = (page: Page) => page.evaluate(() => (window as unknown as { __framesOnBody: number }).__framesOnBody)

test.describe('keyboard only through the region model (A12a spec item 7)', () => {
  // Item 7 is specified at 390. The same sequence runs at 360 (C9) and in
  // landscape, for the evidence screenshots and because nothing in it is 390-specific.
  for (const size of [PORTRAIT_390, PORTRAIT_360, LANDSCAPE_844]) {
    const at = `${size.width} × ${size.height}`

    test(`${at}: Branch → Explore → Approve → Resume by Tab, Shift+Tab and Enter`, async ({ page }) => {
      const { merge, state, fixtures } = createBranchingBackend()
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures })
      await page.setViewportSize(size)
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const tree = page.getByRole('tree', TREE_LOCATOR)
      const panel = page.getByRole('region', PANEL_LOCATOR)
      const row = page.getByRole('button', POPULATED_ROW)
      const heading = page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })
      const rootCard = tree.getByRole('treeitem', { name: 'Pricing strategy' })
      const branchCard = tree.getByRole('treeitem', { name: 'Pricing branch' })

      // Workspaces: the list landing. Tab stays in the list.
      await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
      await expectRegionModel(page, 'workspaces', `${at}, list landing`)
      await evidence(page, 'workspaces')
      await expectTabConfinedTo(page, 'workspaces', `${at}, list`)

      // Choose the workspace: the tree, focus on its heading.
      await keyTo(page, row)
      await page.keyboard.press('Enter')
      await expect(heading).toBeFocused()
      await expectRegionModel(page, 'tree', `${at}, tree`)
      await expectFocusPlaced(page, `${at}, after choosing the workspace`)
      await evidence(page, 'tree')
      await expectTabConfinedTo(page, 'tree', `${at}, tree, nothing open`)

      // Open the root from the tree's one tab stop: the conversation, focus in the panel.
      await keyTo(page, rootCard)
      const annotationsApplied = armAnnotationsAnswer(page, BRANCHED_REPLY_ID)
      await page.keyboard.press('Enter')
      await expectRegionModel(page, 'conversation', `${at}, root conversation`)
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      await expect(panel).toBeFocused()
      await expectFocusPlaced(page, `${at}, after opening the root`)
      await expectTabConfinedTo(page, 'conversation', `${at}, root conversation`)

      // Branch: from the root's first reply, through the follow-up menu. The child
      // opens in place, still in the conversation region (matrix row 10). Pressed
      // once the reply's annotations are in (review M1).
      await annotationsApplied()
      await keyTo(page, panel.getByRole('button', { name: 'Branch from this reply', exact: true }).first())
      await watchFollowupMenu(page)
      await page.keyboard.press('Enter')
      const followup = page.getByPlaceholder('Ask a follow-up question to explore this further…')
      try {
        await expect(followup).toBeFocused()
      } catch (error) {
        throw new Error(`${(error as Error).message}\nfollow-up menu log: ${(await followupMenuLog(page)).join(' | ')}`)
      }
      await page.keyboard.type(BRANCH_FOLLOWUP)
      await page.keyboard.press('Tab')
      const confirmBranch = page.getByRole('button', { name: 'Branch', exact: true })
      await expect(confirmBranch).toBeFocused()
      // Opened from the keyboard, the follow-up menu is on screen (C7 records touch selection for A11d).
      await expect(followup).toBeInViewport({ ratio: 1 })
      await expect(confirmBranch).toBeInViewport({ ratio: 1 })
      await evidence(page, 'branch-menu')
      await page.keyboard.press('Enter')
      await expect(panel.getByRole('heading', { name: 'Pricing branch' })).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expect(panel).toBeFocused()
      await expectRegionModel(page, 'conversation', `${at}, the new branch`)
      await expectFocusPlaced(page, `${at}, after branching`)
      expect(state.branchCalls).toBe(1)
      await evidence(page, 'conversation')

      // From here on, every frame samples where focus is (A11b's keyboard loop).
      await startBodyFrameProbe(page)

      // Explore: ‹ Tree puts focus on the new branch's card, selected and in view.
      await keyTo(page, page.getByRole('button', BAR_TO_TREE), 'Shift+Tab')
      await page.keyboard.press('Enter')
      await expect(branchCard).toBeFocused()
      await expect(branchCard).toHaveAttribute('aria-selected', 'true')
      await expect(branchCard).toBeInViewport()
      await expectRegionModel(page, 'tree', `${at}, the branch in the tree`)
      await expectFocusPlaced(page, `${at}, after ‹ Tree`)
      await evidence(page, 'tree-node-open')
      await expectTabConfinedTo(page, 'tree', `${at}, tree, the branch open`)

      // Conversation › for the same node: focus back in its panel (review M2).
      await keyTo(page, page.getByRole('button', { name: 'Open conversation: Pricing branch', exact: true }))
      await page.keyboard.press('Enter')
      await expectRegionModel(page, 'conversation', `${at}, Conversation ›`)
      await expect(panel).toBeFocused()
      await expectFocusPlaced(page, `${at}, after Conversation ›`)
      await expectTabConfinedTo(page, 'conversation', `${at}, the branch's conversation`)

      // Approve: Merge → the proposal → Approve and bring back.
      await keyTo(page, panel.getByRole('button', { name: 'Merge branch back to parent', exact: true }))
      await page.keyboard.press('Enter')
      const card = panel.getByRole('group', { name: 'Merge proposal', exact: true })
      await expect(card).toBeFocused()
      await page.keyboard.press('Tab')
      const approve = card.getByRole('button', { name: 'Approve and bring back', exact: true })
      await expect(approve).toBeFocused()
      await page.keyboard.press('Enter')

      // Resume: the parent in place, focus on its panel, the arrival marked and announced (R2-6).
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      await expect(panel).toBeFocused()
      await expectRegionModel(page, 'conversation', `${at}, arrived in the parent`)
      await expectFocusPlaced(page, `${at}, after approving`)
      await expect(panel.getByText(ARRIVAL_MARK, { exact: true })).toBeInViewport()
      await expect(page.getByRole('status', { name: 'Workspace updates' })).toHaveText('Brought back into Pricing strategy')
      expect(merge.calls.approveMerge).toBe(1)
      await evidence(page, 'arrival')

      // ‹ Tree: the parent's card, and the branch reads Merged.
      await keyTo(page, page.getByRole('button', BAR_TO_TREE), 'Shift+Tab')
      await page.keyboard.press('Enter')
      await expect(rootCard).toBeFocused()
      await expect(rootCard).toHaveAttribute('aria-selected', 'true')
      await expect(branchCard).toHaveAccessibleDescription(/Merged/)
      await expectRegionModel(page, 'tree', `${at}, the parent in the tree`)
      await expectFocusPlaced(page, `${at}, after ‹ Tree from the parent`)

      // ‹ Workspaces: the active row.
      await keyTo(page, page.getByRole('button', BAR_TO_WORKSPACES), 'Shift+Tab')
      await page.keyboard.press('Enter')
      await expect(row).toBeFocused()
      await expect(row).toHaveAttribute('aria-current', 'true')
      await expectRegionModel(page, 'workspaces', `${at}, back to the list`)
      await expectFocusPlaced(page, `${at}, after ‹ Workspaces`)

      expect(await framesOnBody(page), 'frames with focus on <body> from the new branch to the list').toBe(0)
    })
  }
})

/**
 * A11d's follow-up menu in A12a's short list. At 844 × 390 the message list is
 * shorter than the menu, which was then clipped by the list. The menu takes at
 * most the list's height (less the popup's shift padding) and scrolls inside,
 * so the follow-up box and Branch stay on screen and Branch works by pointer
 * and by keyboard. Where it fits, it is not clamped and does not scroll.
 */
const FOLLOWUP_PLACEHOLDER = 'Ask a follow-up question to explore this further…'
const LANDSCAPE_720 = { width: 720, height: 450 }

const followupMenuFit = (page: Page) =>
  page
    .getByRole('button', { name: 'Close selection menu' })
    .locator('xpath=..')
    .evaluate((menu) => {
      let list = menu.parentElement
      while (list && getComputedStyle(list).overflowY !== 'auto') list = list.parentElement
      if (!list) throw new Error('the follow-up menu is not inside a scrolling message list')
      const box = menu.getBoundingClientRect()
      const top = list.getBoundingClientRect().top + list.clientTop
      const bottom = top + list.clientHeight
      return {
        inside: box.top >= top - 0.5 && box.bottom <= bottom + 0.5,
        height: Math.round(box.height),
        listHeight: list.clientHeight,
        scrolls: menu.scrollHeight > menu.clientHeight + 1,
      }
    })

/** Signs in at `size`, opens the root's conversation and waits for its reply's annotations (review M1). */
const openRootForBranching = async (
  page: Page,
  size: { width: number; height: number },
  { state, fixtures } = createBranchingBackend(),
) => {
  await mockAuthenticated(page, { workspaces: POPULATED, fixtures })
  await page.setViewportSize(size)
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  if (size.width < DESKTOP.width) await page.getByRole('button', POPULATED_ROW).click()
  const annotationsApplied = armAnnotationsAnswer(page, BRANCHED_REPLY_ID)
  await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing strategy', exact: true }).click()
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
  await annotationsApplied()
  return { panel, state, openMenu: panel.getByRole('button', { name: 'Branch from this reply', exact: true }).first() }
}

test.describe('the follow-up menu fits a short list (A11d × A12a, 844 × 390)', () => {
  for (const by of ['click', 'keyboard'] as const) {
    test(`844 × 390: the follow-up box and Branch are on screen, and Branch works by ${by}`, async ({ page }) => {
      const { panel, state, openMenu } = await openRootForBranching(page, LANDSCAPE_844)
      if (by === 'click') await openMenu.click()
      else {
        await keyTo(page, openMenu)
        await page.keyboard.press('Enter')
      }
      const followup = page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)
      await expect(followup).toBeFocused()
      await expect.poll(async () => (await followupMenuFit(page)).inside, { message: 'menu inside the list' }).toBe(true)
      const fit = await followupMenuFit(page)
      expect(fit.height, 'menu no taller than the list').toBeLessThanOrEqual(fit.listHeight)
      expect(fit.scrolls, 'the menu scrolls inside rather than being clipped').toBe(true)

      await page.keyboard.type(BRANCH_FOLLOWUP)
      const branch = page.getByRole('button', { name: 'Branch', exact: true })
      if (by === 'keyboard') {
        await page.keyboard.press('Tab')
        await expect(branch).toBeFocused()
      }
      await expect(followup).toBeInViewport({ ratio: 1 })
      await expect(branch).toBeInViewport({ ratio: 1 })
      expect(await isHitAtCentre(branch), 'Branch is the control at its centre').toBe(true)
      if (by === 'click') await branch.click()
      else await page.keyboard.press('Enter')

      await expect(panel.getByRole('heading', { name: 'Pricing branch' })).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      expect(state.branchCalls).toBe(1)
    })
  }

  for (const size of [PORTRAIT_390, LANDSCAPE_720, DESKTOP]) {
    test(`${size.width} × ${size.height}: where the menu fits, it is not clamped and does not scroll`, async ({ page }) => {
      const { openMenu } = await openRootForBranching(page, size)
      await openMenu.click()
      await expect(page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)).toBeFocused()
      await expect.poll(async () => (await followupMenuFit(page)).inside, { message: 'menu inside the list' }).toBe(true)
      const fit = await followupMenuFit(page)
      expect(fit.scrolls, `menu ${fit.height}px in a ${fit.listHeight}px list scrolls`).toBe(false)
    })
  }
})

/**
 * A11e (the 390 walk's F1): the open follow-up menu paints, and takes the
 * pointer, above a later reply's highlight. Each reply's annotator puts its
 * highlight layer at `z-index: 1`, the popup's own level, so a later reply's
 * layer — later in the DOM — was drawn over the menu, and its highlight spans
 * (`pointer-events: auto`) took the taps meant for the follow-up box. At
 * 844 × 390, with a highlighted reply straight after the one branched from,
 * the menu lies over that highlight.
 */
test.describe('the follow-up menu is above a later reply\'s highlight (A11e, F1)', () => {
  const LATER_REPLY_ID = 'a1b2c3d4-0000-4000-8000-000000000003'
  const LATER_REPLY = Array.from({ length: 4 }, () => BRANCH_REPLY_PARAGRAPH).join('\n\n')

  test('844 × 390: a tap on the follow-up box over the highlight reaches the box', async ({ page }) => {
    const backend = createBranchingBackend()
    const fixtures: TrpcFixtures = {
      ...backend.fixtures,
      messagesByNode: (input) =>
        nodeIdOf(input) === 'n-root'
          ? [...ROOT_MESSAGES, messageRow(LATER_REPLY_ID, 'n-root', 'assistant', LATER_REPLY, 2)]
          : backend.fixtures.messagesByNode(input),
      // The later reply is highlighted end to end: a branch made from all of it.
      messageAnnotationsByMessage: (input) =>
        (input as { messageId?: string } | undefined)?.messageId === LATER_REPLY_ID
          ? [
              {
                id: 'e2e-later-reply-branch',
                messageId: LATER_REPLY_ID,
                leadsToNodeId: 'n-branch',
                kind: 'branch',
                quote: LATER_REPLY,
                startOffset: 0,
                endOffset: LATER_REPLY.replace(/\n\n/g, '').length,
                selectorJson: {
                  selector: [{ quote: LATER_REPLY, start: 0, end: LATER_REPLY.replace(/\n\n/g, '').length }],
                },
                createdByUserId: 'e2e-user',
                createdAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
                updatedAt: new Date(Date.UTC(2026, 0, 2)).toISOString(),
                deletedAt: null,
              },
            ]
          : [],
    }
    const { panel, openMenu } = await openRootForBranching(page, LANDSCAPE_844, { ...backend, fixtures })
    const laterHighlight = panel.locator('.r6o-span-highlight-layer .r6o-annotation')
    await openMenu.click()
    const followup = page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)
    await expect(followup).toBeFocused()
    await expect.poll(async () => (await followupMenuFit(page)).inside, { message: 'menu inside the list' }).toBe(true)
    await expect(laterHighlight.first()).toBeAttached()

    // The centre of the follow-up box lies over the later reply's highlight.
    const centre = await followup.evaluate((box) => {
      const rect = box.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })
    const LATER_HIGHLIGHT = '.r6o-annotation[data-annotation="e2e-later-reply-branch"]'
    const at = await page.evaluate(
      ({ x, y, highlight }) => ({
        overlaps: document.elementsFromPoint(x, y).some((element) => element.matches(highlight)),
        top: document.elementFromPoint(x, y)?.matches('textarea[aria-label="Follow-up question"]') ?? false,
      }),
      { ...centre, highlight: LATER_HIGHLIGHT },
    )
    expect(at.overlaps, 'the menu lies over the later reply\'s highlight').toBe(true)
    // Topmost there is the box, not the highlight.
    expect(at.top, 'document.elementFromPoint over the follow-up box is the textbox').toBe(true)

    // And a tap there lands in the box.
    await page.mouse.click(centre.x, centre.y)
    await expect(followup).toBeFocused()
    await page.keyboard.type('Tapped in')
    await expect(followup).toHaveValue('Tapped in')
  })
})

/** P6: a highlight takes its branch's status from the tree: amber while open, the merged purple once merged. */
test('a highlight is coloured by its branch\'s status in the tree (P6)', async ({ page }) => {
  const backend = createBranchingBackend()
  const quotes = { 'n-closed': 'Start from the value', 'n-merged': 'in its first month' }
  const reply = 'Start from the value a team gets in its first month.'
  const annotations = Object.entries(quotes).map(([nodeId, quote]) => {
    const start = reply.indexOf(quote)
    const at = new Date(Date.UTC(2026, 0, 2)).toISOString()
    return {
      id: `e2e-${nodeId}`,
      messageId: BRANCHED_REPLY_ID,
      leadsToNodeId: nodeId,
      kind: 'branch',
      quote,
      startOffset: start,
      endOffset: start + quote.length,
      selectorJson: { selector: [{ quote, start, end: start + quote.length }] },
      createdByUserId: 'e2e-user',
      createdAt: at,
      updatedAt: at,
      deletedAt: null,
    }
  })
  const fixtures: TrpcFixtures = { ...backend.fixtures, messageAnnotationsByMessage: () => annotations }
  const { panel } = await openRootForBranching(page, DESKTOP, { ...backend, fixtures })

  const underline = (nodeId: string) => panel.locator(`.r6o-annotation[data-annotation="e2e-${nodeId}"]`).first()
  await expect(underline('n-closed')).toHaveCSS('border-bottom-color', 'rgb(245, 158, 11)')
  await expect(underline('n-merged')).toHaveCSS('border-bottom-color', 'rgb(168, 85, 247)')
})

/**
 * A13 stage 2, 7a (A12a R2-29): between Branch and the new branch's panel, the
 * child is open but not yet in the tree, so no panel renders and the parent's
 * panel — the follow-up menu's Branch with it — is gone. Focus holds on a
 * target that survives the swap: the region bar's `h1` at narrow, the parent's
 * card at wide; the child's panel takes it once the refetch brings the child.
 * The branch request and the refetch are both held here so each window lasts
 * long enough to observe. Every frame is sampled from the Branch key press, so
 * a single frame on `body` or under `[inert]` fails — the request's own busy
 * state included: A11e's close-on-success keeps the menu open while it is in
 * flight, and the busy Branch is no longer natively `disabled` (item 16), so
 * focus stays on it (review H2: this sampling moved here from the panel's exit).
 */
const startLostFocusProbe = (page: Page) =>
  page.evaluate(() => {
    const probe = window as unknown as { __lostFocus: string[] }
    probe.__lostFocus = []
    const sample = () => {
      const active = document.activeElement
      if (!active || active === document.body) probe.__lostFocus.push('body')
      else if (active.closest('[inert]')) probe.__lostFocus.push(`inert ${active.tagName.toLowerCase()}`)
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
const lostFocusFrames = (page: Page) =>
  page.evaluate(() => [...new Set((window as unknown as { __lostFocus: string[] }).__lostFocus)])

test.describe('focus while a new branch opens (A13 stage 2, 7a; A12a R2-29)', () => {
  for (const size of [DESKTOP, PORTRAIT_390]) {
    test(`${size.width} × ${size.height}: focus is never on body or inside inert from Branch to the new panel`, async ({
      page,
    }) => {
      const backend = createBranchingBackend()
      const nodes = backend.fixtures.nodesByWorkspace
      let releaseRefetch!: () => void
      const refetchHeld = new Promise<void>((resolve) => (releaseRefetch = resolve))
      backend.fixtures.nodesByWorkspace = async (input) => {
        if (backend.state.branched) await refetchHeld
        return nodes(input)
      }
      const branch = backend.fixtures.branchAndSendFollowup
      let releaseBranch!: () => void
      const branchHeld = new Promise<void>((resolve) => (releaseBranch = resolve))
      let branchRequested = false
      backend.fixtures.branchAndSendFollowup = async (input) => {
        branchRequested = true
        await branchHeld
        return branch(input)
      }
      const { panel, state, openMenu } = await openRootForBranching(page, size, backend)
      const tree = page.getByRole('tree', TREE_LOCATOR)

      await openMenu.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)).toBeFocused()
      await page.keyboard.type(BRANCH_FOLLOWUP)
      await page.keyboard.press('Tab')
      await expect(page.getByRole('button', { name: 'Branch', exact: true })).toBeFocused()

      await startLostFocusProbe(page)
      await page.keyboard.press('Enter')
      await expect.poll(() => branchRequested, { message: 'branch requested' }).toBe(true)

      // In flight (A11e): the menu stays open and the busy Branch keeps focus (item 16).
      const busyBranch = page.getByRole('button', { name: 'Branch', exact: true })
      await expect(busyBranch).toHaveAttribute('aria-busy', 'true')
      await expect(busyBranch).toBeFocused()
      releaseBranch()
      await expect.poll(() => state.branchCalls, { message: 'branch answered' }).toBe(1)

      // The gap: the child is open, its node not yet in the tree, so no panel.
      await expect(page.getByRole('region', PANEL_LOCATOR)).toHaveCount(0)
      if (size.width < DESKTOP.width) {
        await expect(page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })).toBeFocused()
      } else {
        const parentCard = tree.getByRole('treeitem', { name: 'Pricing strategy' })
        await expect(parentCard).toBeFocused()
        await expect(parentCard).toHaveAccessibleDescription(/Creating branch/)
        // Through the tree's roving tab stop: still one entry Tab stop.
        await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1)
        await expect(parentCard).toHaveAttribute('tabindex', '0')
      }

      releaseRefetch()
      await expect(panel.getByRole('heading', { name: 'Pricing branch' })).toBeVisible()
      await expect(panel).toBeFocused()
      if (size.width >= DESKTOP.width) {
        // Once the child is in the tree, the tab stop follows the open node again (A11a).
        await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('tabindex', '0')
      }
      expect(await lostFocusFrames(page), 'frames with focus on body or under inert').toEqual([])
    })
  }
})

/**
 * A13 stage 2, 7b: a confirmed delete unmounts the row whose control had focus.
 * Focus goes to the nearest surviving control — the next row, else the
 * previous one, else the create control — and is never on `body` or under
 * `[inert]` on the way, at the design width and at 390 (the list region).
 */
test.describe('focus after a confirmed delete (A13 stage 2, 7b)', () => {
  for (const size of [DESKTOP, PORTRAIT_390]) {
    test(`${size.width} × ${size.height}: deleting the active workspace puts focus on the next row`, async ({ page }) => {
      let rows: MockWorkspace[] = [...POPULATED, OTHER_WORKSPACE]
      await mockAuthenticated(page, {
        workspaces: rows,
        fixtures: {
          ...TREE_FIXTURES,
          workspacesList: () => rows,
          workspaceDelete: (input) => {
            const { id } = input as { id: string }
            rows = rows.filter((row) => row.id !== id)
            return { id }
          },
        },
      })
      await page.setViewportSize(size)
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const sidebar = page.getByRole('navigation', { name: 'Workspace navigation' })
      const deleted = sidebar.getByRole('button', POPULATED_ROW)
      await expect(deleted).toHaveAttribute('aria-current', 'true')

      const actions = sidebar.getByRole('button', { name: `Actions for ${POPULATED[0].title}`, exact: true })
      await actions.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('menuitem', { name: /delete/i }).click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await startLostFocusProbe(page)
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click()

      await expect(deleted).toHaveCount(0)
      await expect(sidebar.getByRole('button', { name: new RegExp(`^${OTHER_WORKSPACE.title}`) })).toBeFocused()
      await expectFocusPlaced(page, `${size.width}, after the delete`)
      expect(await lostFocusFrames(page), 'frames with focus on body or under inert').toEqual([])
    })
  }
})

// Slice 6's defect (A12a spec §6–7): a control the narrow composition does not
// render — the panel's resize separator, C1's fullscreen toggle — had focus at
// 1440. The change into narrow removes it, so focus falls to `body` without
// ever being inside an `inert` region; the conversation, the region on screen,
// takes it at its §7 target, the panel root.
test.describe('focus after a resize that removes the focused control (A12a spec §6)', () => {
  const removedAtNarrow = [
    { control: 'the resize separator', locate: (page: Page) => page.getByRole('separator', { name: 'Resize conversation panel' }) },
    {
      control: 'the fullscreen toggle',
      locate: (page: Page) => page.getByRole('button', { name: 'Toggle fullscreen conversation panel', exact: true }),
    },
  ]

  for (const { control, locate } of removedAtNarrow) {
    test(`1440 → 390 with ${control} focused: focus lands on the conversation, not on body`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize(DESKTOP)
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing branch', exact: true }).click()
      const panel = page.getByRole('region', PANEL_LOCATOR)
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      const removed = locate(page)
      await removed.focus()
      await expect(removed).toBeFocused()

      await resizeTo(page, PORTRAIT_390)

      await expectRegionModel(page, 'conversation', `390 after 1440, ${control} focused`)
      await expect(removed).toHaveCount(0)
      await expect(panel).toBeFocused()
      await expectFocusPlaced(page, `390 after 1440, ${control} focused`)
    })
  }
})

// ---------------------------------------------------------------------------
// Review M3: the one-column fallback (spec §8, R2-28) keeps A11b's scroll rules.
// When it is on, the panel scrolls rather than the message list, so following
// the latest reply, letting go of it and the arrival scroll all act on the
// panel. Each case also runs where the fallback is off, as the regression check.
// ---------------------------------------------------------------------------

/** A11b: how close to the bottom still counts as following (`AUTO_SCROLL_BOTTOM_THRESHOLD_PX`). */
const FOLLOW_THRESHOLD_PX = 48

/**
 * The thread's scroller as the reader meets it: the panel while it is one
 * scrolling column (`data-compact`), else the message list.
 */
const readThreadScroll = (panel: Locator) =>
  panel.evaluate((aside) => {
    const compact = aside.hasAttribute('data-compact')
    const list = [...aside.querySelectorAll<HTMLElement>('*')].find((el) => getComputedStyle(el).overflowY === 'auto')
    const scroller = compact ? aside : list
    if (!scroller) throw new Error('the conversation has no scroller')
    const range = scroller.scrollHeight - scroller.clientHeight
    return { compact, top: Math.round(scroller.scrollTop), range: Math.round(range) }
  })

const STREAMED_PARAGRAPH = (index: number) => `Streamed part ${index + 1}. ${BRANCH_REPLY_PARAGRAPH}\n\n`

/**
 * A reply that streams one part per `push`. A route cannot hold a response open
 * and keep writing, so each connection to the turn's event stream answers with
 * the next part and a short `retry`, and the browser's EventSource reconnects
 * for the one after. Sends are answered as accepted, with the turn streaming.
 * `complete()` ends the reply as the server does (`message.completed`, saved,
 * then `summary.completed`, which closes the stream), so the composer takes
 * the next send: since A11d a send while a reply is being written is refused (C5).
 */
const routeStreamingReplies = async (page: Page, base: TrpcFixtures) => {
  const parts: Array<{ type: 'token.delta'; delta: string } | { type: 'message.completed' }> = []
  let replyText = ''
  // Completed replies, as the server keeps them; apart from `sent`, which numbers the turns.
  const replies: Array<ReturnType<typeof messageRow>> = []
  const waiting: Array<() => void> = []
  const sent: Array<ReturnType<typeof messageRow>> = []
  let seq = 0
  const currentTurnId = () => `e2e-turn-stream-${sent.length}`
  const wakeStreams = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }

  await page.route('**/chat/turns/*/stream', async (route) => {
    const turnId = decodeURIComponent(route.request().url().split('/chat/turns/')[1]!.split('/')[0]!)
    while (turnId === currentTurnId() && parts.length === 0) {
      await new Promise<void>((resolve) => waiting.push(resolve))
    }
    const origin = route.request().headers()['origin'] ?? new URL(route.request().url()).origin
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'content-type': 'text/event-stream',
    }
    // A turn the app has moved on from (a later send closed its stream) takes no part;
    // 204 tells an EventSource not to reconnect.
    if (turnId !== currentTurnId()) return route.fulfill({ status: 204, headers })
    const part = parts.shift()!
    const ts = new Date().toISOString()
    const sse = (type: string, payload: Record<string, unknown>) => {
      seq += 1
      return `event: ${type}\ndata: ${JSON.stringify({ type, turnId, seq, ts, payload })}\n\n`
    }
    let body: string
    if (part.type === 'token.delta') {
      replyText += part.delta
      body = sse('token.delta', { delta: part.delta })
    } else {
      const reply = messageRow(
        `a1b2c3d4-0000-4000-8000-${String(400 + sent.length).padStart(12, '0')}`,
        sent[sent.length - 1]!.nodeId,
        'assistant',
        replyText,
        // After its own send (40 + n - 1), before the next one (40 + n).
        40 + sent.length - 0.5,
      )
      replies.push(reply)
      // As the server ends a turn: the saved reply, then its summary job, which closes the stream.
      body =
        sse('message.completed', { messageId: reply.id, content: replyText }) +
        sse('summary.completed', { jobId: `e2e-summary-${turnId}`, jobType: 'summary', attemptCount: 1 })
      replyText = ''
    }
    await route.fulfill({ status: 200, headers, body: `retry: 20\n${body}` })
  })

  const fixtures: TrpcFixtures = {
    ...base,
    messagesByNode: (input) => [
      ...((base.messagesByNode?.(input) as unknown[] | undefined) ?? []),
      ...[...sent, ...replies]
        .filter((row) => row.nodeId === nodeIdOf(input))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    ],
    conversationSend: (input) => {
      const { nodeId, text } = input as { nodeId: string; text: string }
      const userMessage = messageRow(
        `a1b2c3d4-0000-4000-8000-${String(300 + sent.length).padStart(12, '0')}`,
        nodeId,
        'user',
        text,
        40 + sent.length,
      )
      sent.push(userMessage)
      wakeStreams()
      return { turnId: `e2e-turn-stream-${sent.length}`, status: 'processing', userMessage, assistantMessage: null, error: null }
    },
  }

  return {
    fixtures,
    push: (delta: string) => {
      parts.push({ type: 'token.delta', delta })
      wakeStreams()
    },
    complete: () => {
      parts.push({ type: 'message.completed' })
      wakeStreams()
    },
  }
}

/** Signs in at `size` on `fixtures`, chooses the populated workspace from the list landing and opens `nodeTitle`. */
const openConversationAt = async (
  page: Page,
  size: { width: number; height: number },
  fixtures: TrpcFixtures,
  nodeTitle: string,
) => {
  await mockAuthenticated(page, { workspaces: POPULATED, fixtures })
  await page.setViewportSize(size)
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', POPULATED_ROW).click()
  await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: `Open ${nodeTitle}`, exact: true }).click()
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel.getByText(nodeTitle, { exact: true }).first()).toBeVisible()
  return { panel, message: panel.getByRole('textbox', { name: 'Message' }) }
}

/** A11b's tall conclusion (`a11y-reflow.e2e.ts`): ~6,000 characters, taller than the parent's thread at any size. */
const TALL_CONCLUSION = Array.from({ length: 24 }, (_, i) => `${i + 1}. ${BRANCH_REPLY_PARAGRAPH}`).join(' ')

/**
 * A11b's tall-conclusion case: proposes the merge, edits the conclusion to
 * `TALL_CONCLUSION`, then reaches Approve by Tab and presses it.
 */
const approveTallConclusion = async (page: Page, panel: Locator) => {
  await panel.getByRole('button', { name: 'Merge branch back to parent', exact: true }).click()
  const card = panel.getByRole('group', { name: 'Merge proposal', exact: true })
  await expect(card).toBeFocused()
  await card.getByRole('button', { name: 'Edit', exact: true }).click()
  await card.getByRole('textbox', { name: 'Edit conclusion' }).fill(TALL_CONCLUSION)
  await card.getByRole('button', { name: 'Confirm edit', exact: true }).click()
  await expect(card).toBeFocused()
  await expect(card).toContainText(TALL_CONCLUSION.slice(0, 80))
  await page.keyboard.press('Tab')
  const approve = card.getByRole('button', { name: 'Approve and bring back', exact: true })
  await expect(approve).toBeFocused()
  await page.keyboard.press('Enter')
}

/** S17 in the parent: its panel focused, and the arrival mark on screen once every late scroll has run. */
const expectArrivalMarkInView = async (page: Page, panel: Locator, compact: boolean) => {
  await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
  await expect(panel).toBeFocused()
  const mark = panel.getByText(ARRIVAL_MARK, { exact: true })
  await expect(mark).toBeAttached()
  // Long enough for any late re-pin, and for the fallback's switch on the fresh panel.
  await page.waitForTimeout(2000)
  const thread = await readThreadScroll(panel)
  expect(thread.compact, `the one-column fallback is ${compact ? 'on' : 'off'}`).toBe(compact)
  const box = await mark.evaluate((el) => {
    const { top, bottom } = el.getBoundingClientRect()
    return { markTop: Math.round(top), markBottom: Math.round(bottom), viewport: window.innerHeight }
  })
  await expect(mark, `the arrival mark is on screen (${JSON.stringify({ ...box, ...thread })})`).toBeInViewport()
}

/**
 * Where the fallback is on and off. As in item 8, each case opens the
 * conversation at the device's full height and then shrinks the viewport, as an
 * open soft keyboard does (at 844 × 200 the list landing itself has no room to
 * be used). At 844 × 200 the long-titled node's chrome leaves the list under its
 * floor, and so does the root's after a merge. At 390 × 400 Pricing branch and
 * the root keep the list scrolling (review M3's measurements).
 */
const FALLBACK_CASES = [
  { device: LANDSCAPE_844, size: { width: 844, height: 200 }, streamNode: LONG_NODE_TITLE, compact: true },
  { device: PORTRAIT_390, size: { width: 390, height: 400 }, streamNode: 'Pricing strategy', compact: false },
] as const

test.describe('the one-column fallback scrolls as the list did (review M3, A11b S17 and L4)', () => {
  for (const { device, size, streamNode, compact } of FALLBACK_CASES) {
    const at = `${size.width} × ${size.height}, fallback ${compact ? 'on' : 'off'}`

    test(`${at}: a reader scrolled up stays put while the reply streams; their own send follows again`, async ({
      page,
    }) => {
      const stream = await routeStreamingReplies(page, TREE_FIXTURES)
      const { panel, message } = await openConversationAt(page, device, stream.fixtures, streamNode)
      // The keyboard opens for the message box.
      await message.focus()
      await resizeTo(page, size)
      await message.fill('How would the tiers be priced?')
      await message.press('Enter')

      // Following: each part lands at the bottom.
      for (let part = 0; part < 6; part += 1) {
        stream.push(STREAMED_PARAGRAPH(part))
        await expect(panel.getByText(`Streamed part ${part + 1}.`).first()).toBeAttached()
      }
      await expect
        .poll(async () => {
          const thread = await readThreadScroll(panel)
          return thread.range - thread.top <= FOLLOW_THRESHOLD_PX
        }, { message: 'following the reply at the bottom' })
        .toBe(true)
      const following = await readThreadScroll(panel)
      expect(following.compact, `the one-column fallback is ${compact ? 'on' : 'off'}`).toBe(compact)
      expect(following.range, 'the thread scrolls').toBeGreaterThan(size.height)

      // The reader scrolls back to the top, with the wheel over the thread.
      const box = (await panel.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.wheel(0, -(following.range + 1000))
      await expect.poll(async () => (await readThreadScroll(panel)).top, { message: 'scrolled to the top' }).toBe(0)

      // Another part lands: the reader is not pulled down.
      stream.push(STREAMED_PARAGRAPH(6))
      await expect(panel.getByText('Streamed part 7.').first()).toBeAttached()
      // Long enough for any re-pin (a frame, the resize observers) to have run.
      await page.waitForTimeout(500)
      const held = await readThreadScroll(panel)
      expect(held.range, 'the part made the thread longer').toBeGreaterThan(following.range)
      expect(held.top, 'the reader stays where they scrolled to').toBe(0)

      // The reply finishes, so the composer takes the next send (A11d C5).
      stream.complete()
      await expect(panel.getByText('Generating response', { exact: false })).toHaveCount(0)
      // As the held step does: long enough for a late re-pin from the refetch to land.
      await page.waitForTimeout(500)
      expect((await readThreadScroll(panel)).top, 'the finished reply leaves the reader where they were').toBe(0)

      // Their own send follows again, and keeps following the next reply.
      await message.fill('And for nonprofits?')
      await expect(panel.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
      await message.press('Enter')
      for (let part = 7; part < 10; part += 1) {
        stream.push(STREAMED_PARAGRAPH(part))
        await expect(panel.getByText(`Streamed part ${part + 1}.`).first()).toBeAttached()
      }
      await expect
        .poll(async () => {
          const thread = await readThreadScroll(panel)
          return thread.range > 0 && thread.range - thread.top <= FOLLOW_THRESHOLD_PX
        }, { message: 'following again after the send' })
        .toBe(true)

      await page.unrouteAll({ behavior: 'ignoreErrors' })
    })

    test(`${at}: a conclusion taller than the thread, approved at this size, arrives with its mark in view (A11b S17)`, async ({
      page,
    }) => {
      const merge = createMergeFixtures()
      const { panel } = await openConversationAt(page, device, merge.fixtures, 'Pricing branch')
      await resizeTo(page, size)
      await approveTallConclusion(page, panel)
      await expectArrivalMarkInView(page, panel, compact)
      expect(merge.calls.approveMerge).toBe(1)
    })

    // The parent arrives at full height with its list scrolled to the mark; the
    // window then shortens (split screen, the browser's own toolbars) with focus
    // still on the panel. The switch must carry the held arrival over.
    test(`${at}: the held arrival mark stays in view when the window shortens after arriving`, async ({ page }) => {
      const merge = createMergeFixtures()
      const { panel } = await openConversationAt(page, device, merge.fixtures, 'Pricing branch')
      await approveTallConclusion(page, panel)
      await expectArrivalMarkInView(page, panel, false)
      await resizeTo(page, size)
      await expectArrivalMarkInView(page, panel, compact)
    })
  }
})

/**
 * A13 stage 2 (A-T3e §4; ticket Flag from A12a (2)): the signed-in shell's skip
 * link. The first Tab after load offers "Skip to content", wholly on screen and
 * at least 24 × 24 once focused. At 1440 it lands in `main`. At 390 it lands in
 * the region on screen, at A12a §7's entry targets: the list's "Workspaces"
 * `h1`, the region bar's `h1`, the conversation panel's root. Focus is never
 * `body` and never under `[inert]`. Each narrow case first moves focus off the
 * target, then reaches the link by Shift+Tab, as a keyboard user would.
 */
test.describe('skip link to the region on screen (A13 stage 2)', () => {
  const SKIP = { name: 'Skip to content', exact: true } as const

  const signInAt = async (page: Page, size: { width: number; height: number }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize(size)
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('button', POPULATED_ROW)).toBeVisible()
  }

  /** The link holds focus and is shown: visible, wholly in the viewport, at least 24 × 24. */
  const expectSkipLinkShown = async (page: Page, label: string) => {
    const link = page.getByRole('link', SKIP)
    await expect(link, `${label}: the skip link has focus`).toBeFocused()
    await expect(link).toBeVisible()
    await expect(link, `${label}: the focused skip link is on screen`).toBeInViewport({ ratio: 1 })
    const box = await link.boundingBox()
    expect(box, `${label}: the skip link has a box`).not.toBeNull()
    expect(Math.min(box!.width, box!.height), `${label}: the skip link is at least 24 × 24`).toBeGreaterThanOrEqual(24)
    return link
  }

  const focusFacts = (page: Page) =>
    page.evaluate(() => {
      const active = document.activeElement
      return {
        onBody: !active || active === document.body,
        inInert: active?.closest('[inert]') != null,
        inMain: active?.closest('main') != null,
      }
    })

  test('1440 × 900: the first Tab offers it; Enter lands in main, outside any inert region', async ({ page }) => {
    await signInAt(page, DESKTOP)
    await page.keyboard.press('Tab')
    const link = await expectSkipLinkShown(page, '1440')
    await page.keyboard.press('Enter')
    expect(await focusFacts(page), 'focus after Skip to content at 1440').toEqual({
      onBody: false,
      inInert: false,
      inMain: true,
    })
    await expect(link, 'parked again once it loses focus').not.toBeInViewport()
  })

  test('390 × 844, workspaces region: the first Tab offers it; Enter lands on the list’s heading', async ({ page }) => {
    await signInAt(page, PORTRAIT_390)
    await expectRegionModel(page, 'workspaces', 'skip link, list landing')
    await page.keyboard.press('Tab')
    await expectSkipLinkShown(page, '390 list')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', LIST_HEADING)).toBeFocused()
    await expectFocusPlaced(page, '390 list, after Skip to content')
  })

  test('390 × 844, tree region: Enter lands on the region bar’s heading', async ({ page }) => {
    await signInAt(page, PORTRAIT_390)
    await page.getByRole('button', POPULATED_ROW).click()
    await expectRegionModel(page, 'tree', 'skip link, tree')
    const heading = page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })
    await page.getByRole('button', BAR_TO_WORKSPACES).focus()
    await keyTo(page, page.getByRole('link', SKIP), 'Shift+Tab')
    await expectSkipLinkShown(page, '390 tree')
    await page.keyboard.press('Enter')
    await expect(heading).toBeFocused()
    await expectFocusPlaced(page, '390 tree, after Skip to content')
  })

  test('390 × 844, conversation region: Enter lands on the conversation panel', async ({ page }) => {
    await signInAt(page, PORTRAIT_390)
    await page.getByRole('button', POPULATED_ROW).click()
    await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing strategy', exact: true }).click()
    await expectRegionModel(page, 'conversation', 'skip link, conversation')
    const panel = page.getByRole('region', PANEL)
    await page.getByRole('button', BAR_TO_TREE).focus()
    await keyTo(page, page.getByRole('link', SKIP), 'Shift+Tab')
    await expectSkipLinkShown(page, '390 conversation')
    await page.keyboard.press('Enter')
    await expect(panel).toBeFocused()
    await expectFocusPlaced(page, '390 conversation, after Skip to content')
  })
})
