import type { ReactNode, RefObject } from 'react'
import { cn } from '../../../lib/utils'
import { REGION_HIDDEN_CLASS } from '../../shell/useRegionVisibility'

type TreeCanvasScrollAreaProps = {
  /** The scroll container itself, for auto-follow's card lookup. */
  scrollAreaRef: RefObject<HTMLDivElement | null>
  /** Controls pinned over the canvas, outside the scrolling content (A11a: Recenter). */
  overlay?: ReactNode
  /**
   * The tree region's container (A12a spec §3): the canvas and Recenter. Spread
   * on the outer box; `hidden` makes it invisible while another region is on
   * screen at narrow. Laid out either way, so the pan survives.
   */
  regionProps?: { 'data-region': string; inert: boolean }
  hidden?: boolean
  children: ReactNode
}

/**
 * Scroll container for tree content. Fills whatever width the frame leaves
 * beside the conversation panel; it no longer pads under a docked overlay.
 * The scroller is isolated, so the cards' own z-index layers stay inside it and
 * the overlay always paints above them; the outer box clips the overlay to the
 * tree's region when the panel leaves it no width.
 */
export const TreeCanvasScrollArea = ({
  scrollAreaRef,
  overlay,
  regionProps,
  hidden = false,
  children,
}: TreeCanvasScrollAreaProps) => {
  return (
    <div {...regionProps} className={cn('relative flex min-h-0 min-w-0 flex-1 overflow-hidden', hidden && REGION_HIDDEN_CLASS)}>
      <div ref={scrollAreaRef} className="isolate h-full min-h-0 min-w-0 flex-1 overflow-auto">
        {children}
      </div>
      {overlay}
    </div>
  )
}
