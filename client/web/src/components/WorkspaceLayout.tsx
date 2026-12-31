import { DiscussionTreeView } from './DiscussionTreeView'
import { AppSidebar } from './AppSidebar'
import { GuideRegion } from './guidance/GuideRegion'
import { RegionBar } from './shell/RegionBar'
import { SkipToContent } from './shell/SkipToContent'
import { REGION_ROW_ATTRIBUTE } from './shell/useRegionMove'
import { useLayoutMode } from './shell/useLayoutMode'
import { useIsNarrow } from './shell/useRegionVisibility'
import { cn } from '../lib/utils'

/**
 * The signed-in shell (A10): navigation landmark beside one main landmark.
 * The main region is a flex column of fixed height so the workspace region
 * inside it can fill it with `flex-1 min-h-0` instead of a viewport pin. The
 * shell is the dynamic viewport's height (A12a spec §8), so with the viewport
 * meta's `interactive-widget=resizes-content` an open soft keyboard shrinks it
 * and the composer stays above the keyboard.
 * Edge to edge, as in A03 frame 302:445: the sidebar's own border is the only
 * divider, with no padding around the workspace region.
 *
 * Below `lg` (A12a spec §3): two rows, a top row for the guide strip and a
 * region row where the sidebar and main's region content share one cell; only
 * the region on screen is visible. `main` spans both rows as a subgrid, so the
 * strip sits above whichever region shows. The element tree is the same at
 * every width — only classes and attributes change — so nothing remounts.
 */
export const WorkspaceLayout = () => {
  useLayoutMode()
  const isNarrow = useIsNarrow()

  return (
    <div
      className={cn(
        'grid h-dvh grid-cols-1 overflow-hidden bg-bg-subtlest text-text-default lg:grid-cols-[auto_minmax(0,1fr)]',
        isNarrow && 'grid-rows-[auto_minmax(0,1fr)]',
      )}
    >
      {/* First in the tab order (A-T3e §4; A13): out of flow, so no grid cell. */}
      <SkipToContent />
      <AppSidebar />

      {/* Never inert (A12a spec §3): its children are the hideable units. */}
      <main
        id="main"
        aria-label="Workspace"
        className={cn(
          'flex min-h-0 min-w-0 flex-col overflow-y-auto',
          // One `minmax(0, 1fr)` column: a wide child (the guide strip's text included)
          // overflows inside its own box instead of widening `main`.
          isNarrow && 'col-start-1 row-span-2 row-start-1 grid grid-cols-1 grid-rows-subgrid',
        )}
      >
        {/* A09's guide strip, before the region bar: the top row at narrow,
            shown in every region and never inside one that hides (A12a spec
            §3, R2-17). Above the tree at lg, as A09 placed it. A move the
            guide starts leaves focus to the guide (§7, C12). */}
        <GuideRegion />
        <div
          {...{ [REGION_ROW_ATTRIBUTE]: '' }}
          className={isNarrow ? 'row-start-2 flex min-h-0 min-w-0 flex-col overflow-y-auto' : 'contents'}
        >
          <RegionBar />
          <DiscussionTreeView />
        </div>
      </main>
    </div>
  )
}
