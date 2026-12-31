import { CANVAS_PADDING_REM, CARD_MAX_HEIGHT_REM, CARD_WIDTH_REM, type TreeLayout } from './treeUtils'

/**
 * FA-05 — the tree canvas's zoom. At the widths where the conversation panel
 * shares the frame, the canvas is a strip a few cards wide, so a parent and its
 * branch were never on screen together. The canvas scales as a whole (cards,
 * edges and spacing together), so the layout's arithmetic is untouched.
 *
 * Steps rather than a free slider: each press is a visible change, and the
 * steps include 100% so "back to normal" is always one of them.
 */
export const ZOOM_STEPS = [0.4, 0.5, 0.67, 0.8, 1, 1.25, 1.5] as const
export const MIN_ZOOM = ZOOM_STEPS[0]
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]

/** A fitted zoom never enlarges: a tree that already fits stays at 100%. */
const MAX_FIT_ZOOM = 1

/** Rounding slack, so a fitted 0.799… still steps to 0.67 and not to 0.8. */
const EPSILON = 0.001

/** The next step above `zoom`, or `zoom` itself at the top. */
export const zoomInFrom = (zoom: number): number =>
  ZOOM_STEPS.find((step) => step > zoom + EPSILON) ?? MAX_ZOOM

/** The next step below `zoom`, or `zoom` itself at the bottom. */
export const zoomOutFrom = (zoom: number): number =>
  [...ZOOM_STEPS].reverse().find((step) => step < zoom - EPSILON) ?? MIN_ZOOM

export const canZoomIn = (zoom: number): boolean => zoom < MAX_ZOOM - EPSILON
export const canZoomOut = (zoom: number): boolean => zoom > MIN_ZOOM + EPSILON

/**
 * The zoom at which the whole tree fits the visible canvas, between the
 * smallest step and 100%. Null when the canvas has not been measured yet
 * (zero size): there is nothing to fit to, and the zoom is left alone.
 */
export const fitZoom = (
  content: { width: number; height: number },
  viewport: { width: number; height: number },
): number | null => {
  if (viewport.width <= 0 || viewport.height <= 0 || content.width <= 0 || content.height <= 0) {
    return null
  }
  const fitted = Math.min(viewport.width / content.width, viewport.height / content.height, MAX_FIT_ZOOM)
  return Math.max(MIN_ZOOM, Math.floor(fitted * 100) / 100)
}

/** As people read it: "80%". */
export const zoomPercentLabel = (zoom: number): string => `${Math.round(zoom * 100)}%`

type Box = { left: number; top: number; width: number; height: number }

/** Where Fit leaves the canvas: the zoom, and the scroll offset at that zoom. */
export type FitTarget = { zoom: number; scrollLeft: number; scrollTop: number }

/** A card's box in layout px: cards are centred on their row's `y`. */
const cardBox = (layout: TreeLayout, nodeId: string): Box | null => {
  const node = layout.nodeById.get(nodeId)
  if (!node) return null
  const remPx = layout.cardWidthPx / CARD_WIDTH_REM
  const height = CARD_MAX_HEIGHT_REM * remPx
  return { left: node.x, top: node.y - height / 2, width: layout.cardWidthPx, height }
}

/**
 * What Fit frames (FA-05): the whole tree when it fits at a zoom no smaller
 * than the smallest step. A tree too big for that, with a branch open, frames
 * the open branch and its parent instead, centred — the pair the review could
 * never see together. Otherwise the whole tree at the smallest step, from its
 * top-left, where the root is.
 */
export const fitTarget = (
  layout: TreeLayout,
  viewport: { width: number; height: number },
  openNodeId: string | null,
): FitTarget | null => {
  const whole = fitZoom(layout, viewport)
  if (whole === null) return null
  const wholeFits = layout.width * whole <= viewport.width + 1 && layout.height * whole <= viewport.height + 1
  const parentId = openNodeId ? (layout.nodeById.get(openNodeId)?.parentId ?? null) : null
  const open = openNodeId ? cardBox(layout, openNodeId) : null
  const parent = parentId ? cardBox(layout, parentId) : null
  if (wholeFits || !open || !parent) {
    return { zoom: whole, scrollLeft: 0, scrollTop: 0 }
  }

  const padding = CANVAS_PADDING_REM * (layout.cardWidthPx / CARD_WIDTH_REM)
  const left = Math.min(open.left, parent.left) - padding
  const top = Math.min(open.top, parent.top) - padding
  const right = Math.max(open.left + open.width, parent.left + parent.width) + padding
  const bottom = Math.max(open.top + open.height, parent.top + parent.height) + padding
  const zoom = fitZoom({ width: right - left, height: bottom - top }, viewport) ?? whole
  return {
    zoom,
    scrollLeft: Math.max(0, left * zoom - (viewport.width - (right - left) * zoom) / 2),
    scrollTop: Math.max(0, top * zoom - (viewport.height - (bottom - top) * zoom) / 2),
  }
}
