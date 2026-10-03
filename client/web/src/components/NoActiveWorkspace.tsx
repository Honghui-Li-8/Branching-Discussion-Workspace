import { IntroScreen } from './IntroScreen'
import { WorkspacesLoadError } from './WorkspacesLoadError'
import { useAppSelector } from '../store/hooks'
import { selectWorkspacesLoadFailed } from '../store/slices/appShellSlice'
import { cn } from '../lib/utils'
import { REGION_HIDDEN_CLASS, useIsNarrow, useRegionVisibility } from './shell/useRegionVisibility'

/**
 * The main region with no workspace open: the welcome and its create actions,
 * or — a failed load is not an empty account — the retry. At narrow this is
 * the tree region (A12a spec §3), hidden while the list is on screen; at wide
 * its container adds no box. Its own module so the shell suite, which cannot
 * load the canvas, renders the real thing.
 */
export const NoActiveWorkspace = () => {
  const isWorkspacesLoadFailed = useAppSelector(selectWorkspacesLoadFailed)
  const isNarrow = useIsNarrow()
  const { hidden, regionProps } = useRegionVisibility('tree')

  return (
    <div
      {...regionProps}
      className={cn(isNarrow ? 'flex min-h-0 flex-1 flex-col' : 'contents', hidden && REGION_HIDDEN_CLASS)}
    >
      {isWorkspacesLoadFailed ? <WorkspacesLoadError placement="main" /> : <IntroScreen />}
    </div>
  )
}
