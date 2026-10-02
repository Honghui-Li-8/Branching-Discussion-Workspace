import { useId, useRef, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { TreeNodeCard } from '../../tree/TreeNodeCard'
import { zIndex } from '../../../theme/zIndex'
import { buildEdgePath, describeEdges, type TreeLayout } from '../../tree/treeUtils'
import { isTreeNavKey, nextFocusId, readingOrder } from '../../tree/treeNavigation'

type TreeCanvasSceneProps = {
  layout: TreeLayout
  conversationNodeId: string | null
  /** The card marked "Creating branch…", if a branch is being created from it. */
  branchPendingParentId: string | null
  /** The card holding the tree's one tab stop (see `rovingTabStopId`). */
  tabStopNodeId: string | null
  expandedFoldMenuNodeId: string | null
  expandedCardOptionsNodeId: string | null
  onOpenConversation: (nodeId: string) => void
  /** Records the tree's focused card. Never opens it. */
  onFocusNode: (nodeId: string) => void
  /** Brings a card tree focus moved to into view (auto-follow, A11a). */
  onRequestScroll: (nodeId: string) => void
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
 *
 * Keyboard (A11a): the tree is one tab stop with roving focus over the visible
 * cards, rendered in reading order so the DOM order matches the levels. Keys
 * act only when a card itself has focus, so a card's own buttons and open
 * menus keep their keys. Focus moves by `focus()` inside the handler, without
 * the browser's own scroll: auto-follow scrolls the card into view instead, so
 * it moves the same way however the card was reached.
 */
export const TreeCanvasScene = ({
  layout,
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
}: TreeCanvasSceneProps) => {
  const edgesTitleId = useId()
  const edgesDescId = useId()
  const treeRef = useRef<HTMLDivElement | null>(null)

  const cardElement = (nodeId: string) =>
    Array.from(treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []).find(
      (element) => element.dataset.nodeId === nodeId,
    )

  const focusCard = (nodeId: string) => {
    onFocusNode(nodeId)
    cardElement(nodeId)?.focus({ preventScroll: true })
    onRequestScroll(nodeId)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const nodeId = target.getAttribute('role') === 'treeitem' ? target.dataset.nodeId : undefined
    if (!nodeId || event.altKey || event.ctrlKey || event.metaKey) {
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      onOpenConversation(nodeId)
      return
    }

    if (isTreeNavKey(event.key)) {
      event.preventDefault()
      // At an edge the key goes nowhere; focus stays and nothing scrolls.
      const nextId = nextFocusId(layout, nodeId, event.key)
      if (nextId !== nodeId) {
        focusCard(nextId)
      }
    }
  }

  // The folded card is gone from the tree, so focus goes where it went: its
  // parent, which now lists it in the "N+" menu.
  const foldNode = (nodeId: string) => {
    const parentId = layout.nodeById.get(nodeId)?.parentId ?? null
    onFoldNode(nodeId)
    if (parentId !== null) {
      focusCard(parentId)
    }
  }

  // The restored card is not rendered until the unfold commits, so the commit
  // is flushed before focus moves to it; the menu that held focus is gone.
  const unfoldNode = (foldedNodeId: string) => {
    flushSync(() => onOpenFoldedNode(foldedNodeId))
    focusCard(foldedNodeId)
  }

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
      <div ref={treeRef} role="tree" aria-label="Discussion tree" onKeyDown={handleKeyDown}>
        {readingOrder(layout).map((nodeId) => {
          const node = layout.nodeById.get(nodeId)
          if (!node) {
            return null
          }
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
              isTabStop={tabStopNodeId === node.id}
              isFoldMenuOpen={foldMenuOpen}
              isCardOptionsOpen={cardOptionsOpen}
              foldedCount={foldedCount}
              onOpenConversation={() => onOpenConversation(node.id)}
              onFocus={() => onFocusNode(node.id)}
              onCardOptionsOpenChange={(nextOpen) => onCardOptionsOpenChange(node.id, nextOpen)}
              onFoldedMenuOpenChange={(nextOpen) => onFoldedMenuOpenChange(node.id, nextOpen)}
              onFoldNode={() => foldNode(node.id)}
              onOpenFoldedNode={unfoldNode}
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
