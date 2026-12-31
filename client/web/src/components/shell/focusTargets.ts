/**
 * Focus targets the signed-in shell's focus owners share (A13 stage 2), so the
 * skip link and the recovery moves read one source rather than each keeping
 * its own idea of "the region on screen".
 */

/** Outside every `[inert]` container: on screen, and able to take focus. */
export const isExposed = (element: Element) => element.closest('[inert]') === null

/**
 * The page's one exposed `h1` inside `root` (A12a R2-16): at narrow, the
 * list's "Workspaces", the region bar's workspace name, or the welcome's own
 * heading. `null` when the region on screen shows none.
 */
export const exposedHeading = (root: ParentNode): HTMLElement | null =>
  Array.from(root.querySelectorAll<HTMLElement>('h1')).find(isExposed) ?? null

/**
 * Whether focus has been lost: on `body` (the control that had it was removed)
 * or under `[inert]` (its region was hidden). Read in a layout effect, after
 * the commit that removed or hid the control.
 */
export const isFocusLost = () => {
  const active = document.activeElement
  return !active || active === document.body || !isExposed(active)
}
