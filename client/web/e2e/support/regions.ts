/**
 * The narrow region model as a test reads it (A12a spec §3): the region bar's
 * controls, the list's heading and the containers table read from the page.
 * Moved out of `a11y-reflow.e2e.ts` unchanged (A12a/6), so the narrow-region file
 * (`narrow-regions.e2e.ts`) asserts regions with the same reader and names. Not a
 * spec file (`testMatch` is `*.e2e.ts`).
 */
import { expect, type Page } from '@playwright/test'

import { POPULATED } from './shellMocks'

export const TREE_LOCATOR = { name: 'Discussion tree' } as const
export const PANEL_LOCATOR = { name: 'Conversation' } as const

/** The region bar's controls and the list's heading (A12a spec §3). */
export const LIST_HEADING = { level: 1, name: 'Workspaces', exact: true } as const
export const BAR_TO_WORKSPACES = { name: 'Workspaces', exact: true } as const
export const BAR_TO_TREE = { name: 'Tree', exact: true } as const
export const BAR_TO_CONVERSATION = { name: /^Open conversation: / } as const

/** The populated workspace's sidebar row; its name starts with the title. */
export const POPULATED_ROW = { name: new RegExp(`^${POPULATED[0].title}`) } as const

/**
 * A12a spec §3, the containers table, read from the page: each region container
 * carries `data-region`. `visible` lists the regions painted on screen (computed
 * `visibility`), `interactive` those under no `[inert]` — two separate claims, so
 * a region painted over the active one fails even while it stays inert. `fills`
 * says whether `expected`'s container has the region row's whole width and some
 * height: the sidebar the viewport's width, the tree and the conversation the
 * tree view's. Hidden regions keep their layout box (spec §3), so they are
 * present here and must read as hidden.
 */
export type ShellRegion = 'workspaces' | 'tree' | 'conversation'

export const readRegionModel = (page: Page, expected: ShellRegion) =>
  page.evaluate((expected) => {
    const containers = [...document.querySelectorAll<HTMLElement>('[data-region]')]
    const names = (filter: (el: HTMLElement) => boolean) =>
      [...new Set(containers.filter(filter).map((el) => el.dataset.region ?? ''))].sort()
    const target = containers.find((el) => el.dataset.region === expected)
    const box = target?.getBoundingClientRect()
    const rowWidth =
      expected === 'workspaces'
        ? document.documentElement.clientWidth
        : (target?.closest('section[aria-label="Discussion tree view"]')?.getBoundingClientRect().width ?? -1)
    return {
      visible: names((el) => getComputedStyle(el).visibility === 'visible'),
      interactive: names((el) => el.closest('[inert]') === null),
      fills: Boolean(box && box.height > 0 && Math.abs(box.width - rowWidth) <= 1),
    }
  }, expected)

/** Below `lg`, exactly `region` is on screen, reachable and filling its row (A12a spec §1, §3). */
export const expectRegionModel = async (page: Page, region: ShellRegion, label: string, timeout?: number) => {
  await expect
    .poll(() => readRegionModel(page, region), { message: `region model at ${label}`, timeout })
    .toEqual({ visible: [region], interactive: [region], fills: true })
}

/**
 * A12a spec §7's test rule: after a region move the focused element is not
 * `body` and is under no `[inert]` container. jsdom does not refuse focus inside
 * `inert` (review M6), so this is a browser check.
 */
export const expectFocusPlaced = async (page: Page, label: string) => {
  const placed = await page.evaluate(() => {
    const active = document.activeElement
    return { onBody: !active || active === document.body, inInert: active?.closest('[inert]') != null }
  })
  expect(placed, label).toEqual({ onBody: false, inInert: false })
}
