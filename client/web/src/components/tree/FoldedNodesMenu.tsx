import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'
import { zIndex } from '../../theme/zIndex'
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

  useEffect(() => {
    if (isOpen) {
      firstItemRef.current?.focus()
    }
  }, [isOpen])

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
      className="absolute left-8 top-1/2 h-44 w-64 min-h-32 min-w-48 -translate-y-1/2 resize overflow-auto rounded-md border border-border-default bg-bg-default p-2 shadow-sm"
      style={{ zIndex: zIndex.popoverMenu }}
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
