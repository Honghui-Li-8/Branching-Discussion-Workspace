import type { MouseEvent } from 'react'
import { useAppSelector } from '../../store/hooks'
import { selectLayoutMode, selectRegion, type ShellRegion } from '../../store/slices/appShellSlice'
import { Link, focusHashTarget } from '../ui/link'
import { zIndex } from '../../theme/zIndex'

const isExposed = (element: Element) => element.closest('[inert]') === null

/**
 * Where "Skip to content" lands at narrow (A13 stage 2; A12a spec §7's entry
 * destinations): the region on screen, never a hidden one.
 * - conversation: the panel's root, as an open from the tree lands;
 * - workspaces and tree: the page's one exposed `h1` (A12a R2-16) — the list's
 *   "Workspaces", the region bar's workspace name, or the welcome's own heading.
 * Read from the shell when the link is activated, so nothing is duplicated
 * from the focus owners; `null` when the region shows neither.
 */
const narrowSkipTarget = (shell: Element, region: ShellRegion): HTMLElement | null => {
  if (region === 'conversation') {
    const panel = shell.querySelector<HTMLElement>('[data-conversation-panel]')
    if (panel && isExposed(panel)) return panel
  }
  return Array.from(shell.querySelectorAll<HTMLElement>('h1')).find(isExposed) ?? null
}

/**
 * The signed-in shell's skip link (A-T3e §4). First in the shell's tab order,
 * parked above the viewport until focused, as the public shell's is. Its copy is
 * "Skip to content" at every width (the A13 label rule): at narrow in the list
 * state its target is outside `main`. At wide it lands on `main` through the
 * same hash focus as the public shell's link.
 */
export const SkipToContent = () => {
  const layoutMode = useAppSelector(selectLayoutMode)
  const region = useAppSelector(selectRegion)

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    const shell = event.currentTarget.parentElement
    const target = layoutMode === 'narrow' && shell ? narrowSkipTarget(shell, region) : null
    if (target === null) {
      focusHashTarget('#main')
      return
    }
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
    target.focus()
  }

  return (
    <Link
      href="#main"
      onClick={handleClick}
      className="fixed left-4 top-0 -translate-y-full rounded-md bg-bg-default px-4 py-2 text-label text-text-default no-underline shadow-card transition-transform hover:no-underline focus:translate-y-4 motion-reduce:transition-none"
      style={{ zIndex: zIndex.skipLink }}
    >
      Skip to content
    </Link>
  )
}
