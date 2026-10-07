import { axe } from 'jest-axe'

const SERIOUS = new Set(['serious', 'critical'])

/**
 * The ADR-0004 scan at the serious/critical threshold. Colour contrast is
 * manual by ADR-0004 (jsdom has no computed colour) and is axe's most
 * expensive rule by far, so it is off here; structure rules stay.
 *
 * The argument names the document, not the scope (A13 stage 2): the scan
 * always covers `target.ownerDocument.body`, so a menu, dialog or popover
 * portalled into the body is scanned while it is open. Passing the render
 * container is fine and still the norm; it no longer narrows the scan.
 */
export const seriousViolations = async (target: Element) => {
  const results = await axe(target.ownerDocument.body, { rules: { 'color-contrast': { enabled: false } } })
  return results.violations.filter((v) => SERIOUS.has(String(v.impact)))
}
