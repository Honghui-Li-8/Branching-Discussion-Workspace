import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** A12a spec §8 (review M5): the least height the message list keeps, in rem. */
export const MESSAGE_LIST_FLOOR_REM = 6

export type ChromeOverflow = {
  /** The fixed chrome does not fit: the column should scroll as one, not clip. */
  overflows: boolean
  /**
   * The height below the flexible child's content — its bottom padding, then the
   * chrome after it (status line, Runtime, composer) — in px.
   */
  trailingChrome: number
}

const FITS: ChromeOverflow = { overflows: false, trailingChrome: 0 }

/**
 * Brings the column's focused control back into view: the whole chrome block
 * holding it when that block fits (the composer with its Send action), else the
 * control itself. The keyboard opens because the composer took focus, so the
 * region shrinks after the browser's own focus scroll has run, and the switch to
 * one scrolling column moves everything again.
 */
const revealFocused = (column: HTMLElement) => {
  const focused = document.activeElement
  if (!(focused instanceof HTMLElement) || focused === column || !column.contains(focused)) return
  const block = Array.from(column.children).find((child) => child.contains(focused))
  const target = block instanceof HTMLElement && block.offsetHeight <= column.clientHeight ? block : focused
  target.scrollIntoView({ block: 'nearest' })
}

/**
 * A12a spec §8, the short-height fallback (review M5). Whether a flex column's
 * fixed chrome — every in-flow child except the one flexible child — plus that
 * child's floor is taller than the column. On a phone with the keyboard open,
 * or in landscape, a long title, the provenance bar, a status line, the Runtime
 * row and the composer can outgrow the region, and a column that keeps clipping
 * then cuts off the composer. The caller stops clipping while `overflows`.
 *
 * Measured rather than a CSS height condition, because the chrome's height
 * depends on what the column shows (a wrapped title, a status line that comes
 * and goes); children are re-observed as they mount and unmount. Each child is
 * measured by its own box, which the switch does not change, so the answer does
 * not flip back and forth once the caller changes the column's overflow.
 *
 * `trailingChrome` is for the caller's `scroll-padding-bottom`: in one scrolling
 * column, the list's own "keep the latest in view" scroll (a `scrollIntoView` on
 * its bottom anchor) would otherwise push the composer below the fold.
 *
 * While `overflows`, the column is the thread's scroller, not the flexible
 * child: the caller's follow, its "the reader scrolled up" test and its arrival
 * scroll must read and move the column (review M3). The focus is brought back
 * when the switch happens and when the column itself resizes, never because a
 * child grew.
 */
export const useChromeOverflow = (
  columnRef: RefObject<HTMLElement | null>,
  flexibleRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): ChromeOverflow => {
  const [measured, setMeasured] = useState<ChromeOverflow>(FITS)
  const isScrollingRef = useRef(false)
  const result = enabled ? measured : FITS

  // Once the switch is in the DOM, the column scrolls: bring the focus back.
  useLayoutEffect(() => {
    isScrollingRef.current = result.overflows
    const column = columnRef.current
    if (result.overflows && column) revealFocused(column)
  }, [columnRef, result.overflows])

  useLayoutEffect(() => {
    const column = columnRef.current
    if (!enabled || !column || typeof ResizeObserver === 'undefined') {
      return
    }

    // The column's own size when last measured: only a change to it (the keyboard
    // opening further, a rotation) brings the focus back. A child growing — the
    // thread as a reply streams in — must not, or every chunk would scroll the
    // reader back to the composer (review M3).
    let columnSize = { width: column.clientWidth, height: column.clientHeight }

    const measure = () => {
      let chrome = 0
      let trailingChrome = 0
      let isAfterFlexible = false
      for (const child of Array.from(column.children)) {
        if (!(child instanceof HTMLElement)) continue
        if (child === flexibleRef.current) {
          isAfterFlexible = true
          // The list's own bottom padding sits below its anchor as well.
          trailingChrome += Number.parseFloat(getComputedStyle(child).paddingBottom) || 0
          continue
        }
        // Out of flow (the screen-reader-only live regions): takes no height from the list.
        if (getComputedStyle(child).position === 'absolute') continue
        chrome += child.offsetHeight
        if (isAfterFlexible) trailingChrome += child.offsetHeight
      }
      const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const overflows = chrome + MESSAGE_LIST_FLOOR_REM * rootFontSize > column.clientHeight
      setMeasured((current) =>
        current.overflows === overflows && current.trailingChrome === trailingChrome
          ? current
          : { overflows, trailingChrome },
      )
      // Already one column and resized again (the keyboard opening further, a rotation).
      const resized = column.clientWidth !== columnSize.width || column.clientHeight !== columnSize.height
      columnSize = { width: column.clientWidth, height: column.clientHeight }
      if (overflows && isScrollingRef.current && resized) revealFocused(column)
    }

    // Observing an element reports its size once, so re-observing measures too.
    const resizeObserver = new ResizeObserver(measure)
    const observeAll = () => {
      resizeObserver.disconnect()
      resizeObserver.observe(column)
      for (const child of Array.from(column.children)) resizeObserver.observe(child)
    }
    const mutationObserver = new MutationObserver(observeAll)
    mutationObserver.observe(column, { childList: true })
    observeAll()

    return () => {
      resizeObserver.disconnect()
      mutationObserver.disconnect()
    }
  }, [columnRef, flexibleRef, enabled])

  return result
}
