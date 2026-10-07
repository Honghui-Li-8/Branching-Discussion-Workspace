import { guidanceKey, writeGuidance, type GuidanceRecord } from '../lib/guidancePreference'

// A09 (spec H2) — every existing signed-in suite runs with the guidance offer
// declined, so the offer never changes another ticket's tab order, heights or
// button names. `renderWithProviders` seeds it for its signed-in user and the
// reflow harness's `mockAuthenticated` seeds it by init script; A09's own
// cases opt out with `guidance: 'fresh'`. No jest import: the Playwright
// harness imports this file too.

/** A `declined` record with no example, as Not now on the first-run offer writes it. */
export const declinedGuidanceRecord = (): GuidanceRecord => ({
  v: 1,
  status: 'declined',
  workspaceId: null,
  startingNodeId: null,
  collapsed: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

/** jsdom: writes the declined record for `userId` through the preference helper. */
export const seedGuidanceDeclined = (userId: string): void => {
  writeGuidance(userId, declinedGuidanceRecord())
}

/**
 * Playwright: a script for `page.addInitScript` that writes the same record
 * before the app's own scripts run, on every navigation. Wrapped, as every
 * storage access is, so a browser that refuses storage still loads the page.
 */
export const guidanceDeclinedInitScript = (userId: string): string =>
  `try { window.localStorage.setItem(${JSON.stringify(guidanceKey(userId))}, ${JSON.stringify(
    JSON.stringify(declinedGuidanceRecord()),
  )}) } catch (error) { /* storage unavailable: the offer may show */ }`
