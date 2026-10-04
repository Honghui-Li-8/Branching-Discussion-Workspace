import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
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

/** `null` when there is no box to place in (nothing laid out, as in jsdom): the menu keeps its default side. */
export const placeTreeMenu = ({ trigger, menu, bounds, gap, align }: PlaceTreeMenuInput): TreeMenuPlacement | null => {
  if (boxWidth(bounds) <= 0 || boxHeight(bounds) <= 0) return null
  // The room inside the region, a gap clear of its edges (none when the region is too small for it).
  const inset = boxWidth(bounds) > 2 * gap && boxHeight(bounds) > 2 * gap ? gap : 0
  const room = { left: bounds.left + inset, top: bounds.top + inset, right: bounds.right - inset, bottom: bounds.bottom - inset }
  const roomHeight = room.bottom - room.top

  // Beside the trigger: vertically where `align` puts it, shifted inside, capped if taller than the room.
  const beside = (side: 'end' | 'start', left: number): TreeMenuPlacement => {
    if (menu.height > roomHeight) return { side, left, top: room.top, maxHeight: roomHeight }
    const preferred = align === 'start' ? trigger.top : (trigger.top + trigger.bottom) / 2 - menu.height / 2
    return { side, left, top: clamp(preferred, room.top, room.bottom - menu.height) }
  }

  const endLeft = trigger.right + gap
  if (endLeft >= room.left && endLeft + menu.width <= room.right) return beside('end', endLeft)
  const startLeft = trigger.left - gap - menu.width
  if (startLeft >= room.left && startLeft + menu.width <= room.right) return beside('start', startLeft)

  // Neither side has room: under the trigger (or over it), its end edge meeting the
  // trigger's, shifted inside the region.
  const left = Math.max(room.left, Math.min(trigger.right - menu.width, room.right - menu.width))
  const roomBelow = room.bottom - (trigger.bottom + gap)
  const roomAbove = trigger.top - gap - room.top
  if (menu.height <= roomBelow) return { side: 'below', left, top: trigger.bottom + gap }
  if (menu.height <= roomAbove) return { side: 'above', left, top: trigger.top - gap - menu.height }
  if (roomBelow <= 0 && roomAbove <= 0) return { side: 'below', left, top: room.top, maxHeight: roomHeight }
  return roomBelow >= roomAbove
    ? { side: 'below', left, top: trigger.bottom + gap, maxHeight: roomBelow }
    : { side: 'above', left, top: room.top, maxHeight: roomAbove }
}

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
 */
export const useTreeMenuPlacement = ({
  isOpen,
  menuRef,
  triggerRef,
  align,
}: {
  isOpen: boolean
  menuRef: RefObject<HTMLElement | null>
  triggerRef: RefObject<HTMLElement | null>
  align: 'start' | 'center'
}) => {
  // `undefined` while the open menu is not measured yet (and while closed).
  const [measured, setMeasured] = useState<Measured | undefined>(undefined)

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
        },
      })
    }
    measure()
  }, [isOpen, menuRef, triggerRef, align])

  return {
    ready: isOpen && measured !== undefined,
    placed: isOpen && !!measured,
    side: measured?.side,
    style: measured?.style,
  }
}
