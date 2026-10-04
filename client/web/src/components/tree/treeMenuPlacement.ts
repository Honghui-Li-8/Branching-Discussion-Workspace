import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { boxHeight, boxWidth, visibleBox, type Box } from '../../lib/visibleBox'

export type { Box }

/**
 * Where a tree card menu opens (A12c, spec §5): beside its trigger on the end
 * side, else the start side, else below (or above) it, shifted to stay inside
 * the tree region's visible box; capped in height, scrolling inside, when the
 * region is shorter than the menu. `left` and `top` are the menu's top-left in
 * the same coordinates as the input boxes (the viewport's).
 */
export type TreeMenuPlacement = {
  side: 'end' | 'start' | 'below' | 'above'
  left: number
  top: number
  maxHeight?: number
  maxWidth?: number
}

type PlaceTreeMenuInput = {
  /** The control that opened the menu. */
  trigger: Box
  /** The menu's laid-out size. */
  menu: { width: number; height: number }
  /** The box the menu can be seen in: the tree canvas's visible part (`visibleBox`). */
  bounds: Box
  /** Between the trigger and the menu, and between the menu and the region's edges. */
  gap: number
  /** Beside the trigger, the menu's top meets the trigger's top, or the two centre on each other. */
  align: 'start' | 'center'
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/**
 * `null` when there is no box to place in (nothing laid out, as in jsdom): the menu keeps its default side.
 * The sides are physical: `end` is the trigger's right, `start` its left (the tree's `x` is physical; the app is LTR).
 */
export const placeTreeMenu = ({ trigger, menu, bounds, gap, align }: PlaceTreeMenuInput): TreeMenuPlacement | null => {
  if (boxWidth(bounds) <= 0 || boxHeight(bounds) <= 0) return null
  // The room inside the region, a gap clear of its edges (none when the region is too small for it).
  const inset = boxWidth(bounds) > 2 * gap && boxHeight(bounds) > 2 * gap ? gap : 0
  const room = { left: bounds.left + inset, top: bounds.top + inset, right: bounds.right - inset, bottom: bounds.bottom - inset }
  const roomHeight = room.bottom - room.top
  // A menu wider than the room (a large root font on a phone) is capped to it (A12c review L6).
  const roomWidth = room.right - room.left
  const width = Math.min(menu.width, roomWidth)
  const capped = menu.width > roomWidth ? { maxWidth: roomWidth } : {}

  // Beside the trigger: vertically where `align` puts it, shifted inside, capped if taller than the room.
  const beside = (side: 'end' | 'start', left: number): TreeMenuPlacement => {
    if (menu.height > roomHeight) return { side, left, top: room.top, maxHeight: roomHeight }
    const preferred = align === 'start' ? trigger.top : (trigger.top + trigger.bottom) / 2 - menu.height / 2
    return { side, left, top: clamp(preferred, room.top, room.bottom - menu.height) }
  }

  const endLeft = trigger.right + gap
  if (endLeft >= room.left && endLeft + width <= room.right) return { ...beside('end', endLeft), ...capped }
  const startLeft = trigger.left - gap - width
  if (startLeft >= room.left && startLeft + width <= room.right) return { ...beside('start', startLeft), ...capped }

  // Neither side has room: under the trigger (or over it), its end edge meeting the
  // trigger's, shifted inside the region.
  const left = Math.max(room.left, Math.min(trigger.right - width, room.right - width))
  const roomBelow = room.bottom - (trigger.bottom + gap)
  const roomAbove = trigger.top - gap - room.top
  if (menu.height <= roomBelow) return { side: 'below', left, top: trigger.bottom + gap, ...capped }
  if (menu.height <= roomAbove) return { side: 'above', left, top: trigger.top - gap - menu.height, ...capped }
  if (roomBelow <= 0 && roomAbove <= 0) return { side: 'below', left, top: room.top, maxHeight: roomHeight, ...capped }
  return roomBelow >= roomAbove
    ? { side: 'below', left, top: trigger.bottom + gap, maxHeight: roomBelow, ...capped }
    : { side: 'above', left, top: room.top, maxHeight: roomAbove, ...capped }
}

type Size = { width: number; height: number }

/**
 * Whether a size change of the window, the visual viewport or a box around an
 * open tree menu leaves the menu's placement stale (A12c review M1): any change
 * of width (a phone rotated, a window narrowed beside the docked panel) or any
 * loss of height. A gain in height alone is not: it is the soft keyboard
 * leaving as focus moves into the menu (the menus have no text entry, so they
 * never summon one) or a browser toolbar hiding, and it only enlarges the box
 * the menu was placed in. Sub-pixel changes are rounding, not a resize.
 */
export const isMenuDisplacedBy = (before: Size, after: Size) =>
  Math.abs(after.width - before.width) > 0.5 || before.height - after.height > 0.5

/** Between the trigger and the menu: Tailwind's `1` step (`ml-1`, the Options menu's old gap). */
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
const GAP_REM = 0.25

type Measured = { side: TreeMenuPlacement['side']; style: CSSProperties } | null

/**
 * Places an open tree menu inside the tree region's visible box (`placeTreeMenu`),
 * measured before paint each time it opens. The menu stays where it is in the
 * DOM — inside its card, not portalled — so the tree's keyboard and focus
 * contract is unchanged (A11a); only its offset from its containing block is
 * computed. A capped menu scrolls inside (`overflow-y: auto`).
 *
 * Returns `ready` once the menu is placed (or found to have no layout to place
 * in, when it keeps its default classes): a menu that moves focus into itself
 * waits for it, so the browser's focus scroll never pans the canvas toward the
 * unplaced menu. `style` is the placement's offsets, and `placed` whether the
 * caller should drop its default side classes for them.
 *
 * The placement is not re-run while the menu is open. Instead, once it is
 * ready, a resize that displaces it (`isMenuDisplacedBy`) of the window, the
 * visual viewport or any box that clips the menu (the tree canvas, its region)
 * calls `onDisplaced` once, and the caller closes the menu the way Escape does
 * (A12c review M1), as A12a closes it on a change of layout mode. The sizes it
 * compares against are read after the menu is laid out, so a change the
 * opening itself makes (a scrollbar on the canvas) is not a resize.
 */
export const useTreeMenuPlacement = ({
  isOpen,
  menuRef,
  triggerRef,
  align,
  onDisplaced,
}: {
  isOpen: boolean
  menuRef: RefObject<HTMLElement | null>
  triggerRef: RefObject<HTMLElement | null>
  align: 'start' | 'center'
  onDisplaced: () => void
}) => {
  // `undefined` while the open menu is not measured yet (and while closed).
  const [measured, setMeasured] = useState<Measured | undefined>(undefined)
  const ready = isOpen && measured !== undefined
  const onDisplacedRef = useRef(onDisplaced)
  useLayoutEffect(() => {
    onDisplacedRef.current = onDisplaced
  })

  useLayoutEffect(() => {
    const measure = () => {
      const menu = menuRef.current
      const trigger = triggerRef.current
      if (!isOpen || !menu || !trigger) {
        setMeasured(undefined)
        return
      }
      const container = menu.offsetParent
      const size = menu.getBoundingClientRect()
      const placement =
        container === null
          ? null
          : placeTreeMenu({
              trigger: trigger.getBoundingClientRect(),
              menu: { width: size.width, height: size.height },
              bounds: visibleBox(menu),
              gap: GAP_REM * remPx(),
              align,
            })
      if (!placement || container === null) {
        setMeasured(null)
        return
      }
      const origin = container.getBoundingClientRect()
      setMeasured({
        side: placement.side,
        style: {
          left: placement.left - origin.left - container.clientLeft,
          top: placement.top - origin.top - container.clientTop,
          ...(placement.maxHeight === undefined ? {} : { maxHeight: placement.maxHeight, minHeight: 0, overflowY: 'auto' }),
          ...(placement.maxWidth === undefined ? {} : { maxWidth: placement.maxWidth, minWidth: 0 }),
        },
      })
    }
    measure()
  }, [isOpen, menuRef, triggerRef, align])

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!ready || !menu) return
    const visual = window.visualViewport
    const sizeOf = (element: Element): Size => {
      const rect = element.getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    }
    const watched: Array<{ read: () => Size; before: Size }> = []
    const watch = (read: () => Size) => watched.push({ read, before: read() })
    watch(() => ({ width: window.innerWidth, height: window.innerHeight }))
    if (visual) watch(() => ({ width: visual.width, height: visual.height }))
    const clipping: Element[] = []
    for (let el = menu.parentElement; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el)
      if (/auto|scroll|hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) {
        const box = el
        clipping.push(box)
        watch(() => sizeOf(box))
      }
    }

    let displaced = false
    const check = () => {
      if (displaced || !watched.some(({ read, before }) => isMenuDisplacedBy(before, read()))) return
      displaced = true
      onDisplacedRef.current()
    }
    // An observer's first report is the size it starts from: equal, so it is not a resize.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    for (const box of clipping) observer?.observe(box)
    window.addEventListener('resize', check)
    visual?.addEventListener('resize', check)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', check)
      visual?.removeEventListener('resize', check)
    }
  }, [ready, menuRef])

  return {
    ready,
    placed: isOpen && !!measured,
    side: measured?.side,
    style: measured?.style,
  }
}
