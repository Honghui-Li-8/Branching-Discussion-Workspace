import type { TreeNode } from '../../types/tree'
import { pathTo } from './treeNavigation'
import type { TreeLayout } from './treeUtils'

/**
 * What the canvas must do to bring a node's card into view (A11a, spec
 * "Auto-follow and recenter"):
 * - `card`: the card is laid out; scroll to it.
 * - `unfold`: the node is in the tree but hidden, because it or an ancestor is
 *   folded. Unfold these ids (root-most first); the card is then laid out.
 * - `wait`: the node is not in the tree yet — a new branch the refetch has not
 *   delivered. Resolve again when it arrives.
 */
export type FollowTarget =
  | { kind: 'card'; nodeId: string }
  | { kind: 'unfold'; nodeIds: string[] }
  | { kind: 'wait'; nodeId: string }

/**
 * Resolves where following `nodeId` leads. `tree` is the fold-overlaid tree the
 * layout was built from: it still holds the folded nodes the layout leaves out,
 * each with its `folded` flag. The root is laid out even when it is folded.
 */
export const resolveFollowTarget = (tree: TreeNode, layout: TreeLayout, nodeId: string): FollowTarget => {
  if (layout.nodeById.has(nodeId)) {
    return { kind: 'card', nodeId }
  }

  // Walk down from the root's child to the target, collecting every fold on the way.
  const folded: string[] = []
  let node: TreeNode | undefined = tree
  for (const id of pathTo(tree, nodeId).slice(1)) {
    node = node?.children?.find((child) => child.id === id)
    if (node?.folded) {
      folded.push(id)
    }
  }

  // A node with nothing folded above it would already be laid out, so one that
  // is not is treated as still on its way.
  return folded.length > 0 ? { kind: 'unfold', nodeIds: folded } : { kind: 'wait', nodeId }
}
