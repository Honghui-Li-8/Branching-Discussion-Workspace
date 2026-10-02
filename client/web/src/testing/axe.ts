import { axe } from 'jest-axe'

const SERIOUS = new Set(['serious', 'critical'])

/**
 * The ADR-0004 scan at the serious/critical threshold. Colour contrast is
 * manual by ADR-0004 (jsdom has no computed colour) and is axe's most
 * expensive rule by far, so it is off here; structure rules stay.
 */
export const seriousViolations = async (container: Element) => {
  const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } })
  return results.violations.filter((v) => SERIOUS.has(String(v.impact)))
}
