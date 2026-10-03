import { useAppSelector } from '../../store/hooks'
import { selectLayoutMode, selectVisibleRegions, type ShellRegion } from '../../store/slices/appShellSlice'
import { REGION_ATTRIBUTE } from './useLayoutMode'

/**
 * How an off-screen region is hidden (A12a spec §3): `inert`, so it leaves the
 * tab order and the accessibility tree, and `visibility: hidden`, so it keeps
 * its layout box — and with it its scroll offsets, which `display: none` would
 * discard. Never unmounted: drafts, pan and tree state survive a region swap.
 */
export const REGION_HIDDEN_CLASS = 'invisible'

/** Narrow is below `lg` (A12a spec §1), as mirrored into the store. */
export const useIsNarrow = () => useAppSelector(selectLayoutMode) === 'narrow'

/**
 * Whether `region`'s container is off screen, from the store only (A12a
 * invariant 2: no CSS breakpoint variant hides a region). `regionProps` goes on
 * the container: the region marker the layout-mode hook reads, and `inert`.
 */
export const useRegionVisibility = (region: ShellRegion) => {
  const hidden = !useAppSelector(selectVisibleRegions)[region]
  return { hidden, regionProps: { 'data-region': region, inert: hidden } satisfies Record<typeof REGION_ATTRIBUTE, ShellRegion> & { inert: boolean } }
}
