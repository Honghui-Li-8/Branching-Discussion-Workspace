import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { ExampleWorkspaceKey } from '@branching/shared/router/schemas/core'
import type { RootState } from '..'

/** Which create action is in flight: a blank workspace or one of the examples. */
export type CreatePendingKey = 'blank' | ExampleWorkspaceKey

/**
 * The layout mode (A12a spec §1): wide at or above `lg` (64rem), narrow below.
 * Mirrored from the same media query the CSS uses; wide until something writes it.
 */
export type LayoutMode = 'narrow' | 'wide'

/** The three primary regions; at narrow exactly one is on screen (A12a spec, Terms). */
export type ShellRegion = 'workspaces' | 'tree' | 'conversation'

type WorkspaceNavItem = {
  id: string
  title: string
  summary: string | null
  /** ISO timestamp of the last change; null when the source row lacks one. */
  updatedAt: string | null
}

type AppShellState = {
  workspaces: WorkspaceNavItem[]
  activeWorkspaceId: string | null
  /** The node whose conversation is open (A10b): shared by the canvas and the sidebar outline. */
  openNodeId: string | null
  isWorkspacesLoading: boolean
  /** The workspace list could not be loaded and nothing is cached: say so and offer a retry (A10). */
  isWorkspacesLoadFailed: boolean
  isSidebarCollapsed: boolean
  /**
   * The in-flight create (A10). Shared, not per-component: the sidebar popover
   * and the empty state are two entry points to one create model, so either
   * one's request must hold both to one action at a time.
   */
  createPendingKey: CreatePendingKey | null
  /**
   * Which request holds that lock. Sign-out releases it, so a create whose
   * session ended can tell, when it lands, that it no longer owns the shell.
   */
  createRequestId: string | null
  /** Narrow or wide (A12a spec §2). */
  layoutMode: LayoutMode
  /**
   * The last region the user navigated to (A12a spec §2); `null` is landing,
   * nothing chosen yet this session. Raw: read it through `selectRegion`,
   * which validates it against the rest of the state.
   */
  region: ShellRegion | null
}

const initialState: AppShellState = {
  workspaces: [],
  activeWorkspaceId: null,
  openNodeId: null,
  isWorkspacesLoading: false,
  isWorkspacesLoadFailed: false,
  isSidebarCollapsed: false,
  createPendingKey: null,
  createRequestId: null,
  layoutMode: 'wide',
  region: null,
}

/**
 * The active-workspace write shared by WorkspaceSync's auto-select, the create
 * hook, sign-out and `chooseWorkspace`. Region rules (A12a spec §2): a null id
 * (sign-out, expiry, last workspace gone) resets to landing; a write while the
 * create lock is held is a create landing, so it moves to the tree; any other
 * write (the auto-select) leaves the region alone, so loading, deleting or
 * re-syncing never moves the user.
 */
const writeActiveWorkspaceId = (state: AppShellState, id: string | null) => {
  if (state.activeWorkspaceId !== id) {
    // A node id belongs to one workspace; switching workspaces closes it.
    state.openNodeId = null
  }
  state.activeWorkspaceId = id
  if (id === null) {
    state.region = null
  } else if (state.createPendingKey !== null) {
    state.region = 'tree'
  }
}

const appShellSlice = createSlice({
  name: 'appShell',
  initialState,
  reducers: {
    setWorkspaces: (state, action: PayloadAction<WorkspaceNavItem[]>) => {
      state.workspaces = action.payload
    },
    setWorkspacesLoading: (state, action: PayloadAction<boolean>) => {
      state.isWorkspacesLoading = action.payload
    },
    setWorkspacesLoadFailed: (state, action: PayloadAction<boolean>) => {
      state.isWorkspacesLoadFailed = action.payload
    },
    setActiveWorkspaceId: (state, action: PayloadAction<string | null>) => {
      writeActiveWorkspaceId(state, action.payload)
    },
    /** The user chose a workspace (the sidebar row): its tree is the next region (A12a spec §2). */
    chooseWorkspace: (state, action: PayloadAction<string>) => {
      writeActiveWorkspaceId(state, action.payload)
      state.region = 'tree'
    },
    setOpenNodeId: (state, action: PayloadAction<string | null>) => {
      state.openNodeId = action.payload
      // Opening a node shows its conversation; closing it (the header's Close)
      // returns to the tree (A12a spec §2).
      if (action.payload !== null) {
        state.region = 'conversation'
      } else if (state.region === 'conversation') {
        state.region = 'tree'
      }
    },
    /** An explicit move between regions: the region bar now, history pops in A12b (A12a spec §2). */
    showRegion: (state, action: PayloadAction<ShellRegion>) => {
      state.region = action.payload
    },
    /**
     * Mirror the layout mode (A12a spec §2, §6, R2-13). Only a wide → narrow
     * change touches the region:
     * 1. a hint wins — the layout-mode hook passes one only for the region that
     *    holds a focused text entry or an open overlay's trigger;
     * 2. else a landing (`null`) region with an active workspace reads as the
     *    desktop session it was: the conversation if a node is open, else the tree;
     * 3. else the stored region stands.
     * Narrow → wide, and a write of the current mode, change only the mode.
     */
    setLayoutMode: (state, action: PayloadAction<{ mode: LayoutMode; hint?: ShellRegion }>) => {
      const { mode, hint } = action.payload
      const enteringNarrow = state.layoutMode === 'wide' && mode === 'narrow'
      state.layoutMode = mode
      if (!enteringNarrow) return
      if (hint) {
        state.region = hint
      } else if (state.region === null && state.activeWorkspaceId !== null) {
        state.region = state.openNodeId ? 'conversation' : 'tree'
      }
    },
    setSidebarCollapsed: (state, action: PayloadAction<boolean>) => {
      state.isSidebarCollapsed = action.payload
    },
    startCreate: (state, action: PayloadAction<{ key: CreatePendingKey; requestId: string }>) => {
      state.createPendingKey = action.payload.key
      state.createRequestId = action.payload.requestId
    },
    endCreate: (state) => {
      state.createPendingKey = null
      state.createRequestId = null
    },
  },
})

export const {
  setWorkspaces,
  setWorkspacesLoading,
  setWorkspacesLoadFailed,
  setActiveWorkspaceId,
  chooseWorkspace,
  setOpenNodeId,
  showRegion,
  setLayoutMode,
  setSidebarCollapsed,
  startCreate,
  endCreate,
} = appShellSlice.actions

export const selectWorkspaces = (state: RootState) => state.appShell.workspaces
export const selectActiveWorkspaceId = (state: RootState) => state.appShell.activeWorkspaceId
export const selectOpenNodeId = (state: RootState) => state.appShell.openNodeId
export const selectWorkspacesLoading = (state: RootState) => state.appShell.isWorkspacesLoading
export const selectWorkspacesLoadFailed = (state: RootState) => state.appShell.isWorkspacesLoadFailed
export const selectSidebarCollapsed = (state: RootState) => state.appShell.isSidebarCollapsed
export const selectCreatePendingKey = (state: RootState) => state.appShell.createPendingKey
export const selectCreateRequestId = (state: RootState) => state.appShell.createRequestId
export const selectActiveWorkspace = (state: RootState) =>
  state.appShell.activeWorkspaceId
    ? state.appShell.workspaces.find((workspace) => workspace.id === state.appShell.activeWorkspaceId) ?? null
    : null

/** Narrow or wide, as mirrored by the shell (A12a spec §1–2). */
export const selectLayoutMode = (state: RootState) => state.appShell.layoutMode

/**
 * The validated region (A12a spec §2): derived, never stored, so no effect has
 * to chase invalid state.
 * - Landing (`null`): the workspace list — also while the list is loading, as
 *   the sidebar holds the skeleton (review L1) — or the tree's welcome content
 *   when there are no workspaces.
 * - A conversation needs an open node; without one it is the tree.
 * - The tree and the conversation need an active workspace while any exist;
 *   without one the list is the place to choose.
 */
export const selectRegion = (state: RootState): ShellRegion => {
  const { region, isWorkspacesLoading, workspaces, openNodeId, activeWorkspaceId } = state.appShell
  let validated: ShellRegion
  if (region === null) {
    if (isWorkspacesLoading) validated = 'workspaces'
    else validated = workspaces.length > 0 ? 'workspaces' : 'tree'
  } else {
    validated = region
  }
  if (validated === 'conversation' && openNodeId === null) validated = 'tree'
  if (validated !== 'workspaces' && activeWorkspaceId === null && workspaces.length > 0) validated = 'workspaces'
  return validated
}

/** Which regions are on screen; one constant per outcome, so the reference is stable. */
export type VisibleRegions = Readonly<Record<ShellRegion, boolean>>

const WIDE_WITH_CONVERSATION: VisibleRegions = { workspaces: true, tree: true, conversation: true }
const WIDE_WITHOUT_CONVERSATION: VisibleRegions = { workspaces: true, tree: true, conversation: false }
const NARROW: Record<ShellRegion, VisibleRegions> = {
  workspaces: { workspaces: true, tree: false, conversation: false },
  tree: { workspaces: false, tree: true, conversation: false },
  conversation: { workspaces: false, tree: false, conversation: true },
}

/**
 * The regions on screen (A12a spec §2): at wide the sidebar and the tree, plus
 * the conversation while a node is open; at narrow only the validated region.
 */
export const selectVisibleRegions = (state: RootState): VisibleRegions => {
  if (state.appShell.layoutMode === 'wide') {
    return state.appShell.openNodeId !== null ? WIDE_WITH_CONVERSATION : WIDE_WITHOUT_CONVERSATION
  }
  return NARROW[selectRegion(state)]
}

/**
 * Whether the conversation is on screen (A12a spec §2, §11). The two late-outcome
 * guards read it at call time to tell a present user from one who left.
 */
export const selectIsConversationVisible = (state: RootState) => selectVisibleRegions(state).conversation

export default appShellSlice.reducer
