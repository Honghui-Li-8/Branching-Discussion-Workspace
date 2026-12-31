// jsdom has no sequential focus navigation, so a Tab press cannot be sent.
// What Tab would visit is read from the DOM instead: the focusable elements in
// document order that sit in the tab sequence (tabIndex 0; nothing in this app
// uses a positive tabindex). A tabindex of -1 keeps an element focusable by
// script and pointer but out of that sequence.

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]'

/** The elements under `root` that sequential Tab visits, in order. */
export const tabStops = (root: Element): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !(element as HTMLButtonElement).disabled &&
      !element.closest('[hidden], [inert]'),
  )
