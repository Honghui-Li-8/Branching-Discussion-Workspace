import type { TRPCClientErrorLike } from '@trpc/client'
import type { AppRouter } from '@branching/shared'
import type { TreeLayout } from '../../tree/treeUtils'
import { TreeCanvasScene } from './TreeCanvasScene'

type TreeCanvasContentProps = {
  layout: TreeLayout | null
  isLoading: boolean
  error: TRPCClientErrorLike<AppRouter> | null
  conversationNodeId: string | null
  /** The card marked "Creating branch…", if a branch is being created from it. */
  branchPendingParentId: string | null
  /** The card holding the tree's one tab stop. */
  tabStopNodeId: string | null
  expandedFoldMenuNodeId: string | null
  expandedCardOptionsNodeId: string | null
  onOpenConversation: (nodeId: string) => void
  onFocusNode: (nodeId: string) => void
  /** Brings a card tree focus moved to into view (auto-follow). */
  onRequestScroll: (nodeId: string) => void
  onCardOptionsOpenChange: (nodeId: string, nextOpen: boolean) => void
  onFoldedMenuOpenChange: (nodeId: string, nextOpen: boolean) => void
  onFoldNode: (nodeId: string) => void
  onOpenFoldedNode: (foldedNodeId: string) => void
}

/**
 * Content-state switch for the canvas body.
 * Chooses between loading/error/empty messaging and the rendered tree scene.
 */
export const TreeCanvasContent = ({
  layout,
  isLoading,
  error,
  conversationNodeId,
  branchPendingParentId,
  tabStopNodeId,
  expandedFoldMenuNodeId,
  expandedCardOptionsNodeId,
  onOpenConversation,
  onFocusNode,
  onRequestScroll,
  onCardOptionsOpenChange,
  onFoldedMenuOpenChange,
  onFoldNode,
  onOpenFoldedNode,
}: TreeCanvasContentProps) => {
  return (
    <div
      className="relative"
      style={layout ? { width: `${layout.width}px`, height: `${layout.height}px` } : undefined}
    >
      {isLoading && !layout ? (
        <p className="m-0 p-6 text-body text-text-muted">Loading workspace tree...</p>
      ) : error && !layout ? (
        // CR-1: an opaque background, so a grid line never crosses the error text (4.27:1 on it).
        <p className="m-0 bg-bg-default p-6 text-body text-error-default">Failed to load workspace tree: {error.message}</p>
      ) : !layout ? (
        <p className="m-0 p-6 text-body text-text-muted">No nodes in this workspace yet.</p>
      ) : (
        <TreeCanvasScene
          layout={layout}
          conversationNodeId={conversationNodeId}
          branchPendingParentId={branchPendingParentId}
          tabStopNodeId={tabStopNodeId}
          expandedFoldMenuNodeId={expandedFoldMenuNodeId}
          expandedCardOptionsNodeId={expandedCardOptionsNodeId}
          onOpenConversation={onOpenConversation}
          onFocusNode={onFocusNode}
          onRequestScroll={onRequestScroll}
          onCardOptionsOpenChange={onCardOptionsOpenChange}
          onFoldedMenuOpenChange={onFoldedMenuOpenChange}
          onFoldNode={onFoldNode}
          onOpenFoldedNode={onOpenFoldedNode}
        />
      )}
    </div>
  )
}
