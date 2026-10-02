import { useId } from 'react'
import { TreeNodeCard } from '../../tree/TreeNodeCard'
import { zIndex } from '../../../theme/zIndex'
import { buildEdgePath, describeEdges, type TreeLayout } from '../../tree/treeUtils'

type TreeCanvasSceneProps = {
  layout: TreeLayout
  conversationNodeId: string | null
  /** The card marked "Creating branch…", if a branch is being created from it. */
  branchPendingParentId: string | null
  expandedFoldMenuNodeId: string | null
  expandedCardOptionsNodeId: string | null
  onOpenConversation: (nodeId: string) => void
  onCardOptionsOpenChange: (nodeId: string, nextOpen: boolean) => void
  onFoldedMenuOpenChange: (nodeId: string, nextOpen: boolean) => void
  onFoldNode: (nodeId: string) => void
  onOpenFoldedNode: (foldedNodeId: string) => void
}

/**
 * Pure renderer for tree geometry and cards.
 * Draws elbow edges and node cards using a precomputed layout. The edge layer
 * is one named image whose description counts the lines, so assistive
 * technology gets a summary of what the treeitem levels already convey.
 */
export const TreeCanvasScene = ({
  layout,
  conversationNodeId,
  branchPendingParentId,
  expandedFoldMenuNodeId,
  expandedCardOptionsNodeId,
  onOpenConversation,
  onCardOptionsOpenChange,
  onFoldedMenuOpenChange,
  onFoldNode,
  onOpenFoldedNode,
}: TreeCanvasSceneProps) => {
  const edgesTitleId = useId()
  const edgesDescId = useId()

  return (
    <>
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        style={{ zIndex: zIndex.edgeLayer }}
        role="img"
        aria-labelledby={edgesTitleId}
        aria-describedby={edgesDescId}
      >
        <title id={edgesTitleId}>Branch connections</title>
        <desc id={edgesDescId}>{describeEdges(layout.edges)}</desc>
        {layout.edges.map((edge) => {
          const from = layout.nodeById.get(edge.from)
          const to = layout.nodeById.get(edge.to)
          if (!from || !to) {
            return null
          }

          return (
            <path
              key={`${edge.from}-${edge.to}`}
              d={buildEdgePath(from, to, layout.cardWidthPx)}
              fill="none"
              strokeWidth={1.5}
              strokeDasharray={edge.isMergedChild ? '5 4' : undefined}
              style={{
                stroke: edge.isMergedChild
                  ? 'var(--color-neutral-default)'
                  : 'var(--color-border-strong)',
              }}
            />
          )
        })}
      </svg>

      {/* The edge svg stays outside: a tree may own only treeitems and groups. */}
      <div role="tree" aria-label="Discussion tree">
        {layout.nodes.map((node) => {
          const foldMenuOpen = expandedFoldMenuNodeId === node.id
          const cardOptionsOpen = expandedCardOptionsNodeId === node.id
          const cardIsElevated = foldMenuOpen || cardOptionsOpen
          const foldedCount = node.foldedChildren.length
          const isConversationSelected = conversationNodeId === node.id

          return (
            <TreeNodeCard
              key={node.id}
              node={node}
              isConversationSelected={isConversationSelected}
              isBranchPending={branchPendingParentId === node.id}
              isFoldMenuOpen={foldMenuOpen}
              isCardOptionsOpen={cardOptionsOpen}
              foldedCount={foldedCount}
              onOpenConversation={() => onOpenConversation(node.id)}
              onCardOptionsOpenChange={(nextOpen) => onCardOptionsOpenChange(node.id, nextOpen)}
              onFoldedMenuOpenChange={(nextOpen) => onFoldedMenuOpenChange(node.id, nextOpen)}
              onFoldNode={() => onFoldNode(node.id)}
              onOpenFoldedNode={onOpenFoldedNode}
              style={{
                zIndex: cardIsElevated
                  ? zIndex.popoverMenu - 1
                  : isConversationSelected
                    ? zIndex.popoverMenu
                    : zIndex.cardLayer,
              }}
            />
          )
        })}
      </div>
    </>
  )
}
