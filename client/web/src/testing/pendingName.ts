import { within } from '@testing-library/react'

/**
 * A13 stage 2, slice 2 — a pending `ui` Button keeps its action name (A10
 * flag; A-T3e §6), asserted on the consumers added since `main`.
 *
 * jsdom loads no stylesheet, so the two Tailwind utilities that decide it are
 * injected for real (stage 1 C6's sheet, `ui/button.test.tsx`): with
 * `visibility: hidden` the label would drop out of the accessible name, and
 * both rules are needed for a revert of C6 (`opacity-0` → `invisible`) to
 * turn these cases red (review L3). Returns the remover for `afterEach`.
 */
export const injectPendingSheet = () => {
  const style = document.createElement('style')
  style.textContent = '.invisible{visibility:hidden}.opacity-0{opacity:0}'
  document.head.appendChild(style)
  return () => style.remove()
}

/**
 * While pending, the control is still found by its idle label and carries
 * `aria-busy="true"`, and no button in `scope` is named "Loading". Throws
 * (the testing-library query's own error, or a plain one) when it is not.
 */
export const expectPendingKeepsName = (scope: HTMLElement, name: string | RegExp) => {
  const button = within(scope).getByRole('button', { name })
  if (button.getAttribute('aria-busy') !== 'true') {
    throw new Error(`"${String(name)}" is not aria-busy while pending`)
  }
  const loading = within(scope).queryAllByRole('button', { name: /loading/i })
  if (loading.length > 0) throw new Error(`a pending button is named "Loading" beside "${String(name)}"`)
  return button
}
