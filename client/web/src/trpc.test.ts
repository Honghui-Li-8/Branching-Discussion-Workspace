import { QueryClient } from '@tanstack/react-query'
import { store } from './store'
import { setAuthState } from './store/slices/authSlice'
import { setActiveWorkspaceId, setWorkspaces, setWorkspacesLoading } from './store/slices/appShellSlice'
import { readFollowupDraft, updateFollowupDraft } from './components/conversation/followupDrafts'
import {
  clearClientSessionState,
  isUnauthorizedTrpcError,
  shouldRetryQuery,
} from './trpcAuthHandling'

describe('trpc client auth handling', () => {
  let localQueryClient: QueryClient

  beforeEach(() => {
    localQueryClient = new QueryClient()
    store.dispatch(setAuthState({ status: 'unauthenticated', user: null }))
    store.dispatch(setWorkspaces([]))
    store.dispatch(setActiveWorkspaceId(null))
    store.dispatch(setWorkspacesLoading(false))
  })

  test('detects unauthorized tRPC errors', () => {
    expect(isUnauthorizedTrpcError({ data: { code: 'UNAUTHORIZED' } })).toBe(true)
    expect(isUnauthorizedTrpcError({ data: { code: 'FORBIDDEN' } })).toBe(false)
    expect(isUnauthorizedTrpcError(new Error('x'))).toBe(false)
    expect(isUnauthorizedTrpcError(null)).toBe(false)
  })

  test('clearClientSessionState clears auth, workspace state, and query cache', () => {
    store.dispatch(
      setAuthState({
        status: 'authenticated',
        user: {
          id: 'u1',
          authUserId: 'auth:u1',
          email: 'u1@example.com',
          displayName: 'User One',
          creditBalance: 100_000,
        },
      }),
    )
    store.dispatch(
      setWorkspaces([
        {
          id: 'w1',
          title: 'Workspace One',
          summary: 'Summary',
          updatedAt: null,
        },
      ]),
    )
    store.dispatch(setActiveWorkspaceId('w1'))
    store.dispatch(setWorkspacesLoading(true))
    localQueryClient.setQueryData([['workspacesList']], [{ id: 'w1' }])

    clearClientSessionState({
      dispatch: store.dispatch,
      getAuthStatus: () => store.getState().auth.status,
      queryClient: localQueryClient,
    })

    const state = store.getState()
    expect(state.auth.status).toBe('unauthenticated')
    expect(state.auth.user).toBeNull()
    // The server ended the session: the public shell explains it (A10).
    expect(state.auth.signedOutReason).toBe('session-expired')
    expect(state.appShell.workspaces).toEqual([])
    expect(state.appShell.activeWorkspaceId).toBeNull()
    expect(state.appShell.isWorkspacesLoading).toBe(false)
    expect(localQueryClient.getQueryData([['workspacesList']])).toBeUndefined()
  })

  test('clearClientSessionState drops the follow-up drafts (A11e review L)', () => {
    store.dispatch(
      setAuthState({
        status: 'authenticated',
        user: { id: 'u1', authUserId: 'auth:u1', email: 'u1@example.com', displayName: 'User One', creditBalance: 100_000 },
      }),
    )
    updateFollowupDraft('m1', { text: 'Typed before the session ended' })

    clearClientSessionState({
      dispatch: store.dispatch,
      getAuthStatus: () => store.getState().auth.status,
      queryClient: localQueryClient,
    })

    expect(readFollowupDraft('m1').text).toBe('')
  })

  test('query retry policy disables retries for UNAUTHORIZED', () => {
    expect(shouldRetryQuery(0, { data: { code: 'UNAUTHORIZED' } })).toBe(false)
    expect(shouldRetryQuery(0, { data: { code: 'INTERNAL_SERVER_ERROR' } })).toBe(true)
    expect(shouldRetryQuery(3, { data: { code: 'INTERNAL_SERVER_ERROR' } })).toBe(false)
  })
})
