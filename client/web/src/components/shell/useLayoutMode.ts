import { useLayoutEffect } from 'react'
import { useAppDispatch } from '../../store/hooks'
import { setLayoutMode, type ShellRegion } from '../../store/slices/appShellSlice'

/**
 * The layout mode's query (A12a spec §1): Tailwind v4's default `lg`, the same
 * boundary the CSS uses. No new breakpoint (A-T3e §1).
 */
export const WIDE_QUERY = '(min-width: 64rem)'

/** Marks a region container so a wide → narrow change can tell which region holds focus. */
export const REGION_ATTRIBUTE = 'data-region' as const

const REGIONS: ReadonlySet<string> = new Set<ShellRegion>(['workspaces', 'tree', 'conversation'])

const regionOf = (element: Element | null): ShellRegion | undefined => {
  const region = element?.closest(`[${REGION_ATTRIBUTE}]`)?.getAttribute(REGION_ATTRIBUTE)
  return region && REGIONS.has(region) ? (region as ShellRegion) : undefined
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit'])

const isTextEntry = (element: Element | null): boolean => {
  if (!element) return false
  if (element instanceof HTMLTextAreaElement) return true
  if (element instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(element.type)
  return element instanceof HTMLElement && element.isContentEditable
}

/**
 * Which region a wide → narrow change should land on (A12a spec §6, R2-13):
 * the region holding a focused text entry (the draft case), else the region
 * holding the trigger of an open overlay. Any other focus says nothing, so the
 * stored region stands. Read before the store update that applies `inert`, so
 * the browser's focus fixup has not run yet.
 */
const regionHint = (): ShellRegion | undefined => {
  const focused = document.activeElement
  if (isTextEntry(focused)) {
    const region = regionOf(focused)
    if (region) return region
  }
  for (const trigger of document.querySelectorAll('[aria-expanded="true"][aria-haspopup], [aria-expanded="true"][aria-controls]')) {
    const region = regionOf(trigger)
    if (region) return region
  }
  return undefined
}

/**
 * The element that had focus just before the last change into narrow, read
 * before the dispatch (as the hint is). A control the narrow composition does
 * not render — the panel's resize separator, C1's fullscreen toggle — is
 * removed in the commit that applies the change, and focus falls to `body`
 * without ever being in an `inert` region; this is how the region move tells
 * that case from a page that never had focus (A12a spec §6).
 */
let focusBeforeNarrow: Element | null = null
export const focusedBeforeNarrow = () => focusBeforeNarrow

/**
 * Mirrors the layout mode into the store (A12a spec §1–2), once, from the
 * shell. Wide where `matchMedia` is absent (jsdom without the stub). The mode
 * is written before the first paint, and on every crossing of `lg` from the
 * query's own `change` listener, where the focus hint is read before dispatch.
 */
export const useLayoutMode = () => {
  const dispatch = useAppDispatch()

  useLayoutEffect(() => {
    const query = typeof window.matchMedia === 'function' ? window.matchMedia(WIDE_QUERY) : null
    if (!query) return

    const apply = () => {
      const mode = query.matches ? 'wide' : 'narrow'
      focusBeforeNarrow = mode === 'narrow' ? document.activeElement : null
      dispatch(setLayoutMode({ mode, hint: mode === 'narrow' ? regionHint() : undefined }))
    }
    apply()

    // Safari before 14 has only the legacy listener pair.
    const legacy = typeof query.addEventListener !== 'function'
    if (legacy) query.addListener(apply)
    else query.addEventListener('change', apply)
    return () => {
      focusBeforeNarrow = null
      if (legacy) query.removeListener(apply)
      else query.removeEventListener('change', apply)
    }
  }, [dispatch])
}
