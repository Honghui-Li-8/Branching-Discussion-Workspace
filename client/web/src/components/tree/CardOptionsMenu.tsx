import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { OVERFLOW_ICONS } from '../../lib/icons'
import { zIndex } from '../../theme/zIndex'
import { isMenuDisplacedBy } from './treeMenuPlacement'

type CardOptionsMenuProps = {
  /** The card's title, so each card's trigger has its own name. */
  title: string
  isOpen: boolean
  /** The trigger's place in the tab order: -1 off the tree's tab-stop card. */
  tabIndex: number
  onOpenChange: (nextOpen: boolean) => void
  onFold: () => void
}

/** The trigger's nearest scrolling ancestor: the tree canvas, the box the menu must stay inside (A12c). */
const scrollingAncestor = (element: Element | null): Element | null => {
  for (let el = element?.parentElement ?? null; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (/auto|scroll/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) return el
  }
  return null
}

type Size = { width: number; height: number }

/**
 * The card's Options menu: the card-level home for its actions. Today its one
 * item is Fold, which hides the card into its parent's "N+" menu. The root
 * cannot fold, so it renders no Options menu at all (KB-05): a menu whose only
 * item is disabled offers nothing. A default the owner can reverse.
 *
 * It is the A13 DropdownMenu (Radix): portalled into the body over the tree,
 * named by its trigger, with the primitive's arrow keys, Escape (focus back on
 * the trigger) and modal focus handling (Tab is held in the open menu, as in
 * every A13 menu; recorded item R15). Focus moves in on open, as the primitive
 * does it: to Fold when the keyboard opened the menu, to the menu itself when
 * the pointer did.
 *
 * Placement (A12c) is Radix's: beside the trigger on its right, flipped to its
 * left when the tree canvas has no room there, and shifted to stay inside the
 * canvas, so the menu stays on screen at 360 and 390 and beside a docked panel. A resize that displaces the open menu (a phone rotated, a
 * window narrowed) still closes it as Escape does (A12c review M1).
 */
export const CardOptionsMenu = ({
  title,
  isOpen,
  tabIndex,
  onOpenChange,
  onFold,
}: CardOptionsMenuProps) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const [boundary, setBoundary] = useState<Element | null>(null)
  // Fold runs once the menu has closed, not on select: while the modal menu is open
  // its focus scope pulls focus back from the parent card the fold focuses, and the
  // menu then unmounts with it (focus on <body>). After the close, the fold places
  // focus itself, so the return to this trigger (whose card leaves the tree) is skipped.
  const foldChosenRef = useRef(false)
  const OverflowIcon = OVERFLOW_ICONS.horizontal
  const onOpenChangeRef = useRef(onOpenChange)
  useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange
  })

  useLayoutEffect(() => {
    if (isOpen) setBoundary(scrollingAncestor(triggerRef.current))
  }, [isOpen])

  // A12c review M1: a change of width, or a loss of height, of the window or the
  // visual viewport while open closes the menu; Radix returns focus to the trigger.
  useEffect(() => {
    if (!isOpen) return
    const visual = window.visualViewport
    const reads: Array<{ read: () => Size; before: Size }> = []
    const watch = (read: () => Size) => reads.push({ read, before: read() })
    watch(() => ({ width: window.innerWidth, height: window.innerHeight }))
    if (visual) watch(() => ({ width: visual.width, height: visual.height }))
    const check = () => {
      if (reads.some(({ read, before }) => isMenuDisplacedBy(before, read()))) onOpenChangeRef.current(false)
    }
    window.addEventListener('resize', check)
    visual?.addEventListener('resize', check)
    return () => {
      window.removeEventListener('resize', check)
      visual?.removeEventListener('resize', check)
    }
  }, [isOpen])

  return (
    <div className="absolute right-1 top-1" style={{ zIndex: zIndex.inlineControls }}>
      <DropdownMenu open={isOpen} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="sm"
            className="w-8 px-0 text-text-muted hover:text-text-default"
            aria-label={`Options for ${title}`}
            tabIndex={tabIndex}
          >
            <OverflowIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="right"
          align="start"
          sideOffset={4}
          // Only a real box: a null boundary would still switch Radix to explicit boundaries.
          {...(boundary ? { collisionBoundary: boundary } : {})}
          collisionPadding={4}
          className="min-w-32"
          // The content is portalled, but React still bubbles its events to the card:
          // a double-click on the menu must not open the card's conversation.
          onDoubleClick={(event) => event.stopPropagation()}
          onCloseAutoFocus={(event) => {
            if (!foldChosenRef.current) return
            foldChosenRef.current = false
            event.preventDefault()
            onFold()
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              // Radix closes the menu on select; the fold follows in onCloseAutoFocus.
              foldChosenRef.current = true
            }}
          >
            Fold
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
