import type { Page } from '@playwright/test'

const LANDMARK_ROLES = ['banner', 'complementary', 'contentinfo', 'form', 'main', 'navigation', 'region', 'search']
/** One snapshot line: indent, `- role`, then an optional quoted name. */
const SNAPSHOT_LINE = /^(\s*)- ([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/

/**
 * A13 stage 2 (review M1) — every landmark assistive technology is given, in
 * tree order, each with the landmark it sits in: `region "Conversation" in
 * main "Workspace"`, or `in (top)`. Read from the page's accessibility
 * snapshot, so hidden (`visibility`, `inert`, `aria-hidden`) and unnamed
 * `section`s drop out as they do for a screen reader. A flat name list cannot
 * tell siblings from a region nested in another, which VoiceOver reads as one
 * ("End of …" only after the inner region ends).
 */
export const landmarkOutline = async (page: Page) => {
  const snapshot = await page.locator('body').ariaSnapshot()
  const open: { indent: number; landmark: string | null }[] = []
  const outline: string[] = []
  for (const line of snapshot.split('\n')) {
    const match = SNAPSHOT_LINE.exec(line)
    if (!match) continue
    const [, spaces, role, name] = match
    const indent = spaces.length
    while (open.length > 0 && open[open.length - 1].indent >= indent) open.pop()
    const isLandmark = LANDMARK_ROLES.includes(role) && (role !== 'form' || name !== undefined)
    const landmark = isLandmark ? `${role} "${name ?? ''}"` : null
    if (landmark) {
      const parent = [...open].reverse().find((entry) => entry.landmark !== null)
      outline.push(`${landmark} in ${parent?.landmark ?? '(top)'}`)
    }
    open.push({ indent, landmark })
  }
  return outline
}
