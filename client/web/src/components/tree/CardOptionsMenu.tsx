import { useEffect, useId, useRef, type FocusEvent, type KeyboardEvent } from 'react'
import { Button } from '../ui/button'
import { OVERFLOW_ICONS } from '../../lib/icons'
import { cn } from '../../lib/utils'
import { zIndex } from '../../theme/zIndex'
import { useTreeMenuPlacement } from './treeMenuPlacement'

type CardOptionsMenuProps = {
  /** The card's title, so each card's trigger has its own name. */
  title: string
  canFold: boolean
  isOpen: boolean
  /** The trigger's place in the tab order: -1 off the tree's tab-stop card. */
  tabIndex: number
  onOpenChange: (nextOpen: boolean) => void
  onFold: () => void
}

/**
 * The card's Options menu: the card-level home for its actions. Today its one
 * item is Fold, which hides the card into its parent's "N+" menu; the root
 * cannot fold, so there it is disabled. The menu keeps its own focus handling
 * rather than the Radix dropdown: opening moves focus to the item, Escape
 * closes and returns focus to the trigger, and a press outside — or focus
 * moving outside, as Tab does — closes it.
 *
 * It opens on the side of the trigger with room inside the tree region's
 * visible box (A12c, `useTreeMenuPlacement`): to the right, else to the left,
 * else below — so the root card's menu stays on screen at 360 and 390, and
 * beside a docked panel. It is placed once, at open: a resize that would leave
 * it misplaced (a phone rotated, a window narrowed) closes it as Escape does.
 */
export const CardOptionsMenu = ({
  title,
  canFold,
  isOpen,
  tabIndex,
  onOpenChange,
  onFold,
}: CardOptionsMenuProps) => {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const foldRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const triggerId = useId()
  const OverflowIcon = OVERFLOW_ICONS.horizontal
  // A resize that displaces the open menu closes it as Escape does (A12c review M1).
  const placement = useTreeMenuPlacement({
    isOpen,
    menuRef,
    triggerRef,
    align: 'start',
    onDisplaced: () => {
      const focused = document.activeElement
      onOpenChange(false)
      if (!focused || focused === document.body || rootRef.current?.contains(focused)) triggerRef.current?.focus()
    },
  })

  useEffect(() => {
    if (!isOpen) {
      return
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) {
        return
      }

      onOpenChange(false)
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [isOpen, onOpenChange])

  // A disabled item cannot take focus, so on the root focus stays on the trigger.
  // Focus waits for the placement, so its scroll never pans toward an unplaced menu.
  useEffect(() => {
    if (isOpen && canFold && placement.ready) {
      foldRef.current?.focus()
    }
  }, [isOpen, canFold, placement.ready])

  // Focus moving between the trigger and the item stays inside; focus moving
  // anywhere else closes the menu. A blur to nothing (the window losing focus)
  // has no related target and leaves it open.
  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (!isOpen || !(next instanceof Node) || rootRef.current?.contains(next)) {
      return
    }

    onOpenChange(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !isOpen) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    onOpenChange(false)
    triggerRef.current?.focus()
  }

  return (
    <div
      ref={rootRef}
      className="absolute right-1 top-1"
      style={{ zIndex: zIndex.inlineControls }}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    >
      <Button
        ref={triggerRef}
        id={triggerId}
        type="button"
        variant="ghost"
        size="sm"
        className="w-8 px-0 text-text-muted hover:text-text-default"
        aria-label={`Options for ${title}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        tabIndex={tabIndex}
        onClick={() => onOpenChange(!isOpen)}
      >
        <OverflowIcon className="h-4 w-4" aria-hidden="true" />
      </Button>

      {isOpen ? (
        <div
          ref={menuRef}
          role="menu"
          aria-labelledby={triggerId}
          data-side={placement.side}
          className={cn(
            'absolute min-w-32 rounded-md border border-border-default bg-bg-default p-1 shadow-sm',
            !placement.placed && 'left-full top-0 ml-1',
          )}
          style={{ ...placement.style, zIndex: zIndex.popoverMenu }}
        >
          <Button
            ref={foldRef}
            type="button"
            role="menuitem"
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            disabled={!canFold}
            onClick={() => {
              if (!canFold) {
                return
              }

              onFold()
              onOpenChange(false)
            }}
          >
            Fold
          </Button>
        </div>
      ) : null}
    </div>
  )
}
