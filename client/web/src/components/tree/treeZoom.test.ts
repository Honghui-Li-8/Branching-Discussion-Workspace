import { describe, expect, test } from '@jest/globals'
import type { TreeNode } from '../../types/tree'
import { CARD_MAX_HEIGHT_REM, CARD_WIDTH_REM, buildTreeLayout, type TreeLayout } from './treeUtils'
import {
  type FitTarget,
  MAX_ZOOM,
  MIN_ZOOM,
  canZoomIn,
  canZoomOut,
  fitTarget,
  fitZoom,
  zoomInFrom,
  zoomOutFrom,
  zoomPercentLabel,
} from './treeZoom'

describe('tree zoom steps (FA-05)', () => {
  test('zoom in and out walk the steps, and stop at the ends', () => {
    expect(zoomOutFrom(1)).toBe(0.8)
    expect(zoomOutFrom(0.8)).toBe(0.67)
    expect(zoomInFrom(1)).toBe(1.25)
    expect(zoomInFrom(MAX_ZOOM)).toBe(MAX_ZOOM)
    expect(zoomOutFrom(MIN_ZOOM)).toBe(MIN_ZOOM)
    expect(canZoomIn(MAX_ZOOM)).toBe(false)
    expect(canZoomOut(MIN_ZOOM)).toBe(false)
    expect(canZoomIn(1)).toBe(true)
    expect(canZoomOut(1)).toBe(true)
  })

  test('from a fitted zoom between steps, each press moves to the next step that way', () => {
    expect(zoomInFrom(0.73)).toBe(0.8)
    expect(zoomOutFrom(0.73)).toBe(0.67)
    // A fitted value a hair under a step is still that step for stepping purposes.
    expect(zoomOutFrom(0.7999)).toBe(0.67)
  })

  test('fit shrinks a tree wider than the canvas so all of it shows, never enlarging', () => {
    expect(fitZoom({ width: 1000, height: 400 }, { width: 500, height: 800 })).toBe(0.5)
    expect(fitZoom({ width: 300, height: 1000 }, { width: 800, height: 600 })).toBe(0.6)
    expect(fitZoom({ width: 300, height: 200 }, { width: 800, height: 600 })).toBe(1)
  })

  test('fit never goes below the smallest step, and waits for a measured canvas', () => {
    expect(fitZoom({ width: 10_000, height: 400 }, { width: 400, height: 800 })).toBe(MIN_ZOOM)
    expect(fitZoom({ width: 1000, height: 400 }, { width: 0, height: 0 })).toBeNull()
  })

  test('labels the zoom as a whole percentage', () => {
    expect(zoomPercentLabel(0.67)).toBe('67%')
    expect(zoomPercentLabel(1)).toBe('100%')
  })
})

const node = (id: string, children: TreeNode[] = [], depth = 0): TreeNode => ({
  id,
  title: id,
  status: 'Exploring',
  depth,
  children,
})

/** A card's scaled box, against the visible window Fit scrolls to. */
const isCardInView = (layout: TreeLayout, nodeId: string, target: FitTarget, viewport: { width: number; height: number }) => {
  const card = layout.nodeById.get(nodeId)!
  const height = CARD_MAX_HEIGHT_REM * (layout.cardWidthPx / CARD_WIDTH_REM)
  const left = card.x * target.zoom - target.scrollLeft
  const top = (card.y - height / 2) * target.zoom - target.scrollTop
  return (
    left >= 0 &&
    top >= 0 &&
    left + layout.cardWidthPx * target.zoom <= viewport.width &&
    top + height * target.zoom <= viewport.height
  )
}

describe('Fit (FA-05)', () => {
  const small = buildTreeLayout(node('root', [node('a', [], 1), node('b', [], 1)]))
  const big = buildTreeLayout(
    node('root', Array.from({ length: 30 }, (_, index) => node(`child ${index}`, [], 1))),
  )

  test('frames the whole tree when it fits: parent and branches together, from the top-left', () => {
    // The 400 px strip the review measured beside the open conversation.
    const viewport = { width: 400, height: 700 }
    const target = fitTarget(small, viewport, 'b')!
    expect(target.zoom).toBeLessThan(1)
    expect(target).toMatchObject({ scrollLeft: 0, scrollTop: 0 })
    for (const id of ['root', 'a', 'b']) {
      expect(isCardInView(small, id, target, viewport)).toBe(true)
    }
  })

  test('a tree too big to fit frames the open branch and its parent', () => {
    const viewport = { width: 400, height: 700 }
    // Thirty rows do not fit at the smallest step; the open row and the root do.
    expect(fitTarget(big, viewport, null)!.zoom).toBe(MIN_ZOOM)
    const target = fitTarget(big, viewport, 'child 18')!
    expect(isCardInView(big, 'child 18', target, viewport)).toBe(true)
    expect(isCardInView(big, 'root', target, viewport)).toBe(true)
    expect(target.zoom).toBeGreaterThanOrEqual(MIN_ZOOM)
  })

  test('a tree too big to fit, with nothing open, shows the root at the smallest step', () => {
    const target = fitTarget(big, { width: 400, height: 500 }, null)!
    expect(target).toEqual({ zoom: MIN_ZOOM, scrollLeft: 0, scrollTop: 0 })
  })

  test('waits for a measured canvas', () => {
    expect(fitTarget(small, { width: 0, height: 0 }, 'a')).toBeNull()
  })
})
