import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { visibleBox } from '../../lib/visibleBox'
import { isMenuDisplacedBy, placeTreeMenu } from './treeMenuPlacement'
import type { FoldedNodeSummary } from '../../types/tree'

type FoldedNodesMenuProps = {
  /** How many children are folded; the chip shows "N+" and is named for it. */
  count: number
  isOpen: boolean
  nodes: FoldedNodeSummary[]
  /** The chip's place in the tab order: -1 off the tree's tab-stop card. */
  tabIndex: number
  onOpenChange: (nextOpen: boolean) => void
  onOpenNode: (nodeId: string) => void
}

type Side = 'right' | 'left' | 'bottom' | 'top'
type Size = { width: number; height: number }
const SIDE_OF = { end: 'right', start: 'left', below: 'bottom', above: 'top' } as const
/** The menu's laid-out size (`w-64`, `h-44`) and the gap to the chip (Tailwind's `1`), in rem. */
const MENU_REM = { width: 16, height: 11 }
const GAP_REM = 0.25
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

/** The boxes that clip the chip (the tree canvas, its region): the menu stays inside them. */
const clippingAncestors = (element: Element) => {
  const boxes: Element[] = []
  for (let el = element.parentElement; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (/auto|scroll|hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) boxes.push(el)
  }
  return boxes
}

/**
 * The parent's "N+" chip and its menu: the folded children, each one an Unfold
 * item. It follows the A13 overlay pattern through `ui/dropdown-menu` (Radix):
 * portalled to the body, on top of the tree; opening moves focus to the first
 * item, the arrow keys, Home and End move between items, and Escape closes it
 * and returns focus to the chip. Choosing an item leaves focus to the tree,
 * which moves it to the restored card (the chip is gone once the last child
 * unfolds).
 *
 * It is the only way back to folded Closed and Deferred nodes, so it opens
 * where the tree region shows it whole (A12c): `placeTreeMenu` picks the side
 * at open (beside the chip on the side with room, else below or above it),
 * Radix keeps it inside the chip's clipping boxes, and its size is capped to
 * the room it has. A resize that displaces it (a phone rotated, a window
 * narrowed) closes it as Escape does (A12c review M1).
 */
export const FoldedNodesMenu = ({ count, isOpen, nodes, tabIndex, onOpenChange, onOpenNode }: FoldedNodesMenuProps) => {
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  /**
   * The node an Unfold chose. The unfold runs once the menu has closed (review M2): while the
   * modal content is mounted (its exit animation too) the tree is aria-hidden, so focus on the
   * restored card would sit inside a hidden subtree. The tree then places focus, not the close.
   */
  const chosenIdRef = useRef<string | null>(null)
  const [side, setSide] = useState<Side>('right')
  const [boundary, setBoundary] = useState<Element[]>([])
  const onOpenChangeRef = useRef(onOpenChange)
  useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange
  })

  // At open (the opening event, not an effect): the side, from the chip and the box it can
  // be seen in (jsdom has no layout: the default side stays).
  const handleOpenChange = (nextOpen: boolean) => {
    const trigger = triggerRef.current
    if (nextOpen && trigger) {
      chosenIdRef.current = null
      const rem = remPx()
      const placement = placeTreeMenu({
        trigger: trigger.getBoundingClientRect(),
        menu: { width: MENU_REM.width * rem, height: MENU_REM.height * rem },
        bounds: visibleBox(trigger),
        gap: GAP_REM * rem,
        align: 'center',
      })
      setSide(placement ? SIDE_OF[placement.side] : 'right')
      setBoundary(clippingAncestors(trigger))
    }
    onOpenChange(nextOpen)
  }

  // A resize that displaces the open menu closes it; Radix's close returns focus to the chip, as Escape does.
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    if (!isOpen || !trigger) return
    const visual = window.visualViewport
    const watched: Array<{ read: () => Size; before: Size }> = []
    const watch = (read: () => Size) => watched.push({ read, before: read() })
    watch(() => ({ width: window.innerWidth, height: window.innerHeight }))
    if (visual) watch(() => ({ width: visual.width, height: visual.height }))
    const clipping = clippingAncestors(trigger)
    for (const box of clipping) {
      watch(() => {
        const rect = box.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      })
    }

    let displaced = false
    const check = () => {
      if (displaced || !watched.some(({ read, before }) => isMenuDisplacedBy(before, read()))) return
      displaced = true
      onOpenChangeRef.current(false)
    }
    // An observer's first report is the size it starts from: equal, so it is not a resize.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check)
    for (const box of clipping) observer?.observe(box)
    window.addEventListener('resize', check)
    visual?.addEventListener('resize', check)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', check)
      visual?.removeEventListener('resize', check)
    }
  }, [isOpen])

  const gapPx = GAP_REM * 16

  return (
    <DropdownMenu open={isOpen} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="secondary"
          size="sm"
          className="min-w-8 rounded-full px-2 font-semibold text-text-muted"
          aria-label={`${count} folded ${count === 1 ? 'node' : 'nodes'}`}
          tabIndex={tabIndex}
          // The canvas behind the card never sees the press.
          onClick={(event) => event.stopPropagation()}
        >
          {count}+
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align="center"
        sideOffset={gapPx}
        collisionBoundary={boundary}
        collisionPadding={gapPx}
        className="flex h-44 w-64 min-w-0 flex-col overflow-y-auto p-2"
        style={{
          maxHeight: 'var(--radix-dropdown-menu-content-available-height)',
          maxWidth: 'var(--radix-dropdown-menu-content-available-width)',
        }}
        onCloseAutoFocus={(event) => {
          // An Unfold moves focus to the restored card; a chip that is gone cannot take it.
          const chosenId = chosenIdRef.current
          if (chosenId !== null) {
            chosenIdRef.current = null
            event.preventDefault()
            onOpenNode(chosenId)
            return
          }
          if (!triggerRef.current?.isConnected) event.preventDefault()
        }}
      >
        {/* A caption only: the menu is named by its chip ("2 folded nodes"); review L3. */}
        <div aria-hidden="true" className="mb-1 ps-2 text-caption font-medium uppercase tracking-wide text-text-muted">Folded nodes</div>
        {nodes.map((foldedNode) => (
          <DropdownMenuItem
            key={foldedNode.id}
            className="[&>span]:min-w-0"
            aria-label={`Unfold ${foldedNode.title}`}
            onSelect={() => {
              chosenIdRef.current = foldedNode.id
            }}
          >
            <span className="truncate">{foldedNode.title}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
