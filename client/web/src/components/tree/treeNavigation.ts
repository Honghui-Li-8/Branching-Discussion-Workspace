import type { TreeNode } from '../../types/tree'
import type { TreeLayout } from './treeUtils'

/**
 * Keyboard movement over the tree canvas (A11a, spec "Keyboard model"). Fold
 * hides a node into its parent's "N+" menu rather than collapsing children, so
 * there are no expand/collapse keys: ← and → move to the parent and the first
 * visible child, and folded nodes are reached through the "N+" menu instead.
 */
export type TreeNavKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

const NAV_KEYS: ReadonlySet<string> = new Set<TreeNavKey>([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
])

export const isTreeNavKey = (key: string): key is TreeNavKey => NAV_KEYS.has(key)

/**
 * Visible nodes in reading order: pre-order, siblings in layout order — the
 * order the sidebar Outline lists them in. `layout.nodes` is post-order (a
 * parent is placed after its children), but siblings keep their order in it.
 */
export const readingOrder = (layout: TreeLayout): string[] => {
  const childIds = new Map<string, string[]>()
  let rootId: string | null = null
  for (const node of layout.nodes) {
    if (node.parentId === null) {
      rootId = node.id
      continue
    }
    const siblings = childIds.get(node.parentId)
    if (siblings) siblings.push(node.id)
    else childIds.set(node.parentId, [node.id])
  }

  const order: string[] = []
  const visit = (id: string) => {
    order.push(id)
    for (const childId of childIds.get(id) ?? []) visit(childId)
  }
  if (rootId !== null) visit(rootId)
  return order
}

/** Where `key` moves focus from `currentId`: the same id when there is nowhere to go. */
export const nextFocusId = (layout: TreeLayout, currentId: string, key: TreeNavKey): string => {
  const order = readingOrder(layout)
  const index = order.indexOf(currentId)
  if (index === -1) {
    return currentId
  }

  switch (key) {
    case 'ArrowDown':
      return order[index + 1] ?? currentId
    case 'ArrowUp':
      return order[index - 1] ?? currentId
    case 'ArrowRight': {
      // In pre-order a node's first visible child, if any, comes straight after it.
      const nextId = order[index + 1]
      return nextId !== undefined && layout.nodeById.get(nextId)?.parentId === currentId ? nextId : currentId
    }
    case 'ArrowLeft':
      return layout.nodeById.get(currentId)?.parentId ?? currentId
    case 'Home':
      return order[0]
    case 'End':
      return order[order.length - 1]
  }
}

/** Ids from the root down to `targetId`, inclusive; empty when it is not in the tree. */
export const pathTo = (node: TreeNode, targetId: string): string[] => {
  if (node.id === targetId) {
    return [node.id]
  }
  for (const child of node.children ?? []) {
    const path = pathTo(child, targetId)
    if (path.length > 0) {
      return [node.id, ...path]
    }
  }
  return []
}

/**
 * The one treeitem in the tab order (roving tabindex). The focused card when
 * it is visible; with nothing focused yet, the open card. A card that has
 * disappeared hands the stop to its nearest visible ancestor — the parent,
 * for a card folded into its parent's "N+" menu — and a card no longer in the
 * tree at all, to the root. `tree` is the fold-overlaid tree the layout was
 * built from, which still holds the folded nodes the layout leaves out.
 */
export const rovingTabStopId = (
  layout: TreeLayout | null,
  tree: TreeNode | null,
  focusedId: string | null,
  openId: string | null,
): string | null => {
  if (!layout || layout.nodes.length === 0) {
    return null
  }

  const rootId = readingOrder(layout)[0]
  const targetId = focusedId ?? openId
  if (targetId === null) {
    return rootId
  }
  if (layout.nodeById.has(targetId)) {
    return targetId
  }

  const nearestVisible = (tree ? pathTo(tree, targetId) : [])
    .reverse()
    .find((id) => layout.nodeById.has(id))
  return nearestVisible ?? rootId
}
