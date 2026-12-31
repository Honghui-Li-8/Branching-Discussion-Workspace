import type { ReactNode } from 'react'
import { cn } from '../../../lib/utils'

type DiscussionTreeShellProps = {
  workspaceTitle: string
  /** Below `lg` (A12a): the region bar carries the heading, and no minimum height applies. */
  isNarrow: boolean
  children: ReactNode
}

/**
 * Layout shell for the discussion tree view: the canvas and the conversation
 * panel run edge to edge with no card, border or title bar (A03 frame 302:445,
 * owner decision 2026-09-25). The workspace name stays the page's level-one
 * heading for assistive tech at `lg` and above; sighted users read it from the
 * selected row in the sidebar.
 */
export const DiscussionTreeShell = ({ workspaceTitle, isNarrow, children }: DiscussionTreeShellProps) => {
  return (
    // Never inert (A12a spec §3): it holds the tree-level status region, which
    // must be spoken whichever region is on screen.
    <section
      className={cn(
        'relative flex flex-1 flex-col overflow-hidden bg-bg-default',
        // The minimum only ever applied below `lg`, where the narrow region now
        // fills the screen: a short viewport must not push content out of it.
        isNarrow ? 'min-h-0' : 'min-h-96 lg:min-h-0',
      )}
      // Unnamed, so not a landmark (A13 review M1): it holds the conversation
      // panel too, and the tree region inside it is the named one. Found by
      // this data hook for layout checks.
      data-tree-view=""
    >
      {/* At narrow the region bar shows the workspace name as the page's `h1`. */}
      {isNarrow ? null : <h1 className="sr-only">{workspaceTitle}</h1>}
      {children}
    </section>
  )
}
