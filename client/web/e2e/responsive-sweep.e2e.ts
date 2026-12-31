/**
 * A12 — the responsive sweep (detect): every state the reflow harness never
 * rendered: the public ones at every supported size (A12 spec §2), the signed-in
 * ones at `SIGNED_IN_SIZES` (ADR-0004).
 *
 * `a11y-reflow.e2e.ts` measures the states its own tickets built, at the same
 * sizes. This file holds the rest (A12 spec §3):
 *   - the public states no case rendered (A12/4): the auth bootstrap, the OAuth
 *     callback's pending state, the "Sign-in failed" alert, the session-expired
 *     notice, the signed-in not-found page and the signed-in visitor on
 *     `/login`, `/privacy` and `/terms`;
 *   - the signed-in states and every overlay (A12/5);
 *   - the core loop by touch and the reachability scan per region (A12/6).
 *
 * Every case asserts its state on screen before it measures, so a mock that
 * stops matching fails red instead of measuring something else. A case found
 * red is kept as a known-failure marker naming its record row
 * (`test.fail(<size>, 'A12 record R-NN: …')`, spec §1), never skipped.
 *
 * Signed in or out without a server through `support/shellMocks.ts`; Vite only.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'

import { PATHS } from '../src/routePaths'
import { OFFER_TEXT as GUIDE_OFFER_TEXT } from '../src/components/guidance/guidanceCopy'
import { INTRO_WORKSPACE_TITLE } from '../src/components/guidance/introWorkspace'
import {
  AUTH_CALLBACK_FAILURE,
  BRANCH_MESSAGES,
  BRANCH_REPLY_PARAGRAPH,
  E2E_USER_ID,
  LONG_NODE_TITLE,
  LONG_TITLE_WORKSPACES,
  LONG_WORKSPACE_TITLE,
  MESSAGES_BY_NODE,
  POPULATED,
  TREE_FIXTURES,
  TREE_NODES,
  TREE_WORKSPACE_ID,
  BRANCHED_REPLY_ID,
  BRANCH_FOLLOWUP,
  armAnnotationsAnswer,
  createBranchingBackend,
  createMergeFixtures,
  messageRow,
  mockAuthCallback,
  mockAuthenticated,
  mockSignedOut,
  nodeIdOf,
  nodeRow,
  trpcError,
  type MockWorkspace,
  type TrpcFixtures,
} from './support/shellMocks'
import {
  BAR_TO_TREE,
  LIST_HEADING,
  PANEL_LOCATOR,
  POPULATED_ROW,
  TREE_LOCATOR,
  expectFocusPlaced,
  expectRegionModel,
} from './support/regions'
import {
  LAYOUT_SIZES,
  SIGNED_IN_SIZES,
  WCAG_REFLOW_SIZE,
  assertTreeVisible,
  evidenceScreenshot,
  expectNoOverflow,
  expectNoShellOverflow,
  expectOverlayInViewport,
  expectReachableTargets,
  expectRegionRowHeight,
  expectTargetSize,
  expectViewport,
  isHitAtCentre,
  isNarrow,
  measureAtEachSize,
  openNode,
  toTree,
} from './support/reflow'
import { auditAfterEach, auditMoment } from './support/axe'
import { runOutRetries } from './support/clock'

const FOLLOWUP_PLACEHOLDER = 'Ask a follow-up question to explore this further…'
const M1_FOLLOWUP = 'What would usage tiers look like?'

/** The populated workspace under the intro title, the one the first-run offer shows on (A09 R1 item 3). */
const INTRO_WORKSPACES: MockWorkspace[] = [{ ...POPULATED[0], title: INTRO_WORKSPACE_TITLE }]

/** The long-titled workspace's list row (its name starts with the title). */
const LONG_TITLE_ROW = { name: new RegExp(`^${LONG_WORKSPACE_TITLE}`) } as const

/** A held answer: `wait` settles when `release` runs. */
const gate = () => {
  let release = () => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  return { wait, release: () => release() }
}

/** Sets the size the loop names and checks it took (A12/3's guard). */
const atSize = async (page: Page, size: { width: number; height: number }) => {
  await page.setViewportSize(size)
  await expectViewport(page, size)
}

/** After the first navigation: the page lays out at that size too. */
const visit = async (page: Page, path: string, size: { width: number; height: number }) => {
  await page.goto(path)
  await expectViewport(page, size)
}

/**
 * The public shell is what rendered (its banner), the page fits, and no public
 * route renders a text entry (A12a C13: no soft keyboard can open on one).
 */
const measurePublic = async (page: Page, label: string) => {
  await expect(page.getByRole('banner')).toBeVisible()
  await expectNoOverflow(page, label)
  await expect(page.getByRole('textbox'), `${label}: no text entry on a public route (C13)`).toHaveCount(0)
}

// ---------------------------------------------------------------------------
// A12/4: the public states (P3, P5, P6, P9, P11, P12).
// ---------------------------------------------------------------------------

/** A12 spec P12: the signed-in visitor's pages, each with its one `h1`. */
const SIGNED_IN_PUBLIC = [
  { row: 'P12', route: 'login', path: PATHS.login, heading: 'Sign in to continue' },
  { row: 'P12', route: 'privacy', path: PATHS.privacy, heading: 'Privacy' },
  { row: 'P12', route: 'terms', path: PATHS.terms, heading: 'Terms' },
] as const

// A13 stage 2 (slice 5): the opt-in browser audit of each case's final state at
// 360, 390 and 1440. Returns at once unless A13_BROWSER_AXE=1; asserts nothing.
test.afterEach(auditAfterEach)

test.describe('responsive sweep — public states', () => {
  test('auth bootstrap (P3) at every supported size', async ({ page }) => {
    await mockSignedOut(page, { auth: 'held' })
    await measureAtEachSize(
      page,
      async () => void (await page.goto(PATHS.root)),
      async ({ width }, at) => {
        await expect(page.getByRole('heading', { level: 1, name: 'Checking sign-in' })).toBeVisible()
        await expect(page.getByRole('status')).toHaveText('One moment while we confirm your session.')
        await measurePublic(page, `auth bootstrap ${at}`)
        await evidenceScreenshot(page, width, 'a12-p3-auth-bootstrap')
      },
    )
  })

  test('callback pending (P9) at every supported size', async ({ page }) => {
    await mockSignedOut(page)
    await mockAuthCallback(page, 'held')
    await measureAtEachSize(
      page,
      async () => void (await page.goto(PATHS.authCallback)),
      async ({ width }, at) => {
        await expect(page.getByRole('heading', { level: 1, name: 'Completing sign-in' })).toBeVisible()
        await expect(page).toHaveURL(new RegExp(`${PATHS.authCallback}$`))
        await measurePublic(page, `callback pending ${at}`)
        await evidenceScreenshot(page, width, 'a12-p9-callback-pending')
      },
    )
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('sign-in failed alert (P5) at every supported size', async ({ page }) => {
    await mockSignedOut(page)
    await mockAuthCallback(page, 'failed')
    await measureAtEachSize(
      page,
      async () => {
        // A failed exchange lands on /login with the error beside the retry.
        await page.goto(PATHS.authCallback)
        await expect(page).toHaveURL(new RegExp(`${PATHS.login}$`))
      },
      async ({ width }, at) => {
        const alert = page.getByRole('alert').filter({ hasText: 'Sign-in failed' })
        await expect(alert).toBeVisible()
        await expect(alert).toContainText(AUTH_CALLBACK_FAILURE)
        await expect(page.getByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible()
        await measurePublic(page, `sign-in failed ${at}`)
        await evidenceScreenshot(page, width, 'a12-p5-sign-in-failed')
      },
    )
  })

  test('session expired notice (P6) at every supported size', async ({ page }) => {
    // Signed in, then the first call after /auth/me answers 401: the client
    // signs out with the "session expired" reason and the landing explains it.
    await mockAuthenticated(page, { fixtures: { workspacesList: () => trpcError('Session ended', 'UNAUTHORIZED') } })
    await measureAtEachSize(
      page,
      async () => void (await page.goto(PATHS.root)),
      async ({ width }, at) => {
        await expect(page.getByRole('status').filter({ hasText: 'Your session expired' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Dismiss', exact: true })).toBeVisible()
        // The public landing, signed out: its Sign in CTA in the header.
        await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
        await measurePublic(page, `session expired ${at}`)
        await evidenceScreenshot(page, width, 'a12-p6-session-expired')
      },
    )
  })

  test('not-found, signed in (P11) at every supported size', async ({ page }) => {
    await mockAuthenticated(page)
    await measureAtEachSize(
      page,
      async () => void (await page.goto('/this-route-does-not-exist')),
      async ({ width }, at) => {
        await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
        // Auth-aware recovery: the workspace, and no Sign in.
        const recovery = page.getByRole('navigation', { name: 'Recovery' })
        await expect(recovery.getByRole('link', { name: 'Open workspace', exact: true })).toBeVisible()
        await expect(recovery.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0)
        await measurePublic(page, `not-found signed in ${at}`)
        await evidenceScreenshot(page, width, 'a12-p11-not-found-signed-in')
      },
    )
  })

  for (const { row, route, path, heading } of SIGNED_IN_PUBLIC) {
    test(`signed-in visitor on ${route} (${row}) at every supported size`, async ({ page }) => {
      await mockAuthenticated(page)
      await measureAtEachSize(
        page,
        async () => void (await page.goto(path)),
        async ({ width }, at) => {
          await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible()
          // The signed-in shell: the CTA opens the workspace; no section links, which
          // target the landing a signed-in visitor cannot see (PublicShell `showSections`).
          const banner = page.getByRole('banner')
          await expect(banner.getByRole('link', { name: 'Open workspace', exact: true })).toBeVisible()
          await expect(banner.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0)
          await expect(page.getByRole('navigation', { name: 'Sections' })).toHaveCount(0)
          // With no sections there is no sheet to open, at any size: the header keeps
          // identity and the CTA, which fit on their own (measured below).
          await expect(page.getByRole('button', { name: 'Open navigation menu' })).toHaveCount(0)
          await measurePublic(page, `signed-in ${route} ${at}`)
          await evidenceScreenshot(page, width, `a12-p12-signed-in-${route}`)
        },
      )
    })
  }
})

// ---------------------------------------------------------------------------
// A12/5: the signed-in states and every overlay (S2, S4, S5, S6, S8, S9, S12,
// S16, S17, S18, S19; review M1's keyboard case; the guided example from the
// first-run offer at narrow, A12a review L2).
// ---------------------------------------------------------------------------

type Size = { width: number; height: number }

/**
 * Signs in on `options` at `size` and lands. `idle` waits for the network to
 * settle; a case that holds a query cannot, and asserts its state instead.
 */
const signIn = async (
  page: Page,
  size: Size,
  options: Parameters<typeof mockAuthenticated>[1] = { workspaces: POPULATED, fixtures: TREE_FIXTURES },
  { idle = true }: { idle?: boolean } = {},
) => {
  await mockAuthenticated(page, options)
  await atSize(page, size)
  await visit(page, PATHS.root, size)
  if (idle) await page.waitForLoadState('networkidle')
}

/** Below `lg` the list is the landing (A12a): assert it before measuring. */
const expectListLanding = async (page: Page, width: number, label: string) => {
  if (!isNarrow(width)) return
  await expect(page.getByRole('heading', LIST_HEADING)).toBeVisible()
  await expectRegionModel(page, 'workspaces', label)
}

/**
 * Runs each labelled check and keeps going past a failure, then fails once with
 * every failure listed: the spec's `expect.soft` grouping (§3) for helpers that
 * assert with a hard `expect`. A grouped case is never marked (spec §1).
 */
const softly = () => {
  const failures: string[] = []
  return {
    check: async (label: string, run: () => Promise<void>) => {
      try {
        await run()
      } catch (error) {
        failures.push(`${label}: ${(error as Error).message.split('\n').slice(0, 4).join(' ')}`)
      }
    },
    done: (label: string) => expect(failures, label).toEqual([]),
  }
}

/** Focus after an overlay closes is somewhere, not `body` (spec, Accessibility obligations). */
const expectFocusNotOnBody = async (page: Page, label: string) => {
  await expect
    .poll(() => page.evaluate(() => document.activeElement !== null && document.activeElement !== document.body), {
      message: `${label}: focus is not on body`,
    })
    .toBe(true)
}

/** A text that truncates in its box rather than widening anything: clipped, and inside the viewport. */
const expectTruncated = async (text: Locator, label: string) => {
  await expect(text).toBeVisible()
  const read = await text.evaluate((el) => ({
    clipped: el.scrollWidth > el.clientWidth,
    ellipsis: getComputedStyle(el).textOverflow,
    right: Math.round(el.getBoundingClientRect().right),
    limit: document.documentElement.clientWidth,
  }))
  expect(read.clipped, `${label}: the text is clipped in its box`).toBe(true)
  expect(read.ellipsis, `${label}: with an ellipsis`).toBe('ellipsis')
  expect(read.right, `${label}: its box ends inside the viewport`).toBeLessThanOrEqual(read.limit + 1)
}

/**
 * The sidebar's overlays (spec S5), each with how a user opens it, what shows it
 * is open, and how it closes: the create popover, a row's actions menu, inline
 * rename, the delete dialog (cancelled) and the account menu.
 */
type SidebarOverlay = { label: string; open: () => Promise<Locator>; close: () => Promise<void> }
const sidebarOverlays = (page: Page): SidebarOverlay[] => {
  const actions = page.getByRole('button', { name: `Actions for ${POPULATED[0].title}`, exact: true })
  return [
    {
      label: 'create popover',
      open: async () => {
        await page.getByRole('button', { name: 'Create workspace', exact: true }).first().click()
        const popover = page.getByRole('dialog', { name: 'Create workspace' })
        await expect(popover.getByRole('button', { name: 'New blank workspace' })).toBeVisible()
        return popover
      },
      close: () => page.keyboard.press('Escape'),
    },
    {
      label: 'row actions menu',
      open: async () => {
        await actions.click()
        const menu = page.getByRole('menu')
        await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
        return menu
      },
      close: () => page.keyboard.press('Escape'),
    },
    {
      label: 'inline rename',
      open: async () => {
        await actions.click()
        await page.getByRole('menuitem', { name: 'Rename' }).click()
        const field = page.getByRole('textbox', { name: 'Workspace name' })
        await expect(field).toBeFocused()
        await expect(field).toHaveValue(POPULATED[0].title)
        return field
      },
      close: () => page.keyboard.press('Escape'),
    },
    {
      label: 'delete dialog',
      open: async () => {
        await actions.click()
        await page.getByRole('menuitem', { name: 'Delete' }).click()
        const dialog = page.getByRole('alertdialog')
        await expect(dialog.getByRole('heading', { name: `Delete “${POPULATED[0].title}”?` })).toBeVisible()
        return dialog
      },
      close: () => page.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click(),
    },
    {
      label: 'account menu',
      open: async () => {
        await page.getByRole('button', { name: 'E2E reviewer, account menu' }).click()
        const menu = page.getByRole('menu')
        await expect(menu).toBeVisible()
        return menu
      },
      close: () => page.keyboard.press('Escape'),
    },
  ]
}

/** The tree canvas's 2-D scroller, marked for the overlay check and the pan (as the narrow file marks it). */
const CANVAS = '[data-e2e="canvas-scroller"]'
const markCanvas = (page: Page) =>
  page.locator('[role="tree"][aria-label="Discussion tree"]').evaluate((tree) => {
    let scroller = tree.parentElement
    while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) scroller = scroller.parentElement
    if (!scroller) throw new Error('the tree has no canvas scroller')
    scroller.dataset.e2e = 'canvas-scroller'
  })

/** The canvas at its origin: the root card where the layout puts it, in view. */
const panToOrigin = (page: Page) =>
  page.locator(CANVAS).evaluate((el) => el.scrollTo({ left: 0, top: 0, behavior: 'instant' }))

/**
 * Pans so `trigger`'s right edge sits 4 px inside the canvas's visible right
 * edge, and its card is in view vertically: "a card at the tree region's right
 * edge" (spec S8/S9), where an auto-follow can leave it. Where the canvas cannot
 * pan that far (the whole tree fits), the card stays where it is.
 */
const panTriggerToRightEdge = (page: Page, trigger: Locator) =>
  trigger.evaluate((el) => {
    let scroller = el.parentElement
    while (scroller && scroller.dataset.e2e !== 'canvas-scroller') scroller = scroller.parentElement
    if (!scroller) throw new Error('the trigger is not in the canvas')
    const view = scroller.getBoundingClientRect()
    const right = Math.min(view.left + scroller.clientLeft + scroller.clientWidth, document.documentElement.clientWidth)
    const card = (el.closest('[role="treeitem"]') ?? el).getBoundingClientRect()
    const box = el.getBoundingClientRect()
    const top = Math.max(view.top + scroller.clientTop, 0)
    scroller.scrollTo({ left: scroller.scrollLeft + box.right - (right - 4), top: scroller.scrollTop + card.top - (top + 8), behavior: 'instant' })
    const after = el.getBoundingClientRect()
    return { triggerRight: Math.round(after.right), regionRight: Math.round(right) }
  })

/** At `lg`+ the tree menus are measured beside the docked panel (spec S8/S9); below it, the tree region alone. */
const openTreeForMenus = async (page: Page, size: Size) => {
  await signIn(page, size)
  if (isNarrow(size.width)) {
    await toTree(page, size.width)
    await expectRegionModel(page, 'tree', `${size.width} × ${size.height}, tree`)
  } else {
    await openNode(page, size.width, 'Pricing branch')
    await expect(page.getByRole('region', PANEL_LOCATOR)).toBeVisible()
    await assertTreeVisible(page)
  }
  await markCanvas(page)
  return page.getByRole('tree', TREE_LOCATOR)
}

type TreeMenu = {
  row: 'S8' | 'S9'
  name: string
  /** The cards the spec names: the root (S9 only: KB-05 gives it no Options), and the rightmost card with this menu. */
  cards: Array<{ which: 'root' | 'edge'; title: string }>
  trigger: (card: Locator) => Locator
  /** The open menu's own box (what is positioned), found once it is open. */
  menu: (page: Page, title: string) => Promise<Locator>
  /** The menu's own content, asserted on screen before it is measured. */
  shown: (menu: Locator) => Locator
}

const TREE_MENUS: TreeMenu[] = [
  {
    row: 'S8',
    name: 'Options menu',
    // KB-05: the root cannot fold, so it has no Options menu; the edge card is the case.
    cards: [{ which: 'edge', title: LONG_NODE_TITLE }],
    trigger: (card) => card.getByRole('button', { name: /^Options for / }),
    menu: async (page, title) => page.getByRole('menu', { name: `Options for ${title}`, exact: true }),
    shown: (menu) => menu.getByRole('menuitem', { name: 'Fold', exact: true }),
  },
  {
    row: 'S9',
    name: '"N+" folded-nodes menu',
    cards: [
      { which: 'root', title: 'Pricing strategy' },
      { which: 'edge', title: 'Pricing branch' },
    ],
    trigger: (card) => card.getByRole('button', { name: /^\d+ folded nodes?$/ }),
    // A13f: ui/dropdown-menu, portalled; Radix names the menu by its trigger, the "N+" chip.
    menu: async (page) => page.getByRole('menu', { name: /^\d+ folded nodes?$/ }),
    shown: (menu) => menu.getByRole('menuitem', { name: /^Unfold / }).first(),
  },
]

/** Opens `menu` on `card`'s trigger, the card placed as the spec names it; returns the open menu. */
const openTreeMenu = async (page: Page, tree: Locator, menu: TreeMenu, card: TreeMenu['cards'][number]) => {
  const item = tree.getByRole('treeitem', { name: card.title, exact: true })
  const trigger = menu.trigger(item)
  if (card.which === 'root') await panToOrigin(page)
  else {
    const placed = await panTriggerToRightEdge(page, trigger)
    test.info().annotations.push({ type: 'edge card', description: `${menu.row} ${card.title.slice(0, 20)}: trigger right ${placed.triggerRight}, region right ${placed.regionRight}` })
  }
  await trigger.click()
  const open = await menu.menu(page, card.title)
  await expect(menu.shown(open)).toBeVisible()
  return open
}

const closeTreeMenu = async (page: Page, open: Locator) => {
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)
  await expectFocusNotOnBody(page, 'tree menu closed by Escape')
}

/**
 * The box an overlay's control sits in: its nearest absolutely or fixed
 * positioned ancestor (the box the page places), marked for the overlay check.
 * Found by position, not DOM shape, and at least `minRem` wide, so a check
 * pointed at an inner row of the overlay fails instead of passing (A12 review M4).
 */
const overlayBoxOf = async (control: Locator, mark: string, minRem = 12) => {
  const read = await control.evaluate((el, mark) => {
    let box = el.parentElement
    while (box && !['absolute', 'fixed'].includes(getComputedStyle(box).position)) box = box.parentElement
    if (!box) throw new Error(`${mark}: the control is not inside a positioned box`)
    for (const stale of document.querySelectorAll(`[data-e2e="${mark}"]`)) stale.removeAttribute('data-e2e')
    box.dataset.e2e = mark
    return { width: box.getBoundingClientRect().width, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) }
  }, mark)
  expect(read.width, `${mark}: the positioned box is the overlay, not an inner row`).toBeGreaterThanOrEqual(minRem * read.rem)
  return control.page().locator(`[data-e2e="${mark}"]`)
}

/** The follow-up menu (A11d): the positioned popup around its close control. */
const followupMenuOf = (page: Page) =>
  overlayBoxOf(page.getByRole('button', { name: 'Close selection menu' }), 'followup-menu')

/** Marks the menu's clip box for the containment check: its nearest vertical scroller (the message list). */
const markMenuScroller = (menu: Locator) =>
  menu.evaluate((el) => {
    let list = el.parentElement
    while (list && !['auto', 'scroll'].includes(getComputedStyle(list).overflowY)) list = list.parentElement
    if (!list) throw new Error('the follow-up menu is not inside a scroller')
    list.dataset.e2e = 'menu-scroller'
    return list.tagName.toLowerCase() + (list.getAttribute('aria-label') ? `[${list.getAttribute('aria-label')}]` : '')
  })

test.describe('responsive sweep — signed-in states', () => {
  for (const { name, width, height } of SIGNED_IN_SIZES) {
    const size = { width, height }
    const at = `${name} (${width} × ${height})`
    const narrow = isNarrow(width)

    test(`workspaces failed to load (S2) at ${at}`, async ({ page }) => {
      await page.clock.install()
      await signIn(page, size, { fixtures: { workspacesList: () => trpcError('Network down.') } }, { idle: false })
      const note = page.getByRole('heading', { level: 1, name: 'Your workspaces didn’t load' })
      await runOutRetries(page, note, 'the list gave up and named the failure')
      // At every size the main region names the failure with its retry; below `lg` it
      // is what the narrow shell shows (the list's own note is one tap away, behind ‹ Workspaces).
      await expect(page.getByRole('heading', { level: 1, name: 'Your workspaces didn’t load' })).toBeVisible()
      await expect(page.getByRole('alert').filter({ hasText: 'Trellis couldn’t reach the server' })).toBeVisible()
      const retries = page.getByRole('button', { name: 'Try again', exact: true }).filter({ visible: true })
      expect(await retries.count(), 'a Try again is on screen').toBeGreaterThan(0)
      for (const retry of await retries.all()) await expectTargetSize(retry, `Try again at ${at}`)
      await expectNoShellOverflow(page, `workspaces failed to load ${at}`)
      await evidenceScreenshot(page, width, 'a12-s2-load-error')
    })

    test(`sidebar Outline tab (S4) at ${at}`, async ({ page }) => {
      await signIn(page, size)
      await expectListLanding(page, width, `S4 ${at}`)
      await page.getByRole('tab', { name: 'Outline', exact: true }).click()
      const outline = page.getByRole('tabpanel', { name: 'Outline' })
      // Nested: the root, its exploring branch, and the long title two levels down.
      await expect(outline.getByRole('button', { name: /^Pricing strategy/ })).toBeVisible()
      await expect(outline.getByRole('button', { name: /^Pricing branch/ })).toBeVisible()
      const long = outline.getByRole('button', { name: new RegExp(`^${LONG_NODE_TITLE.slice(0, 30)}`) })
      await expect(long).toBeVisible()
      await expectTruncated(long.locator('span.truncate'), `S4 long outline row at ${at}`)
      await expectNoShellOverflow(page, `sidebar Outline ${at}`)
      await evidenceScreenshot(page, width, 'a12-s4-outline')
    })

    test(`sidebar overlays open (S5) at ${at}`, async ({ page }) => {
      await signIn(page, size)
      await expectListLanding(page, width, `S5 ${at}`)
      const soft = softly()
      const overlays = sidebarOverlays(page)
      for (const { label, open, close } of overlays) {
        let overlay: Locator | null = null
        await soft.check(`${label}: opens`, async () => {
          overlay = await open()
        })
        if (overlay) {
          // Measured in their own cases below (spec §1: a known failure is never grouped).
          if (label !== 'create popover') {
            await soft.check(`${label}: inside the viewport`, () => expectOverlayInViewport(overlay!, `${label} at ${at}`))
          }
          await soft.check(`${label}: floor with it open`, () => expectNoShellOverflow(page, `${label} open at ${at}`))
          await evidenceScreenshot(page, width, `a12-s5-${label.replace(/ /g, '-')}`)
          // A13 slice 5 (opt-in): the overlay is closed before the case ends, so it is audited open here.
          await auditMoment(page, test.info(), `${label} open`)
          await soft.check(`${label}: closes`, async () => {
            await close()
            await expect(overlay!).toHaveCount(0)
          })
          if (label !== 'inline rename') {
            await soft.check(`${label}: focus after close`, () => expectFocusNotOnBody(page, `${label} closed at ${at}`))
          }
        }
        // Whatever happened, nothing stays open for the next overlay.
        if (await page.getByRole('menu').or(page.getByRole('dialog')).or(page.getByRole('alertdialog')).count()) {
          await page.keyboard.press('Escape')
        }
      }
      soft.done(`sidebar overlays at ${at}`)
    })

    test(`create popover inside the viewport (S5) at ${at}`, async ({ page }) => {
      await signIn(page, size)
      await expectListLanding(page, width, `S5 popover ${at}`)
      const popover = await sidebarOverlays(page)[0].open()
      await expectOverlayInViewport(popover, `create popover at ${at}`, undefined, { timeout: 1500 })
    })

    test(`long workspace name (S6) at ${at}`, async ({ page }) => {
      await signIn(page, size, { workspaces: LONG_TITLE_WORKSPACES, fixtures: TREE_FIXTURES })
      await expectListLanding(page, width, `S6 ${at}`)
      const row = page.getByRole('button', LONG_TITLE_ROW)
      await expectTruncated(row.locator('span.truncate').first(), `S6 sidebar row at ${at}`)
      await expectNoShellOverflow(page, `long workspace name, list, ${at}`)
      if (narrow) {
        await toTree(page, width, LONG_TITLE_ROW)
        await expectRegionModel(page, 'tree', `S6 tree ${at}`)
        await expectFocusPlaced(page, `S6 after choosing the workspace at ${at}`)
        await expectTruncated(page.getByRole('heading', { level: 1, name: LONG_WORKSPACE_TITLE }), `S6 region bar h1 at ${at}`)
        await expectNoShellOverflow(page, `long workspace name, tree region, ${at}`)
      }
      await evidenceScreenshot(page, width, 'a12-s6-long-name')
    })

    for (const menu of TREE_MENUS) {
      test(`${menu.name} open, floor (${menu.row}) at ${at}`, async ({ page }) => {
        const tree = await openTreeForMenus(page, size)
        for (const card of menu.cards) {
          const open = await openTreeMenu(page, tree, menu, card)
          await expectNoShellOverflow(page, `${menu.row} ${card.which} card menu open at ${at}`)
          await evidenceScreenshot(page, width, `a12-${menu.row.toLowerCase()}-${card.which}`)
          await auditMoment(page, test.info(), `${menu.name}, ${card.which} card, open`)
          await closeTreeMenu(page, open)
        }
      })

      // One case per card (A12 review M1), so a card that passes is never hidden by another.
      for (const card of menu.cards) {
        test(`${menu.name} inside the tree region, ${card.which} card (${menu.row}) at ${at}`, async ({ page }) => {
          const tree = await openTreeForMenus(page, size)
          const open = await openTreeMenu(page, tree, menu, card)
          await expectOverlayInViewport(open, `${menu.row} ${card.which} card at ${at}`, page.locator(CANVAS), { timeout: 1500 })
        })
      }
    }

    test(`follow-up menu first open inside the list (S12) at ${at}`, async ({ page }) => {
      const annotations = armAnnotationsAnswer(page, BRANCH_MESSAGES[2].id)
      await signIn(page, size)
      await openNode(page, width, 'Pricing branch')
      const panel = page.getByRole('region', PANEL_LOCATOR)
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await annotations()
      await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
      const menu = await followupMenuOf(page)
      await expect(page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)).toBeFocused()
      const clip = await markMenuScroller(menu)
      test.info().annotations.push({ type: 'clip box', description: clip })
      await expectOverlayInViewport(menu, `follow-up menu at ${at}`, page.locator('[data-e2e="menu-scroller"]'), { timeout: 1500 })

      // A13 browser audit B-08 (axe scrollable-region-focusable, serious): a quote
      // that overflows its box must be reachable and scrollable by keyboard, so while
      // it scrolls it is a named, focusable region; one that fits is no Tab stop.
      const quote = page.locator('[data-followup-quote]')
      const scrolls = await quote.evaluate((el) => el.scrollHeight > el.clientHeight + 1)
      // The whole reply is quoted here: it overflows at the audited widths.
      if (width === 360 || width === 1440) expect(scrolls, `the quote scrolls at ${at}`).toBe(true)
      if (scrolls) {
        await expect(quote).toHaveRole('region')
        await expect(quote).toHaveAccessibleName('Selected text')
        await expect(quote).toHaveAttribute('tabindex', '0')
        await quote.focus()
        await page.keyboard.press('PageDown')
        await expect.poll(() => quote.evaluate((el) => el.scrollTop), { message: 'the keyboard scrolls the quote' }).toBeGreaterThan(0)
      } else {
        await expect(quote).not.toHaveAttribute('tabindex', /.*/)
      }
    })

    if (narrow) {
      test(`conversation unavailable body (S16) at ${at}`, async ({ page }) => {
        const vanishing = { gone: false }
        await signIn(page, size, {
          workspaces: POPULATED,
          fixtures: {
            ...TREE_FIXTURES,
            nodesByWorkspace: (input) =>
              (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID
                ? TREE_NODES.filter((node) => !(vanishing.gone && node.id === 'n-long'))
                : [],
          },
        })
        await openNode(page, width, LONG_NODE_TITLE)
        await expectRegionModel(page, 'conversation', `S16 ${at}, the node open`)
        // The node goes from the tree (deleted elsewhere): the next tree fetch, which a
        // return to the tab triggers, no longer has it.
        vanishing.gone = true
        const refetched = page.waitForResponse((response) => response.url().includes('nodesByWorkspace'))
        await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
        await refetched
        const body = page.getByText('This conversation isn’t available.', { exact: true })
        await expect(body).toBeVisible()
        await expect(page.getByRole('region', PANEL_LOCATOR)).toHaveCount(0)
        await expectRegionModel(page, 'conversation', `S16 ${at}, unavailable`)
        await expectNoShellOverflow(page, `conversation unavailable ${at}`)
        await evidenceScreenshot(page, width, 'a12-s16-unavailable')
      })
    } else {
      test(`collapsed sidebar strip (S17) at ${at}`, async ({ page }) => {
        await signIn(page, size)
        await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
        const sidebar = page.getByRole('navigation', { name: 'Workspace navigation' })
        await expect(sidebar.getByRole('button', { name: 'Expand sidebar', exact: true })).toBeVisible()
        await expect(sidebar.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible()
        await expect(sidebar.getByRole('button', { name: 'Create workspace' })).toBeHidden()
        await expectNoShellOverflow(page, `collapsed sidebar ${at}`)
        await evidenceScreenshot(page, width, 'a12-s17-collapsed')
        // The strip's controls: reachable and at least 24 × 24. Last, it scrolls.
        await expectReachableTargets(page, sidebar, `collapsed strip at ${at}`)
      })
    }

    test(`merged branch read-only conversation (S18) at ${at}`, async ({ page }) => {
      await signIn(page, size)
      await openNode(page, width, 'Merged pricing idea')
      const panel = page.getByRole('region', PANEL_LOCATOR)
      await expect(panel.getByRole('heading', { name: 'Merged pricing idea' })).toBeVisible()
      await expect(panel.getByText('This branch has been merged. No new messages here; you can still branch from a reply.')).toBeVisible()
      await expectNoShellOverflow(page, `merged read-only ${at}`)
      await evidenceScreenshot(page, width, 'a12-s18-merged-read-only')
    })

    test(`loading states (S19) at ${at}`, async ({ page }) => {
      const held = {
        workspacesList: gate(),
        nodesByWorkspace: gate(),
        messagesByNode: gate(),
      }
      await signIn(
        page,
        size,
        {
          workspaces: POPULATED,
          fixtures: {
            ...TREE_FIXTURES,
            workspacesList: async () => (await held.workspacesList.wait, POPULATED),
            nodesByWorkspace: async (input) => (await held.nodesByWorkspace.wait, TREE_FIXTURES.nodesByWorkspace(input)),
            messagesByNode: async (input) => (await held.messagesByNode.wait, TREE_FIXTURES.messagesByNode(input)),
          },
        },
        { idle: false },
      )
      const soft = softly()
      await soft.check('sidebar skeleton', async () => {
        const status = page.getByRole('status').filter({ hasText: 'Loading workspaces' })
        await expect(status).toBeAttached()
        // The skeleton rows beside it (aria-hidden: the status is what is announced).
        await expect(status.locator('xpath=..').locator('div[aria-hidden="true"]').first()).toBeVisible()
        await expectNoShellOverflow(page, `sidebar skeleton ${at}`)
        await evidenceScreenshot(page, width, 'a12-s19-sidebar-skeleton')
      })
      held.workspacesList.release()
      await soft.check('tree loading', async () => {
        if (narrow) {
          await page.getByRole('button', POPULATED_ROW).click()
          await expectRegionModel(page, 'tree', `S19 tree loading ${at}`)
        }
        await expect(page.getByText('Loading workspace tree...', { exact: true })).toBeVisible()
        await expectNoShellOverflow(page, `tree loading ${at}`)
        await evidenceScreenshot(page, width, 'a12-s19-tree-loading')
      })
      held.nodesByWorkspace.release()
      await soft.check('conversation loading', async () => {
        await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: 'Open Pricing branch', exact: true }).click()
        if (narrow) await expectRegionModel(page, 'conversation', `S19 conversation loading ${at}`)
        await expect(page.getByRole('region', PANEL_LOCATOR).getByText('Loading messages...')).toBeVisible()
        await expectNoShellOverflow(page, `conversation loading ${at}`)
        await evidenceScreenshot(page, width, 'a12-s19-conversation-loading')
      })
      held.messagesByNode.release()
      soft.done(`loading states at ${at}`)
    })
  }

  // Focus and saving, not layout: one size in each layout is enough.
  for (const { name, width, height } of LAYOUT_SIZES) {
    const size = { width, height }
    const at = `${name} (${width} × ${height})`
    const narrow = isNarrow(width)

    test(`inline rename: focus after Escape is not on the page (S5) at ${at}`, async ({ page }) => {
      await signIn(page, size)
      await expectListLanding(page, width, `S5 rename ${at}`)
      const rename = sidebarOverlays(page).find((overlay) => overlay.label === 'inline rename')!
      const field = await rename.open()
      await rename.close()
      await expect(field).toHaveCount(0)
      await expect(page.getByRole('button', POPULATED_ROW)).toBeVisible()
      const focused = await page.evaluate(() => {
        const el = document.activeElement
        return !el || el === document.body ? 'body' : `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? ''}]`
      })
      test.info().annotations.push({ type: 'focus after Escape', description: focused })
      expect(focused, `focus after cancelling a rename at ${at}`).not.toBe('body')
    })

    // A11e (walk finding F2): Enter saves the rename and leaves focus on the renamed
    // row. It must not also open the workspace: the browser's default Enter used to
    // land on the row once focus moved there, which below `lg` left the list.
    test(`inline rename: Enter saves, keeps focus on the row and does not open it (S5) at ${at}`, async ({
      page,
    }) => {
      await signIn(page, size)
      await expectListLanding(page, width, `S5 rename Enter ${at}`)
      const rename = sidebarOverlays(page).find((overlay) => overlay.label === 'inline rename')!
      const field = await rename.open()
      const renamed = `${POPULATED[0].title} renamed`
      await field.fill(renamed)
      const urlBefore = page.url()

      await field.press('Enter')

      await expect(field).toHaveCount(0)
      // By id: the mocked save changes nothing, so the refetched list keeps the old name.
      const row = page.locator(`li[data-workspace-id="${POPULATED[0].id}"] button`).first()
      await expect(row).toBeFocused()
      // Long enough for a stray activation to have navigated.
      await page.waitForTimeout(300)
      await expect(row).toBeFocused()
      expect(page.url(), `Enter in a rename opened the workspace at ${at}`).toBe(urlBefore)
      if (narrow) await expectRegionModel(page, 'workspaces', `S5 rename Enter ${at}`)
    })
  }
})

// ---------------------------------------------------------------------------
// A12c review M1: a tree menu open across a resize. The menus are placed once,
// at open, so a size change that keeps the layout mode closes them, focus back
// on the trigger as Escape does; a taller viewport alone (the soft keyboard
// leaving) only enlarges the box the menu was placed in, and leaves it open.
// ---------------------------------------------------------------------------

/** The card a resize case opens each menu on: the "N+" on the root (the review's case), Options where Fold takes focus. */
const RESIZE_CARD: Record<TreeMenu['row'], TreeMenu['cards'][number]> = {
  S8: { which: 'edge', title: LONG_NODE_TITLE },
  S9: { which: 'root', title: 'Pricing strategy' },
}

const RESIZES = [
  { label: 'a phone rotated, landscape to portrait', from: { width: 844, height: 390 }, to: { width: 390, height: 844 } },
  { label: 'a window narrowed beside the docked panel', from: { width: 1440, height: 900 }, to: { width: 1024, height: 900 } },
] as const

test.describe('responsive sweep — tree menus across a resize (A12c review M1)', () => {
  for (const menu of TREE_MENUS) {
    const card = RESIZE_CARD[menu.row]
    for (const { label, from, to } of RESIZES) {
      test(`${menu.name}: ${label} (${from.width} × ${from.height} → ${to.width} × ${to.height}) closes it, focus on its trigger (${menu.row})`, async ({ page }) => {
        const tree = await openTreeForMenus(page, from)
        const open = await openTreeMenu(page, tree, menu, card)
        // A13f: a pointer-opened Radix menu focuses the menu itself, a keyboard-opened one its first item.
        await expect
          .poll(() => open.evaluate((el) => el.contains(document.activeElement)), { message: 'focus moved into the menu on open' })
          .toBe(true)
        await atSize(page, to)
        await expect(open, `the menu placed for ${from.width} × ${from.height} is gone at ${to.width} × ${to.height}`).toHaveCount(0)
        await expect(menu.trigger(tree.getByRole('treeitem', { name: card.title, exact: true }))).toBeFocused()
        await expectNoShellOverflow(page, `${menu.row} after ${label}`)
      })
    }
  }

  test('"N+" folded-nodes menu: a taller viewport alone (the soft keyboard leaving, 390 × 500 → 390 × 844) leaves it open and inside the region (S9)', async ({ page }) => {
    const menu = TREE_MENUS.find((candidate) => candidate.row === 'S9')!
    const tree = await openTreeForMenus(page, { width: 390, height: 500 })
    const open = await openTreeMenu(page, tree, menu, RESIZE_CARD.S9)
    // A13f: a pointer-opened Radix menu focuses the menu itself, a keyboard-opened one its first item.
    const focusInside = () => open.evaluate((el) => el.contains(document.activeElement))
    await expect.poll(focusInside, { message: 'focus moved into the menu on open' }).toBe(true)
    await atSize(page, { width: 390, height: 844 })
    // Long enough for a resize observer and a re-render to have closed it.
    await page.waitForTimeout(300)
    await expect(menu.shown(open), 'still open').toBeVisible()
    expect(await focusInside(), 'focus still inside the menu').toBe(true)
    await expectOverlayInViewport(open, '"N+" menu after the viewport grew', page.locator(CANVAS))
  })
})

// ---------------------------------------------------------------------------
// A12c review M2: A11a's keyboard and focus contract on the placed path. jsdom
// never lays a menu out, so the unit suites take the unplaced fallback; only a
// browser shows that focus waits for the placement and so never pans the canvas.
// ---------------------------------------------------------------------------

/** The canvas's scroll offsets once they stop moving (the tree's auto-follow can still be easing). */
const settledCanvasScroll = async (page: Page) => {
  const read = () => page.locator(CANVAS).evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }))
  let last = await read()
  await expect
    .poll(
      async () => {
        const now = await read()
        const still = now.left === last.left && now.top === last.top
        last = now
        return still
      },
      { message: 'the canvas stops scrolling', intervals: [150] },
    )
    .toBe(true)
  return last
}

/**
 * Moves the canvas at most 1 px per axis, so that on every axis it can scroll at
 * all it has room both ways. The default action of an arrow the menu did not
 * claim scrolls the canvas, but only by the room it has; with the card placed
 * flush against a scroll edge that room can be 0 px in one run and 2 px in the
 * next, so the check was decided by layout rounding (a flake on the integration
 * base, 2026-12-25). With room both ways, an unclaimed arrow always shows.
 */
const giveCanvasRoomBothWays = (page: Page) =>
  page.locator(CANVAS).evaluate((el) => {
    const inside = (value: number, max: number) => (max >= 2 ? Math.min(Math.max(value, 1), max - 1) : value)
    el.scrollTo({
      left: inside(el.scrollLeft, el.scrollWidth - el.clientWidth),
      top: inside(el.scrollTop, el.scrollHeight - el.clientHeight),
      behavior: 'instant',
    })
  })

const KEYBOARD_SIZES = [
  { name: 'xs-360', width: 360, height: 800 },
  { name: 'desktop', width: 1440, height: 900 },
] as const

test.describe('responsive sweep — tree menus by keyboard (A12c review M2)', () => {
  for (const { name, width, height } of KEYBOARD_SIZES) {
    const size = { width, height }
    const at = `${name} (${width} × ${height})`
    for (const menu of TREE_MENUS) {
      for (const card of menu.cards) {
        test(`${menu.name}, ${card.which} card: Enter opens it with focus inside and no pan, arrows stay in it, Escape returns to the trigger (${menu.row}) at ${at}`, async ({ page }) => {
          const tree = await openTreeForMenus(page, size)
          const trigger = menu.trigger(tree.getByRole('treeitem', { name: card.title, exact: true }))
          // Focus first (the tree follows the focused card), then place the card as the spec names it.
          await trigger.focus()
          await settledCanvasScroll(page)
          if (card.which === 'root') await panToOrigin(page)
          else await panTriggerToRightEdge(page, trigger)
          await expect(trigger).toBeFocused()
          const before = await settledCanvasScroll(page)

          await page.keyboard.press('Enter')
          const open = await menu.menu(page, card.title)
          const first = menu.shown(open)
          await expect(first).toBeVisible()
          await expect(first, 'focus on the menu’s first item once it is placed').toBeFocused()
          expect(await settledCanvasScroll(page), 'opening by keyboard does not pan the canvas').toEqual(before)

          // Each menu has one item here, and neither moves by arrow of its own (A11a: they keep their own
          // focus handling; the tree's arrows act only on a focused card): an arrow keeps focus where it
          // is, and neither moves tree focus nor pans the canvas — even where the canvas has room to.
          await giveCanvasRoomBothWays(page)
          const roomy = await settledCanvasScroll(page)
          await expect(first, 'focus still in the menu after the 1 px nudge').toBeFocused()
          for (const key of ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft']) {
            await page.keyboard.press(key)
            await expect(first, `${key}: focus stays in the menu`).toBeFocused()
            await expect(first, `${key}: the menu stays open`).toBeVisible()
            expect(await settledCanvasScroll(page), `${key} does not pan the canvas`).toEqual(roomy)
          }

          await page.keyboard.press('Escape')
          await expect(open).toHaveCount(0)
          await expect(trigger, 'Escape returns focus to the trigger').toBeFocused()
        })
      }
    }
  }
})

// ---------------------------------------------------------------------------
// A12/5: the follow-up menu under the soft keyboard (A12a integration review M1).
// ---------------------------------------------------------------------------

/**
 * The long-titled node with a reply to branch from, and a branch that appears
 * once the user branches (as `createBranchingBackend` does for the root). The
 * node's chrome is the one-column fallback's trigger at 844 × 200
 * (`narrow-regions.e2e.ts` FALLBACK_CASES).
 */
const M1_REPLY_ID = 'a1b2c3d4-0000-4000-8000-000000000061'
const M1_BRANCH_TITLE = 'Which tier boundaries would customers understand?'
const LONG_NODE_MESSAGES = [
  messageRow('a1b2c3d4-0000-4000-8000-000000000060', 'n-long', 'user', 'Where should the first tier end?', 4.5),
  messageRow(M1_REPLY_ID, 'n-long', 'assistant', `At a round number a team can check itself. ${BRANCH_REPLY_PARAGRAPH}`, 4.6),
]

const createM1Backend = () => {
  const state = { branched: false, branchCalls: 0 }
  const branch = nodeRow('n-m1-branch', 'n-long', 3, M1_BRANCH_TITLE, 'open', 6)
  const fixtures: TrpcFixtures = {
    ...TREE_FIXTURES,
    nodesByWorkspace: (input) =>
      (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID
        ? state.branched
          ? [...TREE_NODES, branch]
          : TREE_NODES
        : [],
    messagesByNode: (input) => (nodeIdOf(input) === 'n-long' ? LONG_NODE_MESSAGES : (MESSAGES_BY_NODE[nodeIdOf(input)] ?? [])),
    branchAndSendFollowup: () => {
      state.branchCalls += 1
      state.branched = true
      return {
        branchNodeId: 'n-m1-branch',
        annotationId: 'e2e-annotation-m1',
        branchEventMessageId: null,
        userFollowupMessageId: null,
        turnId: 'e2e-turn-m1',
        status: 'completed',
      }
    },
    branchFollowupStatus: () => ({ turnId: 'e2e-turn-m1', status: 'completed', userFollowupMessageId: null }),
  }
  return { state, fixtures }
}

const M1_DEVICE = { width: 844, height: 390 }
const M1_KEYBOARD_OPEN = { width: 844, height: 200 }

/**
 * Opens the follow-up menu on the long-titled node's reply at 844 × 390, then
 * shrinks the viewport to 844 × 200 with the menu open and its box focused, as
 * the soft keyboard does under `interactive-widget=resizes-content` (the narrow
 * file's keyboard cases model it the same way).
 */
const openFollowupUnderKeyboard = async (page: Page) => {
  const backend = createM1Backend()
  const annotations = armAnnotationsAnswer(page, M1_REPLY_ID)
  await signIn(page, M1_DEVICE, { workspaces: POPULATED, fixtures: backend.fixtures })
  await openNode(page, M1_DEVICE.width, LONG_NODE_TITLE)
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await annotations()
  await panel.getByRole('button', { name: 'Branch from this reply', exact: true }).click()
  const followup = page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)
  await expect(followup).toBeFocused()
  await page.setViewportSize(M1_KEYBOARD_OPEN)
  await page.waitForFunction((height) => document.documentElement.clientHeight === height, M1_KEYBOARD_OPEN.height)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expectViewport(page, M1_KEYBOARD_OPEN)
  await expect(followup).toBeFocused()
  // The state the review names: the panel scrolls as one column (A12a's fallback).
  const compact = await panel.evaluate((el) => getComputedStyle(el).overflowY)
  test.info().annotations.push({ type: 'panel overflow-y', description: compact })
  expect(compact, 'the one-column fallback is on (the panel scrolls)').toMatch(/auto|scroll/)
  return { backend, panel, followup, branch: page.getByRole('button', { name: 'Branch', exact: true }) }
}

test.describe('responsive sweep — follow-up menu under the soft keyboard (A12a review M1)', () => {
  test('844 × 390 → 844 × 200: the open menu stays inside the panel’s visible part', async ({ page }) => {
    const { panel } = await openFollowupUnderKeyboard(page)
    const menu = await followupMenuOf(page)
    await expectOverlayInViewport(menu, 'follow-up menu, keyboard open', panel, { timeout: 1500 })
  })

  for (const by of ['click', 'keyboard'] as const) {
    test(`844 × 390 → 844 × 200: Branch is on screen, uncovered, and works by ${by}`, async ({ page }) => {
      const { backend, panel, followup, branch } = await openFollowupUnderKeyboard(page)
      await followup.fill(M1_FOLLOWUP)
      if (by === 'keyboard') {
        await page.keyboard.press('Tab')
        await expect(branch).toBeFocused()
      }
      await expect(branch, 'Branch is wholly in the viewport').toBeInViewport({ ratio: 1, timeout: 1500 })
      expect(await isHitAtCentre(branch), 'Branch is the control at its centre').toBe(true)
      if (by === 'click') await branch.click({ timeout: 2000 })
      else await page.keyboard.press('Enter')
      await expect(panel.getByRole('heading', { name: M1_BRANCH_TITLE })).toBeVisible()
      expect(backend.state.branchCalls).toBe(1)
    })
  }

  // A12c: under load the follow-up's caret and then Branch's focus each scrolled
  // the panel, the list's visible part shrank to 70px, and the cap shrank after
  // Branch had been scrolled into the menu's old height, leaving the focused
  // Branch below the menu's own scrollport (ratio 0, never recovering). Panel
  // scrolls with Branch focused reach the same state without the race: from the
  // menu at its taller cap, to the end. Where Tab leaves the panel depends on
  // the layout under it: on A11d `59f78dc` the cap grew 49px back (the gap the
  // two scrolls left); since A11d's composer line hides while the menu is open
  // (review F13), Tab already leaves it at its tallest (143px; 49px back is
  // 121px). So step back 49px only when that grows it.
  test('844 × 200: a panel scroll that shrinks the menu keeps the focused Branch on screen', async ({ page }) => {
    const { panel, followup, branch } = await openFollowupUnderKeyboard(page)
    await followup.fill(M1_FOLLOWUP)
    await page.keyboard.press('Tab')
    await expect(branch).toBeFocused()
    await expect(branch).toBeInViewport({ ratio: 1 })
    const menu = page.locator('.r6o-popup').getByRole('button', { name: 'Close selection menu' }).locator('..')
    const menuHeight = () => menu.evaluate((el) => el.clientHeight)
    const atStart = await menuHeight()
    await panel.evaluate((el) => el.scrollBy(0, -49))
    const grewBack = await expect
      .poll(menuHeight, { timeout: 1000 })
      .toBeGreaterThan(atStart)
      .then(() => true)
      .catch(() => false)
    if (!grewBack) {
      await panel.evaluate((el) => el.scrollBy(0, 49))
      await expect.poll(menuHeight, { message: 'back where Tab left it, the cap is as it was' }).toBe(atStart)
    }
    test.info().annotations.push({ type: 'taller cap', description: grewBack ? '49px back' : 'where Tab left the panel' })
    const grown = await menuHeight()
    await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect.poll(menuHeight, { message: 'scrolling the panel to its end shrinks the menu' }).toBeLessThan(grown)
    await expect(branch, 'the focused Branch is wholly in the viewport').toBeInViewport({ ratio: 1 })
    expect(await isHitAtCentre(branch), 'Branch is the control at its centre').toBe(true)
  })
})

// ---------------------------------------------------------------------------
// A12/5: "Try guided example" from the first-run offer below `lg` (A12a review
// L2, added by the coordinator 2026-10-04). The guided cases in
// `a11y-reflow.e2e.ts` write the guide's record by hand and the journey runs at
// 1440, so no case had pressed the offer's action at narrow.
// ---------------------------------------------------------------------------

const GUIDED_ID = 'e2e-guided'
const GUIDED_ROOT = 'Should our club start a newsletter now?'
const GUIDED_REPLY_ID = 'b1b2c3d4-0000-4000-8000-000000000002'

/**
 * The intro workspace under the offer (its title is the one the offer shows
 * on), and a guided-example create that lists a new workspace with one root
 * and its conversation, as the server's example copy does.
 */
const createGuidedEntryBackend = () => {
  const state = { created: 0 }
  const guided = { id: GUIDED_ID, title: 'Guided example', summary: null }
  const fixtures: TrpcFixtures = {
    ...TREE_FIXTURES,
    workspacesList: () => (state.created > 0 ? [guided, ...INTRO_WORKSPACES] : INTRO_WORKSPACES),
    workspaceCreateFromExample: () => {
      state.created += 1
      const at = new Date(Date.UTC(2026, 0, 3)).toISOString()
      return { ...guided, authorUserId: E2E_USER_ID, rootNodeId: 'g-root', createdAt: at, updatedAt: at }
    },
    nodesByWorkspace: (input) => {
      const workspaceId = (input as { workspaceId?: string } | undefined)?.workspaceId
      if (workspaceId === GUIDED_ID) return [nodeRow('g-root', null, 0, GUIDED_ROOT, 'open', 0, GUIDED_ID)]
      return workspaceId === TREE_WORKSPACE_ID ? TREE_NODES : []
    },
    messagesByNode: (input) =>
      nodeIdOf(input) === 'g-root'
        ? [
            messageRow('b1b2c3d4-0000-4000-8000-000000000001', 'g-root', 'user', 'I have four free weeks. Should I start now?', 0),
            messageRow(GUIDED_REPLY_ID, 'g-root', 'assistant', 'Start smaller: a four-week plan rarely survives week one.', 1),
          ]
        : (MESSAGES_BY_NODE[nodeIdOf(input)] ?? []),
  }
  return { state, fixtures }
}

test.describe('responsive sweep — guided example from the first-run offer at narrow (A12a review L2)', () => {
  test('390 × 844: "Try guided example" opens the example’s main topic with the guide, all reachable', async ({ page }) => {
    const size = { width: 390, height: 844 }
    const backend = createGuidedEntryBackend()
    await signIn(page, size, { workspaces: INTRO_WORKSPACES, fixtures: backend.fixtures, guidance: 'fresh' })
    const guide = page.getByRole('region', { name: 'Guide', exact: true })
    await expect(guide.getByText(GUIDE_OFFER_TEXT, { exact: true })).toBeVisible()
    await expectRegionModel(page, 'workspaces', 'guided offer at 390 × 844, list landing')

    await guide.getByRole('button', { name: 'Try guided example', exact: true }).click()

    // The created example: listed, active, its main topic open in the conversation
    // region under the guide at step 1, focus on the guide's step text.
    const panel = page.getByRole('region', PANEL_LOCATOR)
    await expect(panel.getByRole('heading', { name: GUIDED_ROOT })).toBeVisible()
    expect(backend.state.created, 'one create').toBe(1)
    await expect(guide.getByRole('list', { name: 'Guide steps' }).locator('[aria-current="step"]')).toHaveText('1. Branch')
    await expectRegionModel(page, 'conversation', 'guided example at 390 × 844, main topic open')
    await expectFocusPlaced(page, 'after Try guided example')

    const soft = softly()
    await soft.check('floor', () => expectNoShellOverflow(page, 'guided example, main topic, 390 × 844'))
    await soft.check('guide strip in the viewport', () => expectOverlayInViewport(guide, 'guide strip at 390 × 844'))
    await soft.check('region row height', () => expectRegionRowHeight(page, 'guided example, conversation, 390 × 844'))
    await evidenceScreenshot(page, 390, 'a12-guided-from-offer')
    await soft.check('guide reachable', () => expectReachableTargets(page, guide, 'guide strip at 390 × 844'))
    await soft.check('main topic reachable', () =>
      expectReachableTargets(page, page.locator('[data-region="conversation"]'), 'main topic at 390 × 844'),
    )
    // The created example's tree, through the bar.
    await page.getByRole('button', BAR_TO_TREE).click()
    await expectRegionModel(page, 'tree', 'guided example at 390 × 844, tree')
    await expectFocusPlaced(page, 'after ‹ Tree')
    await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem', { name: GUIDED_ROOT })).toBeVisible()
    await soft.check('tree floor', () => expectNoShellOverflow(page, 'guided example, tree, 390 × 844'))
    await soft.check('tree reachable', () =>
      expectReachableTargets(page, page.locator('[data-region="tree"]'), 'guided tree at 390 × 844', { treeCanvas: true }),
    )
    soft.done('guided example from the offer at 390 × 844')
  })
})

// ---------------------------------------------------------------------------
// A12/6: the core loop by touch, and reachability per region (spec X5, M1).
// ---------------------------------------------------------------------------

/** A11d's touch device (`a11y-reflow.e2e.ts`, "on a touch device"): `(hover: none)`, `(pointer: coarse)`, the viewport meta. */
const TOUCH_DEVICE = {
  hasTouch: true,
  isMobile: true,
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
} as const

const TOUCH_SIZES = [
  { name: 'xs', width: 390, height: 844 },
  { name: 'xs-360', width: 360, height: 800 },
] as const
const SHORT_SIZES = [
  { name: '200% zoom @1440, real height', width: 720, height: 450 },
  { name: 'phone landscape', width: 844, height: 390 },
] as const

/**
 * A tap a touch user can make: the control is shown without hover (computed
 * opacity 1, spec X5 "hover: none") and on screen, then tapped.
 */
const tapVisible = async (control: Locator, label: string) => {
  await expect(control, `${label} is on screen`).toBeVisible()
  await expect(control, `${label} shows without hover`).toHaveCSS('opacity', '1')
  await control.tap()
}

/**
 * The five states the reachability scan runs in (spec X5): the workspace list,
 * the tree with a node open, the conversation, the merge proposal and the guide.
 * Each reaches its state, asserts it, and returns the region to scan.
 */
type ScanState = 'workspaces list' | 'tree, node open' | 'conversation' | 'merge proposal' | 'guide'
const SCAN_STATES: ScanState[] = ['workspaces list', 'tree, node open', 'conversation', 'merge proposal', 'guide']

const reachScanState = async (page: Page, size: Size, state: ScanState): Promise<{ region: Locator; treeCanvas?: boolean }> => {
  const at = `${size.width} × ${size.height}`
  if (state === 'guide') {
    const backend = createGuidedEntryBackend()
    await signIn(page, size, { workspaces: INTRO_WORKSPACES, fixtures: backend.fixtures, guidance: 'fresh' })
    const guide = page.getByRole('region', { name: 'Guide', exact: true })
    await guide.getByRole('button', { name: 'Try guided example', exact: true }).click()
    await expect(page.getByRole('region', PANEL_LOCATOR).getByRole('heading', { name: GUIDED_ROOT })).toBeVisible()
    await expect(guide.getByRole('list', { name: 'Guide steps' }).locator('[aria-current="step"]')).toHaveText('1. Branch')
    if (isNarrow(size.width)) await expectRegionModel(page, 'conversation', `${at}, guide over the main topic`)
    return { region: guide }
  }
  const merge = createMergeFixtures()
  await signIn(page, size, { workspaces: POPULATED, fixtures: merge.fixtures })
  if (state === 'workspaces list') {
    await expectListLanding(page, size.width, `${at}, list`)
    return { region: page.locator('[data-region="workspaces"]') }
  }
  await openNode(page, size.width, 'Pricing branch')
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
  if (state === 'tree, node open') {
    if (isNarrow(size.width)) {
      await page.getByRole('button', BAR_TO_TREE).click()
      await expectRegionModel(page, 'tree', `${at}, tree with the branch open`)
      await expectFocusPlaced(page, `${at}, after ‹ Tree`)
    }
    await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('aria-selected', 'true')
    return { region: page.locator('[data-region="tree"]'), treeCanvas: true }
  }
  if (isNarrow(size.width)) await expectRegionModel(page, 'conversation', `${at}, conversation`)
  if (state === 'merge proposal') {
    await panel.getByRole('button', { name: 'Merge branch back to parent', exact: true }).click()
    const card = panel.getByRole('group', { name: 'Merge proposal', exact: true })
    await expect(card.getByRole('button', { name: 'Approve and bring back', exact: true })).toBeVisible()
    expect(merge.calls.initiateNodeMerge).toBe(1)
  }
  return { region: page.locator('[data-region="conversation"]') }
}

// ---------------------------------------------------------------------------
// A13 stage 2, Step 0 (coordinator decision): a pending `ui` Button is
// `aria-disabled` + `aria-busy` (A13 C9) and stays in the reachability scan, so
// a required case scans one while it is pending. The welcome screen's "New
// blank workspace" is held pending by a create that never answers.
// ---------------------------------------------------------------------------

test.describe('responsive sweep — a pending control stays reachable (A13)', () => {
  for (const size of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    const at = `${size.width} × ${size.height}`

    test(`welcome screen, "New blank workspace" pending, at ${at}`, async ({ page }) => {
      await signIn(page, size, {
        guidance: 'fresh',
        fixtures: { workspaceCreate: () => new Promise(() => {}) },
      })
      const welcome = page.getByRole('region', { name: /opening or creating a workspace/i })
      const blank = welcome.getByRole('button', { name: 'New blank workspace' })
      await blank.click()
      await expect(blank).toHaveAttribute('aria-busy', 'true')
      await expect(blank).toHaveAttribute('aria-disabled', 'true')
      await expectNoShellOverflow(page, `pending create ${at}`)
      await expectReachableTargets(page, welcome, `welcome, create pending, ${at}`)
    })
  }
})

test.describe('responsive sweep — touch', () => {
  test.use(TOUCH_DEVICE)

  for (const { name, width, height } of TOUCH_SIZES) {
    const size = { width, height }
    const at = `${name} (${width} × ${height})`

    test(`Branch → Explore → Approve → Resume by tap at ${at}`, async ({ page }) => {
      const { merge, state, fixtures } = createBranchingBackend()
      await signIn(page, size, { workspaces: POPULATED, fixtures })
      expect(await page.evaluate(() => matchMedia('(hover: none)').matches), 'the device reports no hover').toBe(true)
      const tree = page.getByRole('tree', TREE_LOCATOR)
      const panel = page.getByRole('region', PANEL_LOCATOR)

      // Workspaces: the list landing; tap the workspace.
      await expectListLanding(page, width, `${at}, list`)
      await tapVisible(page.getByRole('button', POPULATED_ROW), 'the workspace row')
      await expectRegionModel(page, 'tree', `${at}, tree`)
      await expectFocusPlaced(page, `${at}, after choosing the workspace`)

      // Open the root from its card: the conversation.
      const annotations = armAnnotationsAnswer(page, BRANCHED_REPLY_ID)
      await tapVisible(tree.getByRole('button', { name: 'Open Pricing strategy', exact: true }), 'Open on the root card')
      await expectRegionModel(page, 'conversation', `${at}, root conversation`)
      await expectFocusPlaced(page, `${at}, after opening the root`)
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()

      // Branch from the reply, once its annotations are in (A12a `1809d15`, spec L10).
      await annotations()
      await tapVisible(panel.getByRole('button', { name: 'Branch from this reply', exact: true }).first(), 'Branch from this reply')
      const followup = page.getByPlaceholder(FOLLOWUP_PLACEHOLDER)
      await expect(followup).toBeFocused()
      await followup.fill(BRANCH_FOLLOWUP)
      await tapVisible(page.getByRole('button', { name: 'Branch', exact: true }), 'Branch')
      await expect(panel.getByRole('heading', { name: 'Pricing branch' })).toBeVisible()
      await expect(panel.getByRole('group', { name: 'Branch provenance' })).toBeVisible()
      await expectRegionModel(page, 'conversation', `${at}, the new branch`)
      await expectFocusPlaced(page, `${at}, after branching`)
      expect(state.branchCalls, 'one branch').toBe(1)

      // Explore: the tree and back, by the bar.
      await tapVisible(page.getByRole('button', BAR_TO_TREE), '‹ Tree')
      await expectRegionModel(page, 'tree', `${at}, the branch in the tree`)
      await expectFocusPlaced(page, `${at}, after ‹ Tree`)
      await expect(tree.getByRole('treeitem', { name: 'Pricing branch' })).toHaveAttribute('aria-selected', 'true')
      await tapVisible(page.getByRole('button', { name: 'Open conversation: Pricing branch', exact: true }), 'Conversation ›')
      await expectRegionModel(page, 'conversation', `${at}, Conversation ›`)
      await expectFocusPlaced(page, `${at}, after Conversation ›`)

      // Approve: Merge, the proposal, Approve and bring back.
      await tapVisible(panel.getByRole('button', { name: 'Merge branch back to parent', exact: true }), 'Merge')
      const card = panel.getByRole('group', { name: 'Merge proposal', exact: true })
      await expect(card).toBeVisible()
      await tapVisible(card.getByRole('button', { name: 'Approve and bring back', exact: true }), 'Approve and bring back')

      // Resume: the parent, the arrival marked.
      await expect(panel.getByRole('heading', { name: 'Pricing strategy' })).toBeVisible()
      await expect(panel.getByText('Just brought back', { exact: true })).toBeInViewport()
      await expectRegionModel(page, 'conversation', `${at}, arrived in the parent`)
      await expectFocusPlaced(page, `${at}, after approving`)
      expect(merge.calls.initiateNodeMerge, 'one proposal').toBe(1)
      expect(merge.calls.approveMerge, 'one approve').toBe(1)
      await evidenceScreenshot(page, width, 'a12-touch-loop-arrival')
    })

    for (const state of SCAN_STATES) {
      test(`reachable targets by touch: ${state} at ${at}`, async ({ page }) => {
        const { region, treeCanvas } = await reachScanState(page, size, state)
        await expectNoShellOverflow(page, `${state} by touch at ${at}`)
        await expectReachableTargets(page, region, `${state} by touch at ${at}`, { treeCanvas })
      })
    }
  }
})

test.describe('responsive sweep — reachability at short heights', () => {
  for (const { name, width, height } of SHORT_SIZES) {
    const size = { width, height }
    const at = `${name} (${width} × ${height})`
    for (const state of SCAN_STATES) {
      test(`reachable targets: ${state} at ${at}`, async ({ page }) => {
        const { region, treeCanvas } = await reachScanState(page, size, state)
        await expectNoShellOverflow(page, `${state} at ${at}`)
        await expectReachableTargets(page, region, `${state} at ${at}`, { treeCanvas })
      })
    }
  }

  test('the region row keeps its height under the guide strip at phone landscape (844 × 390)', async ({ page }) => {
    const size = { width: 844, height: 390 }
    await reachScanState(page, size, 'guide')
    await expect(page.getByRole('region', { name: 'Guide', exact: true })).toBeVisible()
    await expectRegionRowHeight(page, 'conversation under the guide strip at 844 × 390')
    await evidenceScreenshot(page, 844, 'a12-region-row-under-guide')
  })
})

// WCAG 1.4.10 is defined at 320 px, narrower than the narrowest phone in the matrix.
test.describe('responsive sweep — WCAG 1.4.10 reflow, 320 × 800', () => {
  for (const state of SCAN_STATES) {
    test(`no sideways scrolling, every target reachable: ${state}`, async ({ page }) => {
      const { region, treeCanvas } = await reachScanState(page, WCAG_REFLOW_SIZE, state)
      await expectNoShellOverflow(page, `${state} at 320 × 800`)
      await expectReachableTargets(page, region, `${state} at 320 × 800`, { treeCanvas })
    })
  }
})
