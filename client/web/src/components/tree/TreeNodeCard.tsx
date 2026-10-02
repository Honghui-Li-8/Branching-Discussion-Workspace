import { useId, useRef } from 'react'
import { CardOptionsMenu } from './CardOptionsMenu'
import { FoldedNodesMenu } from './FoldedNodesMenu'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'
import { cn } from '../../lib/utils'
import { zIndex } from '../../theme/zIndex'
import { CARD_WIDTH_REM, STATUS_PILL, branchCountLabel, type PositionedNode } from './treeUtils'

type TreeNodeCardProps = {
  node: PositionedNode
  isConversationSelected: boolean
  /** A branch is being created from this card's conversation. */
  isBranchPending: boolean
  /**
   * This card holds the tree's one tab stop (roving tabindex): it and its own
   * controls are in the tab order; every other card's are reachable by arrow
   * key and pointer only.
   */
  isTabStop: boolean
  isFoldMenuOpen: boolean
  isCardOptionsOpen: boolean
  foldedCount: number
  onOpenConversation: () => void
  /** Focus landed on the card or one of its controls: it becomes the tab stop. Never opens. */
  onFocus: () => void
  onCardOptionsOpenChange: (nextOpen: boolean) => void
  onFoldedMenuOpenChange: (nextOpen: boolean) => void
  onFoldNode: () => void
  onOpenFoldedNode: (nodeId: string) => void
  style: {
    zIndex: number
  }
}

/**
 * One tree card, direction A (A03 302:445): a flat card on the default surface
 * with the status pill (non-default statuses only, ADR-0008), the title clamped
 * to two lines and a "N branches" line. The open node takes a 2px accent
 * border in place of the 1px one. Exposed as a treeitem named by its title and
 * described by its status, so the open state and the level reach assistive
 * technology too.
 *
 * Its controls are all visible: Open on the meta line (double-click stays a
 * shortcut), Options top-right (Fold, below the root), and the "N+" chip on the
 * right edge when children are folded. They sit in that DOM order — Open,
 * Options, "N+" — because DOM order is the card's Tab order. Only the tab-stop
 * card puts itself and those controls in the tab order; an open menu's own
 * items are always reachable, since focus moves into the menu.
 */
export const TreeNodeCard = ({
  node,
  isConversationSelected,
  isBranchPending,
  isTabStop,
  isFoldMenuOpen,
  isCardOptionsOpen,
  foldedCount,
  onOpenConversation,
  onFocus,
  onCardOptionsOpenChange,
  onFoldedMenuOpenChange,
  onFoldNode,
  onOpenFoldedNode,
  style,
}: TreeNodeCardProps) => {
  const titleId = useId()
  const statusId = useId()
  const branchPendingId = useId()
  const pill = STATUS_PILL[node.status]
  const branchCount = branchCountLabel(node.childCount)
  const foldedChipRef = useRef<HTMLButtonElement | null>(null)
  const tabIndex = isTabStop ? 0 : -1

  return (
    <div
      role="treeitem"
      aria-level={node.depth + 1}
      aria-selected={isConversationSelected}
      aria-labelledby={titleId}
      aria-describedby={isBranchPending ? `${statusId} ${branchPendingId}` : statusId}
      data-node-id={node.id}
      tabIndex={tabIndex}
      className={cn(
        'absolute flex -translate-y-1/2 flex-col gap-1.5 rounded-lg bg-bg-default p-3 transition-colors',
        // Auto-follow scrolls a card to the nearest edge; at the bottom edge this
        // margin keeps it clear of the Recenter control (bottom-3 + an h-8 button).
        // The canvas's 3rem end padding leaves room to scroll that far.
        'scroll-mb-12',
        // ADR-0005's ring recipe on the focus role. The offset puts the ring outside
        // the border, so it never covers the open card's 2px accent border.
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2',
        // The 2px border replaces the 1px one; the padding gives the pixel back.
        // Border widths stay in px at any root font size, so the padding is the
        // rem step minus that pixel: the content box matches a closed card's.
        isConversationSelected
          ? 'border-2 border-accent-default p-[calc(0.75rem-1px)]'
          : 'border border-border-default hover:border-border-strong',
      )}
      style={{
        left: `${node.x}px`,
        top: `${node.y}px`,
        // ADR-0003: the layout places cards with this same rem value, so edges meet the sides.
        width: `${CARD_WIDTH_REM}rem`,
        zIndex: style.zIndex,
      }}
      onDoubleClick={onOpenConversation}
      onFocus={onFocus}
    >
      {pill ? (
        <Badge status={pill.tone} className="self-start uppercase tracking-wide">
          <span id={statusId}>{pill.label}</span>
        </Badge>
      ) : (
        // Open shows no pill, but every item still has a status description.
        <span id={statusId} hidden>
          Open
        </span>
      )}
      {/* Without a pill the title is the top row, so it keeps clear of the Options corner. */}
      <span
        id={titleId}
        className={cn(
          'line-clamp-2 text-label font-medium text-text-default [overflow-wrap:anywhere]',
          !pill && 'pe-6',
        )}
      >
        {node.title}
      </span>
      {/* Meta line: the branch count and the pending mark on the left (wrapping
          onto a second row when both are present), Open on the right. */}
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          {branchCount ? <span className="text-caption text-text-muted">{branchCount}</span> : null}
          {/* A transient mark, not a status (ADR-0008): icon plus text, never a pill. Not a
              live region; the follow-up menu already reports pending where the action happened. */}
          {isBranchPending ? (
            <span id={branchPendingId} className="inline-flex items-center gap-1 text-caption text-text-secondary">
              <ICONS.branch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Creating branch…
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          // Tucked into the card padding so the 32px target adds little height.
          className="-my-1 -me-2 shrink-0"
          aria-label={`Open ${node.title}`}
          tabIndex={tabIndex}
          onClick={onOpenConversation}
        >
          Open
        </Button>
      </div>

      <CardOptionsMenu
        title={node.title}
        canFold={node.canFold}
        isOpen={isCardOptionsOpen}
        tabIndex={tabIndex}
        onOpenChange={onCardOptionsOpenChange}
        onFold={() => {
          onFoldNode()
          onCardOptionsOpenChange(false)
        }}
      />

      {foldedCount > 0 ? (
        <div
          className="absolute -right-7 top-1/2 -translate-y-1/2"
          style={{ zIndex: isCardOptionsOpen ? zIndex.cardLayer : zIndex.inlineControls }}
        >
          <Button
            ref={foldedChipRef}
            type="button"
            variant="secondary"
            size="sm"
            className="min-w-8 rounded-full px-2 font-semibold text-text-muted"
            aria-label={`${foldedCount} folded ${foldedCount === 1 ? 'node' : 'nodes'}`}
            // A disclosure button: the popup is a list of buttons, not a role="menu", so it carries
            // aria-expanded alone. The state is the popup's, never the card's (no aria-expanded on a treeitem).
            aria-expanded={isFoldMenuOpen}
            tabIndex={tabIndex}
            onClick={(event) => {
              event.stopPropagation()
              onFoldedMenuOpenChange(foldedCount > 0 ? !isFoldMenuOpen : false)
            }}
          >
            {foldedCount}+
          </Button>

          <FoldedNodesMenu
            isOpen={isFoldMenuOpen}
            nodes={node.foldedChildren}
            triggerRef={foldedChipRef}
            onOpenNode={(foldedNodeId) => {
              onOpenFoldedNode(foldedNodeId)
              onFoldedMenuOpenChange(false)
            }}
            onClose={() => onFoldedMenuOpenChange(false)}
          />
        </div>
      ) : null}
    </div>
  )
}
