import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAppDispatch, useAppSelector } from '../store/hooks'
import { WorkspaceItemActions } from './WorkspaceItemActions'
import { CreateWorkspacePopover } from './CreateWorkspacePopover'
import { BrandMark } from './BrandMark'
import {
  selectActiveWorkspaceId,
  selectSidebarCollapsed,
  selectWorkspaces,
  selectWorkspacesLoadFailed,
  selectWorkspacesLoading,
  chooseWorkspace,
  selectRegion,
  setSidebarCollapsed,
} from '../store/slices/appShellSlice'
import { trpc } from '../trpc'
import { CreditBalanceIndicator } from './CreditBalanceIndicator'
import { AccountMenu } from './AccountMenu'
import { Button } from './ui/button'
import { Input } from './ui/form-field'
import { Skeleton } from './ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/disclosure'
import { WorkspaceOutline } from './WorkspaceOutline'
import { useAuth } from './useAuth'
import { WorkspacesLoadError } from './WorkspacesLoadError'
import { PANEL_TOGGLE_ICONS } from '../lib/icons'
import { cn } from '../lib/utils'
import { updatedLabel } from '../lib/updatedLabel'
import { zIndex } from '../theme/zIndex'
import { REGION_HIDDEN_CLASS, useIsNarrow, useRegionVisibility } from './shell/useRegionVisibility'
import { isFocusStranded, useRegionMove } from './shell/useRegionMove'
import { isFocusLost } from './shell/focusTargets'

/**
 * The signed-in navigation frame (A10): identity, the workspace list with a
 * visible per-row menu, and the account row. Behaviour is the pre-A10 sidebar's;
 * only the markup moved onto the A05 roles and the ui primitives.
 */
export const AppSidebar = () => {
  const dispatch = useAppDispatch()
  const workspaces = useAppSelector(selectWorkspaces)
  const activeWorkspaceId = useAppSelector(selectActiveWorkspaceId)
  const isWorkspacesLoading = useAppSelector(selectWorkspacesLoading)
  const isWorkspacesLoadFailed = useAppSelector(selectWorkspacesLoadFailed)
  const utils = trpc.useUtils()
  const { authError, isAuthBootstrapPending } = useAuth()

  const invalidateWorkspaceList = async () => {
    await utils.workspacesList.invalidate()
  }

  // The most recent rename or delete failure, in words the user can act on.
  // One slot, so a newer failure replaces an older one and a success clears it;
  // the row keeps its server value either way (nothing is removed optimistically).
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null)

  const updateWorkspaceMutation = trpc.workspaceUpdate.useMutation({
    onMutate: () => setWorkspaceActionError(null),
    onSuccess: async () => {
      await invalidateWorkspaceList()
    },
    onError: () => setWorkspaceActionError('Couldn’t rename the workspace. Its name is unchanged — try again.'),
  })

  // A13 stage 2, 7b: a confirmed delete unmounts the row whose control had focus
  // (the dialog hands it back to the row's menu button or the row), so focus would
  // fall to `body` when the refreshed list lands. It goes to the nearest meaningful
  // surviving control (ticket Error Handling): the next row, else the previous
  // one, else the create control (as A12a §7 does for an empty list).
  const deleteFocusRef = useRef<{ id: string; next: string | null; previous: string | null } | null>(null)

  const deleteWorkspaceMutation = trpc.workspaceDelete.useMutation({
    onMutate: () => setWorkspaceActionError(null),
    onSuccess: async () => {
      await invalidateWorkspaceList()
    },
    onError: () => {
      deleteFocusRef.current = null
      setWorkspaceActionError('Couldn’t delete the workspace. It is still here — try again.')
    },
  })

  const isCollapsed = useAppSelector(selectSidebarCollapsed)
  const setIsCollapsed = (val: boolean) => dispatch(setSidebarCollapsed(val))

  // KB-02: the pressed toggle leaves with the state it toggled — Expand unmounts,
  // Collapse is hidden with the expanded subtree — so focus would fall to `body`.
  // A press hands focus to its counterpart once the commit has rendered it.
  const expandButtonRef = useRef<HTMLButtonElement | null>(null)
  const collapseButtonRef = useRef<HTMLButtonElement | null>(null)
  const toggleFocusPendingRef = useRef(false)
  const toggleSidebar = (collapse: boolean) => {
    toggleFocusPendingRef.current = true
    setIsCollapsed(collapse)
  }
  useLayoutEffect(() => {
    if (!toggleFocusPendingRef.current) return
    toggleFocusPendingRef.current = false
    ;(isCollapsed ? expandButtonRef : collapseButtonRef).current?.focus()
  }, [isCollapsed])

  const [sidebarTab, setSidebarTab] = useState<'workspaces' | 'outline'>('workspaces')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  // A12c (R-04): a rename ended from the keyboard (Enter or Escape) unmounts its
  // field; focus goes back to the renamed row rather than falling to the page.
  // A blur by pointer leaves focus where the pointer put it.
  const renameFocusReturnRef = useRef<string | null>(null)

  const startRename = (id: string, title: string) => {
    setRenamingId(id)
    setRenameValue(title)
  }

  const saveRename = () => {
    if (renamingId && renameValue.trim()) {
      updateWorkspaceMutation.mutate({ id: renamingId, title: renameValue.trim() })
    }
    setRenamingId(null)
  }

  const handleDelete = (workspaceId: string) => {
    const index = workspaces.findIndex((workspace) => workspace.id === workspaceId)
    deleteFocusRef.current = {
      id: workspaceId,
      next: workspaces[index + 1]?.id ?? null,
      previous: index > 0 ? workspaces[index - 1].id : null,
    }
    deleteWorkspaceMutation.mutate({ id: workspaceId })
  }

  // A12a: below `lg` the sidebar is the workspaces region, one of three that
  // share the screen; off screen it stays mounted, inert and invisible.
  const isNarrow = useIsNarrow()
  const isListRegion = useAppSelector(selectRegion) === 'workspaces'
  const { hidden, regionProps } = useRegionVisibility('workspaces')

  // Focus on arriving in the list (A12a spec §7): the active workspace's row,
  // or the create control when there is no row to land on (no workspaces, or
  // the Outline tab showing). Also after a resize that left focus in a region
  // now hidden (§6).
  const asideRef = useRef<HTMLElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  useRegionMove(({ from, to }) => {
    if (to !== 'workspaces' || from === 'workspaces') return
    if (from === 'wide' && !isFocusStranded()) return
    const target =
      listRef.current?.querySelector<HTMLElement>('button[aria-current="true"]') ??
      asideRef.current?.querySelector<HTMLElement>('button[aria-label="Create workspace"]')
    target?.focus()
  })

  // A12c (R-04): see `renameFocusReturnRef`.
  useEffect(() => {
    const id = renameFocusReturnRef.current
    if (renamingId !== null || id === null) return
    renameFocusReturnRef.current = null
    const rows = listRef.current?.querySelectorAll<HTMLElement>('li[data-workspace-id]') ?? []
    Array.from(rows).find((row) => row.dataset.workspaceId === id)?.querySelector<HTMLElement>('button')?.focus()
  }, [renamingId])

  // A13 stage 2, 7b: see `deleteFocusRef`. Runs once the deleted row has left the
  // list, in the commit that removed it, and only if focus went with it.
  useLayoutEffect(() => {
    const deleted = deleteFocusRef.current
    if (deleted === null || workspaces.some((workspace) => workspace.id === deleted.id)) return
    deleteFocusRef.current = null
    if (!isFocusLost()) return
    const rowButton = (id: string | null) =>
      id === null
        ? undefined
        : Array.from(listRef.current?.querySelectorAll<HTMLElement>('li[data-workspace-id]') ?? [])
            .find((row) => row.dataset.workspaceId === id)
            ?.querySelector<HTMLElement>('button')
    const target =
      rowButton(deleted.next) ??
      rowButton(deleted.previous) ??
      asideRef.current?.querySelector<HTMLElement>('button[aria-label="Create workspace"]')
    target?.focus()
  }, [workspaces])

  const ExpandIcon = PANEL_TOGGLE_ICONS.left.open
  const CollapseIcon = PANEL_TOGGLE_ICONS.left.close

  return (
    <>
      {/* A13 stage 2 (A-T3e §4): the sidebar is the shell's one navigation
          landmark, not a complementary pane; the list inside it is a plain
          group, so the landmark list reads one informative entry. */}
      <nav
        ref={asideRef}
        aria-label="Workspace navigation"
        {...regionProps}
        className={cn(
          'flex min-h-0 flex-col border-b border-border-default bg-bg-default transition-[width] duration-300 ease-in-out motion-reduce:transition-none lg:min-h-dvh lg:border-r lg:border-b-0',
          isCollapsed ? 'lg:w-12 lg:overflow-hidden' : 'lg:w-72',
          // The region row's cell, shared with main's region content (WorkspaceLayout).
          isNarrow && 'col-start-1 row-start-2',
          hidden && REGION_HIDDEN_CLASS,
        )}
        style={isNarrow ? { zIndex: zIndex.narrowRegion } : undefined}
      >
        {/* Announces sign-out and workspace-action failures in either sidebar
            state. The expanded footer is hidden while collapsed, and an open
            menu hides the page from assistive tech except explicit aria-live
            regions (and a menu cannot own one), so the announcement lives here.
            The footer and the account menu show the same message visually.
            LR-1 (A-T3e §6): only the sign-out failure is assertive; a failed
            rename or delete leaves the workspace as it was, so it is polite. */}
        <p aria-live="assertive" className="sr-only">
          {authError && !isAuthBootstrapPending ? authError : ''}
        </p>
        <p aria-live="polite" className="sr-only">
          {authError && !isAuthBootstrapPending ? '' : (workspaceActionError ?? '')}
        </p>
        {/* Collapsed strip — desktop only. Rendered only while collapsed so the
            expand control is the one recovery path and is observable as such. */}
        {isCollapsed ? (
          <div className="hidden flex-1 flex-col items-center justify-between py-3 lg:flex">
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              ref={expandButtonRef}
              onClick={() => toggleSidebar(false)}
              aria-label="Expand sidebar"
              title="Expand sidebar"
            >
              <ExpandIcon className="h-4 w-4" aria-hidden="true" />
            </Button>
            <AccountMenu variant="avatar" />
          </div>
        ) : null}

        <div className={cn('flex min-h-0 flex-1 flex-col', isCollapsed && 'lg:hidden')}>
          <div className="flex items-center justify-between gap-2 border-b border-border-default px-4 py-3">
            <BrandMark tone="light" />
            <Button
              variant="ghost"
              size="sm"
              className="hidden px-2 lg:inline-flex"
              ref={collapseButtonRef}
              onClick={() => toggleSidebar(true)}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
            >
              <CollapseIcon className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {/* A12a: the page's one `h1` while the list is the region on screen
              (R2-16). Elsewhere the region bar or the tree view holds it. */}
          {isNarrow && isListRegion ? (
            <h1 className="m-0 px-4 pt-3 text-title font-medium text-text-default">Workspaces</h1>
          ) : null}

          {/* A03 sidebar anatomy (Figma 302:447, owner review 2026-09-22) with
              the owner's 2026-09-25 row pick (W3): the create action is a
              full-width primary button; each row is a one-line title over the
              summary (up to two lines) and when it was last updated, and the
              current row — overflow menu included — sits on a light accent tint. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="px-3 pt-3">
              <CreateWorkspacePopover />
            </div>

            {/* A10b: Workspaces | Outline segmented control (A03 frame 302:682). */}
            <Tabs
              value={sidebarTab}
              onValueChange={(value) => setSidebarTab(value === 'outline' ? 'outline' : 'workspaces')}
              className="flex min-h-0 flex-1 flex-col"
            >
              <TabsList
                aria-label="Sidebar view"
                className="mx-3 mt-3 grid grid-cols-2 gap-0 overflow-hidden rounded-md border border-border-default bg-bg-subtle p-0"
              >
                <TabsTrigger
                  value="workspaces"
                  className="rounded-none border-b-0 py-1.5 text-center data-[state=active]:bg-accent-tint data-[state=active]:text-accent-strong"
                >
                  Workspaces
                </TabsTrigger>
                <TabsTrigger
                  value="outline"
                  disabled={!activeWorkspaceId}
                  className="rounded-none border-b-0 py-1.5 text-center data-[state=active]:bg-accent-tint data-[state=active]:text-accent-strong"
                >
                  Outline
                </TabsTrigger>
              </TabsList>

              <TabsContent value="workspaces" className="flex min-h-0 flex-1 flex-col pt-2 text-text-default">
                <ul
                  ref={listRef}
                  className={cn(
                    'm-0 flex list-none flex-col gap-0.5 overflow-y-auto px-2 pb-2',
                    // At narrow the list fills its region and scrolls inside it.
                    !isNarrow && 'max-h-56 lg:max-h-none',
                  )}
                >
                  {isWorkspacesLoading && workspaces.length === 0 ? (
                    <li className="flex flex-col gap-1 px-1 py-1">
                      <span role="status" className="sr-only">
                        Loading workspaces
                      </span>
                      <Skeleton className="h-9 w-full" />
                      <Skeleton className="h-9 w-full" />
                    </li>
                  ) : isWorkspacesLoadFailed && workspaces.length === 0 ? (
                    <li>
                      <WorkspacesLoadError placement="sidebar" />
                    </li>
                  ) : workspaces.length === 0 ? (
                    <li className="rounded-md border border-dashed border-border-default px-3 py-2.5 text-caption text-text-muted">
                      No workspaces yet.
                    </li>
                  ) : (
                    workspaces.map((workspace) => {
                      const isActive = workspace.id === activeWorkspaceId
                      const summary = workspace.summary?.trim() || null
                      const updated = workspace.updatedAt ? updatedLabel(workspace.updatedAt) : null
                      // A13 (browser audit B-01): muted (#666f73) is 4.22:1 on the active row's
                      // accent tint, under 4.5:1; secondary is 8.81:1 there. Muted stays on the
                      // other rows (5.14:1 on white).
                      const captionTone = isActive ? 'text-text-secondary' : 'text-text-muted'
                      const isRenaming = renamingId === workspace.id

                      return (
                        <li key={workspace.id} data-workspace-id={workspace.id}>
                          {isRenaming ? (
                            <Input
                              autoFocus
                              aria-label="Workspace name"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={saveRename}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Escape') renameFocusReturnRef.current = workspace.id
                                // A11e (F2): without preventDefault the browser's Enter lands on
                                // the row button that focus returns to, and opens the workspace.
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  e.currentTarget.blur()
                                }
                                if (e.key === 'Escape') setRenamingId(null)
                              }}
                              className="text-label font-medium"
                            />
                          ) : (
                            <WorkspaceItemActions
                              workspaceTitle={workspace.title}
                              isActive={isActive}
                              onRename={() => startRename(workspace.id, workspace.title)}
                              onDelete={() => handleDelete(workspace.id)}
                              isDeletePending={deleteWorkspaceMutation.isPending}
                            >
                              <button
                                type="button"
                                aria-current={isActive ? 'true' : undefined}
                                className={cn(
                                  'flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-md py-2 pr-1 pl-3 text-left text-label transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-default focus-visible:ring-offset-2',
                                  isActive ? 'font-medium text-accent-strong' : 'text-text-default',
                                )}
                                onClick={() => dispatch(chooseWorkspace(workspace.id))}
                              >
                                <span className="truncate">{workspace.title}</span>
                                {summary ? (
                                  <span className={cn('line-clamp-2 text-caption font-normal', captionTone)}>{summary}</span>
                                ) : null}
                                {updated ? (
                                  <span className={cn('text-caption font-normal', captionTone)}>{updated}</span>
                                ) : null}
                              </button>
                            </WorkspaceItemActions>
                          )}
                        </li>
                      )
                    })
                  )}
                </ul>
              </TabsContent>
              <TabsContent value="outline" className="min-h-0 flex-1 overflow-y-auto pt-2 text-text-default">
                <WorkspaceOutline />
              </TabsContent>
            </Tabs>
          </div>

          <div className="border-t border-border-default px-3 py-3">
            <AccountMenu variant="row" detail={<CreditBalanceIndicator />} />
            {/* Sign-out failures are reported inside the account menu, which
                stays open on failure and would hide an alert placed here. */}
            {workspaceActionError ? (
              <p className="mt-2 mb-0 px-1.5 text-caption text-error-default">
                {workspaceActionError}
              </p>
            ) : null}
          </div>
        </div>
      </nav>
    </>
  )
}
