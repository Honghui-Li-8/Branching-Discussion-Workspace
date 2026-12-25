import { useLayoutEffect, type RefObject } from 'react'
import { zIndex } from '../../theme/zIndex'

/**
 * A11e (the 390 walk's F1; final review L4): the annotator's popup is its
 * `.r6o-popup`, at `z-index: 1`, the level each reply's highlight layer also
 * takes, so a later reply's layer, later in the DOM, painted over it and its
 * highlights took the taps. The popup that holds `ref` takes the popover
 * role's level instead. The library passes no `zIndex` in its floating
 * styles, so React's style diff never resets it.
 */
export const useRaiseAnnotatorPopup = (ref: RefObject<HTMLElement | null>) => {
  useLayoutEffect(() => {
    const popup = ref.current?.closest<HTMLElement>('.r6o-popup')
    if (popup) popup.style.zIndex = String(zIndex.popoverMenu)
  }, [ref])
}
