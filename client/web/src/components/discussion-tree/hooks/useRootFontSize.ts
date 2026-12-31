import { useState } from 'react'

const DEFAULT_ROOT_FONT_SIZE_PX = 16

/**
 * The root font size in px — what one `rem` is — read once on mount. The tree
 * layout multiplies its rem distances by it so the canvas geometry matches the
 * rem-sized cards (ADR-0003). A font-size change while the app is open
 * realigns only after a reload; a live observer is not worth it for that case.
 */
export const useRootFontSize = (): number => {
  const [remPx] = useState(() => {
    if (typeof window === 'undefined') {
      return DEFAULT_ROOT_FONT_SIZE_PX
    }

    const measured = parseFloat(window.getComputedStyle(document.documentElement).fontSize)
    return Number.isFinite(measured) && measured > 0 ? measured : DEFAULT_ROOT_FONT_SIZE_PX
  })

  return remPx
}
