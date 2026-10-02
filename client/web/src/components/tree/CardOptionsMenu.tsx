import { useEffect, useId, useRef, type FocusEvent, type KeyboardEvent } from 'react'
import { Button } from '../ui/button'
import { OVERFLOW_ICONS } from '../../lib/icons'
import { zIndex } from '../../theme/zIndex'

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
  const triggerId = useId()
  const OverflowIcon = OVERFLOW_ICONS.horizontal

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
  useEffect(() => {
    if (isOpen && canFold) {
      foldRef.current?.focus()
    }
  }, [isOpen, canFold])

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
          role="menu"
          aria-labelledby={triggerId}
          className="absolute left-full top-0 ml-1 min-w-32 rounded-md border border-border-default bg-bg-default p-1 shadow-sm"
          style={{ zIndex: zIndex.popoverMenu }}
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
