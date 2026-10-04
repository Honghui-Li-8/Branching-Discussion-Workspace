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
  LONG_NODE_TITLE,
  POPULATED,
  TREE_FIXTURES,
  TREE_NODES,
  TREE_WORKSPACE_ID,
  createMergeFixtures,
  mockAuthenticated,
  nodeRow,
  trpcError,
  type MockWorkspace,
  type TrpcFixtures,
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
  const panel = page.getByRole('complementary', PANEL_LOCATOR)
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
      await message.fill(DRAFT)
      await markMessageList(panel)
      const listTop = await scrollListTo(page, 300)
      expect(listTop, 'the message list scrolled').toBe(300)

      // ‹ Tree: the conversation is hidden, not unmounted.
      await page.getByRole('button', BAR_TO_TREE).tap()
      await expectRegionModel(page, 'tree', `${at}, ‹ Tree`)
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
    await message.fill(DRAFT)
    await markMessageList(panel)
    const listTop = await scrollListTo(page, 300)
    expect(listTop, 'the message list scrolled').toBe(300)

    // In the conversation, typing: rotate and back. 844 stays below lg, so the region holds.
    await resizeTo(page, LANDSCAPE_844)
    await expectRegionModel(page, 'conversation', 'landscape, conversation')
    await expect(message).toHaveValue(DRAFT)
    await expect(message).toBeFocused()
    await evidence(page, 'rotated-conversation')
    await resizeTo(page, PORTRAIT_390)
    await expectRegionModel(page, 'conversation', 'portrait again, conversation')
    await expect(message).toHaveValue(DRAFT)
    await expect(message).toBeFocused()
    // The thread reflows while landscape; back in portrait the reading position is where it was.
    await expect.poll(() => readListScroll(page), { message: 'the message list after rotating back' }).toBe(listTop)

    // In the tree, panned: rotate and back. Nothing follows on a resize that stays narrow (row 16).
    await page.getByRole('button', BAR_TO_TREE).tap()
    await expectRegionModel(page, 'tree', 'portrait, tree')
    await markCanvasScroller(page)
    await settledPan(page)
    const pan = await panTo(page, { left: 120, top: 60 })
    expect(pan, 'the pan is inside the portrait range').toEqual({ left: 120, top: 60 })

    await resizeTo(page, LANDSCAPE_844)
    await expectRegionModel(page, 'tree', 'landscape, tree')
    expect(await settledPan(page), 'the pan in landscape').toEqual(pan)
    await expect(page.getByRole('button', BAR_TO_CONVERSATION)).toBeVisible()
    await evidence(page, 'rotated-tree')

    await resizeTo(page, PORTRAIT_390)
    await expectRegionModel(page, 'tree', 'portrait again, tree')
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

/**
 * The merge backend (`createMergeFixtures`), with Pricing branch not yet made:
 * it and its subtree appear only once the user branches from the root's first
 * reply, which is the reply its branch event names. The branch is then the
 * mergeable one, so one fixture carries Branch → Explore → Approve → Resume.
 */
const BRANCH_FOLLOWUP = 'What would usage tiers look like?'
const ARRIVAL_MARK = 'Just brought back'
const BRANCH_SUBTREE: ReadonlySet<string> = new Set(['n-branch', 'n-long', 'n-deferred'])

const createBranchingBackend = () => {
  const merge = createMergeFixtures()
  const state = { branched: false, branchCalls: 0 }
  const fixtures: TrpcFixtures = {
    ...merge.fixtures,
    nodesByWorkspace: (input) => {
      const nodes = merge.fixtures.nodesByWorkspace(input) as Array<{ id: string }>
      return state.branched ? nodes : nodes.filter((node) => !BRANCH_SUBTREE.has(node.id))
    },
    branchAndSendFollowup: () => {
      state.branchCalls += 1
      state.branched = true
      return {
        branchNodeId: 'n-branch',
        annotationId: 'e2e-annotation-branch',
        branchEventMessageId: null,
        userFollowupMessageId: null,
        turnId: 'e2e-turn-branch',
        status: 'completed',
      }
    },
    branchFollowupStatus: () => ({ turnId: 'e2e-turn-branch', status: 'completed', userFollowupMessageId: null }),
  }
  return { merge, state, fixtures }
}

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

/** The bar's controls, by name; they sit in `main` outside every region container. */
const BAR_CONTROL_NAME = /^(Workspaces|Tree|Open conversation: .+)$/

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
  const stray = reached.filter(
    (stop) => stop.region !== region && !(stop.region === null && stop.inMain && BAR_CONTROL_NAME.test(stop.name)),
  )
  expect(stray, `${label}: Tab stops outside the ${region} region and its bar`).toEqual([])
  expect(reached.some((stop) => stop.region === region), `${label}: Tab reaches the ${region} region`).toBe(true)
  if (region !== 'workspaces') {
    expect(reached.some((stop) => stop.region === null), `${label}: Tab reaches the region bar`).toBe(true)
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
      const panel = page.getByRole('complementary', PANEL_LOCATOR)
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
      await page.keyboard.press('Enter')
      await expectRegionModel(page, 'conversation', `${at}, root conversation`)
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      await expect(panel).toBeFocused()
      await expectFocusPlaced(page, `${at}, after opening the root`)
      await expectTabConfinedTo(page, 'conversation', `${at}, root conversation`)

      // Branch: from the root's first reply, through the follow-up menu. The child
      // opens in place, still in the conversation region (matrix row 10).
      await keyTo(page, panel.getByRole('button', { name: 'Branch from this reply', exact: true }).first())
      await page.keyboard.press('Enter')
      const followup = page.getByPlaceholder('Ask a follow-up question to explore this further…')
      await expect(followup).toBeFocused()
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
