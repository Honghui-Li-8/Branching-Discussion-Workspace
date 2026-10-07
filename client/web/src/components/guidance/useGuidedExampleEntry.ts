import { useStore } from 'react-redux'
import type { RootState } from '../../store'
import { useAppDispatch } from '../../store/hooks'
import { selectAuthUser } from '../../store/slices/authSlice'
import { setActiveWorkspaceId, setOpenNodeId, type CreatePendingKey } from '../../store/slices/appShellSlice'
import { trpc } from '../../trpc'
import { readGuidance } from '../../lib/guidancePreference'
import { useCreateWorkspaceActions, type CreatedWorkspace } from '../useCreateWorkspaceActions'
import { requestGuideFocus, saveGuidanceRecord } from './guidanceSession'

export const GUIDED_EXAMPLE_KEY = 'guided-example'

type UseGuidedExampleEntryOptions = {
  /** Runs after every successful create from this surface, guided or not (e.g. the popover closes). */
  onCreated?: (workspace: CreatedWorkspace, key: CreatePendingKey) => void
  /**
   * The first-run offer's New blank workspace: a successful blank create
   * records `declined`, so the offer does not follow the user into it.
   */
  declineOnBlankCreate?: boolean
}

/**
 * A09 — the guided example's way in, over the one create model (A10). Every
 * surface that starts the guide uses it: the welcome, the first-run offer,
 * the create menu and the completion card.
 *
 * - `tryGuidedExample` is open-or-create: it re-reads the record from storage
 *   now (another tab may have written it), and when an active guided example
 *   is still in the loaded list it reopens that one instead of copying.
 * - `startFreshExample` always creates.
 *
 * After a guided create (or a reopen) it writes the record, opens the
 * starting node and leaves the guide a one-shot focus-and-announce request;
 * the guide fires it once its step text renders (M1). Its only writes are
 * the create, the store's active workspace and open node, and the record.
 */
export const useGuidedExampleEntry = ({ onCreated, declineOnBlankCreate = false }: UseGuidedExampleEntryOptions = {}) => {
  const dispatch = useAppDispatch()
  const store = useStore<RootState>()
  const utils = trpc.useUtils()

  const userId = () => selectAuthUser(store.getState())?.id ?? null

  const startGuide = (workspaceId: string, startingNodeId: string) => {
    const id = userId()
    if (id === null) return
    // The hook's own selection has already run and closed any open node;
    // the starting node opens after it.
    dispatch(setOpenNodeId(startingNodeId))
    requestGuideFocus(id, workspaceId)
  }

  const actions = useCreateWorkspaceActions({
    onCreated: (workspace, key) => {
      const id = userId()
      if (id !== null && key === GUIDED_EXAMPLE_KEY) {
        saveGuidanceRecord(id, {
          v: 1,
          status: 'active',
          workspaceId: workspace.id,
          startingNodeId: workspace.rootNodeId,
          collapsed: false,
          updatedAt: new Date().toISOString(),
        })
        startGuide(workspace.id, workspace.rootNodeId)
      } else if (id !== null && key === 'blank' && declineOnBlankCreate) {
        saveGuidanceRecord(id, {
          v: 1,
          status: 'declined',
          workspaceId: null,
          startingNodeId: null,
          collapsed: false,
          updatedAt: new Date().toISOString(),
        })
      }
      onCreated?.(workspace, key)
    },
  })

  const startFreshExample = () => actions.createFromExample(GUIDED_EXAMPLE_KEY)

  const tryGuidedExample = () => {
    const id = userId()
    // Re-read at action time: the copy a render saw may be stale (M3).
    const record = id !== null ? readGuidance(id) : null
    const listed = utils.workspacesList.getData() ?? []
    if (
      id !== null &&
      record?.status === 'active' &&
      record.workspaceId !== null &&
      record.startingNodeId !== null &&
      listed.some((workspace) => workspace.id === record.workspaceId)
    ) {
      // Only when no create is running: a reopen must not race one.
      if (store.getState().appShell.createPendingKey !== null) return
      // Asking for the guide shows it: a hidden one comes back expanded, so
      // its step text exists for the focus request.
      if (record.collapsed) saveGuidanceRecord(id, { ...record, collapsed: false, updatedAt: new Date().toISOString() })
      dispatch(setActiveWorkspaceId(record.workspaceId))
      startGuide(record.workspaceId, record.startingNodeId)
      return
    }
    startFreshExample()
  }

  return { ...actions, tryGuidedExample, startFreshExample }
}
