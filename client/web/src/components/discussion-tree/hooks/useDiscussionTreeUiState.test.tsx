/**
 * @jest-environment jsdom
 *
 * A10 — the conversation panel's width and fullscreen state, as the tree view
 * reads it: the rendered width, the fullscreen flag, and what a resize or an
 * open does to them.
 */
import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { Provider } from 'react-redux'

import { createAppStore } from '../../../store'
import { setOpenNodeId } from '../../../store/slices/appShellSlice'
import { BRANCH_PENDING_TIMEOUT_MS, useDiscussionTreeUiState } from './useDiscussionTreeUiState'

const renderUiState = (containerWidth = 1000) => {
  const store = createAppStore()
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
  const hook = renderHook((props: { containerWidth: number }) => useDiscussionTreeUiState(props), {
    wrapper,
    initialProps: { containerWidth },
  })
  return { ...hook, store }
}

describe('conversation panel state (A10)', () => {
  it('a resize from fullscreen leaves fullscreen and shows the new width', () => {
    const { result } = renderUiState(1000)
    act(() => result.current.openConversation('n1'))
    act(() => result.current.togglePanelFullScreen())
    expect(result.current.conversationPanelFullscreen).toBe(true)
    expect(result.current.panelWidth).toBe(1000)

    act(() => result.current.handlePanelResize(result.current.panelWidth - 24))

    expect(result.current.conversationPanelFullscreen).toBe(false)
    expect(result.current.panelWidth).toBe(976)
  })

  it('the docked width is clamped to a narrowed container and restored when it widens', () => {
    const { result, rerender } = renderUiState(1000)
    act(() => result.current.openConversation('n1'))
    act(() => result.current.handlePanelResize(800))
    expect(result.current.panelWidth).toBe(800)

    rerender({ containerWidth: 390 })
    expect(result.current.panelWidth).toBe(390)

    rerender({ containerWidth: 1000 })
    expect(result.current.panelWidth).toBe(800)
  })

  it('the separator range is the clamp bounds and always contains the width', () => {
    const { result, rerender } = renderUiState(1000)
    act(() => result.current.openConversation('n1'))
    expect(result.current.panelWidthMin).toBe(300)
    expect(result.current.panelWidthMax).toBe(1000)
    expect(result.current.panelWidth).toBeGreaterThanOrEqual(result.current.panelWidthMin)
    expect(result.current.panelWidth).toBeLessThanOrEqual(result.current.panelWidthMax)

    // Before the container is measured, the width is the only upper bound.
    rerender({ containerWidth: 0 })
    expect(result.current.panelWidthMax).toBe(result.current.panelWidth)
  })

  it('a node opened from the store (the outline) starts docked, like a canvas open', () => {
    const { result, store } = renderUiState(1000)
    act(() => result.current.openConversation('n1'))
    act(() => result.current.togglePanelFullScreen())
    expect(result.current.conversationPanelFullscreen).toBe(true)
    act(() => result.current.closeConversation())

    act(() => {
      store.dispatch(setOpenNodeId('n2'))
    })

    expect(result.current.conversationNodeId).toBe('n2')
    expect(result.current.conversationPanelFullscreen).toBe(false)
  })

  it('a branch bootstrap is dropped once the outline leaves its node', () => {
    const { result, store } = renderUiState(1000)
    const bootstrap = {
      turnId: 't1',
      userFollowupMessageId: 'm1',
      text: 'Why?',
      status: 'failed' as const,
    }
    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.conversationTarget).toEqual({
      nodeId: 'child',
      branchFollowupBootstrap: bootstrap,
    })

    act(() => {
      store.dispatch(setOpenNodeId('other'))
    })
    expect(result.current.conversationTarget?.branchFollowupBootstrap).toBeNull()

    act(() => {
      store.dispatch(setOpenNodeId('child'))
    })
    expect(result.current.conversationTarget).toEqual({
      nodeId: 'child',
      branchFollowupBootstrap: null,
    })
  })
})

describe('branch being created (A11a)', () => {
  const bootstrap = {
    turnId: 't1',
    userFollowupMessageId: null,
    text: 'Why?',
    status: 'pending' as const,
  }

  afterEach(() => {
    jest.useRealTimers()
  })

  it('a start marks the open node as the parent; a failure clears it', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    expect(result.current.branchPending).toBeNull()

    act(() => result.current.startBranchPending())
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', childNodeId: null })

    act(() => result.current.failBranchPending())
    expect(result.current.branchPending).toBeNull()
  })

  it('with no node open, a start marks nothing', () => {
    const { result } = renderUiState()

    act(() => result.current.startBranchPending())

    expect(result.current.branchPending).toBeNull()
  })

  it('opening the created child records it on the pending entry, once', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => result.current.startBranchPending())

    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', childNodeId: 'child' })

    // A later branch open without a new start does not rewrite the resolved entry.
    act(() => result.current.openConversationWithBranchFollowup('other', bootstrap))
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', childNodeId: 'child' })
  })

  it('a branch open with nothing pending marks nothing', () => {
    const { result } = renderUiState()

    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))

    expect(result.current.branchPending).toBeNull()
  })

  it('the timeout clears it, and a restart resets the timer', () => {
    jest.useFakeTimers()
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => result.current.startBranchPending())

    act(() => {
      jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS - 5_000)
    })
    act(() => result.current.startBranchPending())
    act(() => {
      jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS - 1)
    })
    // Past the first start's deadline, inside the restart's.
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', childNodeId: null })

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(result.current.branchPending).toBeNull()
  })

  it('unmounting clears the timer', () => {
    jest.useFakeTimers()
    const { result, unmount } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => result.current.startBranchPending())
    expect(jest.getTimerCount()).toBe(1)

    unmount()

    expect(jest.getTimerCount()).toBe(0)
  })
})
