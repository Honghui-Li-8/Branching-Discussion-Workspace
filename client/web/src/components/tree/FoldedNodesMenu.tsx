import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'
import { cn } from '../../lib/utils'
import { zIndex } from '../../theme/zIndex'
import { useTreeMenuPlacement } from './treeMenuPlacement'
import type { FoldedNodeSummary } from '../../types/tree'

type FoldedNodesMenuProps = {
  isOpen: boolean
  nodes: FoldedNodeSummary[]
  /** The "N+" chip that opened the menu; Escape and the close button return focus to it. */
  triggerRef: RefObject<HTMLButtonElement | null>
  onOpenNode: (nodeId: string) => void
  onClose: () => void
}

/**
 * The parent's "N+" menu: the folded children, each one an Unfold action. It
 * keeps its own focus handling: opening moves focus to the first item, Escape
 * or the close button closes and returns focus to the chip, and a press
 * outside — or focus moving outside, as Tab does — closes it without moving focus.
 *
 * It is the only way back to folded Closed and Deferred nodes, so it opens
 * where the tree region shows it whole (A12c, `useTreeMenuPlacement`): beside
 * the chip on the side with room, else below or above it, centred on the chip
 * and shifted inside, with its height capped on a short region. It is placed
 * once, at open: a resize that would leave it misplaced closes it as Escape does.
 */
export const FoldedNodesMenu = ({
  isOpen,
  nodes,
  triggerRef,
  onOpenNode,
  onClose,
}: FoldedNodesMenuProps) => {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const firstItemRef = useRef<HTMLButtonElement | null>(null)
  // A resize that displaces the open menu closes it as Escape does (A12c review M1).
  const placement = useTreeMenuPlacement({
    isOpen,
    menuRef,
    triggerRef,
    align: 'center',
    onDisplaced: () => {
      const focused = document.activeElement
      onClose()
      if (!focused || focused === document.body || focused === triggerRef.current || menuRef.current?.contains(focused)) {
        triggerRef.current?.focus()
      }
    },
  })

  useEffect(() => {
    if (!isOpen) {
      return
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) {
        return
      }

      onClose()
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [isOpen, onClose])

  // Focus waits for the placement, so its scroll never pans toward an unplaced menu.
  useEffect(() => {
    if (isOpen && placement.ready) {
      firstItemRef.current?.focus()
    }
  }, [isOpen, placement.ready])

  if (!isOpen) {
    return null
  }

  const closeToTrigger = () => {
    onClose()
    triggerRef.current?.focus()
  }

  // Focus moving between the menu's own controls stays inside; focus moving
  // anywhere else closes it. A blur to nothing (the window losing focus) has
  // no related target and leaves it open.
  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (!(next instanceof Node) || menuRef.current?.contains(next)) {
      return
    }

    onClose()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    closeToTrigger()
  }

  return (
    <div
      ref={menuRef}
      data-side={placement.side}
      className={cn(
        'absolute h-44 w-64 min-h-32 min-w-48 resize overflow-auto rounded-md border border-border-default bg-bg-default p-2 shadow-sm',
        !placement.placed && 'left-8 top-1/2 -translate-y-1/2',
      )}
      style={{ ...placement.style, zIndex: zIndex.popoverMenu }}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="m-0 ps-2 text-caption font-medium uppercase tracking-wide text-text-muted">Folded nodes</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-8 shrink-0 px-0"
          aria-label="Close folded nodes menu"
          onClick={closeToTrigger}
        >
          <ICONS.close className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {nodes.map((foldedNode, index) => (
          <li key={foldedNode.id}>
            <Button
              ref={index === 0 ? firstItemRef : undefined}
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start [&>span]:min-w-0"
              aria-label={`Unfold ${foldedNode.title}`}
              onClick={() => onOpenNode(foldedNode.id)}
            >
              <span className="truncate">{foldedNode.title}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
