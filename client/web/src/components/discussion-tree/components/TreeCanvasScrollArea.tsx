import type { ReactNode, RefObject } from 'react'

type TreeCanvasScrollAreaProps = {
  /** The scroll container itself, for auto-follow's card lookup. */
  scrollAreaRef: RefObject<HTMLDivElement | null>
  /** Controls pinned over the canvas, outside the scrolling content (A11a: Recenter). */
  overlay?: ReactNode
  children: ReactNode
}

/**
 * Scroll container for tree content. Fills whatever width the frame leaves
 * beside the conversation panel; it no longer pads under a docked overlay.
 * The scroller is isolated, so the cards' own z-index layers stay inside it and
 * the overlay always paints above them; the outer box clips the overlay to the
 * tree's region when the panel leaves it no width.
 */
export const TreeCanvasScrollArea = ({ scrollAreaRef, overlay, children }: TreeCanvasScrollAreaProps) => {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div ref={scrollAreaRef} className="isolate h-full min-h-0 min-w-0 flex-1 overflow-auto">
        {children}
      </div>
      {overlay}
    </div>
  )
}
