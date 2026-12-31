/**
 * ADR-0004 (ticket A-T3e) — viewport / reflow harness.
 *
 * The layout half of the accessibility harness. The jsdom side
 * (`components/ui/accessibility.test.tsx`, `App.a11y.test.tsx`) covers
 * structural rules — accessible names, ARIA validity, landmarks — but has no
 * layout engine, so it cannot see horizontal overflow, computed size, or what
 * 200% zoom does. Those need a real browser, which is what this file is for.
 *
 * Runs locally (`yarn test:e2e`) and in CI as a required task of `yarn test`.
 * ADR-0004 records that this was originally kept local-only — the reasoning was that
 * `test:unit` already gated the structural rules in CI and a browser on every
 * push was a tax not worth paying. Reversed 2026-09-06 after five e2e specs sat
 * broken on `main` unnoticed, masking a real product bug.
 *
 * What it measures (A06 re-target, ticket scope addition 2026-09-04):
 *   - every public route, driven from `src/routePaths.ts` — the same table the
 *     router renders, so a new route is measured the day it exists;
 *   - the public shell with its narrow-screen menu open;
 *   - the signed-in workspace shell, which before A06 was measured at ZERO
 *     widths (every case landed on the sign-in surface). CI boots only Vite —
 *     no API, no database — so "signed in" is produced by intercepting the
 *     auth and workspace-list requests, not by a real session. The case
 *     asserts the workspace actually rendered before it measures, so a mock
 *     that silently stopped matching cannot pass as a landing-page measurement.
 *   - the populated shell with a branch node open (A11a): the tRPC mock answers
 *     per procedure from a small tree fixture, so cards, edges, the recenter
 *     control, the provenance bar and the reply's branch action are on screen
 *     (and asserted) before the document and the shell's own regions are measured.
 *   - the conversation's own states (A11d): a scripted send and a credentialed
 *     `text/event-stream` route per case (sending, generating, not sent, reply
 *     failed, stream lost), the follow-up menu open in the real panel, target
 *     sizes, the new captions' contrast, focus after a send, and the header's
 *     conclusion by container width.
 *
 * The seeded cases at the bottom are not ceremony. In ADR-0004's words: "a harness
 * that has never gone red is not evidence." They prove the assertions can fail.
 */
import { expect, test, type Page } from '@playwright/test'

import { PATHS, REFLOW_TARGETS, SECTIONS } from '../src/routePaths'
import { guidanceKey, type GuidanceRecord } from '../src/lib/guidancePreference'
import {
  GUIDE_ACTION_LABELS,
  OFFER_TEXT,
  OFF_PATH_COPY,
  PRODUCT_LABELS,
  SUGGESTED_FOLLOW_UP,
  chipText,
} from '../src/components/guidance/guidanceCopy'
import { INTRO_WORKSPACE_TITLE } from '../src/components/guidance/introWorkspace'
import {
  mockAuthenticated,
  TREE_WORKSPACE_ID,
  POPULATED,
  nodeRow,
  LONG_NODE_TITLE,
  TREE_NODES,
  BRANCH_REPLY_PARAGRAPH,
  TREE_FIXTURES,
  PROPOSED_CONCLUSION,
  createMergeFixtures,
  E2E_USER_ID,
  messageRow,
  nodeIdOf,
  // A11d's conversation cases (rebased onto A11d, R3).
  ASSISTANT_GENERATION_FAILED,
  BRANCH_MESSAGES,
  MESSAGES_BY_NODE,
  trpcError,
  type MockWorkspace,
  type TrpcFixtures,
} from './support/shellMocks'
import {
  TREE_LOCATOR,
  PANEL_LOCATOR,
  LIST_HEADING,
  BAR_TO_WORKSPACES,
  BAR_TO_TREE,
  BAR_TO_CONVERSATION,
  POPULATED_ROW,
  readRegionModel,
  expectRegionModel,
  expectFocusPlaced,
} from './support/regions'
import {
  LG,
  SIGNED_IN_SIZES,
  WCAG_REFLOW_SIZE,
  assertConversationRegion,
  assertTreeVisible,
  evidenceScreenshot,
  expectNoOverflow,
  expectNoShellOverflow,
  expectOverlayInViewport,
  expectReachableTargets,
  expectRegionRowHeight,
  expectTargetSize,
  expectViewport,
  hasHorizontalOverflow,
  isNarrow,
  measureAtEachSize,
  openNode,
  overflowingElements,
  readInTree,
  shellRegionOverflow,
  toTree,
  treeLegibilityOffenders,
} from './support/reflow'
import { AXE_VERSION, BROWSER_AXE, auditAfterEach, auditPage, resolveAxeScript } from './support/axe'
import { runOutRetries } from './support/clock'

/**
 * A09: the same populated tree under the login-seeded intro workspace's title,
 * the only workspace the first-run offer shows on (R1 item 3).
 */
const POPULATED_INTRO: MockWorkspace[] = [{ ...POPULATED[0], title: INTRO_WORKSPACE_TITLE }]

/** The intro workspace's list row, as `POPULATED_ROW` is the populated one's (its title has parentheses). */
const INTRO_ROW = {
  name: new RegExp(`^${INTRO_WORKSPACE_TITLE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
} as const

/** Cards visible on first render: the root, Pricing branch, the long title and Merged (Closed and Deferred fold). */
const VISIBLE_CARD_COUNT = 4

const MERGE_BUTTON = { name: 'Merge branch back to parent', exact: true } as const
const CANCEL_MERGE_BUTTON = { name: 'Cancel merge proposal', exact: true } as const

/** Signs in on the merge fixtures and opens Pricing branch with nothing else open. */
const openMergeableBranch = async (page: Page, width: number, merge = createMergeFixtures(), height = 900) => {
  await mockAuthenticated(page, { workspaces: POPULATED, fixtures: merge.fixtures })
  await page.setViewportSize({ width, height })
  await expectViewport(page, { width, height })
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  const tree = page.getByRole('tree', TREE_LOCATOR)
  await openNode(page, width, 'Pricing branch')
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  return { merge, tree, panel, branchCard: tree.getByRole('treeitem', { name: 'Pricing branch' }) }
}

/**
 * The Recenter control, read with the tree on screen (callers at narrow reach
 * it through `readInTree`). Its positioned box is the tree region. Below `lg`
 * (A12a spec §3, §11) the region model replaces A11a's 390 pin, where the open
 * panel left the tree zero width: the tree region has the tree view's whole
 * width, and the open card is selected and in view. At `lg` and above the
 * docked panel leaves the tree region at least a card wide (A12a, L4). At every
 * width the control is visible and clickable.
 */
const expectRecenterControl = async (page: Page, width: number) => {
  const recenter = page.getByRole('button', { name: 'Recenter on open node' })
  await expect(recenter).toBeVisible()
  const widths = await recenter.evaluate((el) => ({
    region: el.parentElement?.getBoundingClientRect().width ?? 0,
    view: el.closest('section[data-tree-view]')?.getBoundingClientRect().width ?? 0,
    card: el.parentElement?.querySelector('[role="treeitem"]')?.getBoundingClientRect().width ?? 0,
  }))
  expect(widths.region, `tree region at ${width}px`).toBeGreaterThan(0)
  if (!isNarrow(width)) {
    // At lg and above a docked panel leaves the tree at least one card column (A12a spec §10, L4).
    expect(widths.card, 'a card was measured').toBeGreaterThan(0)
    expect(widths.region, `tree region beside the docked panel at ${width}px`).toBeGreaterThanOrEqual(widths.card)
  }
  if (isNarrow(width)) {
    expect(Math.abs(widths.region - widths.view), `tree region fills the tree view at ${width}px`).toBeLessThanOrEqual(1)
    await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem', { selected: true })).toBeInViewport()
  }
  await recenter.click()
}

/** Scrolls the open conversation's message list (the panel's vertical scroller) to its end. */
const scrollConversationToEnd = async (page: Page) => {
  const scrolled = await page.getByRole('region', { name: 'Conversation' }).evaluate((panel) => {
    const scroller = [...panel.querySelectorAll<HTMLElement>('*')].find(
      (el) => getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight,
    )
    if (!scroller) return false
    scroller.scrollTop = scroller.scrollHeight
    return true
  })
  expect(scrolled, 'the message list should overflow and scroll at this width').toBe(true)
}

// A13 stage 2 (slice 5): the opt-in browser audit of each case's final state at
// 360, 390 and 1440. Returns at once unless A13_BROWSER_AXE=1; asserts nothing.
test.afterEach(auditAfterEach)

/** A public route: the page fits, and below `lg` so does its navigation sheet, every link in it reachable. */
const measurePublicRoute = async (page: Page, name: string, width: number, at: string) => {
  // The public shell must actually be what rendered.
  await expect(page.getByRole('banner')).toBeVisible()
  await expectNoOverflow(page, `${name} ${at}`)

  if (width < LG) {
    // Narrow shell: the navigation sheet must not widen the page either.
    await page.getByRole('button', { name: 'Open navigation menu' }).click()
    const sheet = page.getByRole('dialog', { name: 'Navigation' })
    await expect(sheet).toBeVisible()
    await expectNoOverflow(page, `${name} ${at}, menu open`)
    // P2 (A12 review M3): the sheet sits inside the viewport on both axes, and
    // every link in it scrolls into view uncovered at 24 × 24 or more.
    await expectOverlayInViewport(sheet, `${name} ${at}, navigation sheet`)
    await expectReachableTargets(page, sheet, `${name} ${at}, navigation sheet`)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    const focused = await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body)
    expect(focused, `${name} ${at}: focus after closing the sheet is not on the page body`).toBe(true)
  }
}

test.describe('reflow contract (ADR-0004) — public routes', () => {
  for (const target of REFLOW_TARGETS) {
    test(`${target.name} at every supported size`, async ({ page }) => {
      await measureAtEachSize(
        page,
        async () => {
          await page.goto(target.path)
          await page.waitForLoadState('networkidle')
        },
        ({ width }, at) => measurePublicRoute(page, target.name, width, at),
      )
    })

    test(`${target.name} at 320 × 800 (WCAG 1.4.10)`, async ({ page }) => {
      const { width, height } = WCAG_REFLOW_SIZE
      await page.setViewportSize({ width, height })
      await page.goto(target.path)
      await expectViewport(page, { width, height })
      await page.waitForLoadState('networkidle')
      await measurePublicRoute(page, target.name, width, '320 × 800')
    })
  }
})

test.describe('reflow contract (ADR-0004) — signed-in workspace shell', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`workspace at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page)
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      // Prove the mock took: the workspace shell, not the landing, is on
      // screen. Without this, a mock that stopped matching would measure the
      // landing page and report a green that means nothing.
      await expect(page.getByRole('heading', { name: /opening or creating a workspace/i })).toBeVisible()
      await expect(page.getByRole('banner')).toHaveCount(0)

      await expectNoShellOverflow(page, `workspace ${width}px`)
    })
  }

  // A10: the populated shell — sidebar rows and an active workspace — was
  // measured at zero widths before this loop; the empty state above is the
  // only signed-in layout the harness knew.
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`workspace (populated) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      // Anchored: the row's name starts with the title; its actions button is "Actions for …".
      await expect(page.getByRole('button', { name: /^MVP Branching Decisions/ })).toBeVisible()
      await expect(page.getByRole('heading', { name: /opening or creating a workspace/i })).toHaveCount(0)
      await expect(page.getByRole('banner')).toHaveCount(0)
      // A11a: the tree itself rendered, so the measurement covers cards and edges, not "No nodes".
      await toTree(page, width)
      await assertTreeVisible(page)
      await expect(page.getByRole('tree', { name: 'Discussion tree' }).getByRole('treeitem')).toHaveCount(
        VISIBLE_CARD_COUNT,
      )

      await expectNoShellOverflow(page, `workspace (populated) ${width}px`)
    })
  }

  // A11a: the populated shell with a node open — cards, edges, the recenter
  // control, the conversation panel, the provenance bar and the reply's branch
  // action. Each is asserted on screen before the page is measured, so a
  // fixture that stopped matching cannot pass as a measurement of an empty tree.
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`workspace (node open) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      const tree = page.getByRole('tree', { name: 'Discussion tree' })
      await toTree(page, width)
      await expect(tree.getByRole('treeitem')).toHaveCount(VISIBLE_CARD_COUNT)
      await expect(tree.getByRole('treeitem', { name: LONG_NODE_TITLE })).toBeAttached()
      await expect(page.getByRole('img', { name: 'Branch connections' })).toBeAttached()

      // Open the branch while nothing is open; below lg the conversation then replaces the tree
      // (A12a's region model).
      await openNode(page, width, 'Pricing branch')

      const panel = page.getByRole('region', { name: 'Conversation' })
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Back to parent', exact: true })).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Branch from this reply', exact: true })).toBeVisible()
      await readInTree(page, width, async () => {
        await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('aria-selected', 'true')
        await expectRecenterControl(page, width)
      })

      await expectNoShellOverflow(page, `workspace (node open: branch) ${width}px`)

      if (width === 1440 || width === 360) {
        // The bar sits outside the list's scroll container: scrolling the
        // conversation to its end must leave it in view.
        await scrollConversationToEnd(page)
        await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeInViewport()
      }

      // Back to parent opens the root: its own reply's branch action, and no provenance bar.
      await panel.getByRole('button', { name: 'Back to parent', exact: true }).click()
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      // Focus moves into the parent's conversation, not to <body> (A11a review).
      await expect(panel).toBeFocused()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toHaveCount(0)
      await expect(panel.getByRole('button', { name: 'Branch from this reply', exact: true })).toBeVisible()
      await readInTree(page, width, async () => {
        await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toHaveAttribute('aria-selected', 'true')
        await expectRecenterControl(page, width)
      })

      await expectNoShellOverflow(page, `workspace (node open: root) ${width}px`)
    })
  }

  // A12/3 (spec L7, ticket "tree cards readable without scaling the canvas"): at
  // the narrowest supported size a card keeps its 15 rem and nothing scales the canvas.
  test('tree cards keep their width at xs-360 (360 × 800): no scaled canvas', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 360, height: 800 })
    await expectViewport(page, { width: 360, height: 800 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await toTree(page, 360)
    await expectRegionModel(page, 'tree', '360 × 800, tree')
    await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem')).toHaveCount(VISIBLE_CARD_COUNT)
    expect(await treeLegibilityOffenders(page), 'tree legibility at 360').toEqual([])
    await evidenceScreenshot(page, 360, 'a12-tree-legibility')
  })

  // A11a review: "Back to parent" and a confirmed branch both remount the panel, and the
  // control that was used goes with it. Focus moves to the newly opened conversation, so the
  // next Tab continues inside it instead of starting again at the top of the page.
  test('keyboard: Back to parent and a confirmed branch move focus into the opened conversation', async ({
    page,
  }) => {
    const NEW_BRANCH_TITLE = 'Seat price follow-up'
    let branched = false
    await mockAuthenticated(page, {
      workspaces: POPULATED,
      fixtures: {
        ...TREE_FIXTURES,
        nodesByWorkspace: (input) =>
          (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID
            ? [...TREE_NODES, ...(branched ? [nodeRow('n-new', 'n-root', 1, NEW_BRANCH_TITLE, 'open', 9)] : [])]
            : [],
        branchAndSendFollowup: () => {
          branched = true
          return {
            branchNodeId: 'n-new',
            annotationId: 'e2e-annotation-1',
            branchEventMessageId: null,
            userFollowupMessageId: null,
            turnId: 'e2e-turn-1',
            status: 'completed',
          }
        },
        branchFollowupStatus: () => ({ turnId: 'e2e-turn-1', status: 'completed', userFollowupMessageId: null }),
      },
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    const tree = page.getByRole('tree', { name: 'Discussion tree' })
    const panel = page.getByRole('region', { name: 'Conversation' })
    await tree.getByRole('button', { name: 'Open Pricing branch' }).click()
    await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()

    // Back to parent, from the keyboard.
    await panel.getByRole('button', { name: 'Back to parent', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toHaveAttribute('aria-selected', 'true')
    await expect(panel).toBeFocused()
    await page.keyboard.press('Tab')
    expect(await panel.evaluate((el) => el !== document.activeElement && el.contains(document.activeElement))).toBe(true)

    // A branch from the root's reply, from the keyboard: Enter opens the follow-up menu into
    // its input, Tab reaches its Branch button, Enter confirms.
    await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: 'Close selection menu' })).toBeVisible()
    await expect(page.getByPlaceholder('Ask a follow-up question to explore this further…')).toBeFocused()
    await page.keyboard.type('What about seat prices?')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: 'Branch', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(tree.getByRole('treeitem', { name: NEW_BRANCH_TITLE })).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
    await expect(panel).toBeFocused()
  })

  test('the tree is one Tab stop; arrows move, Enter opens, Tab reaches the card controls', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    const tree = page.getByRole('tree', { name: 'Discussion tree' })
    await expect(tree.getByRole('treeitem')).toHaveCount(VISIBLE_CARD_COUNT)

    // Real sequential Tab order (jsdom has none): Tab until a treeitem holds focus.
    const focusedRole = () => page.evaluate(() => document.activeElement?.getAttribute('role') ?? null)
    for (let presses = 0; presses < 40 && (await focusedRole()) !== 'treeitem'; presses += 1) {
      await page.keyboard.press('Tab')
    }
    // Nothing is open, so the tab stop is the root.
    await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toBeFocused()

    await page.keyboard.press('ArrowDown')
    const branch = tree.getByRole('treeitem', { name: 'Pricing branch' })
    await expect(branch).toBeFocused()
    await expect(branch).toHaveAttribute('aria-selected', 'false')

    await page.keyboard.press('Enter')
    await expect(branch).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('region', { name: 'Conversation' })).toBeVisible()

    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: 'Open Pricing branch' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: 'Options for Pricing branch' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: '1 folded node' })).toBeFocused()
  })
})

// A12a spec §6–7: every narrow region move puts focus on a defined target. jsdom
// does not refuse focus inside `inert` and has no focus fixup (review M6), so the
// ordering against `inert` is proven here: after each move the focused element is
// the move's target, is not `body` and is under no `[inert]` container.
test.describe('narrow region moves (A12a) — focus lands on a defined target', () => {
  test('keyboard at 390: list → tree → conversation → tree → conversation → tree → list, and Close', async ({
    page,
  }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    const tree = page.getByRole('tree', TREE_LOCATOR)
    const panel = page.getByRole('region', PANEL_LOCATOR)
    const heading = page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })
    const branchCard = tree.getByRole('treeitem', { name: 'Pricing branch' })
    await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()

    // Choose the workspace: focus goes to the region bar's heading.
    await page.getByRole('button', POPULATED_ROW).focus()
    await page.keyboard.press('Enter')
    await expect(heading).toBeFocused()
    await expectFocusPlaced(page, 'after choosing the workspace')

    // Tab from the heading reaches the tree's one tab stop; arrows move, Enter opens.
    const focusedRole = () => page.evaluate(() => document.activeElement?.getAttribute('role') ?? null)
    for (let presses = 0; presses < 20 && (await focusedRole()) !== 'treeitem'; presses += 1) {
      await page.keyboard.press('Tab')
    }
    await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(branchCard).toBeFocused()
    await page.keyboard.press('Enter')
    await assertConversationRegion(page)
    await expect(panel).toBeFocused()
    await expectFocusPlaced(page, 'after opening from the tree')

    // ‹ Tree: the open node's card.
    await page.getByRole('button', BAR_TO_TREE).focus()
    await page.keyboard.press('Enter')
    await expect(branchCard).toBeFocused()
    await expect(branchCard).toHaveAttribute('aria-selected', 'true')
    await expect(branchCard).toBeInViewport()
    await expectFocusPlaced(page, 'after ‹ Tree')

    // Conversation › for the node already open: back into the panel (review M2).
    await page.getByRole('button', BAR_TO_CONVERSATION).focus()
    await page.keyboard.press('Enter')
    await assertConversationRegion(page)
    await expect(panel).toBeFocused()
    await expectFocusPlaced(page, 'after Conversation ›')

    // ‹ Tree, then ‹ Workspaces: the active row.
    await page.getByRole('button', BAR_TO_TREE).focus()
    await page.keyboard.press('Enter')
    await expect(branchCard).toBeFocused()
    await page.getByRole('button', BAR_TO_WORKSPACES).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', POPULATED_ROW)).toBeFocused()
    await expect(page.getByRole('button', POPULATED_ROW)).toHaveAttribute('aria-current', 'true')
    await expectFocusPlaced(page, 'after ‹ Workspaces')

    // Back to the conversation through the tree, then the header's Close: the tree's tab stop.
    await page.keyboard.press('Enter')
    await expect(heading).toBeFocused()
    await page.getByRole('button', BAR_TO_CONVERSATION).focus()
    await page.keyboard.press('Enter')
    await expect(panel).toBeFocused()
    await panel.getByRole('button', { name: 'Close conversation' }).focus()
    await page.keyboard.press('Enter')
    await assertTreeVisible(page)
    await expect(branchCard).toBeFocused()
    await expect(branchCard).toHaveAttribute('aria-selected', 'false')
    await expectFocusPlaced(page, 'after Close')
  })

  test('a resize below lg that hides the focused row moves focus to the tree’s heading', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    const row = page.getByRole('button', POPULATED_ROW)
    await row.focus()
    await page.keyboard.press('Enter')
    await expect(row).toBeFocused()

    await page.setViewportSize({ width: 390, height: 844 })

    // The narrow composition has rendered (the bar is there), and the stored region is the tree.
    await expect(page.getByRole('button', BAR_TO_WORKSPACES)).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: POPULATED[0].title, exact: true })).toBeFocused()
    await expectFocusPlaced(page, 'after the resize')
  })
})

// A11c: the merge generation states (A11b spec, S5–S7) measured at every
// signed-in size, as the shell above is. Each state is asserted on screen first —
// the control, its ARIA state and the visible line — so a fixture that stopped
// matching cannot pass as a measurement of the plain open branch.
// A12a/5 (plan commit 9): the reflow contract per region. Below `lg` each region is
// measured on its own — the list, the tree with nothing open, the conversation, the
// tree with a node open, and the list again over a mounted (hidden) conversation —
// reached through the region bar, with every bar control and Recenter at least
// 24 × 24 (A-T3e). The containers table is asserted in each state.
test.describe('reflow contract (ADR-0004) — every narrow region (A12a)', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES.filter(({ width }) => isNarrow(width))) {
    test(`workspaces → tree → conversation → tree → workspaces at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const tree = page.getByRole('tree', TREE_LOCATOR)
      const toWorkspaces = page.getByRole('button', BAR_TO_WORKSPACES)
      const toConversationBar = page.getByRole('button', BAR_TO_CONVERSATION)

      // The list landing.
      await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
      await expectRegionModel(page, 'workspaces', `${width}px, list landing`)
      await expectNoShellOverflow(page, `workspaces region ${width}px`)
      await evidenceScreenshot(page, width, 'a12a-region-workspaces')

      // The tree, with nothing open: only the way back to the list in the bar.
      await page.getByRole('button', POPULATED_ROW).click()
      await expect(tree.getByRole('treeitem')).toHaveCount(VISIBLE_CARD_COUNT)
      await expectRegionModel(page, 'tree', `${width}px, tree`)
      await expect(toConversationBar).toHaveCount(0)
      await expectTargetSize(toWorkspaces, `‹ Workspaces at ${width}px`)
      await expectNoShellOverflow(page, `tree region ${width}px`)
      await evidenceScreenshot(page, width, 'a12a-region-tree')

      // The conversation, opened from its card.
      await tree.getByRole('button', { name: 'Open Pricing branch', exact: true }).click()
      await expect(page.getByRole('region', PANEL_LOCATOR).getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expectRegionModel(page, 'conversation', `${width}px, conversation`)
      await expectTargetSize(page.getByRole('button', BAR_TO_TREE), `‹ Tree at ${width}px`)
      await expectNoShellOverflow(page, `conversation region ${width}px`)
      await evidenceScreenshot(page, width, 'a12a-region-conversation')

      // Back to the tree with the node open: both bar controls, and Recenter.
      await page.getByRole('button', BAR_TO_TREE).click()
      await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('aria-selected', 'true')
      await expectRegionModel(page, 'tree', `${width}px, tree with a node open`)
      await expectTargetSize(toWorkspaces, `‹ Workspaces at ${width}px, node open`)
      await expectTargetSize(toConversationBar, `Conversation › at ${width}px`)
      await expectTargetSize(page.getByRole('button', { name: 'Recenter on open node' }), `Recenter at ${width}px`)
      await expectNoShellOverflow(page, `tree region (node open) ${width}px`)
      await evidenceScreenshot(page, width, 'a12a-region-tree-node-open')

      // Forward through the bar, then out to the list over the mounted conversation.
      await toConversationBar.click()
      await expectRegionModel(page, 'conversation', `${width}px, conversation through the bar`)
      await page.getByRole('button', BAR_TO_TREE).click()
      await toWorkspaces.click()
      await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
      await expectRegionModel(page, 'workspaces', `${width}px, list over an open node`)
      await expectNoShellOverflow(page, `workspaces region (node open) ${width}px`)
    })
  }
})

test.describe('reflow contract (ADR-0004) — merge generation states (A11c)', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`merge available (S5) at ${name} (${width}px)`, async ({ page }) => {
      const { panel, branchCard } = await openMergeableBranch(page, width, undefined, height)
      const merge = panel.getByRole('button', MERGE_BUTTON)
      await expect(merge).toBeVisible()
      await expect(merge).not.toHaveAttribute('aria-disabled')
      await expect(merge).toHaveText('Merge')
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Exploring/))
      await expectTargetSize(merge, `Merge at ${width}px`)

      await expectNoShellOverflow(page, `merge available (S5) ${width}px`)
      await evidenceScreenshot(page, width, 's5-merge-available')
    })

    test(`merge generating (S6, held), then ready and cancelling (S13) at ${name} (${width}px)`, async ({ page }) => {
      const { merge: backend, panel, branchCard } = await openMergeableBranch(page, width, undefined, height)
      const release = backend.hold('initiateNodeMerge')
      const merge = panel.getByRole('button', MERGE_BUTTON)
      await merge.click()

      // Busy, not disabled: still in the tab order, its label readable.
      await expect(merge).toHaveAttribute('aria-busy', 'true')
      await expect(merge).toHaveAttribute('aria-disabled', 'true')
      await expect(merge).not.toHaveAttribute('disabled')
      await expect(merge).toHaveText('Generating…')
      await expect(panel.getByText(/^Generating merge proposal \(/)).toBeVisible()
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('')
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Exploring/))
      await expectTargetSize(merge, `busy Merge at ${width}px`)
      await expect.poll(() => backend.calls.initiateNodeMerge).toBe(1)

      await expectNoShellOverflow(page, `merge generating (S6) ${width}px`)
      await evidenceScreenshot(page, width, 's6-generating')

      // Released: the proposal (S8) replaces Merge and the branch reads Needs Approval.
      // S8 is A11b's to measure once its card lands; it is checked here only as
      // the way into S13, A11c's cancelling state.
      release()
      await expect(panel.getByRole('group', { name: 'Merge proposal' })).toBeFocused()
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('Proposal ready')
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Needs Approval/))
      await expect(merge).toHaveCount(0)
      await expectNoShellOverflow(page, `merge proposal ready (S8) ${width}px`)
      await evidenceScreenshot(page, width, 's8-proposal-ready')

      // S13: Cancel merge held — busy, focusable, the visible line silent.
      const releaseCancel = backend.hold('cancelMerge')
      const cancel = panel.getByRole('button', CANCEL_MERGE_BUTTON)
      await cancel.click()
      await expect(cancel).toHaveAttribute('aria-busy', 'true')
      await expect(cancel).toHaveText('Cancelling…')
      await expect(panel.getByText(/^Cancelling merge \(/)).toBeVisible()
      await expectTargetSize(cancel, `busy Cancel merge at ${width}px`)
      await expectNoShellOverflow(page, `merge cancelling (S13) ${width}px`)
      await evidenceScreenshot(page, width, 's13-cancelling')

      releaseCancel()
      await expect(panel.getByRole('button', MERGE_BUTTON)).toBeFocused()
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Exploring/))
    })

    test(`merge generation failed (S7, error envelope) at ${name} (${width}px)`, async ({ page }) => {
      const backend = createMergeFixtures()
      backend.control.failInitiate = true
      const { panel, branchCard } = await openMergeableBranch(page, width, backend, height)
      const merge = panel.getByRole('button', MERGE_BUTTON)
      await merge.click()

      // The visible line (a paragraph, not a live region); the polite region carries the same text.
      const failure = panel.getByRole('paragraph').filter({ hasText: "Couldn't generate a proposal. Try again." })
      await expect(failure).toBeVisible()
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText(
        "Couldn't generate a proposal. Try again.",
      )
      // Ready to retry, the branch untouched, the composer still there.
      await expect(merge).not.toHaveAttribute('aria-disabled')
      await expect(merge).toHaveText('Merge')
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Exploring/))
      await expect(panel.getByRole('group', { name: 'Merge proposal' })).toHaveCount(0)
      await expect(panel.getByRole('textbox')).toBeVisible()
      await expectTargetSize(merge, `retry Merge at ${width}px`)

      await expectNoShellOverflow(page, `merge generation failed (S7) ${width}px`)
      // The failure line reflows inside the panel rather than running off it.
      const panelBox = await panel.boundingBox()
      const lineBox = await failure.boundingBox()
      expect(lineBox!.x + lineBox!.width, 'failure line right edge').toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1)
      await evidenceScreenshot(page, width, 's7-generation-failed')
    })
  }

  // S2's reason is the longest merge caption; at the phone width it must wrap inside the header.
  test('merge unavailable (S2): the reason caption reflows at xs (390px)', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: createMergeFixtures().fixtures })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    // The long-title child has no branch event (a seeded node): no branch point to merge into.
    await openNode(page, 390, LONG_NODE_TITLE)
    const panel = page.getByRole('region', { name: 'Conversation' })
    const merge = panel.getByRole('button', MERGE_BUTTON)
    await expect(merge).toHaveAttribute('aria-disabled', 'true')
    await expect(merge).toHaveAccessibleDescription("This branch has no recorded branch point, so it can't be merged.")
    const caption = panel.getByText("This branch has no recorded branch point, so it can't be merged.", { exact: true })
    await expect(caption).toBeVisible()

    await expectNoShellOverflow(page, 'merge unavailable (S2) 390px')
    expect(await caption.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'caption clips its own text').toBe(true)
    const panelBox = await panel.boundingBox()
    const captionBox = await caption.boundingBox()
    expect(captionBox!.x + captionBox!.width, 'caption right edge').toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1)
  })

  // A11b spec M6 / A-T3e: focus never falls to <body> through generate → ready → cancel,
  // and the busy controls stay focusable (aria-disabled, never native disabled).
  test('keyboard: focus stays on Merge while generation is held, then moves to the proposal and back', async ({
    page,
  }) => {
    const { merge: backend, panel, branchCard } = await openMergeableBranch(page, 1440)
    const merge = panel.getByRole('button', MERGE_BUTTON)
    const focusIsOnBody = () => page.evaluate(() => document.activeElement === document.body)
    // A-T3e: keyboard focus shows the Button primitive's ring (a box-shadow), not just a focus state.
    const showsFocusRing = (control: ReturnType<Page['getByRole']>) =>
      control.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).boxShadow !== 'none')

    // Real sequential Tab order to Merge.
    const mergeFocused = () => merge.evaluate((el) => el === document.activeElement)
    for (let presses = 0; presses < 60 && !(await mergeFocused()); presses += 1) {
      await page.keyboard.press('Tab')
    }
    await expect(merge).toBeFocused()
    expect(await showsFocusRing(merge), 'Merge focus ring').toBe(true)

    const releaseInitiate = backend.hold('initiateNodeMerge')
    await page.keyboard.press('Enter')
    await expect(merge).toHaveAttribute('aria-busy', 'true')
    expect(await focusIsOnBody(), 'focus fell to <body> during a held initiate').toBe(false)
    await expect(merge).toBeFocused()
    await expect.poll(() => backend.calls.initiateNodeMerge).toBe(1)
    // A repeat while busy is refused: given time to reach the route, no second call arrives.
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    expect(backend.calls.initiateNodeMerge).toBe(1)

    releaseInitiate()
    const card = panel.getByRole('group', { name: 'Merge proposal' })
    await expect(card).toBeFocused()
    await expect(branchCard).toHaveAccessibleDescription(/Needs Approval/)

    // Back to Cancel merge from the keyboard, then hold the cancel (S13).
    const cancel = panel.getByRole('button', CANCEL_MERGE_BUTTON)
    await expectTargetSize(cancel, 'Cancel merge')
    const cancelFocused = () => cancel.evaluate((el) => el === document.activeElement)
    for (let presses = 0; presses < 60 && !(await cancelFocused()); presses += 1) {
      await page.keyboard.press('Shift+Tab')
    }
    await expect(cancel).toBeFocused()
    expect(await showsFocusRing(cancel), 'Cancel merge focus ring').toBe(true)
    const releaseCancel = backend.hold('cancelMerge')
    await page.keyboard.press('Enter')
    await expect(cancel).toHaveAttribute('aria-busy', 'true')
    await expect(cancel).toHaveText('Cancelling…')
    await expect(cancel).toBeFocused()
    expect(await focusIsOnBody(), 'focus fell to <body> during a held cancel').toBe(false)
    await expect.poll(() => backend.calls.cancelMerge).toBe(1)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    expect(backend.calls.cancelMerge).toBe(1)

    releaseCancel()
    await expect(merge).toBeFocused()
    await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('Merge cancelled')
    await expect(branchCard).toHaveAccessibleDescription(/Exploring/)
    expect(await focusIsOnBody()).toBe(false)
  })
})

const APPROVE_BUTTON = { name: 'Approve and bring back', exact: true } as const
const PROPOSAL_CARD = { name: 'Merge proposal', exact: true } as const
const CONSEQUENCE = 'Approving adds this conclusion to "Pricing strategy". This branch then takes no new messages; you can still branch from its replies.'
const ARRIVAL_MARK = 'Just brought back'
/** An edited conclusion of ~6,000 characters: taller than the parent's message list at every width. */
const TALL_CONCLUSION = Array.from({ length: 24 }, (_, i) => `${i + 1}. ${BRANCH_REPLY_PARAGRAPH}`).join(' ')

/** Opens Pricing branch and proposes its merge; returns with the card focused (S8). */
const proposeMerge = async (page: Page, width: number, merge = createMergeFixtures(), height = 900) => {
  const opened = await openMergeableBranch(page, width, merge, height)
  await opened.panel.getByRole('button', MERGE_BUTTON).click()
  const card = opened.panel.getByRole('group', PROPOSAL_CARD)
  await expect(card).toBeFocused()
  await readInTree(page, width, () => expect(opened.branchCard).toHaveAccessibleDescription(/Needs Approval/))
  return { ...opened, card }
}

/** Rendered and focusable, but refusing activation: `aria-disabled`, never native `disabled`. */
const expectWaiting = async (control: ReturnType<Page['getByRole']>) => {
  await expect(control).toHaveAttribute('aria-disabled', 'true')
  await expect(control).not.toHaveAttribute('disabled')
}

/** A merge text or field reflows inside the conversation panel: no clipped run of its own, no edge past the panel's. */
const expectInsidePanel = async (
  panel: ReturnType<Page['getByRole']>,
  element: ReturnType<Page['getByRole']>,
  label: string,
) => {
  expect(await element.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${label} clips its own content`).toBe(
    true,
  )
  const panelBox = await panel.boundingBox()
  const box = await element.boundingBox()
  expect(box, `${label} has no box`).not.toBeNull()
  expect(box!.x + box!.width, `${label} right edge`).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 1)
}

/**
 * S17: the marked merge event, as the thread shows it — its top edge inside
 * the message list's visible box (the arrival scroll is `block: 'start'`), in
 * a list that scrolls and has scrolled.
 */
const arrivalPlacement = (mark: ReturnType<Page['getByText']>) =>
  mark.evaluate((el) => {
    const event = el.parentElement!
    let scroller = event.parentElement
    while (scroller && getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement
    if (!scroller) return { scrolls: false, scrolled: false, topInView: false }
    const box = event.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    return {
      scrolls: scroller.scrollHeight > scroller.clientHeight,
      scrolled: scroller.scrollTop > 0,
      topInView: box.top >= view.top - 1 && box.top < view.bottom,
    }
  })

/**
 * S17 at the parent, as a user and assistive technology can observe it in the
 * conversation. The tree's half is `expectParentSelectedInTree`, read after this
 * (A12a: at narrow the tree is another region).
 */
const expectArrivedInParent = async (page: Page, width: number) => {
  const panel = page.getByRole('region', { name: 'Conversation' })
  // The parent opens and the branch's panel goes.
  await expect(panel).toHaveCount(1)
  await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
  await expect(panel.getByRole('group', PROPOSAL_CARD)).toHaveCount(0)
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toHaveCount(0)
  // Focus on the parent's panel, never <body>.
  await expect(panel).toBeFocused()
  // The merge event is marked as the arrival point, in text, and in view.
  const mark = panel.getByText(ARRIVAL_MARK, { exact: true })
  await expect(mark).toBeInViewport()
  const event = mark.locator('..')
  await expect(event).toContainText('Merged from: Pricing branch')
  await expect(event).toContainText(PROPOSED_CONCLUSION)
  await expect.poll(() => arrivalPlacement(mark)).toEqual({ scrolls: true, scrolled: true, topInView: true })
  // The arrival is announced from the tree-level region, which no region hides.
  await expect(page.getByRole('status', { name: 'Workspace updates' })).toHaveText('Brought back into Pricing strategy')
  // Nothing sent, nothing filled in.
  await expect(panel.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  await expectInsidePanel(panel, event, `arrived merge event at ${width}px`)
  return { panel, mark }
}

/** S17 in the tree: the parent selected, the branch not, and the branch read Merged. */
const expectParentSelectedInTree = (page: Page, width: number) =>
  readInTree(page, width, async () => {
    const tree = page.getByRole('tree', { name: 'Discussion tree' })
    await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toHaveAttribute('aria-selected', 'true')
    await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).not.toHaveAttribute('aria-selected', 'true')
    await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAccessibleDescription(/Merged/)
  })

// A11b: the review states (S8–S12) and the arrival in the parent (S17), measured
// at every signed-in size as the generation states above are, plus the
// keyboard-only loop. Each state is asserted on screen first, so a fixture that
// stopped matching cannot pass as a measurement of something else.
test.describe('reflow contract (ADR-0004) — merge review and resume (A11b)', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`proposal pending (S8) at ${name} (${width}px)`, async ({ page }) => {
      const { panel, card } = await proposeMerge(page, width, undefined, height)

      // Approve leads; Edit and Request revision follow; all three act.
      const actions = card.getByRole('button')
      await expect(actions).toHaveText(['Approve and bring back', 'Edit', 'Request revision'])
      for (const action of await actions.all()) {
        await expect(action).not.toHaveAttribute('aria-disabled')
        await expectTargetSize(action, `${await action.textContent()} at ${width}px`)
      }
      await expect(card).toContainText(PROPOSED_CONCLUSION)
      // q-a: the consequence is Approve's description (a tooltip here; a line on touch screens, below).
      await expect(card.getByRole('button', APPROVE_BUTTON)).toHaveAccessibleDescription(CONSEQUENCE)
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('Proposal ready')
      const cancel = panel.getByRole('button', CANCEL_MERGE_BUTTON)
      await expect(cancel).toBeVisible()
      await expectTargetSize(cancel, `Cancel merge at ${width}px`)

      await expectNoShellOverflow(page, `merge proposal pending (S8) ${width}px`)
      await expectInsidePanel(panel, card, `proposal card at ${width}px`)
      await evidenceScreenshot(page, width, 's8-proposal-pending')
    })

    test(`editing the proposal (S9), empty at ${name} (${width}px)`, async ({ page }) => {
      const { merge: backend, panel, card } = await proposeMerge(page, width, undefined, height)
      const edit = card.getByRole('button', { name: 'Edit', exact: true })
      await edit.click()

      const field = card.getByRole('textbox', { name: 'Edit conclusion' })
      await expect(field).toBeFocused()
      await expect(field).toHaveValue(PROPOSED_CONCLUSION)
      await expect(field).not.toHaveAttribute('aria-invalid')
      await expectNoShellOverflow(page, `merge editing (S9) ${width}px`)

      // Empty: invalid, its reason inline and linked, Confirm edit waiting with the same reason.
      await field.fill('')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toHaveAccessibleDescription('Conclusion cannot be empty.')
      const reason = card.getByText('Conclusion cannot be empty.', { exact: true })
      await expect(reason).toBeVisible()
      const confirm = card.getByRole('button', { name: 'Confirm edit', exact: true })
      await expectWaiting(confirm)
      await expect(confirm).toHaveAccessibleDescription('Conclusion cannot be empty.')
      await expectTargetSize(confirm, `Confirm edit at ${width}px`)
      const discard = card.getByRole('button', { name: 'Discard edit', exact: true })
      await expectTargetSize(discard, `Discard edit at ${width}px`)

      await expectNoShellOverflow(page, `merge editing, empty (S9) ${width}px`)
      await expectInsidePanel(panel, field, `edit field at ${width}px`)
      await expectInsidePanel(panel, reason, `empty-conclusion reason at ${width}px`)
      await evidenceScreenshot(page, width, 's9-editing-empty')

      // Discard sends nothing and hands focus back to Edit.
      await discard.click()
      await expect(edit).toBeFocused()
      await expect(card).toContainText(PROPOSED_CONCLUSION)
      expect(backend.calls.reviseMergeProposal).toBe(0)
    })

    test(`requesting a revision (S10), then the revised proposal at ${name} (${width}px)`, async ({ page }) => {
      const { merge: backend, panel, card } = await proposeMerge(page, width, undefined, height)
      await card.getByRole('button', { name: 'Request revision', exact: true }).click()

      const field = card.getByRole('textbox', { name: 'What should be changed?' })
      await expect(field).toBeFocused()
      const submit = card.getByRole('button', { name: 'Submit', exact: true })
      await expectWaiting(submit)
      await expect(submit).toHaveAccessibleDescription('Write what should be changed first.')
      const reason = card.getByText('Write what should be changed first.', { exact: true })
      await expect(reason).toBeVisible()
      await expectTargetSize(submit, `Submit at ${width}px`)
      await expectTargetSize(card.getByRole('button', { name: 'Cancel', exact: true }), `Cancel at ${width}px`)
      // Enter in the empty field is refused: given time to reach the route, no call arrives.
      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      expect(backend.calls.reviseMergeProposal).toBe(0)

      await expectNoShellOverflow(page, `merge requesting revision (S10) ${width}px`)
      await expectInsidePanel(panel, field, `revision field at ${width}px`)
      await expectInsidePanel(panel, reason, `empty-revision reason at ${width}px`)
      await evidenceScreenshot(page, width, 's10-requesting-revision')

      // Enter submits; the revised proposal replaces the card and takes focus (S10 → S8).
      await page.keyboard.type('Name the tier boundaries')
      await expect(submit).not.toHaveAttribute('aria-disabled')
      await page.keyboard.press('Enter')
      const revised = panel.getByRole('group', PROPOSAL_CARD)
      await expect(revised).toContainText(`${PROPOSED_CONCLUSION} (Revised: Name the tier boundaries)`)
      await expect(revised).toBeFocused()
      await expect(revised).toHaveCount(1)
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('Proposal ready')
      expect(backend.calls.reviseMergeProposal).toBe(1)
      await expectNoShellOverflow(page, `merge revised proposal (S8) ${width}px`)
    })

    test(`approving held (S11), then arrived in the parent (S17) at ${name} (${width}px)`, async ({ page }) => {
      const { merge: backend, panel, card, branchCard } = await proposeMerge(page, width, undefined, height)
      const release = backend.hold('approveMerge')
      await card.getByRole('button', APPROVE_BUTTON).click()

      // Busy, not disabled: it keeps focus and its readable label; the other actions wait.
      const approving = card.getByRole('button', { name: 'Approving…', exact: true })
      await expect(approving).toHaveAttribute('aria-busy', 'true')
      await expectWaiting(approving)
      await expect(approving).toBeFocused()
      expect(await page.evaluate(() => document.activeElement === document.body), 'focus on <body>').toBe(false)
      await expectWaiting(card.getByRole('button', { name: 'Edit', exact: true }))
      await expectWaiting(card.getByRole('button', { name: 'Request revision', exact: true }))
      await expectWaiting(panel.getByRole('button', CANCEL_MERGE_BUTTON))
      await expect(panel.getByText(/^Approving merge \(/)).toBeVisible()
      await readInTree(page, width, () => expect(branchCard).toHaveAccessibleDescription(/Needs Approval/))
      await expectTargetSize(approving, `busy Approve at ${width}px`)
      await expect.poll(() => backend.calls.approveMerge).toBe(1)

      await expectNoShellOverflow(page, `merge approving (S11) ${width}px`)
      await evidenceScreenshot(page, width, 's11-approving')

      release()
      await expectArrivedInParent(page, width)
      await expectParentSelectedInTree(page, width)
      expect(backend.calls.approveMerge).toBe(1)
      expect(backend.calls.cancelMerge).toBe(0)

      await expectNoShellOverflow(page, `merge arrived in the parent (S17) ${width}px`)
      await evidenceScreenshot(page, width, 's17-arrived-in-parent')
    })

    test(`approve failed (S12), then a retry at ${name} (${width}px)`, async ({ page }) => {
      const { merge: backend, panel, card, branchCard } = await proposeMerge(page, width, undefined, height)
      backend.control.failApprove = true
      const approve = card.getByRole('button', APPROVE_BUTTON)
      await approve.click()

      // Inline on the card and in the polite region; focus back on Approve; nothing applied.
      const failure = card.getByText("Couldn't approve. Try again.", { exact: true })
      await expect(failure).toBeVisible()
      await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText("Couldn't approve. Try again.")
      await expect(approve).toBeFocused()
      await expect(approve).not.toHaveAttribute('aria-disabled')
      await readInTree(page, width, async () => {
        await expect(branchCard).toHaveAccessibleDescription(/Needs Approval/)
        await expect(branchCard).toHaveAttribute('aria-selected', 'true')
      })
      await expectNoShellOverflow(page, `merge approve failed (S12) ${width}px`)
      await expectInsidePanel(panel, failure, `approve failure line at ${width}px`)

      // A retry clears the failure at once and goes through.
      backend.control.failApprove = false
      const release = backend.hold('approveMerge')
      await approve.click()
      await expect(failure).toHaveCount(0)
      release()
      await expectArrivedInParent(page, width)
      await expectParentSelectedInTree(page, width)
      expect(backend.calls.approveMerge).toBe(2)
    })
  }

  // D4's keyboard half: Merge → the proposal → Approve and bring back → the parent, by Tab
  // and Enter alone, with focus never on <body> at any frame along the way.
  for (const width of [1440, 390]) {
    test(`keyboard: Merge, Approve and bring back, arrive in the parent (Tab and Enter only) at ${width}px`, async ({
      page,
    }) => {
      const { merge: backend, panel } = await openMergeableBranch(page, width)
      const merge = panel.getByRole('button', MERGE_BUTTON)

      // Real sequential Tab order to Merge.
      const mergeFocused = () => merge.evaluate((el) => el === document.activeElement)
      for (let presses = 0; presses < 60 && !(await mergeFocused()); presses += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(merge).toBeFocused()

      // From here on, every frame samples where focus is.
      await page.evaluate(() => {
        const probe = window as unknown as { __framesOnBody: number }
        probe.__framesOnBody = 0
        const sample = () => {
          if (!document.activeElement || document.activeElement === document.body) probe.__framesOnBody += 1
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
      const framesOnBody = () =>
        page.evaluate(() => (window as unknown as { __framesOnBody: number }).__framesOnBody)

      await page.keyboard.press('Enter')
      const card = panel.getByRole('group', PROPOSAL_CARD)
      await expect(card).toBeFocused()

      // The next Tab stop after the card is its lead action.
      await page.keyboard.press('Tab')
      const approve = card.getByRole('button', APPROVE_BUTTON)
      await expect(approve).toBeFocused()

      // Held: focus stays on the busy action, and a repeat Enter is refused.
      const release = backend.hold('approveMerge')
      await page.keyboard.press('Enter')
      const approving = card.getByRole('button', { name: 'Approving…', exact: true })
      await expect(approving).toHaveAttribute('aria-busy', 'true')
      await expect(approving).toBeFocused()
      await expect.poll(() => backend.calls.approveMerge).toBe(1)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(300)
      expect(backend.calls.approveMerge).toBe(1)

      release()
      const arrived = await expectArrivedInParent(page, width)
      // The next Tab continues inside the parent's conversation.
      await page.keyboard.press('Tab')
      expect(
        await arrived.panel.evaluate((el) => el !== document.activeElement && el.contains(document.activeElement)),
        'Tab after arrival leaves the parent panel',
      ).toBe(true)
      expect(await framesOnBody(), 'frames with focus on <body> during the loop').toBe(0)
      // The tree's half last, once the keyboard-only path is done (at narrow it leaves the conversation).
      await expectParentSelectedInTree(page, width)
    })
  }

  // q-a (owner, 2026-10-07): the consequence line under Approve is a tooltip on
  // hover and on keyboard focus, and Approve's description. 1440 with a mouse.
  test('q-a: the consequence shows as a tooltip on hover and on keyboard focus at 1440px', async ({ page }) => {
    const { panel, card } = await proposeMerge(page, 1440)
    const approve = card.getByRole('button', APPROVE_BUTTON)
    await expect(approve).toHaveAccessibleDescription(CONSEQUENCE)
    await expect(card.getByText(CONSEQUENCE, { exact: true })).toBeHidden()
    const tooltip = page.getByRole('tooltip')
    await expect(tooltip).toHaveCount(0)

    await approve.hover()
    await expect(tooltip).toHaveText(CONSEQUENCE)
    const bubble = page.locator('[data-radix-popper-content-wrapper]')
    await expect(bubble).toBeVisible()
    await expect(bubble).toBeInViewport({ ratio: 1 })
    await expectNoShellOverflow(page, 'consequence tooltip on hover 1440px')

    // Away from Approve, it goes; back by keyboard, it shows again. Radix keeps
    // it open until a pointer move after the leave, so move as a mouse does.
    await page.mouse.move(5, 5, { steps: 10 })
    await page.mouse.move(6, 6)
    await expect(tooltip).toHaveCount(0)
    await card.focus()
    await page.keyboard.press('Tab')
    await expect(approve).toBeFocused()
    await expect(tooltip).toHaveText(CONSEQUENCE)
    await expect(bubble).toBeInViewport({ ratio: 1 })
    await evidenceScreenshot(page, 1440, 's8-consequence-tooltip')
    await expectInsidePanel(panel, card, 'proposal card with the tooltip at 1440px')
  })

  // R1 item 13 (D12): the message list is bottom-anchored, so when "Proposal
  // ready" left the status line four seconds later, the card dropped by the
  // line's height and a click aimed at Approve landed where it had been. The
  // pointer rests on Approve from the moment the proposal arrives until the
  // line has cleared; Approve must not move, and the aimed click must land.
  for (const width of [1440, 390]) {
    test(`S8: Approve stays under a resting pointer when "Proposal ready" clears at ${width}px`, async ({ page }) => {
      const { merge: backend, panel } = await openMergeableBranch(page, width)
      const release = backend.hold('initiateNodeMerge')
      await panel.getByRole('button', MERGE_BUTTON).click()
      release()

      const approve = panel.getByRole('group', PROPOSAL_CARD).getByRole('button', APPROVE_BUTTON)
      await expect(approve).not.toHaveAttribute('aria-disabled')
      const readyLine = panel.locator('p', { hasText: /^Proposal ready$/ })
      await expect(readyLine).toBeVisible()
      const before = (await approve.boundingBox())!
      const aim = { x: before.x + before.width / 2, y: before.y + before.height / 2 }
      await page.mouse.move(aim.x, aim.y)

      await expect(readyLine).toHaveCount(0, { timeout: 8_000 })
      const after = (await approve.boundingBox())!
      expect(Math.abs(after.y - before.y), 'Approve moved when the status line cleared').toBeLessThanOrEqual(0.5)
      const underPointer = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? null,
        aim,
      )
      expect(underPointer).toBe('Approve and bring back')
      expect(backend.calls.approveMerge).toBe(0)

      await page.mouse.click(aim.x, aim.y)
      await expect.poll(() => backend.calls.approveMerge).toBe(1)
    })
  }

  // A11b review H1: a merge event taller than the message list. Pin-to-bottom
  // used to win the browser's scroll order and leave the arrival mark above the
  // visible area; a conclusion of ~850 characters is enough at 390. The edit is
  // saved through the card, then Approve is reached by Tab (review L3: its ring).
  for (const width of [390, 1440]) {
    test(`S17 with a conclusion taller than the message list keeps the arrival mark in view at ${width}px`, async ({
      page,
    }) => {
      const { merge: backend, panel, card } = await proposeMerge(page, width)
      await card.getByRole('button', { name: 'Edit', exact: true }).click()
      await card.getByRole('textbox', { name: 'Edit conclusion' }).fill(TALL_CONCLUSION)
      await card.getByRole('button', { name: 'Confirm edit', exact: true }).click()
      const revised = panel.getByRole('group', PROPOSAL_CARD)
      await expect(revised).toBeFocused()
      await expect(revised).toContainText(TALL_CONCLUSION.slice(0, 80))
      expect(backend.calls.reviseMergeProposal).toBe(1)

      // Keyboard to Approve: the next Tab stop after the card, showing the Button primitive's ring.
      await page.keyboard.press('Tab')
      const approve = revised.getByRole('button', APPROVE_BUTTON)
      await expect(approve).toBeFocused()
      expect(
        await approve.evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).boxShadow !== 'none'),
        'Approve focus ring',
      ).toBe(true)
      await page.keyboard.press('Enter')

      const parentPanel = page.getByRole('region', { name: 'Conversation' })
      await expect(parentPanel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      await expect(parentPanel).toBeFocused()
      const mark = parentPanel.getByText(ARRIVAL_MARK, { exact: true })
      await expect(mark).toBeAttached()
      // Long enough for any late re-pin (a frame, a resize, a scroll event) to have run.
      await page.waitForTimeout(2000)

      const placement = await mark.evaluate((el) => {
        const event = el.parentElement!
        let scroller = event.parentElement
        while (scroller && getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement
        const view = scroller!.getBoundingClientRect()
        const markBox = el.getBoundingClientRect()
        return {
          eventHeight: event.getBoundingClientRect().height,
          listHeight: scroller!.clientHeight,
          markTop: Math.round(markBox.top - view.top),
          markBottom: Math.round(markBox.bottom - view.top),
        }
      })
      // The case only measures something if the event cannot fit in the list.
      expect(placement.eventHeight, 'merge event taller than the list').toBeGreaterThan(placement.listHeight)
      expect(placement.markTop, `arrival mark top inside the list (${JSON.stringify(placement)})`).toBeGreaterThanOrEqual(-1)
      expect(placement.markBottom, `arrival mark bottom inside the list (${JSON.stringify(placement)})`).toBeLessThanOrEqual(
        placement.listHeight + 1,
      )
      await expect(mark).toBeInViewport()
      await expect(page.getByRole('status', { name: 'Workspace updates' })).toHaveText('Brought back into Pricing strategy')
      expect(backend.calls.approveMerge).toBe(1)
      await expectNoShellOverflow(page, `merge arrived with a tall conclusion (S17) ${width}px`)
    })
  }
})

// q-a: a touch-only screen cannot hover, so the consequence stays a visible
// line in the card there, and is still Approve's description.
test.describe('merge review on a touch screen (A11b, q-a)', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('q-a: the consequence line stays shown under Approve at 390px touch', async ({ page }) => {
    const { panel, card } = await proposeMerge(page, 390)
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches), 'the emulated screen cannot hover').toBe(true)
    const approve = card.getByRole('button', APPROVE_BUTTON)
    const consequence = card.getByText(CONSEQUENCE, { exact: true })
    await expect(consequence).toBeVisible()
    await expect(approve).toHaveAccessibleDescription(CONSEQUENCE)
    await approve.focus()
    await page.waitForTimeout(300)
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    await expectNoShellOverflow(page, 'merge proposal pending (S8) 390px touch')
    await expectInsidePanel(panel, consequence, 'consequence line at 390px touch')
    await evidenceScreenshot(page, 390, 's8-consequence-touch')
  })
})

/**
 * A09: the guided example as the shell sees it, one stage per fixture. The
 * guide derives its step from the raw `nodesByWorkspace` rows and the open
 * node, so each stage is a node list (one root, then its one child at
 * `open`, `needs_approval` or `merged`) plus the threads a user would see
 * there; the browser record that names the example is written by init
 * script, as a guided create would have left it. Built by hand, never from
 * the server seed, as the jsdom fixtures are.
 */
const GUIDED_WORKSPACE_ID = 'e2e-guided'
const GUIDED_WORKSPACES: MockWorkspace[] = [{ id: GUIDED_WORKSPACE_ID, title: 'Guided example', summary: null }]
const GUIDED_ROOT_TITLE = 'Should our club start a newsletter now?'
const GUIDED_REPLY = 'The biggest risk is scope: a four-week plan rarely survives week one, so start smaller.'
/** The branch takes the reply it came from as its title, as the app's branch path names it. */
const GUIDED_BRANCH_TITLE = GUIDED_REPLY
const GUIDED_BRANCH_ANSWER = `echo - ${SUGGESTED_FOLLOW_UP}`
const GUIDED_CONCLUSION = `${GUIDED_BRANCH_TITLE}: ${GUIDED_BRANCH_ANSWER}`

type GuidedStage = 1 | 2 | 3 | 4

const guidedMessageId = (n: number) => `b1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`

const GUIDED_ROOT_MESSAGES = [
  messageRow(
    guidedMessageId(1),
    'g-root',
    'user',
    'Our club has about four weeks of volunteer time. Should we start a newsletter now, or wait until more people can help?',
    0,
  ),
  messageRow(
    guidedMessageId(2),
    'g-root',
    'assistant',
    'Starting now can work if the goal is one issue you could send at the end of week four. Three things decide it: whether a first issue fits in four weeks, whether someone will keep it going after that, and what the club gives up to make the time.',
    1,
  ),
  messageRow(guidedMessageId(3), 'g-root', 'user', 'What is the biggest risk if we start now?', 2),
  messageRow(guidedMessageId(4), 'g-root', 'assistant', GUIDED_REPLY, 3),
]

const GUIDED_BRANCH_MESSAGES = [
  messageRow(guidedMessageId(10), 'g-branch', 'system', GUIDED_REPLY, 4, {
    eventType: 'branch_event',
    sourceNodeId: 'g-root',
    sourceMessageId: guidedMessageId(4),
    sourceContext: GUIDED_REPLY,
    branchNodeId: 'g-branch',
  }),
  messageRow(guidedMessageId(11), 'g-branch', 'user', SUGGESTED_FOLLOW_UP, 5),
  messageRow(guidedMessageId(12), 'g-branch', 'assistant', GUIDED_BRANCH_ANSWER, 6),
]

const guidedProposal = (mergeStatus: 'pending' | 'approved') =>
  messageRow(guidedMessageId(20), 'g-branch', 'assistant', GUIDED_CONCLUSION, 7, {
    eventType: 'merge_proposal',
    proposalId: 'e2e-guided-proposal',
    proposedConclusion: GUIDED_CONCLUSION,
    mergeStatus,
    revisionRound: 1,
  })

const GUIDED_MERGE_EVENT = messageRow(
  guidedMessageId(30),
  'g-root',
  'user',
  `Merged from "${GUIDED_BRANCH_TITLE}" (branched from message ${guidedMessageId(4)}): ${GUIDED_CONCLUSION}`,
  8,
  {
    eventType: 'merge_event',
    sourceNodeId: 'g-branch',
    sourceBranchTitle: GUIDED_BRANCH_TITLE,
    sourceBranchOriginMessageId: guidedMessageId(4),
    conclusion: GUIDED_CONCLUSION,
    mergedAt: new Date(Date.UTC(2026, 0, 2, 1)).toISOString(),
  },
)

const GUIDED_CHILD_STATUS: Record<Exclude<GuidedStage, 1>, string> = { 2: 'open', 3: 'needs_approval', 4: 'merged' }

/** Stage 1: the root alone. 2: its branch, open. 3: awaiting approval with a pending proposal. 4: merged back. */
const guidedFixtures = (stage: GuidedStage): TrpcFixtures => {
  const nodes: Array<Omit<ReturnType<typeof nodeRow>, 'conclusion'> & { conclusion: string | null }> = [
    nodeRow('g-root', null, 0, GUIDED_ROOT_TITLE, 'open', 0, GUIDED_WORKSPACE_ID),
  ]
  if (stage > 1) {
    const branch = nodeRow('g-branch', 'g-root', 1, GUIDED_BRANCH_TITLE, GUIDED_CHILD_STATUS[stage as 2 | 3 | 4], 1, GUIDED_WORKSPACE_ID)
    nodes.push(stage === 4 ? { ...branch, conclusion: GUIDED_CONCLUSION } : branch)
  }
  const branchMessages =
    stage === 1
      ? []
      : [
          ...GUIDED_BRANCH_MESSAGES,
          ...(stage === 3 ? [guidedProposal('pending')] : stage === 4 ? [guidedProposal('approved')] : []),
        ]
  const rootMessages = stage === 4 ? [...GUIDED_ROOT_MESSAGES, GUIDED_MERGE_EVENT] : GUIDED_ROOT_MESSAGES
  return {
    nodesByWorkspace: (input) =>
      (input as { workspaceId?: string } | undefined)?.workspaceId === GUIDED_WORKSPACE_ID ? nodes : [],
    messagesByNode: (input) => {
      const nodeId = nodeIdOf(input)
      return nodeId === 'g-root' ? rootMessages : nodeId === 'g-branch' ? branchMessages : []
    },
    inheritedMessagesByNode: (input) => (nodeIdOf(input) === 'g-branch' ? GUIDED_ROOT_MESSAGES : []),
    messageAnnotationsByMessage: () => [],
  }
}

/** The record a guided create leaves: active, naming the example and its main topic. */
const activeGuidedRecord = (collapsed: boolean): GuidanceRecord => ({
  v: 1,
  status: 'active',
  workspaceId: GUIDED_WORKSPACE_ID,
  startingNodeId: 'g-root',
  collapsed,
  // Older than any list this page fetches, so the list counts as returned (8a's freshness guard).
  updatedAt: '2026-01-01T00:00:00.000Z',
})

/** Writes `record` for the mocked user before the app's scripts run, as `guidanceDeclinedInitScript` does. */
const guidanceRecordInitScript = (record: GuidanceRecord): string =>
  `try { window.localStorage.setItem(${JSON.stringify(guidanceKey(E2E_USER_ID))}, ${JSON.stringify(
    JSON.stringify(record),
  )}) } catch (error) { /* storage unavailable */ }`

const readStoredGuidance = (page: Page) =>
  page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as { status: string; collapsed: boolean })
  }, guidanceKey(E2E_USER_ID))

const guideRegionOf = (page: Page) => page.getByRole('region', { name: 'Guide', exact: true })
/** The guide strip whether or not it is named: unnamed while it shows nothing (A13 stage 2). */
const guideStripOf = (page: Page) => page.locator('section[data-guide]')
/** The step text (or off-path line): the guide's programmatic focus target. */
const guideStepTextOf = (page: Page) => guideRegionOf(page).locator('p[tabindex="-1"]')
const GUIDE_LIVE_REGION = { name: 'Guide updates', exact: true } as const

/** Signs in on a guided stage with the example's record written, nothing open; returns once the guide shows. */
const openGuidedExample = async (
  page: Page,
  width: number,
  stage: GuidedStage,
  { collapsed = false, height = 900 } = {},
) => {
  await mockAuthenticated(page, { workspaces: GUIDED_WORKSPACES, fixtures: guidedFixtures(stage), guidance: 'fresh' })
  await page.addInitScript(guidanceRecordInitScript(activeGuidedRecord(collapsed)))
  await page.setViewportSize({ width, height })
  await expectViewport(page, { width, height })
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  const guide = guideRegionOf(page)
  await expect(guide).toBeVisible()
  return {
    guide,
    tree: page.getByRole('tree', { name: 'Discussion tree' }),
    panel: page.getByRole('region', { name: 'Conversation' }),
  }
}

/**
 * The guide's own text and controls that clip or run past the strip (or the
 * viewport): "no clipped guide text" at every width and at 200% (spec user
 * story 37). Empty when the strip reflows.
 */
const guideTextOverflow = (page: Page) =>
  guideRegionOf(page).evaluate((region) => {
    const limit = Math.min(region.getBoundingClientRect().right, document.documentElement.clientWidth)
    return [...region.querySelectorAll<HTMLElement>('p, ol, li, button')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > limit + 1)
      .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').slice(0, 40)}" (${el.scrollWidth} > ${el.clientWidth})`)
  })

/**
 * The guide's polite region: mounted, inside the guide strip and no other
 * labelled region, and under no ancestor that hides it (spec "A12a must
 * know": it stays outside any region a narrow layout hides). The strip is the
 * `region` named "Guide" while it shows something, and unnamed while empty
 * (A13 stage 2: no empty landmark), so it is found by its data hook; its name
 * follows what it shows.
 */
const expectGuideLiveRegion = async (page: Page) => {
  const live = page.getByRole('status', GUIDE_LIVE_REGION)
  await expect(live).toBeAttached()
  const placement = await live.evaluate((el) => {
    const labelledRegion = (from: Element | null) =>
      from?.closest('section[aria-label], aside[aria-label], nav[aria-label], [role="region"], [role="tree"]') ?? null
    const strip = el.closest('section[data-guide]')
    const nearest = labelledRegion(el.parentElement)
    // No labelled region between the live region and the strip: the nearest is the strip itself, or none.
    const owner = strip === null ? 'none' : nearest === null || nearest === strip ? 'guide strip' : 'another region'
    let hiddenBy: string | null = null
    for (let node = el.parentElement; node && hiddenBy === null; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (
        node.hidden ||
        node.getAttribute('aria-hidden') === 'true' ||
        node.hasAttribute('inert') ||
        style.display === 'none' ||
        style.visibility === 'hidden'
      ) {
        hiddenBy = `${node.tagName.toLowerCase()}[${node.getAttribute('aria-label') ?? ''}]`
      }
    }
    const hasContent = strip !== null && (strip.textContent ?? '') !== (el.textContent ?? '')
    return {
      owner,
      outerRegion: labelledRegion(strip?.parentElement ?? null)?.getAttribute('aria-label') ?? null,
      inMain: el.closest('main') !== null,
      hiddenBy,
      named: strip?.getAttribute('aria-label') === 'Guide',
      hasContent,
    }
  })
  expect(placement).toEqual({
    owner: 'guide strip',
    outerRegion: null,
    inMain: true,
    hiddenBy: null,
    named: placement.hasContent,
    hasContent: placement.hasContent,
  })
}

/**
 * The guide strip at this width: visible, its text and controls reflowing
 * inside it, every control at least 24×24 (A-T3e §2), the live region in
 * place, and the strip itself on screen. Its height is recorded as a test
 * annotation (spec R1 item 13: the strip may take noticeable height at 390
 * until A12a places it); the bound asserted is only that it fits the viewport.
 */
const expectGuideStrip = async (page: Page, width: number, label: string) => {
  const guide = guideRegionOf(page)
  await expect(guide).toBeVisible()
  expect(await guideTextOverflow(page), `guide text clipped or past the strip: ${label}`).toEqual([])
  for (const control of await guide.getByRole('button').all()) {
    await expectTargetSize(control, `${await control.textContent()} (${label})`)
  }
  await expectGuideLiveRegion(page)
  const box = await guide.boundingBox()
  const viewport = page.viewportSize()!
  expect(box, `${label}: the Guide region has no box`).not.toBeNull()
  expect(box!.x + box!.width, `${label}: strip right edge`).toBeLessThanOrEqual(viewport.width + 1)
  expect(box!.y + box!.height, `${label}: strip bottom edge`).toBeLessThanOrEqual(viewport.height + 1)
  test.info().annotations.push({
    type: 'guide strip height',
    description: `${label}: ${Math.round(box!.height)}px of a ${viewport.height}px viewport`,
  })
}

/** The guide's indicator: `n. Name` per step, the current one marked, earlier ones "(done)". */
const expectGuideAtStep = async (page: Page, step: GuidedStage) => {
  const steps = guideRegionOf(page).getByRole('list', { name: 'Guide steps' })
  const names = ['Branch', 'Explore', 'Approve', 'Resume']
  await expect(steps.getByRole('listitem')).toHaveText(
    names.map((name, i) => `${i + 1}. ${name}${i + 1 < step ? ' (done)' : ''}`),
  )
  await expect(steps.locator('[aria-current="step"]')).toHaveText(`${step}. ${names[step - 1]}`)
}

const guideButtons = (page: Page) => guideRegionOf(page).getByRole('button')

/**
 * The off-path state a reload lands on (nothing open): its line and its way
 * back, silent. Measured, then the way back is taken and focus lands on the
 * step text.
 */
const measureOffPathThenReturn = async (
  page: Page,
  width: number,
  stage: GuidedStage,
  wayBack: 'open-main-topic' | 'open-branch',
  screenshot: string,
) => {
  await expectGuideAtStep(page, stage)
  await expect(guideStepTextOf(page)).toHaveText(OFF_PATH_COPY[stage])
  await expect(guideButtons(page)).toHaveText([GUIDE_ACTION_LABELS[wayBack], GUIDE_ACTION_LABELS['hide-guide']])
  await expect(page.getByRole('status', GUIDE_LIVE_REGION)).toHaveText('')
  await expectGuideStrip(page, width, `off-path at step ${stage}, ${width}px`)
  await expectNoShellOverflow(page, `guide off-path at step ${stage} ${width}px`)
  await evidenceScreenshot(page, width, screenshot)

  await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS[wayBack], exact: true }).click()
  await expect(guideStepTextOf(page)).toBeFocused()
  // A12a: at narrow the way back lands in the conversation region, the strip still
  // above it, and the guide keeps the focus its action asked for (A12a spec §7, C12).
  if (isNarrow(width)) await assertConversationRegion(page)
}

// A09: the welcome's new hierarchy, the first-run offer and the guide strip
// at every step, off-path, hidden and finished — at every signed-in size.
// Each state is asserted on screen first (its text, controls and indicator),
// so a fixture or record that stopped matching cannot pass as a measurement
// of an empty strip.
/**
 * A11d: the follow-up menu in the real panel. The menu opens inside the
 * message list (the annotator's popup is not portalled) and takes its width
 * from the list, a size container: inside the list's box at every width, no
 * inline pixel width, and nothing that pins it on a mouse-up.
 */
const followupMenu = (page: Page) => page.getByRole('button', { name: 'Close selection menu' }).locator('xpath=..')
const menuInList = (page: Page) =>
  followupMenu(page).evaluate((menu) => {
    let list = menu.parentElement
    while (list && getComputedStyle(list).overflowY !== 'auto') list = list.parentElement
    if (!list) throw new Error('the follow-up menu is not inside a scrolling message list')
    const box = menu.getBoundingClientRect()
    const area = list.getBoundingClientRect()
    const right = area.left + list.clientWidth
    return {
      inside: box.left >= area.left - 0.5 && box.right <= right + 0.5,
      width: Math.round(box.width),
      inlineWidth: (menu as HTMLElement).style.width,
    }
  })
const expectMenuInList = async (page: Page, label: string) => {
  await expect(page.getByRole('button', { name: 'Close selection menu' })).toBeVisible()
  await expect.poll(async () => (await menuInList(page)).inside, { message: `${label}: menu inside the list` }).toBe(true)
  const measured = await menuInList(page)
  expect(measured.inlineWidth, `${label}: inline width`).toBe('')
  return measured
}

/**
 * The shell check with the follow-up menu open. Its suggestion row is a
 * sideways scroller by design (chips that do not fit scroll), so it is the one
 * region allowed to be wider than its box; everything else is checked as usual.
 */
const expectNoShellOverflowWithMenu = async (page: Page, label: string) => {
  await expectNoOverflow(page, label)
  // A13f: the row now carries its group name, so the label reads `div[Suggested follow-ups].sugg-row …`.
  const regions = (await shellRegionOverflow(page)).filter((region) => !/^div(\[[^\]]*\])?\.sugg-row\b/.test(region))
  if (regions.length > 0) {
    throw new Error(`Horizontal overflow inside the signed-in shell at ${label}: ${regions.join(', ')}`)
  }
}

/**
 * A11d: the composer's states over a scripted turn. `conversationSend` answers
 * per script and appends the saved user row to the branch's thread, as the
 * server does; the turn's stream (`GET <api>/chat/turns/<id>/stream`, opened
 * `withCredentials`) is answered on the API origin as `text/event-stream` with
 * the credentialed CORS headers, its events in the server's envelope. A long
 * `retry` keeps an ended body from reconnecting while the case measures (a
 * reconnecting source is CONNECTING, which the client leaves alone).
 *
 *   hold          — the send never answers: C4, Send busy, "Sending…" on the line
 *   generating    — saved, then started, a stage and tokens: C5
 *   send-failed   — the send answers an error, nothing saved: C6, "Not sent"
 *   reply-failed  — saved, then `turn.error`: C7, the note under the message
 *   stream-lost   — saved, then the stream answers 500: C13
 */
type TurnScript = 'hold' | 'generating' | 'send-failed' | 'reply-failed' | 'stream-lost'

const A11D_TURN_ID = 'e2e-turn-a11d'
const A11D_QUESTION = 'Which tier boundaries would customers understand?'
const A11D_DRAFT_TOKENS = 'Round numbers that a team can check on its own dashboard'
const COMPOSER_COPY = {
  empty: 'Type a message first.',
  replyInFlight: 'Available when the reply finishes.',
  notSent: 'Not sent',
  replyFailed: 'Message saved. The reply failed.',
  streamLost: 'Reply status unknown.',
  sendFailedReason: 'Not enough credits to send this message.',
  emptyFollowup: 'Type a follow-up first.',
} as const

const sseBody = (turnId: string, events: Array<[string, Record<string, unknown>]>) =>
  'retry: 3600000\n\n' +
  events
    .map(([type, payload], index) => {
      const seq = index + 1
      const envelope = { type, turnId, seq, eventId: seq, ts: new Date(Date.UTC(2026, 0, 3, 0, 0, seq)).toISOString(), payload }
      return `event: ${type}\nid: ${seq}\ndata: ${JSON.stringify(envelope)}\n\n`
    })
    .join('')

const STREAM_EVENTS: Record<'generating' | 'reply-failed', Array<[string, Record<string, unknown>]>> = {
  generating: [
    ['turn.started', { status: 'loading_context' }],
    ['turn.status', { status: 'generating', detail: null }],
    ['token.delta', { delta: A11D_DRAFT_TOKENS }],
  ],
  'reply-failed': [
    ['turn.started', { status: 'loading_context' }],
    ['turn.error', { code: 'generation_failed', message: ASSISTANT_GENERATION_FAILED }],
  ],
}

/** Opens Pricing branch over a thread whose next send follows `script`. */
const openBranchWithTurn = async (
  page: Page,
  width: number,
  script: TurnScript,
  { loadFails = false, height = 900 }: { loadFails?: boolean; height?: number } = {},
) => {
  const branchMessages = [...BRANCH_MESSAGES]
  let sends = 0
  const fixtures: TrpcFixtures = {
    ...TREE_FIXTURES,
    messagesByNode: (input) =>
      nodeIdOf(input) === 'n-branch'
        ? loadFails
          ? trpcError('Network down.')
          : branchMessages
        : (MESSAGES_BY_NODE[nodeIdOf(input)] ?? []),
    conversationSend: (input) => {
      sends += 1
      if (script === 'hold') return new Promise(() => {})
      if (script === 'send-failed') return trpcError(COMPOSER_COPY.sendFailedReason)
      const { text } = input as { text: string }
      const userMessage = {
        ...messageRow(`a1b2c3d4-0000-4000-8000-${String(50 + sends).padStart(12, '0')}`, 'n-branch', 'user', text, 10 + sends),
        turnId: A11D_TURN_ID,
      }
      branchMessages.push(userMessage)
      return { turnId: A11D_TURN_ID, status: 'processing', userMessage, assistantMessage: null, error: null }
    },
  }
  await page.route('**/chat/turns/*/stream', (route) => {
    const origin = route.request().headers()['origin'] ?? new URL(route.request().url()).origin
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'cache-control': 'no-cache',
    }
    if (script === 'stream-lost') {
      return route.fulfill({ status: 500, headers: { ...headers, 'content-type': 'text/plain' }, body: 'lost' })
    }
    const events = script === 'reply-failed' ? STREAM_EVENTS['reply-failed'] : STREAM_EVENTS.generating
    return route.fulfill({
      status: 200,
      headers: { ...headers, 'content-type': 'text/event-stream' },
      body: sseBody(A11D_TURN_ID, events),
    })
  })
  await mockAuthenticated(page, { workspaces: POPULATED, fixtures })
  await page.setViewportSize({ width, height })
  await expectViewport(page, { width, height })
  await page.goto(PATHS.root)
  await page.waitForLoadState('networkidle')
  // Region-aware (A12a): below lg the tree is its own region, reached first.
  await openNode(page, width, 'Pricing branch')
  const panel = page.getByRole('region', { name: 'Conversation' })
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  const composer = panel.getByRole('textbox', { name: 'Message' })
  const send = panel.getByRole('button', { name: 'Send', exact: true })
  return { panel, composer, send, sends: () => sends }
}

/** A visible paragraph in the panel showing `text` (the status line, a note, a caption); never a live region. */
const panelText = (panel: ReturnType<Page['getByRole']>, text: string | RegExp) =>
  panel.locator('p, span', { hasText: text }).filter({ visible: true }).first()

/**
 * WCAG 1.4.3 for a caption, measured in the page: the text colour against the
 * first opaque background behind it, translucent layers composited, element
 * opacity applied. ADR-0004 leaves contrast to the browser (jsdom has no
 * computed colour); this is where A11d's new captions are checked.
 *
 * `overBackgroundImages` (CR-1): also measures against each colour stop of a
 * `background-image` behind the text (the canvas's line grid), and returns the
 * lowest ratio — a 1 px line can cross a glyph wherever the text lands.
 */
const contrastOf = (locator: ReturnType<Page['getByRole']>, { overBackgroundImages = false } = {}) =>
  locator.evaluate((element, overImages) => {
    type Rgba = { r: number; g: number; b: number; a: number }
    const parse = (value: string): Rgba => {
      const rgb = value.match(/^rgba?\(([^)]+)\)$/)
      if (rgb) {
        const [r, g, b, a = 1] = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number)
        return { r, g, b, a }
      }
      const srgb = value.match(/^color\(srgb ([^)]+)\)$/)
      if (srgb) {
        const [r, g, b, a = 1] = srgb[1].split(/[\s/]+/).filter(Boolean).map(Number)
        return { r: r * 255, g: g * 255, b: b * 255, a }
      }
      throw new Error(`unparsed colour: ${value}`)
    }
    const over = (top: Rgba, under: Rgba): Rgba => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    })
    // Nearest first; each node's background colour, and (opt-in) its background-image's colour stops.
    const nodes: Array<{ bg: Rgba; images: Rgba[] }> = []
    let opacity = 1
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      opacity *= Number(style.opacity)
      const bg = parse(style.backgroundColor)
      const stops = overImages ? (style.backgroundImage.match(/rgba?\([^)]+\)|color\(srgb [^)]+\)/g) ?? []) : []
      nodes.push({ bg, images: stops.map(parse).filter((stop) => stop.a > 0) })
      if (bg.a >= 1) break
    }
    // Composited from the farthest node in; an image paints over its own node's colour.
    const composite = (image?: { at: number; colour: Rgba }) => {
      let background: Rgba = { r: 255, g: 255, b: 255, a: 1 }
      for (let at = nodes.length - 1; at >= 0; at -= 1) {
        if (nodes[at].bg.a > 0) background = over(nodes[at].bg, background)
        if (image?.at === at) background = over(image.colour, background)
      }
      return background
    }
    const backgrounds = [
      composite(),
      ...nodes.flatMap(({ images }, at) => images.map((colour) => composite({ at, colour }))),
    ]
    const fg = parse(getComputedStyle(element).color)
    const luminance = ({ r, g, b }: Rgba) => {
      const channel = (c: number) => {
        const v = c / 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const ratioOn = (background: Rgba) => {
      const text = over({ ...fg, a: fg.a * opacity }, background)
      const [light, dark] = [luminance(text), luminance(background)].sort((x, y) => y - x)
      return (light + 0.05) / (dark + 0.05)
    }
    // Unrounded (review L7): 4.495:1 must not pass a 4.5:1 bar; the annotation rounds.
    return Math.min(...backgrounds.map(ratioOn))
  }, overBackgroundImages)

const expectContrast = async (
  locator: ReturnType<Page['getByRole']>,
  label: string,
  options: { overBackgroundImages?: boolean } = {},
) => {
  await expect(locator, `${label} is on screen`).toBeVisible()
  const ratio = await contrastOf(locator, options)
  test.info().annotations.push({ type: 'contrast', description: `${label}: ${Math.round(ratio * 100) / 100}:1` })
  expect(ratio, `${label} contrast (WCAG 1.4.3, 4.5:1)`).toBeGreaterThanOrEqual(4.5)
}

/** Shrinks the docked panel with its separator's arrow keys to at most `target` px (or widens it to at least `target`). */
const resizePanelTo = async (page: Page, target: number) => {
  const separator = page.getByRole('separator', { name: 'Resize conversation panel' })
  await separator.focus()
  const now = async () => Number(await separator.getAttribute('aria-valuenow'))
  if ((await now()) > target) {
    for (let tries = 0; tries < 60 && (await now()) > target; tries += 1) await page.keyboard.press('ArrowRight')
  } else {
    for (let tries = 0; tries < 60 && (await now()) < target; tries += 1) await page.keyboard.press('ArrowLeft')
  }
  return now()
}

test.describe('reflow contract (ADR-0004) — conversation (A11d)', () => {
  test('a menu opened at 1440, shrunk to 390 and grown back follows the list: no pinned width (P5.3)', async ({
    page,
  }) => {
    const { panel } = await openMergeableBranch(page, 1440)
    await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
    const wide = await expectMenuInList(page, '1440')

    await page.setViewportSize({ width: 390, height: 900 })
    // The panel is clamped to the frame a render after the resize; the menu follows it.
    await expect.poll(async () => (await menuInList(page)).width, { message: '1440 → 390' }).toBeLessThan(wide.width)
    await expectMenuInList(page, '1440 → 390')
    await expectNoShellOverflowWithMenu(page, 'follow-up menu, 1440 → 390')
    // A mouse release inside the menu while its edge is near the window's: the
    // old clamp pinned an inline px width here (307px), which stayed on growing back.
    await page.getByPlaceholder('Ask a follow-up question to explore this further…').click()
    await expectMenuInList(page, '390, after a mouse-up in the menu')

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => (await menuInList(page)).width, { message: 'grown back to 1440' }).toBe(wide.width)
    await expectMenuInList(page, '390 → 1440')
    await expectNoShellOverflowWithMenu(page, 'follow-up menu, 1440 → 390 → 1440')
  })

  // C4, C5, C6, C7 and C13 at every signed-in size: no page or
  // region overflow, the composer's controls at least 24×24, and the state's
  // own text on screen. Evidence screenshots at 1440 and 360.
  const STATE_CASES: Array<{ script: TurnScript; state: string; shot: string }> = [
    { script: 'hold', state: 'C4 sending (held)', shot: 'a11d-c4-sending' },
    { script: 'generating', state: 'C5 generating', shot: 'a11d-c5-generating' },
    { script: 'send-failed', state: 'C6 send failed', shot: 'a11d-c6-not-sent' },
    { script: 'reply-failed', state: 'C7 reply failed', shot: 'a11d-c7-reply-failed' },
    { script: 'stream-lost', state: 'C13 stream lost', shot: 'a11d-c13-stream-lost' },
  ]
  for (const { script, state, shot } of STATE_CASES) {
    for (const { name, width, height } of SIGNED_IN_SIZES) {
      test(`${state} at ${name} (${width}px)`, async ({ page }) => {
        const { panel, composer, send } = await openBranchWithTurn(page, width, script, { height })
        await composer.fill(A11D_QUESTION)
        await composer.press('Enter')

        if (script === 'hold') {
          await expect(send).toHaveAttribute('aria-busy', 'true')
          await expect(panelText(panel, /^Sending…/)).toBeVisible()
        } else if (script === 'generating') {
          await expect(panelText(panel, A11D_DRAFT_TOKENS)).toBeVisible()
          await expect(send).toHaveAttribute('aria-disabled', 'true')
          // Review F13 (1): Merge and Send wait for the same reply; the reason shows once.
          await expect(panel.getByText(COMPOSER_COPY.replyInFlight, { exact: true }).filter({ visible: true })).toHaveCount(1)
          // Review F13 (3): the stage line ends in the ellipsis character.
          await expect(panelText(panel, /^Generating response… \(\d+s\)$/)).toBeVisible()
        } else if (script === 'send-failed') {
          await expect(panelText(panel, COMPOSER_COPY.notSent)).toBeVisible()
          await expectTargetSize(panel.getByRole('button', { name: 'Retry', exact: true }), `Retry (${state}) at ${width}px`)
          await expectTargetSize(panel.getByRole('button', { name: 'Dismiss', exact: true }), `Dismiss (${state}) at ${width}px`)
        } else if (script === 'reply-failed') {
          await expect(panelText(panel, COMPOSER_COPY.replyFailed)).toBeVisible()
        } else {
          await expect(panelText(panel, COMPOSER_COPY.streamLost)).toBeVisible()
        }
        await expectTargetSize(send, `Send (${state}) at ${width}px`)
        await expectNoShellOverflow(page, `${state} ${width}px`)
        await evidenceScreenshot(page, width, shot)
      })
    }
  }

  // The follow-up menu in the real panel, at every signed-in size: inside the message
  // list, no overflow (its chip row scrolls sideways by design), its close and
  // chips at least 24×24, and M1's reason shown with an empty follow-up.
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`follow-up menu open (M1) at ${name} (${width}px)`, async ({ page }) => {
      const { panel } = await openMergeableBranch(page, width, undefined, height)
      await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
      await expectMenuInList(page, `${width}px`)
      const branch = page.getByRole('button', { name: 'Branch', exact: true })
      await expect(branch).toHaveAttribute('aria-disabled', 'true')
      await expect(page.getByText(COMPOSER_COPY.emptyFollowup)).toBeVisible()
      // Review F13 (2): the composer's empty-box line does not stack under the menu's.
      await expect(panel.getByText(COMPOSER_COPY.empty, { exact: true })).toBeHidden()

      await expectTargetSize(page.getByRole('button', { name: 'Close selection menu' }), `menu close at ${width}px`)
      const chips = followupMenu(page).getByRole('button', { name: /\?$/ })
      for (let index = 0; index < (await chips.count()); index += 1) {
        const chip = chips.nth(index)
        // A chip scrolled out of the row is still a 24px-tall target; its width is measured where it shows.
        const box = await chip.boundingBox()
        expect(box?.height ?? 0, `chip ${index + 1} height at ${width}px`).toBeGreaterThanOrEqual(24)
        expect(box?.width ?? 0, `chip ${index + 1} width at ${width}px`).toBeGreaterThanOrEqual(24)
      }
      // Branch's own markup is A11e's: measured and recorded, not asserted here.
      const branchBox = await branch.boundingBox()
      test.info().annotations.push({
        type: 'measured',
        description: `menu Branch at ${width}px: ${Math.round(branchBox?.width ?? 0)}×${Math.round(branchBox?.height ?? 0)}`,
      })
      await expectNoShellOverflowWithMenu(page, `follow-up menu open ${width}px`)
      await evidenceScreenshot(page, width, 'a11d-followup-menu')

      // Closed, the composer's line is back under the empty box.
      await page.getByRole('button', { name: 'Close selection menu' }).click()
      await expect(panel.getByText(COMPOSER_COPY.empty, { exact: true })).toBeVisible()
    })
  }

  test('focus after a send from Send returns to the box, never the page; a refused Send keeps focus (H4)', async ({
    page,
  }) => {
    const { panel, composer, send } = await openBranchWithTurn(page, 1440, 'hold')
    await composer.fill(A11D_QUESTION)
    await composer.focus()
    await page.keyboard.press('Tab')
    await expect(send).toBeFocused()

    await page.keyboard.press('Enter')

    await expect(send).toHaveAttribute('aria-busy', 'true')
    await expect(composer).toBeFocused()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)

    // C4: Send is busy, still focusable; activating it refuses and focus stays on it.
    await composer.fill('A second question')
    await page.keyboard.press('Tab')
    await expect(send).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(send).toBeFocused()
    await expect(panel.getByRole('alert', { name: 'Conversation alerts' })).toHaveText(COMPOSER_COPY.replyInFlight)
    await expect(composer).toHaveValue('A second question')

    // C2: an empty box; Send says why and keeps focus when activated (never natively disabled).
    await composer.fill('')
    await page.keyboard.press('Tab')
    await expect(send).toBeFocused()
    await page.keyboard.press('Space')
    await expect(send).toBeFocused()
  })

  test('target sizes: the reply and inherited controls, Send, the load Retry (24×24)', async ({ page }) => {
    test.setTimeout(90_000)
    await page.clock.install()
    for (const width of [390, 1440]) {
      const { panel, send } = await openBranchWithTurn(page, width, 'generating')
      await expectTargetSize(panel.getByRole('button', { name: 'Branch from this reply', exact: true }), `Branch from this reply at ${width}px`)
      await expectTargetSize(panel.getByRole('button', { name: /^Inherited history/ }), `inherited toggle at ${width}px`)
      await expectTargetSize(send, `Send (C2) at ${width}px`)
      await page.unrouteAll({ behavior: 'ignoreErrors' })

      const failed = await openBranchWithTurn(page, width, 'generating', { loadFails: true })
      await runOutRetries(page, panelText(failed.panel, /^Failed to load messages:/), 'the conversation gave up and named the failure')
      await expectTargetSize(failed.panel.getByRole('button', { name: 'Retry', exact: true }), `load Retry at ${width}px`)
      await expectNoShellOverflow(page, `load failed (C1) ${width}px`)
      await evidenceScreenshot(page, width, 'a11d-c1-load-failed')
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  })

  // A12/3 (spec M3e): C1, the conversation's load failure, at every signed-in
  // size. The combined case above keeps its 390 and 1440 target sizes.
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`load failed (C1) at ${name} (${width}px)`, async ({ page }) => {
      await page.clock.install()
      const failed = await openBranchWithTurn(page, width, 'generating', { loadFails: true, height })
      await runOutRetries(page, panelText(failed.panel, /^Failed to load messages:/), 'the conversation gave up and named the failure')
      await expectTargetSize(failed.panel.getByRole('button', { name: 'Retry', exact: true }), `load Retry at ${name}`)
      await expectNoShellOverflow(page, `load failed (C1) ${name} ${width} × ${height}`)
      await evidenceScreenshot(page, width, 'a12-c1-load-failed')
    })
  }

  test('contrast: the new captions and notes clear 4.5:1 (WCAG 1.4.3)', async ({ page }) => {
    test.setTimeout(90_000)
    const idle = await openBranchWithTurn(page, 1440, 'reply-failed')
    await expectContrast(panelText(idle.panel, /^Branched from “/), 'branch-point row')
    await expectContrast(idle.panel.getByRole('button', { name: /^Inherited history/ }), 'inherited-history toggle')
    await expectContrast(panelText(idle.panel, 'Start from the value a team gets'), 'inherited reply text')
    await expectContrast(panelText(idle.panel, COMPOSER_COPY.empty), "Send's reason (C2)")
    // Hidden until hover on every reply (r1-20): measured revealed, under the pointer.
    const replyControl = idle.panel.getByRole('button', { name: 'Branch from this reply', exact: true })
    await replyControl.hover()
    await expect(replyControl).toHaveCSS('opacity', '1')
    await expectContrast(replyControl, 'Branch from this reply')

    await idle.composer.fill(A11D_QUESTION)
    await idle.composer.press('Enter')
    await expectContrast(panelText(idle.panel, COMPOSER_COPY.replyFailed), 'reply-failed note (C7)')

    await idle.panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
    await expectContrast(page.getByText(COMPOSER_COPY.emptyFollowup), "menu Branch's reason (M1)")
    await expectContrast(followupMenu(page).getByRole('button', { name: /\?$/ }).first(), 'suggestion chip')
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    const failed = await openBranchWithTurn(page, 1440, 'send-failed')
    await failed.composer.fill(A11D_QUESTION)
    await failed.composer.press('Enter')
    await expectContrast(panelText(failed.panel, COMPOSER_COPY.notSent), '"Not sent" (C6)')
    await expectContrast(panelText(failed.panel, /^Couldn't send/), 'status line (C6)')
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    const held = await openBranchWithTurn(page, 1440, 'hold')
    await held.composer.fill(A11D_QUESTION)
    await held.composer.press('Enter')
    await expectContrast(panelText(held.panel, /^Sending…/), 'status line (C4)')
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    const lost = await openBranchWithTurn(page, 1440, 'stream-lost')
    await lost.composer.fill(A11D_QUESTION)
    await lost.composer.press('Enter')
    await expectContrast(panelText(lost.panel, COMPOSER_COPY.streamLost), 'status line (C13)')
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    await page.clock.install()
    const loadFailed = await openBranchWithTurn(page, 1440, 'hold', { loadFails: true })
    await runOutRetries(page, panelText(loadFailed.panel, /^Failed to load messages:/), 'the conversation gave up and named the failure')
    await expectContrast(panelText(loadFailed.panel, /^Failed to load messages:/), 'load failure (C1)')
  })

  // Review F4: the threshold must not remove the conclusion from the default
  // layout (A11a showed it there). The default 560px docked panel's header
  // content box is about 527px, so it clears 32rem (512px).
  test('header: the conclusion shows in the default docked panel at 1440', async ({ page }) => {
    const { panel } = await openMergeableBranch(page, 1440)
    const panelWidth = (await panel.boundingBox())?.width ?? 0
    expect(panelWidth, 'default docked width').toBeGreaterThanOrEqual(550)
    expect(panelWidth, 'default docked width').toBeLessThanOrEqual(570)
    const conclusion = panel.locator('header').locator('p[title]')
    await expect(conclusion, 'conclusion at the default docked width').toBeVisible()
    await expectNoShellOverflow(page, 'header at the default docked width')
  })

  // Walk W1: a whole-reply branch takes the reply's opening words as its topic,
  // so most branch topics are long. Beside Merge (or Generating…, or Cancel
  // merge) and Close, the long topic once left the conclusion 0px wide:
  // invisible, yet still read by a screen reader. Whenever it shows, both it
  // and the topic keep a readable width.
  test('header: a long branch topic leaves the conclusion a usable width beside the merge controls at 1440', async ({
    page,
  }) => {
    const LONG_TOPIC = 'Starting now can work if you keep the first release small and protect the time to make it'
    const backend = createMergeFixtures()
    const nodesByWorkspace = backend.fixtures.nodesByWorkspace
    backend.fixtures.nodesByWorkspace = (input) =>
      (nodesByWorkspace(input) as Array<{ id: string; title: string }>).map((node) =>
        node.id === 'n-branch' ? { ...node, title: LONG_TOPIC } : node,
      )
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: backend.fixtures })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    const tree = page.getByRole('tree', { name: 'Discussion tree' })
    await tree.getByRole('button', { name: `Open ${LONG_TOPIC}` }).click()
    const panel = page.getByRole('region', { name: 'Conversation' })
    await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
    const header = panel.locator('header')
    const topic = header.getByRole('heading', { level: 2, name: LONG_TOPIC })
    const conclusion = header.locator('p[title]')

    const expectBothReadable = async (state: string) => {
      await expect(conclusion, `conclusion beside ${state}`).toBeVisible()
      const conclusionWidth = (await conclusion.boundingBox())?.width ?? 0
      const topicWidth = (await topic.boundingBox())?.width ?? 0
      expect(conclusionWidth, `conclusion width beside ${state}`).toBeGreaterThanOrEqual(120)
      expect(topicWidth, `topic width beside ${state}`).toBeGreaterThanOrEqual(120)
      await expectNoShellOverflow(page, `header beside ${state}`)
    }

    const merge = panel.getByRole('button', MERGE_BUTTON)
    await expect(merge).toHaveText('Merge')
    await expectBothReadable('Merge')

    const release = backend.hold('initiateNodeMerge')
    await merge.click()
    await expect(merge).toHaveText('Generating…')
    await expectBothReadable('Generating…')

    release()
    await expect(panel.getByRole('button', CANCEL_MERGE_BUTTON)).toBeVisible()
    await expectBothReadable('Cancel merge')
  })

  // R1-7: the conclusion shows only when the header is at least 32rem wide,
  // whatever the viewport. At lg, docked at ~400px and at 300px, it is hidden
  // and the topic is never narrower than it; fullscreen at lg shows it.
  test('header: the conclusion follows the header width, not the viewport (docked 400 and 300 at lg)', async ({
    page,
  }) => {
    const { panel } = await openMergeableBranch(page, LG)
    const header = panel.locator('header')
    const topic = header.getByRole('heading', { level: 2 })
    const conclusion = header.locator('p[title]')
    for (const target of [400, 300]) {
      const width = await resizePanelTo(page, target)
      expect(width, `docked width for ${target}`).toBeLessThanOrEqual(target)
      await expect(conclusion, `conclusion at a ${width}px docked panel`).toBeHidden()
      const topicBox = await topic.boundingBox()
      const conclusionWidth = (await conclusion.boundingBox())?.width ?? 0
      expect(topicBox?.width ?? 0, `topic box at ${width}px`).toBeGreaterThanOrEqual(conclusionWidth)
      await expectNoShellOverflow(page, `header at a ${width}px docked panel`)
    }
    await panel.getByRole('button', { name: 'Toggle fullscreen conversation panel' }).click()
    await expect(conclusion, 'conclusion in a fullscreen panel at lg').toBeVisible()
  })
})

// R3 (A12a rebased onto A11d): A11d's composer states, refusal and header
// conclusion inside A12a's narrow regions. Each state holds the region model
// and survives a move to the tree and back.
test.describe('A11d conversation inside the narrow regions (A12a)', () => {
  const NARROW_STATES: Array<{ script: TurnScript; text: string }> = [
    { script: 'send-failed', text: COMPOSER_COPY.notSent },
    { script: 'reply-failed', text: COMPOSER_COPY.replyFailed },
    { script: 'stream-lost', text: COMPOSER_COPY.streamLost },
  ]
  for (const { script, text } of NARROW_STATES) {
    test(`${script} at 390: one region, and the status line survives ‹ Tree and Conversation ›`, async ({ page }) => {
      const { panel, composer } = await openBranchWithTurn(page, 390, script)
      await composer.fill(A11D_QUESTION)
      await composer.press('Enter')
      await expect(panelText(panel, text)).toBeVisible()
      await expectRegionModel(page, 'conversation', `390px, ${script}`)
      await expectNoShellOverflow(page, `${script} 390px`)

      await page.getByRole('button', BAR_TO_TREE).click()
      await expectRegionModel(page, 'tree', `390px, ${script}, in the tree`)
      await page.getByRole('button', BAR_TO_CONVERSATION).click()
      await expectRegionModel(page, 'conversation', `390px, ${script}, back`)
      await expect(panelText(panel, text), `${script} after the round trip`).toBeVisible()
      await expectNoShellOverflow(page, `${script} 390px, back`)
    })
  }

  test('a refused Send at 390 keeps focus and its alert; the held send survives ‹ Tree and Conversation ›', async ({
    page,
  }) => {
    const { panel, composer, send } = await openBranchWithTurn(page, 390, 'hold')
    await composer.fill(A11D_QUESTION)
    await composer.press('Enter')
    await expect(send).toHaveAttribute('aria-busy', 'true')

    await composer.fill('A second question')
    await send.focus()
    await page.keyboard.press('Enter')
    await expect(send).toBeFocused()
    await expect(panel.getByRole('alert', { name: 'Conversation alerts' })).toHaveText(COMPOSER_COPY.replyInFlight)
    await expectRegionModel(page, 'conversation', '390px, refused Send')

    await page.getByRole('button', BAR_TO_TREE).click()
    await expectRegionModel(page, 'tree', '390px, refused Send, in the tree')
    await page.getByRole('button', BAR_TO_CONVERSATION).click()
    await expectRegionModel(page, 'conversation', '390px, refused Send, back')
    await expect(send, 'the held send after the round trip').toHaveAttribute('aria-busy', 'true')
    await expect(panelText(panel, /^Sending…/)).toBeVisible()
    await expect(composer).toHaveValue('A second question')
  })

  // The header conclusion follows the region's width: hidden in a 390px
  // region (under 32rem), shown with at least 8rem in a 768px one.
  for (const { width, shows } of [
    { width: 390, shows: false },
    { width: 768, shows: true },
  ]) {
    test(`header conclusion in the ${width}px conversation region: ${shows ? 'shown' : 'hidden'}`, async ({ page }) => {
      const { panel } = await openMergeableBranch(page, width)
      await expectRegionModel(page, 'conversation', `${width}px, header`)
      const header = panel.locator('header')
      const conclusion = header.locator('p[title]')
      await expect(header.getByRole('button', { name: 'Toggle fullscreen conversation panel' })).toHaveCount(0)
      if (shows) {
        await expect(conclusion).toBeVisible()
        expect((await conclusion.boundingBox())?.width ?? 0, `conclusion width at ${width}px`).toBeGreaterThanOrEqual(128)
        expect(
          (await header.getByRole('heading', { level: 2 }).boundingBox())?.width ?? 0,
          `topic width at ${width}px`,
        ).toBeGreaterThanOrEqual(120)
      } else {
        await expect(conclusion).toBeHidden()
      }
      await expectNoShellOverflow(page, `header at ${width}px`)
    })
  }
})

test.describe('reflow contract (ADR-0004) — guided first run (A09)', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    test(`welcome (W0) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { guidance: 'fresh' })
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      const welcome = page.getByRole('region', { name: /opening or creating a workspace/i })
      await expect(welcome.getByRole('heading', { level: 1 })).toBeVisible()
      // Try guided example leads, New blank workspace follows, the other examples sit below.
      const actions = welcome.getByRole('button')
      await expect(actions.nth(0)).toHaveText('Try guided example')
      await expect(actions.nth(1)).toHaveText('New blank workspace')
      await expect(welcome.getByText('Or start from another example', { exact: true })).toBeVisible()
      await expect(welcome.getByRole('button', { name: 'Guided example', exact: true })).toHaveCount(0)
      expect(await actions.count(), 'the other examples render below').toBeGreaterThan(2)
      for (const action of await actions.all()) {
        await expectTargetSize(action, `${await action.textContent()} at ${width}px`)
      }
      // No workspace, no guide: the strip and its live region are mounted and empty,
      // and the empty strip is no landmark (A13 stage 2).
      await expect(guideStripOf(page)).toBeAttached()
      await expect(guideStripOf(page).getByRole('button')).toHaveCount(0)
      await expect(guideRegionOf(page)).toHaveCount(0)
      await expect(page.getByRole('status', GUIDE_LIVE_REGION)).toHaveText('')
      await expectGuideLiveRegion(page)

      await expectNoShellOverflow(page, `welcome (W0) ${width}px`)
      await evidenceScreenshot(page, width, 'w0-welcome')
    })

    test(`first-run offer (G0) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED_INTRO, fixtures: TREE_FIXTURES, guidance: 'fresh' })
      await page.setViewportSize({ width, height })
      await expectViewport(page, { width, height })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      const guide = guideRegionOf(page)
      await expect(guide).toBeVisible()
      await expect(guide.getByText(OFFER_TEXT, { exact: true })).toBeVisible()
      await expect(guideButtons(page)).toHaveText([
        GUIDE_ACTION_LABELS['try-guided-example'],
        GUIDE_ACTION_LABELS['new-blank-workspace'],
        GUIDE_ACTION_LABELS['not-now'],
      ])
      // The workspace under the offer is the populated intro tree, not the welcome.
      // At narrow the landing is the list, under the strip; the tree is one tap away.
      await toTree(page, width, INTRO_ROW)
      await expect(page.getByRole('tree', { name: 'Discussion tree' }).getByRole('treeitem')).toHaveCount(
        VISIBLE_CARD_COUNT,
      )
      await expect(page.getByRole('status', GUIDE_LIVE_REGION)).toHaveText('')

      await expectGuideStrip(page, width, `offer ${width}px`)
      await expectNoShellOverflow(page, `first-run offer (G0) ${width}px`)
      await evidenceScreenshot(page, width, 'g0-offer')
    })

    test(`guide off-path (O1), then step 1 Branch at ${name} (${width}px)`, async ({ page }) => {
      const { tree, panel } = await openGuidedExample(page, width, 1, { height })
      await measureOffPathThenReturn(page, width, 1, 'open-main-topic', 'o1-off-path')

      await expectGuideAtStep(page, 1)
      await expect(guideStepTextOf(page)).toContainText(PRODUCT_LABELS.BRANCH_FROM_REPLY)
      await expect(guideButtons(page)).toHaveText([GUIDE_ACTION_LABELS['hide-guide']])
      await readInTree(page, width, () =>
        expect(tree.getByRole('treeitem', { name: GUIDED_ROOT_TITLE })).toHaveAttribute('aria-selected', 'true'),
      )
      await expect(panel.getByRole('heading', { name: GUIDED_ROOT_TITLE })).toBeVisible()
      await expect(
        panel.getByRole('button', { name: PRODUCT_LABELS.BRANCH_FROM_REPLY, exact: true }).last(),
      ).toBeAttached()

      await expectGuideStrip(page, width, `step 1 ${width}px`)
      await expectNoShellOverflow(page, `guide step 1 ${width}px`)
      await evidenceScreenshot(page, width, 'step1-branch')
    })

    test(`guide off-path (O2), then step 2 Explore at ${name} (${width}px)`, async ({ page }) => {
      const { tree, panel } = await openGuidedExample(page, width, 2, { height })
      await measureOffPathThenReturn(page, width, 2, 'open-branch', 'o2-off-path')

      await expectGuideAtStep(page, 2)
      await expect(guideStepTextOf(page)).toContainText(PRODUCT_LABELS.MERGE)
      await readInTree(page, width, () =>
        expect(tree.getByRole('treeitem', { name: GUIDED_BRANCH_TITLE })).toHaveAttribute('aria-selected', 'true'),
      )
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expect(panel.getByRole('button', MERGE_BUTTON)).toBeVisible()

      await expectGuideStrip(page, width, `step 2 ${width}px`)
      await expectNoShellOverflow(page, `guide step 2 ${width}px`)
      await evidenceScreenshot(page, width, 'step2-explore')
    })

    test(`guide off-path (O2), then step 3 Approve at ${name} (${width}px)`, async ({ page }) => {
      const { tree, panel } = await openGuidedExample(page, width, 3, { height })
      await measureOffPathThenReturn(page, width, 3, 'open-branch', 'o2-off-path-approve')

      await expectGuideAtStep(page, 3)
      await expect(guideStepTextOf(page)).toContainText(PRODUCT_LABELS.APPROVE)
      await readInTree(page, width, () =>
        expect(tree.getByRole('treeitem', { name: GUIDED_BRANCH_TITLE })).toHaveAccessibleDescription(/Needs Approval/),
      )
      await expect(panel.getByRole('group', PROPOSAL_CARD).getByRole('button', APPROVE_BUTTON)).toBeVisible()

      await expectGuideStrip(page, width, `step 3 ${width}px`)
      await expectNoShellOverflow(page, `guide step 3 ${width}px`)
      await evidenceScreenshot(page, width, 'step3-approve')
    })

    test(`guide off-path (O3), then the completion card and the Done chip at ${name} (${width}px)`, async ({
      page,
    }) => {
      const { tree, panel } = await openGuidedExample(page, width, 4, { height })
      await measureOffPathThenReturn(page, width, 4, 'open-main-topic', 'o3-off-path')

      // Completion (step 4 on the main topic), recorded the moment it is reached.
      await expectGuideAtStep(page, 4)
      await expect(guideStepTextOf(page)).toContainText(PRODUCT_LABELS.ARRIVAL_MARK)
      await expect(guideButtons(page)).toHaveText([
        GUIDE_ACTION_LABELS['hide-guide'],
        GUIDE_ACTION_LABELS['continue-on-your-own'],
        GUIDE_ACTION_LABELS['start-fresh-example'],
      ])
      await readInTree(page, width, () =>
        expect(tree.getByRole('treeitem', { name: GUIDED_BRANCH_TITLE })).toHaveAccessibleDescription(/Merged/),
      )
      await expect(panel.getByRole('heading', { name: GUIDED_ROOT_TITLE })).toBeVisible()
      await expect.poll(async () => (await readStoredGuidance(page))?.status).toBe('completed')

      await expectGuideStrip(page, width, `completion ${width}px`)
      await expectNoShellOverflow(page, `guide completion ${width}px`)
      await evidenceScreenshot(page, width, 'step4-completion')

      // Hidden after finishing: the chip reads Done, focus on Show guide.
      await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['hide-guide'], exact: true }).click()
      await expect(guideRegionOf(page).getByText(chipText('Resume', 4, true), { exact: true })).toBeVisible()
      await expect(guideButtons(page)).toHaveText([GUIDE_ACTION_LABELS['show-guide'], GUIDE_ACTION_LABELS['end-guide']])
      await expect(
        guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['show-guide'], exact: true }),
      ).toBeFocused()

      await expectGuideStrip(page, width, `Done chip ${width}px`)
      await expectNoShellOverflow(page, `guide Done chip ${width}px`)
      await evidenceScreenshot(page, width, 'chip-done')
    })

    test(`guide hidden to the chip at ${name} (${width}px)`, async ({ page }) => {
      await openGuidedExample(page, width, 2, { collapsed: true, height })

      await expect(guideRegionOf(page).getByText(chipText('Explore', 2, false), { exact: true })).toBeVisible()
      await expect(guideButtons(page)).toHaveText([GUIDE_ACTION_LABELS['show-guide'], GUIDE_ACTION_LABELS['end-guide']])
      await expect(guideRegionOf(page).getByRole('list', { name: 'Guide steps' })).toHaveCount(0)
      await expect(page.getByRole('status', GUIDE_LIVE_REGION)).toHaveText('')

      await expectGuideStrip(page, width, `chip ${width}px`)
      await expectNoShellOverflow(page, `guide chip ${width}px`)
      await evidenceScreenshot(page, width, 'chip-explore')

      // Show guide expands it again where the user is (off the path: nothing open), focus on its line.
      await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['show-guide'], exact: true }).click()
      await expect(guideStepTextOf(page)).toBeFocused()
      await expectGuideAtStep(page, 2)
      expect((await readStoredGuidance(page))?.collapsed).toBe(false)
    })
  }
})

/**
 * A11d, A09 R1 item 16 (owner, 2026-10-04) and r1-20 (owner, 2026-10-06):
 * one "Branch from this reply" per reply, hidden until hover on every reply,
 * the last one too; hover or keyboard focus within the reply reveals it.
 * Hidden by opacity only, so the control keeps its name, its box and its
 * place in the Tab order. A device with a touchscreen always shows it. The
 * guided example's root has two replies, so it is the case under test.
 */
test.describe('"Branch from this reply" reveal (A11d; A09 R1 item 16)', () => {
  for (const width of [1440, 390]) {
    test(`one control per reply; hover and Tab reveal each reply's, the last one's too, at ${width}px`, async ({ page }) => {
      const { panel } = await openGuidedExample(page, width, 1)
      // The guide's way back opens the root, as step 1's own case does.
      await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['open-main-topic'], exact: true }).click()
      await expect(panel.getByRole('heading', { name: GUIDED_ROOT_TITLE })).toBeVisible()
      const branchName = { name: PRODUCT_LABELS.BRANCH_FROM_REPLY, exact: true } as const

      // One control per reply, under the A09 name the guide and the journey use.
      const rows = panel.locator('[data-reply-id]')
      await expect(rows).toHaveCount(2)
      for (const row of await rows.all()) {
        await expect(row.getByRole('button')).toHaveCount(1)
        await expect(row.getByRole('button', branchName)).toHaveCount(1)
      }
      const [earlierRow, lastRow] = [rows.first(), rows.last()]
      const earlier = earlierRow.getByRole('button', branchName)
      // A09's locator (the guide's step 1 and the journey): the last control by name is the last reply's.
      const last = panel.getByRole('button', branchName).last()
      expect(await last.evaluate((el) => el.closest('[data-reply-id]')?.getAttribute('data-reply-id'))).toBe(
        await lastRow.getAttribute('data-reply-id'),
      )

      // At rest, the pointer off the replies: neither control shows, the last one included.
      await panel.getByRole('heading', { name: GUIDED_ROOT_TITLE }).hover()
      await expect(earlier).toHaveCSS('opacity', '0')
      await expect(last).toHaveCSS('opacity', '0')
      // Hidden by opacity only: still laid out, a 24×24 target, and in the accessibility tree.
      for (const control of [earlier, last]) {
        await expect(control).toBeVisible()
        await expectTargetSize(control, `hidden Branch from this reply at ${width}px`)
      }

      // Hover reveals each reply's own; moving away hides it again.
      await lastRow.locator('p').first().hover()
      await expect(last).toHaveCSS('opacity', '1')
      await expect(earlier).toHaveCSS('opacity', '0')
      await expectContrast(last, `revealed last Branch from this reply at ${width}px`)
      await earlierRow.locator('p').first().hover()
      await expect(earlier).toHaveCSS('opacity', '1')
      await expect(last).toHaveCSS('opacity', '0')
      await expectContrast(earlier, `revealed Branch from this reply at ${width}px`)
      await panel.getByRole('heading', { name: GUIDED_ROOT_TITLE }).hover()
      await expect(earlier).toHaveCSS('opacity', '0')

      // Tab reveals each, with the focus ring: from the box, walk back by keyboard to the last, then the earlier.
      await panel.getByRole('textbox', { name: 'Message' }).focus()
      for (const control of [last, earlier]) {
        for (let presses = 0; presses < 12; presses += 1) {
          if (await control.evaluate((el) => el === document.activeElement)) break
          await page.keyboard.press('Shift+Tab')
        }
        await expect(control).toBeFocused()
        await expect(control).toHaveCSS('opacity', '1')
        expect(await control.evaluate((el) => getComputedStyle(el).boxShadow), 'focus ring').not.toBe('none')
      }
      await evidenceScreenshot(page, width, 'a11d-branch-reveal-focus')

      // Enter on the revealed control opens the follow-up menu.
      await page.keyboard.press('Enter')
      await expect(page.getByRole('button', { name: 'Close selection menu' })).toBeVisible()
    })
  }

  // A hybrid device: the primary pointer hovers (a trackpad), the screen is
  // touch (walk W2, review F16-1); `hover: none` misses it. Chromium cannot
  // emulate that pair (`hasTouch` makes the primary pointer coarse too, and
  // CDP's media emulation ignores `any-pointer`), so the page's own
  // `(any-pointer: coarse)` rules are applied as if the query matched.
  test('a device with a touchscreen beside a hovering pointer shows every control at 1440px', async ({ page }) => {
    const { panel } = await openGuidedExample(page, 1440, 1)
    await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['open-main-topic'], exact: true }).click()
    await expect(panel.getByRole('heading', { name: GUIDED_ROOT_TITLE })).toBeVisible()
    await panel.getByRole('heading', { name: GUIDED_ROOT_TITLE }).hover()
    const controls = panel.getByRole('button', { name: PRODUCT_LABELS.BRANCH_FROM_REPLY, exact: true })
    await expect(controls).toHaveCount(2)
    for (const control of await controls.all()) await expect(control).toHaveCSS('opacity', '0')

    const applied = await page.evaluate(() => {
      const rules: string[] = []
      const collect = (list: CSSRuleList) => {
        for (const rule of Array.from(list)) {
          if (rule instanceof CSSMediaRule && /any-pointer:\s*coarse/.test(rule.conditionText)) {
            const inner = Array.from(rule.cssRules).map((nested) => nested.cssText).join('\n')
            const parent = rule.parentRule
            rules.push(parent instanceof CSSStyleRule ? `${parent.selectorText} { ${inner} }` : inner)
          } else if ('cssRules' in rule) {
            collect((rule as CSSGroupingRule).cssRules)
          }
        }
      }
      for (const sheet of Array.from(document.styleSheets)) collect(sheet.cssRules)
      const style = document.createElement('style')
      style.textContent = rules.join('\n')
      document.head.append(style)
      return rules.length
    })
    expect(applied, 'the page has (any-pointer: coarse) rules').toBeGreaterThan(0)
    for (const control of await controls.all()) await expect(control).toHaveCSS('opacity', '1')
  })

  // Nothing on a touch screen can hover, so there every reply shows its control.
  test.describe('on a touch device (hover: none)', () => {
    test.use({
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
    })

    test('every reply, the last one too, shows its control at 390px, and a tap on an earlier one opens the menu', async ({ page }) => {
      const { panel } = await openGuidedExample(page, 390, 1)
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches), 'the device reports no hover').toBe(true)
      await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['open-main-topic'], exact: true }).click()
      await expect(panel.getByRole('heading', { name: GUIDED_ROOT_TITLE })).toBeVisible()

      const controls = panel.getByRole('button', { name: PRODUCT_LABELS.BRANCH_FROM_REPLY, exact: true })
      await expect(controls).toHaveCount(2)
      for (const control of await controls.all()) await expect(control).toHaveCSS('opacity', '1')

      await controls.first().tap()
      await expect(page.getByRole('button', { name: 'Close selection menu' })).toBeVisible()
    })
  })
})

test.describe('section deep-links (A06) — scroll and focus, across routes', () => {
  test('a section link on /login lands on /, scrolls to the section and focuses it', async ({
    page,
  }) => {
    // Short viewport so the section is off-screen until scrolled to.
    await page.setViewportSize({ width: 1280, height: 400 })
    await page.goto(PATHS.login)
    await page.waitForLoadState('networkidle')

    // The header lists every section; the footer's own loop is below.
    const target = SECTIONS[SECTIONS.length - 1]
    await page.getByRole('banner').getByRole('link', { name: target.label }).click()

    await expect(page).toHaveURL(new RegExp(`${PATHS.root}#${target.id}$`))
    await expect(page.locator(`#${target.id}`)).toBeFocused()
    // The page scrolled, and the section is inside the viewport. (Not "at the
    // top": the last section on a short page cannot reach it.)
    const { scrollY, top, viewportHeight } = await page.locator(`#${target.id}`).evaluate((el) => ({
      scrollY: window.scrollY,
      top: el.getBoundingClientRect().top,
      viewportHeight: window.innerHeight,
    }))
    expect(scrollY, 'page should have scrolled toward the section').toBeGreaterThan(0)
    expect(top).toBeGreaterThanOrEqual(0)
    expect(top).toBeLessThan(viewportHeight)
  })

  test('a section link on the landing page itself focuses the section', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')

    const target = SECTIONS[0]
    await page.getByRole('contentinfo').getByRole('link', { name: target.label }).click()
    await expect(page.locator(`#${target.id}`)).toBeFocused()
  })
})

test.describe('legal routes (A08b) — reachable from the footer of every surface', () => {
  test('the footer "Privacy" link on / lands on /privacy', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')

    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()

    await expect(page).toHaveURL(new RegExp(`${PATHS.privacy}$`))
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  })
})

test.describe('reflow harness self-check (ADR-0004) — these must be able to fail', () => {
  test('a seeded pinned width is detected as overflow', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 900 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    await page.evaluate(() => {
      const el = document.createElement('div')
      el.id = '__seeded_overflow'
      el.style.width = '1200px'
      el.style.height = '10px'
      document.body.appendChild(el)
    })

    expect(
      await hasHorizontalOverflow(page),
      'harness failed to detect a 1200px element in a 400px viewport — the check is not working',
    ).toBe(true)

    await page.evaluate(() => document.getElementById('__seeded_overflow')?.remove())
    expect(await hasHorizontalOverflow(page)).toBe(false)
  })

  test('the offender reporter names the element it found', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 900 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    await page.evaluate(() => {
      const el = document.createElement('div')
      el.id = '__seeded_named'
      el.className = 'seeded-offender'
      el.style.width = '1200px'
      document.body.appendChild(el)
    })

    expect((await overflowingElements(page)).join(' ')).toContain('seeded-offender')
    await page.evaluate(() => document.getElementById('__seeded_named')?.remove())
  })

  test('a seeded wide element in the open branch is detected as overflow at 390', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await openNode(page, 390, 'Pricing branch')
    const bar = page.getByRole('group', { name: 'Branch provenance' })
    await expect(bar).toBeVisible()
    expect(await shellRegionOverflow(page)).toEqual([])

    await bar.evaluate((el) => {
      const seed = document.createElement('div')
      seed.id = '__seeded_open_node'
      seed.style.width = '1200px'
      seed.style.height = '10px'
      seed.style.flexShrink = '0'
      el.appendChild(seed)
    })

    // Why the shell's regions are measured: the shell clips, so the document never widens.
    expect(await hasHorizontalOverflow(page), 'the signed-in shell is expected to clip at the viewport').toBe(false)
    expect(
      (await shellRegionOverflow(page)).join(' '),
      'harness failed to detect a 1200px element inside the provenance bar at 390px',
    ).toContain('section[Conversation]')

    await page.evaluate(() => document.getElementById('__seeded_open_node')?.remove())
    expect(await shellRegionOverflow(page)).toEqual([])
  })

  // A11d: the conversation cases' overflow check can see a composer that does not wrap.
  test('a seeded wide element in the composer is detected as overflow at 390', async ({ page }) => {
    const { composer } = await openBranchWithTurn(page, 390, 'hold')
    expect(await shellRegionOverflow(page)).toEqual([])

    await composer.evaluate((el) => {
      const seed = document.createElement('div')
      seed.id = '__seeded_composer'
      seed.style.width = '1200px'
      seed.style.height = '10px'
      seed.style.flexShrink = '0'
      el.closest('form')?.appendChild(seed)
    })

    expect(
      (await shellRegionOverflow(page)).join(' '),
      'harness failed to detect a 1200px element inside the composer at 390px',
    ).toContain('section[Conversation]')

    await page.evaluate(() => document.getElementById('__seeded_composer')?.remove())
    expect(await shellRegionOverflow(page)).toEqual([])
  })

  // A12a/5: the region model's assertion can fail. A hidden region painted back on
  // screen, and a region that collapsed to nothing, are both caught.
  const openThenBackToTree = async (page: Page) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await openNode(page, 390, 'Pricing branch')
    await page.getByRole('button', BAR_TO_TREE).click()
    await expectRegionModel(page, 'tree', '390px, before the seed')
  }

  test('a seeded visible hidden region is caught: exactly one region is on screen', async ({ page }) => {
    await openThenBackToTree(page)
    await page.locator('[data-region="conversation"]').evaluate((el) => {
      el.style.visibility = 'visible'
    })

    expect((await readRegionModel(page, 'tree')).visible, 'the seeded region reads as painted').toEqual([
      'conversation',
      'tree',
    ])
    await expect(expectRegionModel(page, 'tree', '390px, seeded', 500), 'the region model must fail').rejects.toThrow()

    await page.locator('[data-region="conversation"]').evaluate((el) => {
      el.style.visibility = ''
    })
    await expectRegionModel(page, 'tree', '390px, seed removed')
  })

  test('a seeded zero-width tree region is caught: the region fills its row', async ({ page }) => {
    await openThenBackToTree(page)
    await page.locator('[data-region="tree"]').evaluate((el) => {
      el.style.flex = 'none'
      el.style.width = '0'
    })

    expect((await readRegionModel(page, 'tree')).fills, 'the seeded region reads as not filling').toBe(false)
    await expect(expectRegionModel(page, 'tree', '390px, seeded', 500), 'the region model must fail').rejects.toThrow()

    await page.locator('[data-region="tree"]').evaluate((el) => {
      el.style.flex = ''
      el.style.width = ''
    })
    await expectRegionModel(page, 'tree', '390px, seed removed')
  })

  // A11c: the merge cases' overflow check can see a merge caption that does not wrap.
  test('a seeded wide element in the merge reason caption is detected as overflow at 390', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: createMergeFixtures().fixtures })
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await openNode(page, 390, LONG_NODE_TITLE)
    const caption = page.getByText("This branch has no recorded branch point, so it can't be merged.", { exact: true })
    await expect(caption).toBeVisible()
    expect(await shellRegionOverflow(page)).toEqual([])

    await caption.evaluate((el) => {
      const seed = document.createElement('span')
      seed.id = '__seeded_merge_caption'
      seed.style.display = 'inline-block'
      seed.style.width = '1200px'
      seed.style.height = '10px'
      el.appendChild(seed)
    })

    expect(
      (await shellRegionOverflow(page)).join(' '),
      'harness failed to detect a 1200px element inside the merge reason caption at 390px',
    ).toContain('section[Conversation]')

    await page.evaluate(() => document.getElementById('__seeded_merge_caption')?.remove())
    expect(await shellRegionOverflow(page)).toEqual([])
  })

  // A09: the guide cases' checks can see a step line that does not wrap.
  test('a seeded wide element in the guide step text is detected as overflow at 390', async ({ page }) => {
    await openGuidedExample(page, 390, 1)
    await guideRegionOf(page).getByRole('button', { name: GUIDE_ACTION_LABELS['open-main-topic'], exact: true }).click()
    const stepText = guideStepTextOf(page)
    await expect(stepText).toBeFocused()
    expect(await shellRegionOverflow(page)).toEqual([])
    expect(await guideTextOverflow(page)).toEqual([])

    await stepText.evaluate((el) => {
      const seed = document.createElement('span')
      seed.id = '__seeded_guide_step'
      seed.style.display = 'inline-block'
      seed.style.width = '1200px'
      seed.style.height = '10px'
      el.appendChild(seed)
    })

    expect(
      (await shellRegionOverflow(page)).join(' '),
      'harness failed to detect a 1200px element inside the guide step text at 390px',
    ).toContain('section[Guide]')
    expect(
      (await guideTextOverflow(page)).join(' '),
      'the guide text check failed to see a step line running past the strip at 390px',
    ).toContain('p "')

    await page.evaluate(() => document.getElementById('__seeded_guide_step')?.remove())
    expect(await shellRegionOverflow(page)).toEqual([])
    expect(await guideTextOverflow(page)).toEqual([])
  })

  // A12/3: the legibility check can see a scaled canvas.
  test('a seeded scale(0.5) on the tree canvas is caught by the legibility check at 360', async ({ page }) => {
    await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
    await page.setViewportSize({ width: 360, height: 800 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')
    await toTree(page, 360)
    expect(await treeLegibilityOffenders(page)).toEqual([])

    await page.locator('[data-region="tree"]').evaluate((el) => {
      el.style.transform = 'scale(0.5)'
    })
    const found = (await treeLegibilityOffenders(page)).join(' | ')
    expect(found, 'the legibility check must see the scaled region').toContain('scaled by transform (0.5, 0.5)')
    expect(found, 'and the narrowed card').toMatch(/a card is \d+px wide, under 15rem/)
  })

  // A12/2: the overlay, reachability and region-row assertions can fail. Each
  // seeded violation runs at 360 × 800 and at 200% zoom's real 720 × 450, and
  // each asserts the error names its offender, so a failure for another reason
  // cannot pass.
  for (const size of [
    { width: 360, height: 800 },
    { width: 720, height: 450 },
  ]) {
    const at = `${size.width} × ${size.height}`

    /** Signs in on the populated tree at `size`; at narrow the landing is the workspace list. */
    const signInAt = async (page: Page) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize(size)
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
    }

    /** The scan's error text, or '' when it passes. */
    const scanError = (page: Page, region: string, label: string, opts?: { treeCanvas?: boolean }) =>
      expectReachableTargets(page, page.locator(region), label, opts).then(
        () => '',
        (error: Error) => error.message,
      )

    /**
     * A point in `region`'s visible box at least `clear` px from every control,
     * for a seeded target that must meet nothing else.
     */
    const freeSpot = (page: Page, region: string, clear: number) =>
      page.locator(region).evaluate((root, clear) => {
        const view = root.getBoundingClientRect()
        // The scan's own target set (TARGET_SELECTOR in support/reflow.ts), not every [role]: a
        // landmark or the tree itself covers the region and would leave no room anywhere.
        const targets = [
          ...root.ownerDocument.querySelectorAll(
            'button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="treeitem"], [role="switch"], [role="checkbox"], input, textarea, select',
          ),
        ]
          .map((el) => el.getBoundingClientRect())
          .filter((box) => box.width > 0 && box.height > 0)
        const gap = (x: number, y: number, box: DOMRect) =>
          Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom))
        const bottom = Math.min(view.bottom, document.documentElement.clientHeight) - clear
        const right = Math.min(view.right, document.documentElement.clientWidth) - clear
        for (let y = view.top + clear; y <= bottom; y += 8) {
          for (let x = view.left + clear; x <= right; x += 8) {
            if (targets.every((box) => gap(x, y, box) >= clear)) return { x: Math.round(x), y: Math.round(y) }
          }
        }
        throw new Error('no free spot in the region for the seeded target')
      }, clear)

    for (const { axis, translate, side } of [
      { axis: 'horizontal', translate: '100vw 0', side: 'right' },
      { axis: 'vertical', translate: '0 100vh', side: 'bottom' },
    ]) {
      test(`a seeded open sidebar overlay pushed off screen (${axis}) is caught at ${at}`, async ({ page }) => {
        await signInAt(page)
        await page.getByRole('button', { name: 'E2E reviewer, account menu' }).click()
        const menu = page.getByRole('menu')
        await expect(menu).toBeVisible()
        await expectOverlayInViewport(menu, `account menu at ${at}`)

        await menu.evaluate((el, value) => {
          el.style.translate = value
        }, translate)
        await expect(
          expectOverlayInViewport(menu, `seeded account menu at ${at}`, undefined, { timeout: 500 }),
          'the overlay check must fail',
        ).rejects.toThrow(new RegExp(`past the viewport's ${side} edge by \\d+px`))

        await menu.evaluate((el) => {
          el.style.translate = ''
        })
        await expectOverlayInViewport(menu, `account menu at ${at}, seed removed`)
      })
    }

    test(`a seeded tree-card menu past the tree region's edge is caught only against the region at ${at}`, async ({
      page,
    }) => {
      await signInAt(page)
      await toTree(page, size.width)
      // A region narrower than the viewport, as a docked panel leaves it at lg, and a
      // menu-shaped box in the canvas running past its right edge but not the viewport's.
      await page.getByRole('tree', TREE_LOCATOR).evaluate((tree) => {
        let scroller = tree.parentElement
        while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) {
          scroller = scroller.parentElement
        }
        if (!scroller) throw new Error('the tree has no canvas scroller')
        scroller.dataset.e2e = 'canvas-scroller'
        scroller.style.flex = 'none'
        scroller.style.width = '50%'
        scroller.style.position = 'relative'
        const box = document.createElement('div')
        box.id = '__seeded_tree_menu'
        box.setAttribute('role', 'menu')
        Object.assign(box.style, {
          position: 'absolute',
          top: '8px',
          left: `${scroller.clientWidth - 40}px`,
          width: '8rem',
          height: '5rem',
          background: 'white',
        })
        scroller.appendChild(box)
      })
      const seeded = page.locator('#__seeded_tree_menu')
      const canvas = page.locator('[data-e2e="canvas-scroller"]')

      // Inside the viewport: the viewport alone passes it.
      await expectOverlayInViewport(seeded, `seeded tree menu at ${at}, viewport only`)
      await expect(
        expectOverlayInViewport(seeded, `seeded tree menu at ${at}`, canvas, { timeout: 500 }),
        'the region check must fail',
      ).rejects.toThrow(/past the region's right edge by \d+px/)
    })

    test(`a seeded 20 × 20 control next to another is caught; one spaced 24 px apart is not, at ${at}`, async ({
      page,
    }) => {
      await signInAt(page)
      await toTree(page, size.width)
      const region = '[data-region="tree"]'
      const spot = await freeSpot(page, region, 40)
      const seed = (withNeighbour: boolean) =>
        page.locator(region).evaluate(
          (root, { spot, withNeighbour }) => {
            document.getElementById('__seeded_targets')?.remove()
            const wrap = document.createElement('div')
            wrap.id = '__seeded_targets'
            Object.assign(wrap.style, { position: 'fixed', left: `${spot.x - 10}px`, top: `${spot.y - 10}px`, zIndex: '2147483647' })
            const button = (name: string, px: number, left: number) => {
              const el = document.createElement('button')
              el.setAttribute('aria-label', name)
              Object.assign(el.style, {
                position: 'absolute',
                left: `${left}px`,
                top: '0',
                width: `${px}px`,
                height: `${px}px`,
                padding: '0',
                border: '0',
                background: 'black',
              })
              wrap.appendChild(el)
            }
            button('Seeded small', 20, 0)
            if (withNeighbour) button('Seeded neighbour', 32, 21)
            root.appendChild(wrap)
          },
          { spot, withNeighbour },
        )

      await seed(true)
      expect(
        await scanError(page, region, `seeded 20px control beside another at ${at}`, { treeCanvas: true }),
        'the target scan must name the crowded 20px control',
      ).toMatch(/"Seeded small": [^\n]*under 24 × 24 \(20 × 20\)/)

      await seed(false)
      expect(
        await scanError(page, region, `seeded spaced 20px control at ${at}`, { treeCanvas: true }),
        'WCAG 2.5.8 spacing exception: a lone 20px control with 24 px of room is not an offender',
      ).not.toContain('Seeded small')
    })

    test(`a seeded element painted over Send is caught by the hit test at ${at}`, async ({ page }) => {
      await signInAt(page)
      await openNode(page, size.width, 'Pricing branch')
      const send = page.getByRole('region', PANEL_LOCATOR).getByRole('button', { name: 'Send', exact: true })
      await expect(send).toBeVisible()
      await send.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const cover = document.createElement('div')
        cover.id = '__seeded_cover'
        Object.assign(cover.style, {
          position: 'fixed',
          left: `${box.left - 4}px`,
          top: `${box.top - 4}px`,
          width: `${box.width + 8}px`,
          height: `${box.height + 8}px`,
          zIndex: '2147483647',
          background: 'white',
        })
        document.body.appendChild(cover)
      })
      expect(
        await scanError(page, '[data-region="conversation"]', `seeded cover over Send at ${at}`),
        'the target scan must name the covered Send',
      ).toMatch(/"Send": [^\n]*covered/)
    })

    test(`a seeded control clipped by an overflow-hidden box is caught as not in the viewport at ${at}`, async ({
      page,
    }) => {
      await signInAt(page)
      await openNode(page, size.width, 'Pricing branch')
      const region = '[data-region="conversation"]'
      const spot = await freeSpot(page, region, 8)
      await page.locator(region).evaluate((root, spot) => {
        const clip = document.createElement('div')
        clip.id = '__seeded_clip'
        Object.assign(clip.style, {
          position: 'fixed',
          left: `${spot.x}px`,
          top: `${spot.y}px`,
          width: '3rem',
          height: '2.5rem',
          overflow: 'hidden',
          zIndex: '2147483647',
          background: 'white',
        })
        const spacer = document.createElement('div')
        spacer.style.height = '12rem'
        const button = document.createElement('button')
        button.setAttribute('aria-label', 'Seeded clipped')
        Object.assign(button.style, { display: 'block', width: '2.5rem', height: '2.5rem' })
        clip.append(spacer, button)
        root.appendChild(clip)
      }, spot)
      expect(
        await scanError(page, region, `seeded clipped control at ${at}`),
        'the target scan must name the clipped control',
      ).toMatch(/"Seeded clipped": [^\n]*not wholly in the viewport/)
    })

    test(`a seeded zero-height active region is caught by the region-row check at ${at}`, async ({ page }) => {
      await signInAt(page)
      await toTree(page, size.width)
      await expectRegionRowHeight(page, `tree region at ${at}`)
      await page.locator('[data-region="tree"]').evaluate((el) => {
        Object.assign(el.style, { flex: 'none', height: '0', minHeight: '0' })
      })
      await expect(
        expectRegionRowHeight(page, `seeded tree region at ${at}`, 6, { timeout: 500 }),
        'the region-row check must fail',
      ).rejects.toThrow(/region tree shows 0px of a 96px floor/)
    })
  }
})

test.describe('landing content (A07) — the visual loads and every anchor focuses its section', () => {
  test('the hero image decodes and carries its alt text', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')

    const img = page.getByRole('img', { name: /museum evening hours/i })
    await expect(img).toBeVisible()
    // A broken path renders an alt-text box with naturalWidth 0; this is the assertion that catches it.
    expect(await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  })

  for (const section of SECTIONS) {
    test(`footer link "${section.label}" scrolls to and focuses #${section.id}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 500 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      await page.getByRole('contentinfo').getByRole('link', { name: section.label }).click()
      await expect(page.locator(`#${section.id}`)).toBeFocused()
      const { top, viewportHeight } = await page
        .locator(`#${section.id}`)
        .evaluate((el) => ({ top: el.getBoundingClientRect().top, viewportHeight: window.innerHeight }))
      expect(top).toBeGreaterThanOrEqual(0)
      expect(top).toBeLessThan(viewportHeight)
    })
  }
})

test.describe('identity assets (A08) — the favicon and social image resolve', () => {
  for (const asset of ['/favicon.svg', '/og-image.png', '/icons/apple-touch-icon.png', '/site.webmanifest']) {
    test(`${asset} is served`, async ({ request }) => {
      const response = await request.get(asset)
      expect(response.status()).toBe(200)
    })
  }

  test('the document head declares the description, icon and Open Graph image', async ({ page }) => {
    await page.goto(PATHS.root)
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /branch off an assistant reply/)
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg')
    // Absolute, whatever the origin: scrapers discard relative image URLs.
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /^https?:\/\/[^/]+\/og-image\.png$/)
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', /^https?:\/\/[^/]+\/$/)
  })
})

/**
 * A13 stage 2 (slice 6a; the browser audit's B-01, A11c L9 / A11b L7): the
 * sidebar rows' captions — the summary and "Updated …" — clear 4.5:1 as
 * rendered, on the active row's accent tint and on an inactive row, at 1440
 * and 390. Measured per element with `contrastOf`, so the fix stays pinned in
 * the required run whatever the owner decides about the browser audit.
 */
test.describe('contrast: sidebar row captions (A13 stage 2, A10b)', () => {
  const OTHER = { id: 'e2e-w-other', title: 'Another workspace', summary: 'An inactive row’s summary' }
  for (const width of [1440, 390]) {
    test(`active and inactive row captions clear 4.5:1 at ${width}px`, async ({ page }) => {
      const updatedAt = new Date().toISOString()
      await mockAuthenticated(page, {
        workspaces: POPULATED,
        fixtures: {
          ...TREE_FIXTURES,
          workspacesList: () => [
            { ...POPULATED[0], updatedAt },
            { ...OTHER, updatedAt },
          ],
        },
      })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      const sidebar = page.getByRole('navigation', { name: 'Workspace navigation' })
      const active = sidebar.getByRole('button', { name: new RegExp(`^${POPULATED[0].title}`) })
      const inactive = sidebar.getByRole('button', { name: new RegExp(`^${OTHER.title}`) })
      await expect(active).toHaveAttribute('aria-current', 'true')
      await expect(inactive).not.toHaveAttribute('aria-current', 'true')

      await expectContrast(active.getByText(POPULATED[0].summary!, { exact: true }), `active row summary at ${width}px`)
      await expectContrast(active.getByText('Updated today', { exact: true }), `active row updated at ${width}px`)
      await expectContrast(inactive.getByText(OTHER.summary, { exact: true }), `inactive row summary at ${width}px`)
      await expectContrast(inactive.getByText('Updated today', { exact: true }), `inactive row updated at ${width}px`)
    })
  }
})

/**
 * A13 stage 2 (slice 6b; the browser audit's B-02 and B-03): the link colour
 * (`text-link`, #007e97) clears 4.5:1 on white (4.74:1) but not on a tint — the
 * public footer's and the landing hero's `bg-subtle` (4.36:1) and the
 * session-expired notice's amber tint (4.26:1). Each link on a tint is measured
 * as rendered, at 1440 and 390 (the hero link: B-05, the final flagged run).
 */
test.describe('contrast: links on a tinted background (A13 stage 2, A06 and A10)', () => {
  for (const width of [1440, 390]) {
    test(`the public footer's links clear 4.5:1 at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const footer = page.getByRole('contentinfo')
      const links = await footer.getByRole('link').all()
      expect(links.length, 'the footer has links to measure').toBeGreaterThan(3)
      for (const link of links) {
        await expectContrast(link, `footer link "${(await link.textContent())?.trim()}" at ${width}px`)
      }
    })

    test(`the landing hero's "See how it works" link clears 4.5:1 at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const link = page.getByRole('main').getByRole('link', { name: 'See how it works', exact: true })
      await expectContrast(link, `landing hero link at ${width}px`)
    })

    test(`the session-expired notice's sign-in link clears 4.5:1 at ${width}px`, async ({ page }) => {
      await mockAuthenticated(page, { fixtures: { workspacesList: () => trpcError('Session ended', 'UNAUTHORIZED') } })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      const notice = page.getByRole('status').filter({ hasText: 'Your session expired' })
      await expect(notice).toBeVisible()
      await expectContrast(notice.getByRole('link', { name: 'Sign in', exact: true }), `session notice link at ${width}px`)
    })
  }
})

/**
 * CR-1 (A13 record, R2-7; A13 review L5): the tree canvas's load-failure line
 * (`text-error-default`, #dc2626) is 4.83:1 on the canvas but 4.27:1 where a
 * 1 px grid line (`--color-border-subtle`) crosses a glyph. Measured against
 * every colour the canvas paints behind it, grid lines included, at 1440 and 390.
 */
test.describe('contrast: the tree canvas load failure over its grid (CR-1, A10)', () => {
  for (const width of [1440, 390]) {
    test(`the canvas's load-failure line clears 4.5:1 over the grid at ${width}px`, async ({ page }) => {
      await mockAuthenticated(page, {
        workspaces: POPULATED,
        fixtures: { ...TREE_FIXTURES, nodesByWorkspace: () => trpcError('Network down.') },
      })
      await page.setViewportSize({ width, height: 900 })
      await page.clock.install()
      await page.goto(PATHS.root)
      // Below lg the list is the region shown first (A12a): wait for it, then
      // choose the workspace so the tree region is the one on screen.
      if (isNarrow(width)) {
        await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
        await page.getByRole('button', POPULATED_ROW).click()
        await expectRegionModel(page, 'tree', `${width}px, tree with a load failure`)
      }
      const failure = page.getByText('Failed to load workspace tree: Network down.', { exact: true })
      await runOutRetries(page, failure, 'the tree gave up and named the failure')
      await expectContrast(failure, `canvas load failure at ${width}px`, { overBackgroundImages: true })
    })
  }
})

/**
 * A13 stage 2 (slice 6c; the browser audit's B-04, WCAG 1.4.1): a link inside a
 * sentence is told from its text by more than colour. The terms page's contact
 * link sits in `text-secondary` prose at 2.26:1 against it (axe's
 * `link-in-text-block` needs 3:1), so it carries an underline at rest.
 */
test.describe('links in running text are underlined (A13 stage 2, A08b)', () => {
  for (const width of [1440, 390]) {
    test(`the terms page's contact link is underlined at rest at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.terms)
      await page.waitForLoadState('networkidle')
      const link = page.getByRole('main').getByRole('link', { name: /GitHub issues/ })
      await expect(link).toBeVisible()
      const decoration = await link.evaluate((el) => getComputedStyle(el).textDecorationLine)
      expect(decoration, `terms contact link at ${width}px`).toContain('underline')
    })
  }
})

/**
 * A13 stage 2 (review M2; record B-06, B-07): keyboard focus never rests where
 * a screen reader says nothing. The browser audit leaves two `aria-hidden-focus`
 * classes, disposed as per-element false positives because of what Tab does:
 * - B-06, the follow-up menu: `@floating-ui/react`'s focus guards are
 *   `aria-hidden` and `tabindex=0` by design and pass focus on as it arrives.
 *   The menu is not modal (A11d; its keyboard model is A11e's): Tab from its
 *   last control closes it and lands on "Branch from this reply", Shift+Tab
 *   from its first lands back in the panel, and A11e closes it there (B-09:
 *   focus settled outside closes the menu; focus stays). So each press is
 *   checked until focus leaves the menu, and the first landing outside too.
 * - B-07, the sidebar's Radix menus: while one is open, `hideOthers` hides the
 *   shell, and the menu holds Tab and Shift+Tab, so focus stays in the menu.
 * After every press, focus is on an element (never `body`), not a focus guard,
 * and under no `aria-hidden` ancestor. Required, at 1440 and 390, so a library
 * upgrade that breaks a guard's hand-off or the menu's hold fails here.
 */
type FocusRead = { label: string; body: boolean; guard: boolean; ariaHidden: boolean; inside: boolean }
const readFocus = (page: Page, container: string) =>
  page.evaluate((selector): FocusRead => {
    const active = document.activeElement
    const label = active
      ? `${active.tagName.toLowerCase()} "${active.getAttribute('aria-label') ?? active.getAttribute('placeholder') ?? (active.textContent ?? '').trim().slice(0, 40)}"`
      : 'nothing'
    return {
      label,
      body: active === null || active === document.body,
      guard: active?.matches('[data-floating-ui-focus-guard], [data-radix-focus-guard]') ?? false,
      ariaHidden: active?.closest('[aria-hidden="true"]') != null,
      inside: active?.closest(selector) != null,
    }
  }, container)
const expectSpokenFocus = (read: FocusRead, label: string) => {
  expect(read.body, `${label}: focus is on an element, not body (${read.label})`).toBe(false)
  expect(read.guard, `${label}: focus does not rest on a focus guard (${read.label})`).toBe(false)
  expect(read.ariaHidden, `${label}: focus is under no aria-hidden ancestor (${read.label})`).toBe(false)
}

test.describe('keyboard focus in open menus is never silent (A13 stage 2, review M2)', () => {
  const PRESSES = { followup: 14, sidebar: 6 }
  /** The follow-up menu's popup: the floating-ui portal around its close control. */
  const FOLLOWUP = '[data-floating-ui-portal]'
  const closeMenu = { name: 'Close selection menu' } as const

  for (const width of [1440, 390]) {
    for (const key of ['Tab', 'Shift+Tab'] as const) {
      test(`follow-up menu (B-06), ${key} until focus leaves it, at ${width}px`, async ({ page }) => {
        const { panel } = await openMergeableBranch(page, width)
        await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
        await expect(page.getByRole('button', closeMenu)).toBeVisible()
        await expect(page.getByPlaceholder('Ask a follow-up question to explore this further…')).toBeFocused()
        await expect(page.locator(`${FOLLOWUP} [data-floating-ui-focus-guard]`).first(), 'the guards are rendered').toBeAttached()

        const trail: string[] = []
        let left: FocusRead | null = null
        for (let press = 1; press <= PRESSES.followup && !left; press += 1) {
          await page.keyboard.press(key)
          const read = await readFocus(page, FOLLOWUP)
          trail.push(read.label)
          expectSpokenFocus(read, `${key} ×${press} at ${width}px`)
          if (!read.inside) left = read
        }
        test.info().annotations.push({ type: 'focus trail', description: `${key} at ${width}px: ${trail.join(' → ')}` })
        expect(left, `${key} leaves the non-modal menu within ${PRESSES.followup} presses`).not.toBeNull()
        if (key === 'Tab') {
          // The end guard's hand-off: back to the control that opened the menu, which closes.
          await expect(panel.getByRole('button', { name: 'Branch from this reply', exact: true })).toBeFocused()
          await expect(page.getByRole('button', closeMenu)).toHaveCount(0)
        } else {
          // The start guard's hand-off: the previous control in the panel.
          expect(await panel.evaluate((element) => element.contains(document.activeElement)), 'Shift+Tab lands in the panel').toBe(true)
        }
      })
    }

    test(`sidebar menus (B-07): Tab and Shift+Tab stay in the open menu at ${width}px`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')
      const menus = [
        { label: 'row actions menu', trigger: page.getByRole('button', { name: `Actions for ${POPULATED[0].title}`, exact: true }) },
        { label: 'account menu', trigger: page.getByRole('button', { name: 'E2E reviewer, account menu' }) },
      ]
      for (const { label, trigger } of menus) {
        await trigger.click()
        await expect(page.getByRole('menu')).toBeVisible()
        for (const key of ['Tab', 'Shift+Tab'] as const) {
          for (let press = 1; press <= PRESSES.sidebar; press += 1) {
            await page.keyboard.press(key)
            const read = await readFocus(page, '[role="menu"]')
            const at = `${label}, ${key} ×${press} at ${width}px`
            expectSpokenFocus(read, at)
            expect(read.inside, `${at}: focus stays in the menu (${read.label})`).toBe(true)
            await expect(page.getByRole('menu'), `${at}: the menu stays open`).toBeVisible()
          }
        }
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toHaveCount(0)
      }
    })
  }
})

/**
 * A13 stage 2 (slice 5): the opt-in browser audit can fail, and refuses the
 * wrong axe. Registered only under `A13_BROWSER_AXE=1`, so the required run
 * gains nothing that depends on the install layout (review M6; the owner's
 * o-09: a measurement, not a gate). Not skipped: absent without the flag.
 */
if (BROWSER_AXE) {
  test.describe('browser audit self-check (A13, opt-in) — these must be able to fail', () => {
    test('a low-contrast paragraph is reported as color-contrast (serious)', async ({ page }) => {
      await page.setContent(
        '<!doctype html><html lang="en"><head><title>seeded</title></head><body><main><p style="color:#999;background:#fff">Seeded low-contrast text</p></main></body></html>',
      )
      const { violations } = await auditPage(page)
      const contrast = violations.find((violation) => violation.id === 'color-contrast')
      expect(contrast, 'the audit must report the seeded #999 on #fff (2.85:1)').toBeDefined()
      expect(contrast!.nodes.map((node) => node.target)).toContain('p')
    })

    test(`the resolver refuses the project root's hoisted axe-core; jest-axe's is ${AXE_VERSION}`, async () => {
      expect(resolveAxeScript()).toMatch(/axe\.min\.js$/)
      expect(() => resolveAxeScript(process.cwd())).toThrow(/the audit needs jest-axe's 4\.12\.1/)
    })
  })
}
