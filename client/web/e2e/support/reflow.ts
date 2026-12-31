/**
 * The reflow harness's measurement helpers (A12/1): the width constants, the
 * page and shell overflow checks, the target-size check, the evidence
 * screenshots and A12a's region helpers, moved out of `a11y-reflow.e2e.ts`
 * unchanged, with `isHitAtCentre` from `narrow-regions.e2e.ts`, so a second spec
 * file can import them (a spec file cannot be imported without registering its
 * tests). Not a spec file (`testMatch` is `*.e2e.ts`).
 */
import { expect, test, type Locator, type Page } from '@playwright/test'

import {
  BAR_TO_CONVERSATION,
  BAR_TO_TREE,
  BAR_TO_WORKSPACES,
  LIST_HEADING,
  PANEL_LOCATOR,
  POPULATED_ROW,
  TREE_LOCATOR,
} from './regions'
import { auditMoment } from './axe'

/** ADR-0004 — Tailwind's default set. `lg` is the product's canonical boundary. */
export const BREAKPOINTS = [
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
export const ZOOM_200_EQUIVALENT = { name: '200% zoom @1440', width: 720 }

/**
 * Verification widths, not breakpoints (A10, round 2 Q4, 2026-09-22): 390 is
 * the phone width the phase verifies at, and it broke a circular "390px
 * integration with A12" clause on three tickets. The Tailwind breakpoint set
 * ADR-0004 fixes is unchanged; this list only adds a measurement.
 */
export const VERIFICATION_WIDTHS = [{ name: 'xs', width: 390 }] as const

export const ALL_WIDTHS = [...VERIFICATION_WIDTHS, ...BREAKPOINTS, ZOOM_200_EQUIVALENT]

/** A12 spec §2: a supported size. The harness's seven widths run at a height of 900. */
export type MeasuredSize = { name: string; width: number; height: number }

/**
 * A12 spec §2: the four supported sizes the sweep adds to `ALL_WIDTHS` (which
 * stays ADR-0004's list, unchanged — coordinator D2): the narrowest phone,
 * 200% zoom on a 1440 × 900 window at its real halved height (A-T3e §1), a
 * phone in landscape, and a wide desktop (Open Question 1's default). Names
 * differ from `ALL_WIDTHS`' so test titles stay unique (720 is in both).
 */
export const SWEEP_SIZES: readonly MeasuredSize[] = [
  { name: 'xs-360', width: 360, height: 800 },
  { name: '200% zoom @1440, real height', width: 720, height: 450 },
  { name: 'phone landscape', width: 844, height: 390 },
  { name: 'wide', width: 1920, height: 1080 },
]

/** Every supported size (A12 spec §2): `ALL_WIDTHS` at 900, then `SWEEP_SIZES`. The public pages are measured at all of them. */
export const MEASURED_SIZES: readonly MeasuredSize[] = [
  ...ALL_WIDTHS.map((entry) => ({ ...entry, height: 900 })),
  ...SWEEP_SIZES,
]

/**
 * The sizes the signed-in states run at (ADR-0004, amended 2026-12-30). The
 * signed-in shell has one viewport breakpoint, `lg`, so these are both sides of
 * it: the narrowest phone, 200% zoom at its real height, a phone in landscape
 * (the shortest), `lg` itself (the tightest docked layout) and the design canvas.
 * A signed-in style that starts to use another breakpoint needs its size here.
 */
export const SIGNED_IN_SIZES: readonly MeasuredSize[] = [
  { name: 'xs-360', width: 360, height: 800 },
  { name: '200% zoom @1440, real height', width: 720, height: 450 },
  { name: 'phone landscape', width: 844, height: 390 },
  { name: 'lg', width: 1024, height: 900 },
  { name: 'design', width: 1440, height: 900 },
]

/** For signed-in behaviour that does not depend on the size: one size in each layout, narrow and docked. */
export const LAYOUT_SIZES: readonly MeasuredSize[] = [
  { name: 'xs-360', width: 360, height: 800 },
  { name: 'design', width: 1440, height: 900 },
]

/**
 * WCAG 1.4.10 (Reflow) is defined at 320 CSS px, 400% zoom on a 1280 window. Not
 * in the lists above: the main screens only are checked at it (ADR-0004).
 */
export const WCAG_REFLOW_SIZE = { width: 320, height: 800 } as const

/**
 * The viewport guard (A12/3): the case is measuring at the size its loop
 * names, height included, both as Playwright set it and as the page lays out.
 * Every helper that sets the viewport calls it, so a height that stops flowing
 * through (a hard-coded 900) fails here instead of measuring the wrong size.
 */
export const expectViewport = async (page: Page, size: { width: number; height: number }) => {
  expect(page.viewportSize(), 'the viewport the case set').toEqual(size)
  // Before the first navigation there is no viewport meta: under `isMobile`
  // Chromium lays `about:blank` out at 980 px, so only a loaded page is read.
  if (page.url() === 'about:blank') return
  const laidOut = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  expect(laidOut, 'the viewport the page lays out in').toEqual(size)
}

/**
 * Measures one loaded page at every supported size: loads it at the first and
 * resizes through the rest, from the top of the page each time. For the public
 * pages only: their layout is CSS alone (no script reads the window's size), so
 * a resized page lays out as one loaded at that size. Each size is a step, and a
 * failure at one names it, a hang included (the step's own timeout).
 */
export const measureAtEachSize = async (
  page: Page,
  load: () => Promise<void>,
  measure: (size: MeasuredSize, at: string) => Promise<void>,
) => {
  test.setTimeout(60_000)
  await page.setViewportSize({ width: MEASURED_SIZES[0].width, height: MEASURED_SIZES[0].height })
  await load()
  for (const size of MEASURED_SIZES) {
    const { name, width, height } = size
    const at = `${name} (${width} × ${height})`
    try {
      await test.step(
        at,
        async () => {
          await page.setViewportSize({ width, height })
          await expectViewport(page, { width, height })
          await page.evaluate(() => window.scrollTo(0, 0))
          await measure(size, at)
          await auditMoment(page, test.info(), at)
        },
        { timeout: 15_000 },
      )
    } catch (error) {
      if (error instanceof Error) {
        const { message } = error
        error.message = `At ${at}: ${message}`
        error.stack = error.stack?.replace(message, () => error.message)
      }
      throw error
    }
  }
}

/**
 * Below `lg` the public shell collapses its navigation into the sheet menu,
 * and the signed-in shell shows one region at a time (A12a).
 */
export const LG = 1024

/** ADR-0004 — no page-level horizontal scrolling at any supported width. */
export const hasHorizontalOverflow = (page: Page) =>
  page.evaluate(() => {
    const doc = document.documentElement
    // 1px of tolerance: sub-pixel rounding routinely produces a harmless 0.5px.
    return doc.scrollWidth > doc.clientWidth + 1
  })

/** Reports what actually overflowed, so a failure is actionable rather than just red. */
export const overflowingElements = (page: Page) =>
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

export const expectNoOverflow = async (page: Page, label: string) => {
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
export const shellRegionOverflow = (page: Page) =>
  page.evaluate(() => {
    const scrollsY = (el: Element) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY)
    let canvasScroller: Element | null = document.querySelector('[role="tree"]')?.parentElement ?? null
    while (canvasScroller && !['auto', 'scroll'].includes(getComputedStyle(canvasScroller).overflowX)) {
      canvasScroller = canvasScroller.parentElement
    }
    const regions = new Set<HTMLElement>([
      // A13 stage 2: the sidebar is a `nav` and the conversation panel a `section`,
      // and the tree view and the guide strip are named only while they show
      // something, so the shell's panes are matched by every element they may be
      // (and those two by their data hooks).
      ...document.querySelectorAll<HTMLElement>(
        'main, section[aria-label], aside[aria-label], nav[aria-label], section[data-tree-view], section[data-guide]',
      ),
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
export const expectNoShellOverflow = async (page: Page, label: string) => {
  await expectNoOverflow(page, label)
  const regions = await shellRegionOverflow(page)
  if (regions.length > 0) {
    throw new Error(`Horizontal overflow inside the signed-in shell at ${label}: ${regions.join(', ')}`)
  }
}

/** A-T3e: every merge control is at least 24×24 CSS px (A11b spec, "Touch targets"). */
export const expectTargetSize = async (control: ReturnType<Page['getByRole']>, label: string) => {
  const box = await control.boundingBox()
  expect(box, `${label} has no box`).not.toBeNull()
  expect(box!.width, `${label} width`).toBeGreaterThanOrEqual(24)
  expect(box!.height, `${label} height`).toBeGreaterThanOrEqual(24)
}

/**
 * Evidence screenshots for the ticket, taken only when `E2E_SCREENSHOT_DIR` is
 * set and only at the review widths (A12/3 adds 360); a normal run writes nothing.
 */
export const SCREENSHOT_WIDTHS: ReadonlySet<number> = new Set([1440, 768, 390, 360])
export const evidenceScreenshot = async (page: Page, width: number, state: string) => {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir || !SCREENSHOT_WIDTHS.has(width)) return
  await page.screenshot({ path: `${dir}/${state}-${width}.png` })
}

/**
 * A12a: the narrow-screen region model. Below `lg` the signed-in shell shows one
 * region at a time — workspaces, tree or conversation — and lands on the
 * workspace list (A12a spec §1–3). Every signed-in case below `lg` reaches the
 * tree and the conversation through these helpers (spec H3), so a case reads a
 * card only with the tree on screen and the panel only with the conversation on
 * screen. At `lg` and above each helper is a no-op apart from the check it runs.
 */
export const isNarrow = (width: number) => width < LG

/**
 * The tree is on screen, read from its cards: the `tree` element itself has no
 * box of its own (its cards are positioned), so it never reads as visible.
 */
export const assertTreeVisible = async (page: Page) => {
  await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem').first()).toBeVisible()
}

/**
 * At narrow, the conversation is the one region on screen: the panel shown and
 * filling the tree view's width, no tree card exposed (a hidden region's cards
 * drop out of role queries), ‹ Tree offered.
 */
export const assertConversationRegion = async (page: Page) => {
  const panel = page.getByRole('region', PANEL_LOCATOR)
  await expect(panel).toBeVisible()
  await expect(page.getByRole('tree', TREE_LOCATOR).getByRole('treeitem')).toHaveCount(0)
  await expect(page.getByRole('button', BAR_TO_TREE)).toBeVisible()
  const widths = await panel.evaluate((el) => ({
    panel: el.getBoundingClientRect().width,
    view: el.closest('section[data-tree-view]')?.getBoundingClientRect().width ?? 0,
  }))
  expect(widths.view, 'the tree view has a box').toBeGreaterThan(0)
  expect(Math.abs(widths.panel - widths.view), 'the conversation fills the tree view').toBeLessThanOrEqual(1)
}

/**
 * Brings the tree on screen. At narrow: from the list landing, taps the
 * workspace row (`row`, the populated one by default); then, if a
 * conversation is open, taps ‹ Tree.
 */
export const toTree = async (page: Page, width: number, row: { name: RegExp } = POPULATED_ROW) => {
  if (!isNarrow(width)) return
  if (await page.getByRole('heading', LIST_HEADING).isVisible()) {
    await page.getByRole('button', row).click()
  }
  const back = page.getByRole('button', BAR_TO_TREE)
  if (await back.isVisible()) await back.click()
  await assertTreeVisible(page)
  // The tree region's bar: the way back to the list is always offered.
  await expect(page.getByRole('button', BAR_TO_WORKSPACES)).toBeVisible()
}

/** Back into the conversation that is still open: at narrow, the bar's Conversation ›. */
export const toConversation = async (page: Page, width: number) => {
  if (!isNarrow(width)) return
  await page.getByRole('button', BAR_TO_CONVERSATION).click()
  await assertConversationRegion(page)
}

/** Opens a node's conversation from its card, reaching the tree first. */
export const openNode = async (page: Page, width: number, title: string) => {
  await toTree(page, width)
  await page.getByRole('tree', TREE_LOCATOR).getByRole('button', { name: `Open ${title}`, exact: true }).click()
  if (isNarrow(width)) await assertConversationRegion(page)
}

/**
 * Reads tree state — a card's selection or description, the Recenter control —
 * while a conversation is open. At narrow those mean nothing with the
 * conversation on screen, so the read goes to the tree and comes back.
 */
export const readInTree = async (page: Page, width: number, read: () => Promise<void>) => {
  const narrow = isNarrow(width)
  if (narrow) await toTree(page, width)
  await read()
  if (narrow) await toConversation(page, width)
}

/** The control's centre is the control itself, not something painted over it. */
export const isHitAtCentre = (control: ReturnType<Page['getByRole']>) =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && (hit === el || el.contains(hit))
  })

// ---------------------------------------------------------------------------
// A12/2: overlays, reachability and the region row (A12 spec §3, review M1).
// Each one is proven able to fail by the seeded self-checks in
// `a11y-reflow.e2e.ts` ("reflow harness self-check"), at 360 × 800 and 720 × 450.
// ---------------------------------------------------------------------------

type Box = { left: number; top: number; right: number; bottom: number }

/**
 * Where `overlay` runs past the viewport, and past `region`'s visible box when
 * one is given: one entry per side, with the overrun in px. Empty when it fits.
 * The region's visible box is its client box (inside borders and scrollbars)
 * intersected with the viewport, so a menu inside the tree canvas is held to
 * the part of the canvas the user can see, not to the canvas's scrollable extent.
 */
const overlayOverruns = async (overlay: Locator, region?: Locator): Promise<string[]> => {
  const box = await overlay.evaluate((el): Box | null => {
    const rect = el.getBoundingClientRect()
    return rect.width === 0 && rect.height === 0
      ? null
      : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  })
  if (box === null) return ['the overlay has no box']
  const viewport = await overlay.page().evaluate(
    (): Box => ({
      left: 0,
      top: 0,
      right: document.documentElement.clientWidth,
      bottom: document.documentElement.clientHeight,
    }),
  )
  const overruns = (within: Box, name: string) =>
    (
      [
        ['left', within.left - box.left],
        ['top', within.top - box.top],
        ['right', box.right - within.right],
        ['bottom', box.bottom - within.bottom],
      ] as const
    )
      // 1 px of tolerance, as the overflow checks have: sub-pixel rounding.
      .filter(([, by]) => by > 1)
      .map(([side, by]) => `past the ${name}'s ${side} edge by ${Math.round(by)}px`)
  const found = overruns(viewport, 'viewport')
  if (region) {
    const visible = await region.evaluate((el, view): Box => {
      const rect = el.getBoundingClientRect()
      const left = rect.left + el.clientLeft
      const top = rect.top + el.clientTop
      return {
        left: Math.max(left, view.left),
        top: Math.max(top, view.top),
        right: Math.min(left + el.clientWidth, view.right),
        bottom: Math.min(top + el.clientHeight, view.bottom),
      }
    }, viewport)
    found.push(...overruns(visible, 'region'))
  }
  return found
}

/**
 * Ticket criterion "overlays remain within the viewport" (A12 spec §3): the
 * overlay's box lies inside the viewport, and inside `region`'s visible box when
 * one is given (the tree canvas scroller for a tree card's menus, the message
 * list for the follow-up menu), on both axes, with 1 px of tolerance. Polls, so
 * an opening animation settles first; the error names each side and its overrun.
 * `timeout` is for the self-checks, which expect a rejection.
 */
export const expectOverlayInViewport = async (
  overlay: Locator,
  label: string,
  region?: Locator,
  { timeout }: { timeout?: number } = {},
) => {
  await expect
    .poll(() => overlayOverruns(overlay, region), {
      message: `${label}: the overlay is wholly inside the viewport${region ? ' and its region' : ''}`,
      timeout,
    })
    .toEqual([])
}

/** The roles and elements a user acts on (A12 spec §3, `expectReachableTargets`). */
const TARGET_SELECTOR = [
  'button',
  'a[href]',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="treeitem"]',
  '[role="switch"]',
  '[role="checkbox"]',
  'input:not([type="hidden"])',
  'textarea',
  'select',
].join(', ')

/** The opacity a target is painted with: its own times every ancestor's. */
const effectiveOpacity = (control: Locator) =>
  control.evaluate((el) => {
    let opacity = 1
    for (let node: Element | null = el; node; node = node.parentElement) {
      opacity *= Number.parseFloat(getComputedStyle(node).opacity)
    }
    return opacity
  })

/**
 * A target painted at (near) zero opacity is laid out and hit-testable, so the
 * other checks would pass it unseen. A11d r1-20 hides "Branch from this reply"
 * that way until its reply is hovered or holds focus; the scan reveals it as a
 * user would before judging it:
 *   - a device that cannot hover (`hover: none`) has nothing to reveal it with,
 *     so a target hidden at rest there is unreachable;
 *   - elsewhere, the pointer over it and keyboard focus on it must each bring
 *     it to full opacity within the transition.
 * Only hidden targets are hovered and focused.
 */
const revealFailures = async (page: Page, control: Locator): Promise<string[]> => {
  if ((await effectiveOpacity(control)) >= 0.5) return []
  if (await page.evaluate(() => matchMedia('(hover: none)').matches)) {
    return ['hidden: opacity 0 at rest on a device that cannot hover']
  }
  const revealed = () =>
    expect
      .poll(() => effectiveOpacity(control), { timeout: 1000 })
      .toBeGreaterThanOrEqual(0.99)
      .then(() => true)
      .catch(() => false)
  const failed: string[] = []
  await control.hover({ timeout: 2000 }).catch(() => undefined)
  if (!(await revealed())) failed.push('hidden: the pointer over it does not reveal it')
  // The pointer off it (the page's top-left corner) and the fade out done, so
  // only focus can reveal it.
  await page.mouse.move(0, 0)
  await expect
    .poll(() => effectiveOpacity(control), { timeout: 1000 })
    .toBeLessThan(0.5)
    .catch(() => undefined)
  await control.focus()
  if (!(await revealed())) failed.push('hidden: keyboard focus does not reveal it')
  return failed
}

/** Marks this scan's targets in `region`; returns what the size check needs, read before any scroll. */
type TargetFacts = { id: string; name: string; width: number; height: number; exempt: 'inline' | 'spaced' | null }

/**
 * A12 spec §3 (review M1): every control a user can act on in `region` can be
 * reached. For each visible target (a button, link, menu item, tab, tree item,
 * switch, checkbox or form field) that is not natively `disabled` and is under
 * no `[inert]`:
 *   1. it is scrolled into view, then wholly inside the viewport
 *      (`toBeInViewport({ ratio: 1 })`). Scrolling into view also scrolls an
 *      `overflow: hidden` box, which a user cannot do, so a target that needed
 *      one scrolled is reported as clipped (and the box is put back);
 *   2. the element at its centre is the target (`isHitAtCentre`): nothing is
 *      painted over it;
 *   3. it is at least 24 × 24 CSS px (A-T3e §2; the owner's 2026-10-03 resolution),
 *      except under WCAG 2.5.8's inline exception (a link inside a `p` or `li`
 *      with other text) and spacing exception (a 24 px circle centred on its box
 *      meets no other target and no other undersized target's circle);
 *   4. it is seen (`revealFailures`): one painted at opacity 0 at rest is
 *      revealed by the pointer and by keyboard focus, and never hidden at rest
 *      on a device that cannot hover (A11d r1-20).
 * `aria-disabled` controls stay in: the app keeps them focusable and tappable for
 * their reason. `treeCanvas`: the tree region, whose canvas scrolls in two
 * dimensions by design — only the region bar, Recenter and the controls of
 * cards wholly inside the canvas's visible box are scanned; it never pans to an
 * off-screen card. Every offender is collected, then one error lists each with
 * its failing check. Scrolling, hovering and focusing change state, so call it last in a case.
 */
export const expectReachableTargets = async (
  page: Page,
  region: Locator,
  label: string,
  { treeCanvas = false }: { treeCanvas?: boolean } = {},
) => {
  const scanId = `scan-${Date.now()}-${Math.round(Math.random() * 1e6)}`
  const targets = await region.evaluate(
    (root, { selector, scanId, treeCanvas }): TargetFacts[] => {
      const isShown = (el: Element) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === 'visible'
      }
      const usable = (el: Element) =>
        isShown(el) && !(el as HTMLButtonElement).disabled && el.closest('[inert]') === null
      let candidates = [...root.querySelectorAll(selector)].filter(usable)
      if (treeCanvas) {
        // The canvas: only cards wholly inside its visible box, never panning to the rest.
        const tree = root.querySelector('[role="tree"]')
        let scroller = tree?.parentElement ?? null
        while (scroller && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowX)) {
          scroller = scroller.parentElement
        }
        const view = scroller?.getBoundingClientRect()
        const inView = (el: Element) => {
          if (!scroller || !view || !scroller.contains(el)) return true
          const card = el.closest('[role="treeitem"]') ?? el
          const box = card.getBoundingClientRect()
          const right = view.left + scroller.clientLeft + scroller.clientWidth
          const bottom = view.top + scroller.clientTop + scroller.clientHeight
          return box.left >= view.left - 1 && box.top >= view.top - 1 && box.right <= right + 1 && box.bottom <= bottom + 1
        }
        candidates = candidates.filter(inView)
        // The region bar sits beside the region containers in the region row, in none of them.
        const row = root.closest('[data-region-row]')
        if (row) {
          candidates.push(
            ...[...row.querySelectorAll(selector)].filter((el) => el.closest('[data-region]') === null && usable(el)),
          )
        }
      }
      const boxes = candidates.map((el) => el.getBoundingClientRect())
      const centre = (box: DOMRect) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
      const undersized = (box: DOMRect) => box.width < 24 || box.height < 24
      // Distance from a point to a rectangle (0 inside it).
      const toRect = (p: { x: number; y: number }, box: DOMRect) =>
        Math.hypot(Math.max(box.left - p.x, 0, p.x - box.right), Math.max(box.top - p.y, 0, p.y - box.bottom))
      return candidates.map((el, index) => {
        const box = boxes[index]
        let exempt: TargetFacts['exempt'] = null
        if (undersized(box)) {
          const block = el.tagName === 'A' ? el.closest('p, li') : null
          if (block && (block.textContent ?? '').trim().length > (el.textContent ?? '').trim().length) {
            exempt = 'inline'
          } else {
            const c = centre(box)
            const crowded = boxes.some((other, j) => {
              if (j === index || candidates[j].contains(el) || el.contains(candidates[j])) return false
              if (toRect(c, other) < 12) return true
              const o = centre(other)
              return undersized(other) && Math.hypot(c.x - o.x, c.y - o.y) < 24
            })
            if (!crowded) exempt = 'spaced'
          }
        }
        const id = `${scanId}-${index}`
        el.setAttribute('data-e2e-target', id)
        const name =
          el.getAttribute('aria-label') ??
          ((el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) ||
            el.getAttribute('placeholder') ||
            el.tagName.toLowerCase())
        return { id, name, width: Math.round(box.width), height: Math.round(box.height), exempt }
      })
    },
    { selector: TARGET_SELECTOR, scanId, treeCanvas },
  )

  // The pointer off the region, so no reply is revealed by where the case's last
  // click left it, and each target's opacity is read at rest (`revealFailures`).
  if (!(await page.evaluate(() => matchMedia('(hover: none)').matches))) {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(200) // past the 150 ms opacity transition
  }
  const offenders: string[] = []
  for (const target of targets) {
    const control = page.locator(`[data-e2e-target="${target.id}"]`)
    const failed: string[] = []
    // Offsets of every box between the target and the page that a user cannot scroll.
    const clippedBoxes = () =>
      control.evaluate((el) => {
        const found: Array<{ x: number; y: number }> = []
        for (let node = el.parentElement; node; node = node.parentElement) {
          const style = getComputedStyle(node)
          const locked = [style.overflowX, style.overflowY].some((value) => value === 'hidden' || value === 'clip')
          found.push(locked ? { x: node.scrollLeft, y: node.scrollTop } : { x: -1, y: -1 })
        }
        return found
      })
    const before = await clippedBoxes()
    const scrolled = await control
      .scrollIntoViewIfNeeded({ timeout: 2000 })
      .then(() => true)
      .catch(() => false)
    if (!scrolled) failed.push('cannot be scrolled into view')
    const after = await clippedBoxes()
    if (after.some((offset, i) => offset.x !== before[i]?.x || offset.y !== before[i]?.y)) {
      failed.push('clipped: only an overflow-hidden box scrolled would show it')
      await control.evaluate((el, offsets) => {
        let i = 0
        for (let node = el.parentElement; node; node = node.parentElement, i += 1) {
          const offset = offsets[i]
          if (offset && offset.x >= 0) node.scrollTo({ left: offset.x, top: offset.y, behavior: 'instant' })
        }
      }, before)
    }
    const inViewport = await expect(control)
      .toBeInViewport({ ratio: 1, timeout: 1000 })
      .then(() => true)
      .catch(() => false)
    if (!inViewport) failed.push('not wholly in the viewport')
    if (!(await isHitAtCentre(control))) failed.push('covered: another element is hit at its centre')
    if ((target.width < 24 || target.height < 24) && target.exempt === null) {
      failed.push(`under 24 × 24 (${target.width} × ${target.height})`)
    }
    failed.push(...(await revealFailures(page, control)))
    if (failed.length > 0) offenders.push(`"${target.name}": ${failed.join('; ')}`)
  }
  await region.evaluate((root, scanId) => {
    for (const el of root.ownerDocument.querySelectorAll(`[data-e2e-target^="${scanId}"]`)) {
      el.removeAttribute('data-e2e-target')
    }
  }, scanId)
  test.info().annotations.push({ type: 'reachability scan', description: `${label}: ${targets.length} targets` })
  if (targets.length === 0) throw new Error(`Reachability scan at ${label} found no targets: the region is not on screen`)
  if (offenders.length > 0) {
    throw new Error(`Unreachable or undersized targets at ${label}:\n  ${offenders.join('\n  ')}`)
  }
}

/**
 * The visible height of the active region (the one `[data-region]` container
 * painted and under no `[inert]`): its box intersected with the viewport and
 * with every clipping ancestor's client box, in px; with the floor in px.
 */
const activeRegionHeight = (page: Page, minRem: number) =>
  page.evaluate((minRem) => {
    const active = [...document.querySelectorAll<HTMLElement>('[data-region]')].filter(
      (el) => getComputedStyle(el).visibility === 'visible' && el.closest('[inert]') === null,
    )
    const floor = minRem * parseFloat(getComputedStyle(document.documentElement).fontSize)
    if (active.length !== 1) return { region: active.map((el) => el.dataset.region).join(', ') || 'none', visible: -1, floor }
    const el = active[0]
    const rect = el.getBoundingClientRect()
    let top = Math.max(rect.top, 0)
    let bottom = Math.min(rect.bottom, document.documentElement.clientHeight)
    for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.overflowY === 'visible' && style.overflowX === 'visible') continue
      const clip = node.getBoundingClientRect()
      top = Math.max(top, clip.top + node.clientTop)
      bottom = Math.min(bottom, clip.top + node.clientTop + node.clientHeight)
    }
    return { region: el.dataset.region ?? '', visible: Math.max(0, Math.round(bottom - top)), floor }
  }, minRem)

/**
 * A12 spec §3 (review M1): below `lg`, the region row is not squeezed — the
 * active region shows at least `minRem` of height on screen, under the guide
 * strip and the region bar. The default is the message list's floor, 6 rem
 * (`MESSAGE_LIST_FLOOR_REM`, `components/shell/useChromeOverflow.ts:4`, A12a
 * spec §8), the least height A12a keeps for the list before the conversation
 * scrolls as one column. Measured as the visible part, not the box: a region
 * pushed below the fold by the strip is as squeezed as a short one. A no-op at
 * `lg` and above, where every region shows. `timeout` is for the self-checks.
 */
export const expectRegionRowHeight = async (
  page: Page,
  label: string,
  minRem = 6,
  { timeout }: { timeout?: number } = {},
) => {
  if (!isNarrow(page.viewportSize()?.width ?? LG)) return
  await expect
    .poll(
      async () => {
        const { region, visible, floor } = await activeRegionHeight(page, minRem)
        return visible >= floor ? 'fits' : `region ${region} shows ${visible}px of a ${floor}px floor (${minRem}rem)`
      },
      { message: `${label}: the active region keeps its height`, timeout },
    )
    .toBe('fits')
}

/**
 * A12 spec, In scope (L7): tree cards stay readable at narrow without scaling the
 * canvas. What would make them unreadable: a card narrower than its 15 rem
 * (`CARD_WIDTH_REM`, `components/tree/treeUtils.ts`), or any ancestor of the
 * tree scaled (`transform`, `scale` or `zoom`). Empty when legible.
 */
export const treeLegibilityOffenders = (page: Page, cardRem = 15) =>
  page.locator('[role="tree"][aria-label="Discussion tree"]').evaluate((tree, cardRem) => {
    const found: string[] = []
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const card = tree.querySelector('[role="treeitem"]')
    const width = card?.getBoundingClientRect().width ?? 0
    if (width < cardRem * rem - 0.5) found.push(`a card is ${Math.round(width)}px wide, under ${cardRem}rem`)
    for (let node: Element | null = tree; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      const name = `${node.tagName.toLowerCase()}${node.getAttribute('data-region') ? `[data-region=${node.getAttribute('data-region')}]` : ''}`
      if (style.transform !== 'none') {
        const m = new DOMMatrixReadOnly(style.transform)
        const sx = Math.hypot(m.a, m.b)
        const sy = Math.hypot(m.c, m.d)
        if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) found.push(`${name} scaled by transform (${sx}, ${sy})`)
      }
      if (style.scale !== 'none' && style.scale !== '1') found.push(`${name} scaled by scale: ${style.scale}`)
      const zoom = (style as CSSStyleDeclaration & { zoom?: string }).zoom
      if (zoom && zoom !== '1' && zoom !== 'normal') found.push(`${name} scaled by zoom: ${zoom}`)
    }
    return found
  }, cardRem)
