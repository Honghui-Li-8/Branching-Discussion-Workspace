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
import { BRANCH_PENDING_TIMEOUT_MS, branchPendingParentId, useDiscussionTreeUiState } from './useDiscussionTreeUiState'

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
    // Docked again, so it leaves the tree one card column: 1000 − 21rem (A12a, L4).
    expect(result.current.panelWidth).toBe(664)
  })

  it('the docked width is clamped to a narrowed container and restored when it widens', () => {
    // Wide enough that 800 also leaves the tree its card column (A12a, L4).
    const { result, rerender } = renderUiState(1400)
    act(() => result.current.openConversation('n1'))
    act(() => result.current.handlePanelResize(800))
    expect(result.current.panelWidth).toBe(800)

    rerender({ containerWidth: 390 })
    expect(result.current.panelWidth).toBe(390)

    rerender({ containerWidth: 1400 })
    expect(result.current.panelWidth).toBe(800)
  })

  it('opening at a narrow width keeps the chosen docked width for a later wide one (A12a, L3)', () => {
    const { result, rerender } = renderUiState(390)
    act(() => result.current.openConversation('n1'))
    expect(result.current.panelWidth).toBe(390)
    act(() =>
      result.current.openConversationWithBranchFollowup('child', {
        turnId: 't1',
        userFollowupMessageId: null,
        text: 'Why?',
        status: 'pending',
      }),
    )

    rerender({ containerWidth: 1000 })
    expect(result.current.panelWidth).toBe(560)
  })

  it('the separator range is the clamp bounds and always contains the width', () => {
    const { result, rerender } = renderUiState(1000)
    act(() => result.current.openConversation('n1'))
    expect(result.current.panelWidthMin).toBe(300)
    // The docked cap: the container less one card column of tree (A12a, L4).
    expect(result.current.panelWidthMax).toBe(664)
    expect(result.current.panelWidth).toBeGreaterThanOrEqual(result.current.panelWidthMin)
    expect(result.current.panelWidth).toBeLessThanOrEqual(result.current.panelWidthMax)

    // Before the container is measured, the width is the only upper bound.
    rerender({ containerWidth: 0 })
    expect(result.current.panelWidthMax).toBe(result.current.panelWidth)
  })

  describe('the tree keeps one card column beside a docked panel (A12a, L4)', () => {
    // jsdom's root font size reads as the 16 px default, so the tree keeps 21rem = 336 px.
    it('at lg with the sidebar open (a 736 px canvas) the default 560 docks at 400; fullscreen takes all 736', () => {
      const { result } = renderUiState(736)
      act(() => result.current.openConversation('n1'))

      expect(result.current.panelWidth).toBe(400)
      expect(result.current.panelWidthMax).toBe(400)
      expect(result.current.isPanelFullscreenLike).toBe(false)

      act(() => result.current.handlePanelResize(700))
      expect(result.current.panelWidth).toBe(400)

      act(() => result.current.togglePanelFullScreen())
      expect(result.current.isPanelFullscreenLike).toBe(true)
      expect(result.current.panelWidth).toBe(736)
      expect(result.current.panelWidthMax).toBe(736)

      act(() => result.current.togglePanelFullScreen())
      expect(result.current.isPanelFullscreenLike).toBe(false)
      expect(result.current.panelWidth).toBe(400)
    })

    it('a stored width above the cap is not read as fullscreen once the canvas narrows', () => {
      const { result, rerender } = renderUiState(1400)
      act(() => result.current.openConversation('n1'))
      act(() => result.current.handlePanelResize(1000))
      expect(result.current.panelWidth).toBe(1000)
      expect(result.current.isPanelFullscreenLike).toBe(false)

      rerender({ containerWidth: 736 })

      expect(result.current.panelWidth).toBe(400)
      expect(result.current.isPanelFullscreenLike).toBe(false)
      expect(result.current.panelWidthMax).toBe(400)
    })

    it('a canvas too narrow for a card column beside the narrowest panel is not capped (below lg)', () => {
      const { result } = renderUiState(600)
      act(() => result.current.openConversation('n1'))

      expect(result.current.panelWidth).toBe(560)
      expect(result.current.panelWidthMax).toBe(600)
    })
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
    // Branched from the open parent's conversation (A12a, H1: a success with no conversation on screen opens nothing).
    act(() => result.current.openConversation('parent'))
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

describe('tree focus (A11a)', () => {
  it('starts on the node already open', () => {
    const store = createAppStore()
    store.dispatch(setOpenNodeId('n1'))
    const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>
    const { result } = renderHook(() => useDiscussionTreeUiState({ containerWidth: 1000 }), { wrapper })

    expect(result.current.focusedNodeId).toBe('n1')
  })

  it('an open from outside the tree (the outline) moves the focused node to it', () => {
    const { result, store } = renderUiState()
    act(() => result.current.focusNode('n1'))

    act(() => {
      store.dispatch(setOpenNodeId('n2'))
    })

    expect(result.current.focusedNodeId).toBe('n2')
  })

  it('focusing a node never opens it', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('n1'))

    act(() => result.current.focusNode('n2'))

    expect(result.current.focusedNodeId).toBe('n2')
    expect(store.getState().appShell.openNodeId).toBe('n1')
    expect(result.current.conversationNodeId).toBe('n1')
  })

  it('closing the conversation leaves focus where it was', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('n1'))

    act(() => result.current.closeConversation())

    expect(result.current.focusedNodeId).toBe('n1')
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

  /** The parent card the view marks, with nothing yet in the layout or with `inLayout`. */
  const markedParent = (pending: ReturnType<typeof renderUiState>['result']['current']['branchPending'], inLayout: string[] = []) =>
    branchPendingParentId(pending, (nodeId) => inLayout.includes(nodeId))

  it('a start marks the open node as the parent; a failure clears it', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    expect(result.current.branchPending).toBeNull()

    let token: number | null = null
    act(() => {
      token = result.current.startBranchPending()
    })
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', requestTokens: [token], childNodeIds: [] })
    expect(markedParent(result.current.branchPending)).toBe('parent')

    act(() => result.current.failBranchPending(token))
    expect(result.current.branchPending).toBeNull()
    expect(markedParent(result.current.branchPending)).toBeNull()
  })

  it('with no node open, a start marks nothing', () => {
    const { result } = renderUiState()

    let token: number | null = 0
    act(() => {
      token = result.current.startBranchPending()
    })

    expect(token).toBeNull()
    expect(result.current.branchPending).toBeNull()
  })

  it('opening the created child records it on the pending entry, once', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => {
      result.current.startBranchPending()
    })

    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', requestTokens: [], childNodeIds: ['child'] })
    // The mark holds until the child is in the layout.
    expect(markedParent(result.current.branchPending)).toBe('parent')
    expect(markedParent(result.current.branchPending, ['child'])).toBeNull()

    // A later branch open without a new start does not rewrite the resolved entry.
    act(() => result.current.openConversationWithBranchFollowup('other', bootstrap))
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', requestTokens: [], childNodeIds: ['child'] })
  })

  it('overlapping requests: one failing keeps the mark while the other is still in flight', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    let fromReplyA: number | null = null
    let fromReplyB: number | null = null
    act(() => {
      fromReplyA = result.current.startBranchPending()
    })
    act(() => {
      fromReplyB = result.current.startBranchPending()
    })
    expect(fromReplyA).not.toBe(fromReplyB)

    act(() => result.current.failBranchPending(fromReplyA))
    expect(markedParent(result.current.branchPending)).toBe('parent')

    act(() => result.current.failBranchPending(fromReplyB))
    expect(result.current.branchPending).toBeNull()
    expect(markedParent(result.current.branchPending)).toBeNull()
  })

  it('overlapping requests: a success and a failure in either order leave only the new child to wait for', () => {
    for (const failingFirst of [true, false]) {
      const { result, unmount } = renderUiState()
      act(() => result.current.openConversation('parent'))
      let fromReplyA: number | null = null
      act(() => {
        fromReplyA = result.current.startBranchPending()
      })
      act(() => {
        result.current.startBranchPending()
      })

      // Reply A's request fails; reply B's creates "child-b". A success does not know which
      // request it ended, so the order of the two must not matter.
      if (failingFirst) {
        act(() => result.current.failBranchPending(fromReplyA))
        expect(markedParent(result.current.branchPending)).toBe('parent')
        act(() => result.current.openConversationWithBranchFollowup('child-b', bootstrap))
      } else {
        act(() => result.current.openConversationWithBranchFollowup('child-b', bootstrap))
        expect(markedParent(result.current.branchPending)).toBe('parent')
        act(() => result.current.failBranchPending(fromReplyA))
      }

      expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', requestTokens: [], childNodeIds: ['child-b'] })
      expect(markedParent(result.current.branchPending)).toBe('parent')
      expect(markedParent(result.current.branchPending, ['child-b'])).toBeNull()
      unmount()
    }
  })

  it('a success after the user left the parent records the child without opening it (A12a, H1)', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => {
      result.current.startBranchPending()
    })
    // The success callback is the one captured when the request started.
    const { openConversationWithBranchFollowup } = result.current

    act(() => result.current.closeConversation())
    act(() => openConversationWithBranchFollowup('child', bootstrap))

    expect(store.getState().appShell.openNodeId).toBeNull()
    expect(result.current.panelFocusRequestNodeId).toBeNull()
    expect(result.current.branchPending).toEqual({ parentNodeId: 'parent', requestTokens: [], childNodeIds: ['child'] })
    expect(markedParent(result.current.branchPending, ['child'])).toBeNull()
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
    act(() => {
      result.current.startBranchPending()
    })

    act(() => {
      jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS - 5_000)
    })
    act(() => {
      result.current.startBranchPending()
    })
    act(() => {
      jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS - 1)
    })
    // Past the first start's deadline, inside the restart's.
    expect(markedParent(result.current.branchPending)).toBe('parent')

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(result.current.branchPending).toBeNull()
  })

  it('unmounting clears the timer', () => {
    jest.useFakeTimers()
    const { result, unmount } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => {
      result.current.startBranchPending()
    })
    expect(jest.getTimerCount()).toBe(1)

    unmount()

    expect(jest.getTimerCount()).toBe(0)
  })
})

describe('panel focus request (A11a review)', () => {
  const bootstrap = {
    turnId: 't1',
    userFollowupMessageId: null,
    text: 'Why?',
    status: 'pending' as const,
  }

  it('a branch open asks that the child’s panel take focus; consuming spends it', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))

    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.panelFocusRequestNodeId).toBe('child')

    act(() => result.current.consumePanelFocusRequest())
    expect(result.current.panelFocusRequestNodeId).toBeNull()
  })

  it('a request for the node about to open survives that open (Back to parent)', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('child'))

    act(() => {
      result.current.requestPanelFocus('parent')
      store.dispatch(setOpenNodeId('parent'))
    })

    expect(result.current.conversationNodeId).toBe('parent')
    expect(result.current.panelFocusRequestNodeId).toBe('parent')
  })

  it('opens from the tree and from the Outline ask for nothing', () => {
    const { result, store } = renderUiState()

    act(() => result.current.openConversation('n1'))
    expect(result.current.panelFocusRequestNodeId).toBeNull()

    act(() => {
      store.dispatch(setOpenNodeId('n2'))
    })
    expect(result.current.panelFocusRequestNodeId).toBeNull()
  })

  it('an open of another node drops a pending request, from the tree or the Outline', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.panelFocusRequestNodeId).toBe('child')
    act(() => result.current.openConversation('other'))
    expect(result.current.panelFocusRequestNodeId).toBeNull()

    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    act(() => {
      store.dispatch(setOpenNodeId('elsewhere'))
    })
    expect(result.current.panelFocusRequestNodeId).toBeNull()
  })

  it('closing the conversation drops a pending request', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('parent'))
    act(() => result.current.openConversationWithBranchFollowup('child', bootstrap))
    expect(result.current.panelFocusRequestNodeId).toBe('child')

    act(() => result.current.closeConversation())

    expect(result.current.panelFocusRequestNodeId).toBeNull()
  })
})

describe('resume after an approved merge (A11b)', () => {
  const request = {
    childNodeId: 'child',
    parentNodeId: 'parent',
    mergeEventMessageId: 'merge-event',
    branchTitle: 'Annual plans',
  }
  const everyNode = () => true

  it('opens the parent, marks the merge event and asks the parent’s panel to take focus', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('child'))

    let outcome: string | null = null
    act(() => {
      outcome = result.current.resumeAfterMerge(request, everyNode)
    })

    expect(outcome).toBe('resumed')
    expect(store.getState().appShell.openNodeId).toBe('parent')
    expect(result.current.conversationNodeId).toBe('parent')
    expect(result.current.panelFocusRequestNodeId).toBe('parent')
    expect(result.current.mergeArrival).toEqual({
      parentNodeId: 'parent',
      childNodeId: request.childNodeId,
      mergeEventMessageId: 'merge-event',
      branchTitle: 'Annual plans',
    })
  })

  it('the arrival is kept while the parent is open and dropped once another node opens', () => {
    const { result, store } = renderUiState()
    act(() => result.current.openConversation('child'))
    act(() => {
      result.current.resumeAfterMerge(request, everyNode)
    })

    act(() => result.current.consumePanelFocusRequest())
    act(() => result.current.openConversation('parent'))
    expect(result.current.mergeArrival?.mergeEventMessageId).toBe('merge-event')

    act(() => {
      store.dispatch(setOpenNodeId('child'))
    })
    expect(result.current.mergeArrival).toBeNull()

    // Coming back to the parent does not bring the mark back.
    act(() => result.current.openConversation('parent'))
    expect(result.current.mergeArrival).toBeNull()
  })

  it('closing the conversation drops the arrival', () => {
    const { result } = renderUiState()
    act(() => result.current.openConversation('child'))
    act(() => {
      result.current.resumeAfterMerge(request, everyNode)
    })

    act(() => result.current.closeConversation())

    expect(result.current.mergeArrival).toBeNull()
  })

  it('stays put when the branch is no longer the open node (review M3)', () => {
    for (const elsewhere of ['parent', 'other', null]) {
      const { result, store, unmount } = renderUiState()
      act(() => result.current.openConversation('child'))
      act(() => {
        store.dispatch(setOpenNodeId(elsewhere))
      })

      let outcome: string | null = null
      act(() => {
        outcome = result.current.resumeAfterMerge(request, everyNode)
      })

      expect(outcome).toBe('stayed')
      expect(store.getState().appShell.openNodeId).toBe(elsewhere)
      expect(result.current.mergeArrival).toBeNull()
      expect(result.current.panelFocusRequestNodeId).toBeNull()
      unmount()
    }
  })

  it('stays on the branch when its parent is not in the tree, or not known', () => {
    for (const parentNodeId of ['parent', null]) {
      const { result, store, unmount } = renderUiState()
      act(() => result.current.openConversation('child'))

      let outcome: string | null = null
      act(() => {
        outcome = result.current.resumeAfterMerge({ ...request, parentNodeId }, (nodeId) => nodeId !== 'parent')
      })

      expect(outcome).toBe('no-parent')
      expect(store.getState().appShell.openNodeId).toBe('child')
      expect(result.current.mergeArrival).toBeNull()
      expect(result.current.panelFocusRequestNodeId).toBeNull()
      unmount()
    }
  })

  it('a tree announcement is written on the next frame, emptied first so a repeat is spoken again', () => {
    jest.useFakeTimers()
    try {
      const { result } = renderUiState()
      act(() => result.current.announceInTree('Brought back into Pricing strategy'))
      expect(result.current.treeAnnouncement).toBe('')
      act(() => {
        jest.advanceTimersByTime(20)
      })
      expect(result.current.treeAnnouncement).toBe('Brought back into Pricing strategy')

      act(() => result.current.announceInTree('Brought back into Pricing strategy'))
      expect(result.current.treeAnnouncement).toBe('')
      act(() => {
        jest.advanceTimersByTime(20)
      })
      expect(result.current.treeAnnouncement).toBe('Brought back into Pricing strategy')
    } finally {
      jest.useRealTimers()
    }
  })
})
