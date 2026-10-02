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
 *
 * The seeded cases at the bottom are not ceremony. In ADR-0004's words: "a harness
 * that has never gone red is not evidence." They prove the assertions can fail.
 */
import { expect, test, type Page } from '@playwright/test'

import { PATHS, REFLOW_TARGETS, SECTIONS } from '../src/routePaths'

/** ADR-0004 — Tailwind's default set. `lg` is the product's canonical boundary. */
const BREAKPOINTS = [
  { name: 'sm', width: 640 },
  { name: 'md', width: 768 },
  { name: 'lg', width: 1024 },
  { name: 'xl', width: 1280 },
  { name: 'design', width: 1440 }, // A03's desktop canvas; renders in the xl range
] as const

/**
 * 200% zoom on a 1440px window leaves 720 effective CSS px — below `lg`.
 * Emulated by halving the viewport rather than by a real zoom, because CSS px
 * is what layout responds to and Playwright cannot set browser zoom directly.
 * ADR-0004 records that this narrow state exists whether or not it is designed.
 */
const ZOOM_200_EQUIVALENT = { name: '200% zoom @1440', width: 720 }

/**
 * Verification widths, not breakpoints (A10, round 2 Q4, 2026-09-22): 390 is
 * the phone width the phase verifies at, and it broke a circular "390px
 * integration with A12" clause on three tickets. The Tailwind breakpoint set
 * ADR-0004 fixes is unchanged; this list only adds a measurement.
 */
const VERIFICATION_WIDTHS = [{ name: 'xs', width: 390 }] as const

const ALL_WIDTHS = [...VERIFICATION_WIDTHS, ...BREAKPOINTS, ZOOM_200_EQUIVALENT]

/** Below `lg` the public shell collapses its navigation into the sheet menu. */
const LG = 1024

/** ADR-0004 — no page-level horizontal scrolling at any supported width. */
const hasHorizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const doc = document.documentElement
    // 1px of tolerance: sub-pixel rounding routinely produces a harmless 0.5px.
    return doc.scrollWidth > doc.clientWidth + 1
  })

/** Reports what actually overflowed, so a failure is actionable rather than just red. */
const overflowingElements = (page: Page) =>
  page.evaluate(() => {
    const limit = document.documentElement.clientWidth
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.getBoundingClientRect().right > limit + 1)
      .slice(0, 5)
      .map((el) => {
        const cls = typeof el.className === 'string' ? el.className.slice(0, 60) : ''
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`
      })
  })

const expectNoOverflow = async (page: Page, label: string) => {
  if (await hasHorizontalOverflow(page)) {
    const culprits = await overflowingElements(page)
    throw new Error(
      `Horizontal overflow at ${label}. Widest offenders: ${culprits.join(', ') || 'unknown'}`,
    )
  }
}

/**
 * A11a: the signed-in shell is a viewport-high grid that clips (`overflow:
 * hidden`), so nothing inside it can widen the document — `hasHorizontalOverflow`
 * is green there by construction, whatever the shell contains. Its regions are
 * what scroll or clip instead, so they are measured too: a vertical scroller
 * (the workspace region, the message list, the sidebar) that has grown a
 * sideways scroll, or a labelled region (the tree view, the conversation panel)
 * clipping content off its right edge, is the shell's form of page-level
 * horizontal scrolling. The tree canvas's own scroller is exempt: it is a 2-D
 * canvas and scrolls sideways by design whenever the tree is wider than its region.
 */
const shellRegionOverflow = (page: Page) =>
  page.evaluate(() => {
    const scrollsY = (el: Element) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY)
    let canvasScroller: Element | null = document.querySelector('[role="tree"]')?.parentElement ?? null
    while (canvasScroller && !['auto', 'scroll'].includes(getComputedStyle(canvasScroller).overflowX)) {
      canvasScroller = canvasScroller.parentElement
    }
    const regions = new Set<HTMLElement>([
      ...document.querySelectorAll<HTMLElement>('main, section[aria-label], aside[aria-label]'),
      ...[...document.querySelectorAll<HTMLElement>('body *')].filter(scrollsY),
    ])
    return [...regions]
      .filter((el) => el !== canvasScroller && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => {
        const name = el.getAttribute('aria-label')
        const cls = typeof el.className === 'string' ? el.className.slice(0, 60) : ''
        return `${el.tagName.toLowerCase()}${name ? `[${name}]` : ''}${cls ? `.${cls}` : ''} (${el.scrollWidth} > ${el.clientWidth})`
      })
  })

/** The document check, then the shell's own regions (see `shellRegionOverflow`). */
const expectNoShellOverflow = async (page: Page, label: string) => {
  await expectNoOverflow(page, label)
  const regions = await shellRegionOverflow(page)
  if (regions.length > 0) {
    throw new Error(`Horizontal overflow inside the signed-in shell at ${label}: ${regions.join(', ')}`)
  }
}

/**
 * The signed-in state, without a server. The client asks `GET /auth/me` on
 * bootstrap and `workspacesList` once authenticated; both are answered here.
 * Cross-origin (the API origin differs from Vite's), so the answers carry the
 * CORS headers a credentialed fetch requires.
 */
type MockWorkspace = { id: string; title: string; summary: string | null }

/**
 * A11a: answers per tRPC procedure, keyed by name, each given the call's own
 * input. A procedure with no entry answers `[]`, which every list query the
 * shell issues reads as empty.
 */
type TrpcFixtures = Record<string, (input: unknown) => unknown>

/**
 * The batch's inputs, by position. The client has no transformer, so a GET
 * carries `?input={"0":{…},"1":{…}}`; an entry wrapped as `{ json }` is
 * unwrapped too, the way the jest helper (`src/testing/trpcFetch.ts`) reads it.
 */
const batchInputs = (url: string, postBody: string | null): unknown[] => {
  const raw = postBody ?? new URL(url).searchParams.get('input')
  if (!raw) return []
  const parsed = JSON.parse(raw) as Record<string, unknown>
  return Object.keys(parsed)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => {
      const entry = parsed[key]
      return entry && typeof entry === 'object' && 'json' in entry ? (entry as { json: unknown }).json : entry
    })
}

const mockAuthenticated = async (
  page: Page,
  { workspaces = [] as MockWorkspace[], fixtures = {} as TrpcFixtures } = {},
) => {
  const handlers: TrpcFixtures = { workspacesList: () => workspaces, ...fixtures }
  const cors = (origin: string) => ({
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'content-type': 'application/json',
  })
  const originOf = (url: string) => new URL(url).origin

  await page.route('**/auth/me', (route) => {
    const origin = route.request().headers()['origin'] ?? originOf(route.request().url())
    return route.fulfill({
      status: 200,
      headers: cors(origin),
      body: JSON.stringify({
        authenticated: true,
        user: {
          id: 'e2e-user',
          authUserId: 'e2e-auth-user',
          email: 'e2e@example.com',
          displayName: 'E2E reviewer',
          creditBalance: 100,
        },
      }),
    })
  })

  await page.route('**/trpc/**', (route) => {
    const origin = route.request().headers()['origin'] ?? originOf(route.request().url())
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors(origin) })
    }
    // Batched tRPC call: one result per procedure, in order. `workspacesList`
    // answers with the caller's workspaces (empty by default); a procedure in
    // `fixtures` answers from its handler with that call's input; anything
    // else answers with an empty list, which the canvas renders as "no nodes".
    const url = route.request().url()
    const calls = url.split('/trpc/')[1]?.split('?')[0]?.split(',') ?? ['']
    const inputs = batchInputs(url, route.request().method() === 'POST' ? route.request().postData() : null)
    return route.fulfill({
      status: 200,
      headers: cors(origin),
      body: JSON.stringify(
        calls.map((call, index) => ({ result: { data: handlers[call]?.(inputs[index]) ?? [] } })),
      ),
    })
  })
}

/**
 * A11a: a small tree the populated shell renders through the real hydrator and
 * layout, in the `nodesByWorkspace` row shape (`src/testing/treeFixtures.ts`
 * builds the same rows for jest; Playwright cannot import jest helpers). It
 * carries every piece of tree chrome the reflow contract has to see:
 *
 *   Pricing strategy (root)          — "1+": Closed tangent folds into it
 *   ├─ Pricing branch  (Exploring)   — the branch the cases open; "1+": Deferred follow-up
 *   │  ├─ <220-character title>      — one unbroken 60-character token
 *   │  └─ Deferred follow-up (Deferred, folded)
 *   ├─ Merged pricing idea (Merged)  — dashed edge
 *   └─ Closed tangent (Closed, folded)
 */
const TREE_WORKSPACE_ID = 'e2e-w1'

/** A10's populated sidebar: one workspace, active on load; A11a gives it the tree below. */
const POPULATED: MockWorkspace[] = [
  { id: TREE_WORKSPACE_ID, title: 'MVP Branching Decisions', summary: 'Should we branch this?' },
]

const nodeRow = (id: string, parent: string | null, depth: number, title: string, status: string, at: number) => {
  const timestamp = new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString()
  return {
    id,
    workspaceId: TREE_WORKSPACE_ID,
    authorUserId: 'e2e-user',
    parentNodeId: parent ?? id, // the root is its own parent (the canonical root shape)
    depth,
    type: 'decision',
    title,
    status,
    confidence: 'medium',
    summary: '',
    conclusion: null,
    rationale: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

const LONG_NODE_TITLE = (() => {
  const words = `A long node title that keeps going ${'x'.repeat(60)} and then continues with ordinary words`
  return (words + ' and more ordinary words'.repeat(10)).slice(0, 220)
})()

const TREE_NODES = [
  nodeRow('n-root', null, 0, 'Pricing strategy', 'open', 0),
  nodeRow('n-branch', 'n-root', 1, 'Pricing branch', 'exploring', 1),
  nodeRow('n-merged', 'n-root', 1, 'Merged pricing idea', 'merged', 2),
  nodeRow('n-closed', 'n-root', 1, 'Closed tangent', 'closed', 3),
  nodeRow('n-long', 'n-branch', 2, LONG_NODE_TITLE, 'open', 4),
  nodeRow('n-deferred', 'n-branch', 2, 'Deferred follow-up', 'deferred', 5),
]

const messageRow = (
  id: string,
  nodeId: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  at: number,
  metadata?: Record<string, unknown>,
) => ({
  id,
  authorUserId: 'e2e-user',
  nodeId,
  turnId: null,
  role,
  content,
  ...(metadata ? { metadata } : {}),
  createdAt: new Date(Date.UTC(2026, 0, 2) + at * 60_000).toISOString(),
})

// Assistant replies carry UUIDs: only a persisted id gets "Branch from this reply".
const ROOT_MESSAGES = [
  messageRow('a1b2c3d4-0000-4000-8000-000000000001', 'n-root', 'user', 'How should we price the first paid tier?', 0),
  messageRow(
    'a1b2c3d4-0000-4000-8000-000000000002',
    'n-root',
    'assistant',
    'Start from the value a team gets in its first month.\n\nA flat seat price is simplest to explain; usage tiers track cost more closely.',
    1,
  ),
]

const BRANCH_SOURCE_CONTEXT = 'A flat seat price is simplest to explain; usage tiers track cost more closely.'
const BRANCH_REPLY_PARAGRAPH =
  'Usage tiers keep the entry price low for small teams while larger teams pay in proportion to what they run. The trade-off is a bill that is harder to predict, so the tier boundaries need to be few, round and visible in the product before anyone reaches them.'

const BRANCH_MESSAGES = [
  messageRow('a1b2c3d4-0000-4000-8000-000000000010', 'n-branch', 'system', BRANCH_SOURCE_CONTEXT, 2, {
    eventType: 'branch_event',
    sourceNodeId: 'n-root',
    sourceMessageId: 'a1b2c3d4-0000-4000-8000-000000000002',
    sourceContext: BRANCH_SOURCE_CONTEXT,
    branchNodeId: 'n-branch',
  }),
  messageRow('a1b2c3d4-0000-4000-8000-000000000011', 'n-branch', 'user', 'What would usage tiers look like?', 3),
  // Six paragraphs, so the message list scrolls at every width.
  messageRow(
    'a1b2c3d4-0000-4000-8000-000000000012',
    'n-branch',
    'assistant',
    Array.from({ length: 6 }, (_, i) => `${i + 1}. ${BRANCH_REPLY_PARAGRAPH}`).join('\n\n'),
    4,
  ),
]

const MESSAGES_BY_NODE: Record<string, unknown[]> = { 'n-root': ROOT_MESSAGES, 'n-branch': BRANCH_MESSAGES }
const INHERITED_BY_NODE: Record<string, unknown[]> = { 'n-branch': ROOT_MESSAGES }

const nodeIdOf = (input: unknown) => (input as { nodeId?: string } | undefined)?.nodeId ?? ''

const TREE_FIXTURES: TrpcFixtures = {
  nodesByWorkspace: (input) =>
    (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID ? TREE_NODES : [],
  messagesByNode: (input) => MESSAGES_BY_NODE[nodeIdOf(input)] ?? [],
  inheritedMessagesByNode: (input) => INHERITED_BY_NODE[nodeIdOf(input)] ?? [],
  messageAnnotationsByMessage: () => [],
}

/** Cards visible on first render: the root, Pricing branch, the long title and Merged (Closed and Deferred fold). */
const VISIBLE_CARD_COUNT = 4

/**
 * Widths where an open node's conversation panel takes the whole frame, so the
 * tree region beside it — and the recenter control inside that region — has
 * zero width. The panel's width is clamped to the frame
 * (`useDiscussionTreeUiState.ts`), and the narrow-screen region model that
 * would give the tree room is A12's. Until then the control is asserted
 * present and named here (`toBeAttached`), never visible: Playwright counts a
 * clipped element as visible, so visibility would prove nothing either way.
 */
const TREE_REGION_COLLAPSED_WIDTHS: ReadonlySet<number> = new Set([390])

const expectRecenterControl = async (page: Page, width: number) => {
  const recenter = page.getByRole('button', { name: 'Recenter on open node' })
  await expect(recenter).toBeAttached()
  // The control's positioned box is the tree region; check the set above against it.
  const regionWidth = await recenter.evaluate((el) => el.parentElement?.getBoundingClientRect().width ?? 0)
  if (TREE_REGION_COLLAPSED_WIDTHS.has(width)) {
    expect(regionWidth, `tree region at ${width}px — if it now has width, A12 landed: assert visible here`).toBe(0)
    return
  }
  expect(regionWidth, `tree region at ${width}px`).toBeGreaterThan(0)
  await expect(recenter).toBeVisible()
  await recenter.click()
}

/** Scrolls the open conversation's message list (the panel's vertical scroller) to its end. */
const scrollConversationToEnd = async (page: Page) => {
  const scrolled = await page.getByRole('complementary', { name: 'Conversation' }).evaluate((panel) => {
    const scroller = [...panel.querySelectorAll<HTMLElement>('*')].find(
      (el) => getComputedStyle(el).overflowY === 'auto' && el.scrollHeight > el.clientHeight,
    )
    if (!scroller) return false
    scroller.scrollTop = scroller.scrollHeight
    return true
  })
  expect(scrolled, 'the message list should overflow and scroll at this width').toBe(true)
}

test.describe('reflow contract (ADR-0004) — public routes', () => {
  for (const target of REFLOW_TARGETS) {
    for (const { name, width } of ALL_WIDTHS) {
      test(`${target.name} at ${name} (${width}px)`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.goto(target.path)
        await page.waitForLoadState('networkidle')

        // The public shell must actually be what rendered.
        await expect(page.getByRole('banner')).toBeVisible()
        await expectNoOverflow(page, `${target.name} ${width}px`)

        if (width < LG) {
          // Narrow shell: the navigation sheet must not widen the page either.
          await page.getByRole('button', { name: 'Open navigation menu' }).click()
          await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeVisible()
          await expectNoOverflow(page, `${target.name} ${width}px, menu open`)
          await page.keyboard.press('Escape')
        }
      })
    }
  }
})

test.describe('reflow contract (ADR-0004) — signed-in workspace shell', () => {
  for (const { name, width } of ALL_WIDTHS) {
    test(`workspace at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page)
      await page.setViewportSize({ width, height: 900 })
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
  for (const { name, width } of ALL_WIDTHS) {
    test(`workspace (populated) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      // Anchored: the row's name starts with the title; its actions button is "Actions for …".
      await expect(page.getByRole('button', { name: /^MVP Branching Decisions/ })).toBeVisible()
      await expect(page.getByRole('heading', { name: /opening or creating a workspace/i })).toHaveCount(0)
      await expect(page.getByRole('banner')).toHaveCount(0)
      // A11a: the tree itself rendered, so the measurement covers cards and edges, not "No nodes".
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
  for (const { name, width } of ALL_WIDTHS) {
    test(`workspace (node open) at ${name} (${width}px)`, async ({ page }) => {
      await mockAuthenticated(page, { workspaces: POPULATED, fixtures: TREE_FIXTURES })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(PATHS.root)
      await page.waitForLoadState('networkidle')

      const tree = page.getByRole('tree', { name: 'Discussion tree' })
      await expect(tree.getByRole('treeitem')).toHaveCount(VISIBLE_CARD_COUNT)
      await expect(tree.getByRole('treeitem', { name: LONG_NODE_TITLE })).toBeAttached()
      await expect(page.getByRole('img', { name: 'Branch connections' })).toBeAttached()

      // Open the branch while nothing is open, so the tree has width at every width (at 390 the
      // open panel then takes the whole frame).
      await tree.getByRole('button', { name: 'Open Pricing branch' }).click()

      await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('aria-selected', 'true')
      const panel = page.getByRole('complementary', { name: 'Conversation' })
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Back to parent', exact: true })).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Branch from this reply', exact: true })).toBeVisible()
      await expectRecenterControl(page, width)

      await expectNoShellOverflow(page, `workspace (node open: branch) ${width}px`)

      if (width === 1440 || width === 390) {
        // The bar sits outside the list's scroll container: scrolling the
        // conversation to its end must leave it in view.
        await scrollConversationToEnd(page)
        await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeInViewport()
      }

      // Back to parent opens the root: its own reply's branch action, and no provenance bar.
      await panel.getByRole('button', { name: 'Back to parent', exact: true }).click()
      await expect(tree.getByRole('treeitem', { name: 'Pricing strategy' })).toHaveAttribute('aria-selected', 'true')
      // Focus moves into the parent's conversation, not to <body> (A11a review).
      await expect(panel).toBeFocused()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toHaveCount(0)
      await expect(panel.getByRole('button', { name: 'Branch from this reply', exact: true })).toBeVisible()
      await expectRecenterControl(page, width)

      await expectNoShellOverflow(page, `workspace (node open: root) ${width}px`)
    })
  }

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
    const panel = page.getByRole('complementary', { name: 'Conversation' })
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
    await expect(page.getByRole('complementary', { name: 'Conversation' })).toBeVisible()

    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: 'Open Pricing branch' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: 'Options for Pricing branch' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(branch.getByRole('button', { name: '1 folded nodes' })).toBeFocused()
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
    await page.getByRole('tree', { name: 'Discussion tree' }).getByRole('button', { name: 'Open Pricing branch' }).click()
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
    ).toContain('aside[Conversation]')

    await page.evaluate(() => document.getElementById('__seeded_open_node')?.remove())
    expect(await shellRegionOverflow(page)).toEqual([])
  })
})

test.describe('landing content (A07) — the visual loads and every anchor focuses its section', () => {
  test('the hero image decodes and carries its alt text', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(PATHS.root)
    await page.waitForLoadState('networkidle')

    const img = page.getByRole('img', { name: /project decision/i })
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
