import { Button } from '../../ui/button'
import { ICONS } from '../../../lib/icons'
import { zIndex } from '../../../theme/zIndex'
import { canZoomIn, canZoomOut, zoomPercentLabel } from '../../tree/treeZoom'

type TreeZoomControlsProps = {
  zoom: number
  onZoomIn: () => void
  onZoomOut: () => void
  onFit: () => void
}

/**
 * FA-05: zoom in, the current level, zoom out, and fit — a narrow column in
 * the canvas's bottom-left corner. Recenter keeps the bottom-right (VP-08: it
 * already sits against the newest card's Open). The column sits about in the
 * canvas's left padding at 100%, the emptiest edge of a tree that grows
 * rightwards, and stays clear of Recenter in the narrowest docked tree strip.
 * Like Recenter, it is in the tree region but outside the tree: its own tab
 * stops, after the tree's.
 *
 * The level is a polite status, so a keyboard or screen reader user hears what
 * a press did; the buttons keep fixed names. At either end of the steps the
 * matching button is marked unavailable (`aria-disabled`, not `disabled`): a
 * natively disabled button would drop the focus of the user who just pressed it
 * to the end.
 */
export const TreeZoomControls = ({ zoom, onZoomIn, onZoomOut, onFit }: TreeZoomControlsProps) => (
  <div
    role="group"
    aria-label="Tree zoom"
    className="absolute bottom-3 left-3 flex flex-col items-center gap-0.5 rounded-md border border-border-strong bg-bg-default p-0.5"
    style={{ zIndex: zIndex.inlineControls }}
  >
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="px-2 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
      aria-label="Zoom in"
      title="Zoom in"
      aria-disabled={!canZoomIn(zoom) || undefined}
      onClick={!canZoomIn(zoom) ? undefined : onZoomIn}
    >
      <ICONS.zoomIn className="h-4 w-4 shrink-0" aria-hidden="true" />
    </Button>
    <span role="status" className="text-center text-caption tabular-nums text-text-secondary">
      {zoomPercentLabel(zoom)}
    </span>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="px-2 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
      aria-label="Zoom out"
      title="Zoom out"
      aria-disabled={!canZoomOut(zoom) || undefined}
      onClick={!canZoomOut(zoom) ? undefined : onZoomOut}
    >
      <ICONS.zoomOut className="h-4 w-4 shrink-0" aria-hidden="true" />
    </Button>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="px-2"
      aria-label="Fit tree to view"
      title="Fit tree to view"
      onClick={onFit}
    >
      <ICONS.fit className="h-4 w-4 shrink-0" aria-hidden="true" />
    </Button>
  </div>
)
