import type { FoldedNodeSummary, TreeNode, TreeStatus } from '../../types/tree'
import type { BadgeStatus } from '../ui/badge'

/** One source for card width (ADR-0003): the card's CSS width and the layout's arithmetic both read it. */
export const CARD_WIDTH_REM = 15 // was 230px; 240px at the default root size
/** The canvas's inset on every side; with the card width it sets the narrowest useful tree (A12a). */
export const CANVAS_PADDING_REM = 3 // was 50px
const HORIZONTAL_GAP_REM = 20 // was 320px
const MIN_CANVAS_HEIGHT_REM = 26.25 // was 420px
/**
 * The tallest a card gets, in rem at the default type scale: border 2 + padding
 * 24 + pill 20 + gap 6 + two title lines 40 + gap 6 + meta row 36 (the branch
 * count and the "Creating branch…" mark wrapped beside Open) = 134px. The usual
 * tallest, without the mark, is 122px. Was 104px before the Open row.
 */
export const CARD_MAX_HEIGHT_REM = 8.5
/** Rows sit one maximum card height apart, so no two cards in a column overlap. Was 120px. */
const VERTICAL_GAP_REM = CARD_MAX_HEIGHT_REM

export type PositionedNode = {
  id: string
  title: string
  status: TreeNode['status']
  canFold: boolean
  foldedChildren: FoldedNodeSummary[]
  /** Every child, folded ones included: what the card's "N branches" line counts. */
  childCount: number
  parentId: string | null
  depth: number
  x: number
  y: number
}

export type TreeEdge = {
  from: string
  to: string
  isMergedChild: boolean
}

/** Positions and sizes in px, at the root font size the layout was built for. */
export type TreeLayout = {
  nodes: PositionedNode[]
  edges: TreeEdge[]
  nodeById: Map<string, PositionedNode>
  width: number
  height: number
  /** `CARD_WIDTH_REM` in px: where an edge leaves its parent card. */
  cardWidthPx: number
}

export const findNodeById = (node: TreeNode, nodeId: string): TreeNode | null => {
  if (node.id === nodeId) {
    return node
  }

  if (!node.children || node.children.length === 0) {
    return null
  }

  for (const child of node.children) {
    const match = findNodeById(child, nodeId)
    if (match) {
      return match
    }
  }

  return null
}

/**
 * The node whose children include `nodeId`: null for the root and for an id not
 * in the tree. `TreeNode` carries no parent id, so the tree is walked.
 */
export const findParentNode = (root: TreeNode, nodeId: string): TreeNode | null => {
  for (const child of root.children ?? []) {
    if (child.id === nodeId) {
      return root
    }

    const match = findParentNode(child, nodeId)
    if (match) {
      return match
    }
  }

  return null
}

/**
 * Lays the tree out in rem, then converts to px once with the root font size
 * (`remPx`), so the svg and scroll math work in px while every distance stays
 * tied to the same rem the card's CSS width uses.
 */
export const buildTreeLayout = (root: TreeNode, { remPx = 16 }: { remPx?: number } = {}): TreeLayout => {
  const nodes: PositionedNode[] = []
  const edges: TreeEdge[] = []
  let leafCursor = 0
  let maxDepth = 0

  const visit = (node: TreeNode, depth: number, parentId: string | null): number => {
    maxDepth = Math.max(maxDepth, depth)

    const allChildren = node.children ?? []
    const foldedChildren: FoldedNodeSummary[] = allChildren
      .filter((child) => child.folded)
      .map((child) => ({ id: child.id, title: child.title }))
    const visibleChildren = allChildren.filter((child) => !child.folded)

    const childYs = visibleChildren.map((child) => {
      const childY = visit(child, depth + 1, node.id)
      edges.push({ from: node.id, to: child.id, isMergedChild: child.status === 'Merged' })
      return childY
    })

    const y =
      childYs.length === 0
        ? // Cards are centred on their row, so the first row sits half a card below the padding.
          (CANVAS_PADDING_REM + CARD_MAX_HEIGHT_REM / 2 + leafCursor++ * VERTICAL_GAP_REM) * remPx
        : childYs.reduce((sum, value) => sum + value, 0) / childYs.length

    nodes.push({
      id: node.id,
      title: node.title,
      status: node.status,
      canFold: depth > 0,
      foldedChildren,
      childCount: allChildren.length,
      parentId,
      depth,
      x: (CANVAS_PADDING_REM + depth * HORIZONTAL_GAP_REM) * remPx,
      y,
    })

    return y
  }

  visit(root, 0, null)

  const widthRem = CANVAS_PADDING_REM * 2 + maxDepth * HORIZONTAL_GAP_REM + CARD_WIDTH_REM
  const heightRem = Math.max(
    MIN_CANVAS_HEIGHT_REM,
    CANVAS_PADDING_REM * 2 + Math.max(leafCursor - 1, 0) * VERTICAL_GAP_REM + CARD_MAX_HEIGHT_REM,
  )

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  return {
    nodes,
    edges,
    nodeById,
    width: widthRem * remPx,
    height: heightRem * remPx,
    cardWidthPx: CARD_WIDTH_REM * remPx,
  }
}

/**
 * A right-angle elbow from the parent's right edge to the child's left edge:
 * across to the midpoint, along to the child's row, across into the child.
 */
export const buildEdgePath = (
  from: Pick<PositionedNode, 'x' | 'y'>,
  to: Pick<PositionedNode, 'x' | 'y'>,
  cardWidthPx: TreeLayout['cardWidthPx'],
): string => {
  const sx = from.x + cardWidthPx
  const ex = to.x
  const mid = sx + (ex - sx) / 2
  return `M ${sx} ${from.y} H ${mid} V ${to.y} H ${ex}`
}

/** The edge layer's accessible summary: how many lines, and how many are dashed. */
export const describeEdges = (edges: TreeEdge[]): string => {
  if (edges.length === 0) {
    return 'No connections'
  }

  const total = edges.length === 1 ? '1 connection' : `${edges.length} connections`
  const merged = edges.filter((edge) => edge.isMergedChild).length
  if (merged === 0) {
    return total
  }

  return `${total}, ${merged === 1 ? '1 to a merged branch' : `${merged} to merged branches`} drawn dashed`
}

// ADR-0008: a pill names a non-default status with the glossary label; Open carries none.
export const STATUS_PILL: Record<TreeStatus, { label: string; tone: BadgeStatus } | null> = {
  Open: null,
  Exploring: { label: 'Exploring', tone: 'exploring' },
  'Needs Approval': { label: 'Needs Approval', tone: 'pending' },
  Approved: { label: 'Approved', tone: 'success' },
  Deferred: { label: 'Deferred', tone: 'folded' },
  Closed: { label: 'Closed', tone: 'folded' },
  Merged: { label: 'Merged', tone: 'merged' },
}

/** The card's meta line: "1 branch", "N branches", or nothing on a leaf. */
export const branchCountLabel = (count: number): string | null =>
  count === 0 ? null : count === 1 ? '1 branch' : `${count} branches`
