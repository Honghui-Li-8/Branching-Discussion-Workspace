import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useAppSelector } from '../../store/hooks'
import {
  selectActiveWorkspaceId,
  selectLayoutMode,
  selectRegion,
  type ShellRegion,
} from '../../store/slices/appShellSlice'
import { focusedBeforeNarrow } from './useLayoutMode'

/**
 * A move between regions at narrow (A12a spec §7). `from` is the region on
 * screen before it, or `'wide'` when the narrow composition has just replaced
 * the wide one (a resize across `lg`, or the first narrow render).
 */
export type RegionMove = {
  from: ShellRegion | 'wide'
  to: ShellRegion
  /** The active workspace changed in the same move: a choice, or a create landing. */
  workspaceChanged: boolean
}

/**
 * Whether focus was left behind by the move into narrow (A12a spec §6): in a
 * region that has just been hidden, or lost to `body` because the control that
 * had it is not rendered at narrow (the panel's resize separator, C1's
 * fullscreen toggle). Read in a layout effect, after the commit applied
 * `inert` and removed those controls, and before the browser's focus fixup
 * could move focus to `body`. Focus on `body` that was already there before
 * the change (a fresh page) is not stranded: nothing to recover.
 */
export const isFocusStranded = () => {
  const active = document.activeElement
  if (active?.closest('[inert]') != null) return true
  const before = focusedBeforeNarrow()
  const onBody = active === null || active === document.body
  return onBody && before !== null && before !== document.body && before !== active
}

/**
 * Marks `main`'s region row (the region bar and the tree view). Everything else
 * in `main` is the persistent strip above the regions (A12a spec §3, R2-17):
 * A09's guide, shown in every region and never hidden.
 */
export const REGION_ROW_ATTRIBUTE = 'data-region-row' as const

/**
 * Whether focus is in the persistent strip. A region move the guide started
 * (its Open main topic or Open branch, or a guided create) leaves focus to the
 * guide's own rule, its step text (A12a spec §7, C12): the strip stays on
 * screen, so that focus is never lost or stranded.
 */
export const isFocusInStrip = () => {
  const active = document.activeElement
  return active?.closest('main') != null && active.closest(`[${REGION_ROW_ATTRIBUTE}]`) === null
}

/**
 * Calls `onMove` once per region move at narrow, after the commit that applied
 * it — so the region moved to is no longer `inert` and can take focus. Nothing
 * at wide, and nothing when the region and workspace are unchanged (a node
 * change inside the conversation, a refetch). Each focus owner — the region
 * bar, the sidebar, the tree view — reacts to the moves into its own region.
 */
export const useRegionMove = (onMove: (move: RegionMove) => void) => {
  const layoutMode = useAppSelector(selectLayoutMode)
  const region = useAppSelector(selectRegion)
  const workspaceId = useAppSelector(selectActiveWorkspaceId)
  const previousRef = useRef({ layoutMode, region, workspaceId })
  const handleMove = useEffectEvent(onMove)

  useLayoutEffect(() => {
    const previous = previousRef.current
    previousRef.current = { layoutMode, region, workspaceId }
    if (layoutMode !== 'narrow') return
    const workspaceChanged = previous.workspaceId !== workspaceId
    if (previous.layoutMode !== 'narrow') {
      handleMove({ from: 'wide', to: region, workspaceChanged })
    } else if (previous.region !== region || workspaceChanged) {
      handleMove({ from: previous.region, to: region, workspaceChanged })
    }
  }, [layoutMode, region, workspaceId])
}
