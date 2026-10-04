import type { UnknownAction } from '@reduxjs/toolkit'
import { createAppStore } from '..'
import {
  chooseWorkspace,
  endCreate,
  selectActiveWorkspaceId,
  selectIsConversationVisible,
  selectLayoutMode,
  selectOpenNodeId,
  selectRegion,
  selectVisibleRegions,
  setActiveWorkspaceId,
  setLayoutMode,
  setOpenNodeId,
  setWorkspaces,
  setWorkspacesLoading,
  showRegion,
  startCreate,
} from './appShellSlice'

const workspace = (id: string) => ({ id, title: `Workspace ${id}`, summary: null, updatedAt: null })
const LISTED = setWorkspaces([workspace('w1'), workspace('w2')])

/** The root state after these actions, from a fresh store (A06's store factory). */
const stateAfter = (...actions: UnknownAction[]) => {
  const store = createAppStore()
  actions.forEach((action) => store.dispatch(action))
  return store.getState()
}

/** The raw stored region, before validation. */
const storedRegion = (...actions: UnknownAction[]) => stateAfter(...actions).appShell.region

/** A signed-in session after the list loaded and WorkspaceSync auto-selected the first row. */
const SYNCED = [LISTED, setActiveWorkspaceId('w1')]

describe('appShellSlice region state (A12a spec §2)', () => {
  describe('initial state', () => {
    it('starts wide, at landing', () => {
      const state = stateAfter()
      expect(selectLayoutMode(state)).toBe('wide')
      expect(state.appShell.region).toBeNull()
    })
  })

  describe('reducer rules', () => {
    it('opening a node moves to its conversation from any region', () => {
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'))).toBe('conversation')
      expect(storedRegion(...SYNCED, showRegion('tree'), setOpenNodeId('n1'))).toBe('conversation')
      // The sidebar Outline opens a node from the workspaces region.
      expect(storedRegion(...SYNCED, showRegion('workspaces'), setOpenNodeId('n1'))).toBe('conversation')
    })

    it('closing the node returns to the tree only from the conversation', () => {
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), setOpenNodeId(null))).toBe('tree')
      // The Outline is the only other closer; a close elsewhere leaves the region.
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), showRegion('workspaces'), setOpenNodeId(null))).toBe(
        'workspaces',
      )
      expect(storedRegion(...SYNCED, setOpenNodeId(null))).toBeNull()
    })

    it('choosing a workspace moves to its tree and closes a node from another workspace', () => {
      const state = stateAfter(...SYNCED, setOpenNodeId('n1'), showRegion('workspaces'), chooseWorkspace('w2'))
      expect(state.appShell.region).toBe('tree')
      expect(selectActiveWorkspaceId(state)).toBe('w2')
      expect(selectOpenNodeId(state)).toBeNull()
    })

    it('choosing the active workspace again keeps its open node', () => {
      const state = stateAfter(...SYNCED, setOpenNodeId('n1'), showRegion('workspaces'), chooseWorkspace('w1'))
      expect(state.appShell.region).toBe('tree')
      expect(selectOpenNodeId(state)).toBe('n1')
    })

    it('the auto-select (no create lock) never moves the region', () => {
      expect(storedRegion(...SYNCED)).toBeNull()
      expect(storedRegion(...SYNCED, showRegion('workspaces'), setActiveWorkspaceId('w2'))).toBe('workspaces')
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), setActiveWorkspaceId('w1'))).toBe('conversation')
    })

    it('an active-workspace write under the create lock is a landed create: the tree', () => {
      const lock = startCreate({ key: 'blank', requestId: 'r1' })
      // From the list (the sidebar popover) and from landing (the welcome content).
      expect(storedRegion(...SYNCED, showRegion('workspaces'), lock, setActiveWorkspaceId('w3'), endCreate())).toBe(
        'tree',
      )
      expect(storedRegion(lock, setActiveWorkspaceId('w3'), endCreate())).toBe('tree')
    })

    it('sign-out resets the region to landing', () => {
      const state = stateAfter(...SYNCED, setOpenNodeId('n1'), setActiveWorkspaceId(null), setWorkspaces([]))
      expect(state.appShell.region).toBeNull()
      // Even a create still holding the lock does not survive a sign-out's null write.
      expect(storedRegion(startCreate({ key: 'blank', requestId: 'r1' }), setActiveWorkspaceId(null))).toBeNull()
    })

    it('showRegion stores the region it is given', () => {
      expect(storedRegion(...SYNCED, showRegion('workspaces'))).toBe('workspaces')
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), showRegion('tree'))).toBe('tree')
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), showRegion('tree'), showRegion('conversation'))).toBe(
        'conversation',
      )
    })
  })

  describe('setLayoutMode (R2-13)', () => {
    const NARROW = setLayoutMode({ mode: 'narrow' })

    it.each(['workspaces', 'tree', 'conversation'] as const)('wide → narrow with a %s hint lands there', (hint) => {
      const state = stateAfter(...SYNCED, setOpenNodeId('n1'), showRegion('tree'), setLayoutMode({ mode: 'narrow', hint }))
      expect(selectLayoutMode(state)).toBe('narrow')
      expect(state.appShell.region).toBe(hint)
    })

    it('wide → narrow from a landing desktop session reads the open node', () => {
      expect(storedRegion(...SYNCED, NARROW)).toBe('tree')
      // An open node sets the region itself, so null with a node open needs a
      // session whose landing was never left: a direct preload stands in.
      const store = createAppStore({
        appShell: { ...stateAfter(...SYNCED).appShell, openNodeId: 'n1', region: null },
      })
      store.dispatch(NARROW)
      expect(store.getState().appShell.region).toBe('conversation')
    })

    it('wide → narrow with no active workspace keeps the landing', () => {
      expect(storedRegion(LISTED, NARROW)).toBeNull()
    })

    it('wide → narrow without a hint keeps a region the user navigated to', () => {
      expect(storedRegion(...SYNCED, showRegion('workspaces'), NARROW)).toBe('workspaces')
      expect(storedRegion(...SYNCED, setOpenNodeId('n1'), showRegion('tree'), NARROW)).toBe('tree')
    })

    it('narrow → wide changes only the mode', () => {
      const state = stateAfter(...SYNCED, NARROW, showRegion('workspaces'), setLayoutMode({ mode: 'wide' }))
      expect(selectLayoutMode(state)).toBe('wide')
      expect(state.appShell.region).toBe('workspaces')
    })

    it('a narrow write while already narrow ignores its hint', () => {
      const state = stateAfter(...SYNCED, NARROW, showRegion('workspaces'), setLayoutMode({ mode: 'narrow', hint: 'tree' }))
      expect(state.appShell.region).toBe('workspaces')
    })
  })

  describe('selectRegion (validated)', () => {
    it('landing shows the workspace list', () => {
      expect(selectRegion(stateAfter(...SYNCED))).toBe('workspaces')
    })

    it('landing with zero workspaces shows the tree region (the welcome content)', () => {
      expect(selectRegion(stateAfter(setWorkspaces([])))).toBe('tree')
    })

    it('landing while the list is loading shows the workspaces region (the skeleton)', () => {
      expect(selectRegion(stateAfter(setWorkspacesLoading(true)))).toBe('workspaces')
    })

    it('a conversation with no open node is the tree', () => {
      const state = stateAfter(...SYNCED, showRegion('conversation'))
      expect(state.appShell.region).toBe('conversation')
      expect(selectRegion(state)).toBe('tree')
    })

    it('the tree or a conversation with no active workspace is the list while workspaces exist', () => {
      expect(selectRegion(stateAfter(LISTED, showRegion('tree')))).toBe('workspaces')
      expect(selectRegion(stateAfter(LISTED, showRegion('conversation')))).toBe('workspaces')
      // With none to choose from, the tree region (the welcome) stands.
      expect(selectRegion(stateAfter(setWorkspaces([]), showRegion('tree')))).toBe('tree')
    })

    it('a valid stored region is returned as stored', () => {
      expect(selectRegion(stateAfter(...SYNCED, showRegion('tree')))).toBe('tree')
      expect(selectRegion(stateAfter(...SYNCED, setOpenNodeId('n1')))).toBe('conversation')
      expect(selectRegion(stateAfter(...SYNCED, setOpenNodeId('n1'), showRegion('workspaces')))).toBe('workspaces')
    })
  })

  describe('selectVisibleRegions and selectIsConversationVisible', () => {
    const NARROW = setLayoutMode({ mode: 'narrow' })

    it('wide without an open node shows the sidebar and the tree', () => {
      const state = stateAfter(...SYNCED, showRegion('workspaces'))
      expect(selectVisibleRegions(state)).toEqual({ workspaces: true, tree: true, conversation: false })
      expect(selectIsConversationVisible(state)).toBe(false)
    })

    it('wide with an open node shows all three, whatever the stored region', () => {
      const state = stateAfter(...SYNCED, setOpenNodeId('n1'), showRegion('workspaces'))
      expect(selectVisibleRegions(state)).toEqual({ workspaces: true, tree: true, conversation: true })
      expect(selectIsConversationVisible(state)).toBe(true)
    })

    it('narrow shows only the validated region', () => {
      expect(selectVisibleRegions(stateAfter(...SYNCED, NARROW))).toEqual({
        workspaces: false,
        tree: true,
        conversation: false,
      })
      expect(selectVisibleRegions(stateAfter(...SYNCED, NARROW, showRegion('workspaces')))).toEqual({
        workspaces: true,
        tree: false,
        conversation: false,
      })
      const inConversation = stateAfter(...SYNCED, NARROW, setOpenNodeId('n1'))
      expect(selectVisibleRegions(inConversation)).toEqual({ workspaces: false, tree: false, conversation: true })
      expect(selectIsConversationVisible(inConversation)).toBe(true)
    })

    it('narrow in the tree with a node still open hides the conversation', () => {
      const state = stateAfter(...SYNCED, NARROW, setOpenNodeId('n1'), showRegion('tree'))
      expect(selectOpenNodeId(state)).toBe('n1')
      expect(selectIsConversationVisible(state)).toBe(false)
    })

    it('returns a stable reference for an unchanged outcome', () => {
      const store = createAppStore()
      SYNCED.forEach((action) => store.dispatch(action))
      const first = selectVisibleRegions(store.getState())
      store.dispatch(setWorkspacesLoading(false))
      expect(selectVisibleRegions(store.getState())).toBe(first)
    })
  })
})
