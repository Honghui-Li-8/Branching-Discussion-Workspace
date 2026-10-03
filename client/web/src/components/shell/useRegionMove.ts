import { useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useAppSelector } from '../../store/hooks'
import {
  selectActiveWorkspaceId,
  selectLayoutMode,
  selectRegion,
  type ShellRegion,
} from '../../store/slices/appShellSlice'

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
 * Whether focus was left behind in a region that has just been hidden (A12a
 * spec §6). Read in a layout effect, after the commit applied `inert` and
 * before the browser's focus fixup could move focus to `body`. Focus on `body`
 * itself (a fresh page) is not stranded: nothing to recover.
 */
export const isFocusStranded = () => document.activeElement?.closest('[inert]') != null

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
