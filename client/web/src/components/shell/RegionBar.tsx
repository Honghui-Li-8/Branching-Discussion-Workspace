import { useRef } from 'react'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import {
  selectActiveWorkspace,
  selectOpenNodeId,
  selectRegion,
  showRegion,
} from '../../store/slices/appShellSlice'
import { trpc } from '../../trpc'
import { NAV_CHEVRON_ICONS } from '../../lib/icons'
import { Button } from '../ui/button'
import { useIsNarrow } from './useRegionVisibility'
import { isFocusStranded, useRegionMove } from './useRegionMove'

const BackIcon = NAV_CHEVRON_ICONS.back
const ForwardIcon = NAV_CHEVRON_ICONS.forward

/**
 * The open node's title, read from the tree's own query without starting one:
 * the canvas owns the fetch, and a second observer would refetch on every
 * region swap. Absent until the tree has it, or when the node is not in it.
 */
const useOpenNodeTitle = (workspaceId: string, openNodeId: string) => {
  const { data } = trpc.nodesByWorkspace.useQuery({ workspaceId }, { enabled: false })
  return data?.find((row) => row.id === openNodeId)?.title ?? null
}

const ForwardControl = ({ workspaceId, openNodeId }: { workspaceId: string; openNodeId: string }) => {
  const dispatch = useAppDispatch()
  const title = useOpenNodeTitle(workspaceId, openNodeId)
  // No conversation the user can reach: nothing to go forward to.
  if (title === null) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      className="shrink-0 px-2"
      aria-label={`Open conversation: ${title}`}
      onClick={() => dispatch(showRegion('conversation'))}
    >
      Conversation
      <ForwardIcon className="h-4 w-4" aria-hidden="true" />
    </Button>
  )
}

/**
 * The narrow region bar (A12a spec §3): one region is on screen below `lg`,
 * and this is how the user moves between them. Rendered at narrow only, in
 * the tree and conversation states; the workspaces state is the sidebar's own.
 * - tree: ‹ Workspaces · the workspace name (the page's `h1`) · Conversation ›
 *   while a node is open;
 * - tree with no workspace (welcome or load error): ‹ Workspaces only, and the
 *   welcome keeps its own `h1`;
 * - conversation: ‹ Tree · the workspace name.
 * Region changes snap; nothing animates (R2-12).
 *
 * Focus (A12a spec §7): arriving in the tree from the list — a chosen
 * workspace or a create that landed, the welcome's included — puts focus on
 * the `h1`, so the next Tab starts at the top of the region. A resize into the
 * tree that left focus in a hidden region does the same (§6); with no
 * workspace, ‹ Workspaces takes it.
 */
export const RegionBar = () => {
  const dispatch = useAppDispatch()
  const isNarrow = useIsNarrow()
  const region = useAppSelector(selectRegion)
  const activeWorkspace = useAppSelector(selectActiveWorkspace)
  const openNodeId = useAppSelector(selectOpenNodeId)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const backRef = useRef<HTMLButtonElement | null>(null)

  useRegionMove(({ from, to, workspaceChanged }) => {
    if (to !== 'tree') return
    if (from === 'wide') {
      if (isFocusStranded()) (headingRef.current ?? backRef.current)?.focus()
    } else if (from === 'workspaces' || workspaceChanged) {
      // No heading while no workspace is active: the list finishing loading
      // empty moves the landing to the welcome, which is not the user's move.
      headingRef.current?.focus()
    }
  })

  if (!isNarrow || region === 'workspaces') return null

  const inConversation = region === 'conversation'

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2 border-b border-border-default bg-bg-default px-2 py-1.5">
      <Button
        ref={backRef}
        variant="ghost"
        size="sm"
        className="shrink-0 px-2"
        onClick={() => dispatch(showRegion(inConversation ? 'tree' : 'workspaces'))}
      >
        <BackIcon className="h-4 w-4" aria-hidden="true" />
        {inConversation ? 'Tree' : 'Workspaces'}
      </Button>
      {activeWorkspace ? (
        // Programmatically focusable: choosing a workspace lands focus here (A12a spec §7).
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="m-0 min-w-0 flex-1 truncate text-label font-medium text-text-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-default focus-visible:ring-offset-2"
        >
          {activeWorkspace.title}
        </h1>
      ) : null}
      {!inConversation && activeWorkspace && openNodeId ? (
        <ForwardControl workspaceId={activeWorkspace.id} openNodeId={openNodeId} />
      ) : null}
    </div>
  )
}
