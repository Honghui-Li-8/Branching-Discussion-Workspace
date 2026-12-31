import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import type { RootState } from '../../../store'
import { useAppDispatch, useAppSelector } from '../../../store/hooks'
import {
  selectIsConversationVisible,
  selectLayoutMode,
  selectOpenNodeId,
  setOpenNodeId,
} from '../../../store/slices/appShellSlice'
import { CANVAS_PADDING_REM, CARD_WIDTH_REM } from '../../tree/treeUtils'
import { useRootFontSize } from './useRootFontSize'
const DEFAULT_PANEL_WIDTH = 560
const MIN_PANEL_WIDTH = 300
/** The narrowest tree a docked panel may leave: one card column and the canvas inset on both sides (A12a spec §10). */
const MIN_TREE_WIDTH_REM = CARD_WIDTH_REM + 2 * CANVAS_PADDING_REM

/**
 * The fallback that clears a branch-being-created mark nothing else cleared.
 * `branchAndSendFollowup` returns before the turn completes, so with a healthy
 * API the tree refetch carrying the child lands within a few seconds.
 */
export const BRANCH_PENDING_TIMEOUT_MS = 20_000

/**
 * Branch requests from one parent: those still in flight, by token, and the
 * children the successful ones created. The parent stays marked while any
 * request is in flight or any created child has yet to reach the tree layout.
 */
export type BranchPending = {
  parentNodeId: string
  requestTokens: number[]
  childNodeIds: string[]
}

/** The parent card to mark, if any: `isInLayout` says whether a node has reached the tree layout. */
export const branchPendingParentId = (
  pending: BranchPending | null,
  isInLayout: (nodeId: string) => boolean,
): string | null =>
  pending && (pending.requestTokens.length > 0 || pending.childNodeIds.some((nodeId) => !isInLayout(nodeId)))
    ? pending.parentNodeId
    : null

export type BranchFollowupBootstrap = {
  turnId: string
  userFollowupMessageId: string | null
  text: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
}

/**
 * A11b — where an approved merge just landed: the parent's merge event, marked
 * as the arrival point while the parent stays open (spec "Resume"). Also where
 * the merged marker's "Go to parent" leads, later: `mergeEventMessageId` is then
 * null, and the parent's thread is searched for the event from `childNodeId`.
 */
export type MergeArrival = {
  parentNodeId: string
  childNodeId: string
  mergeEventMessageId: string | null
  branchTitle: string
}

export type MergeResumeRequest = {
  /** The branch whose proposal was approved. */
  childNodeId: string
  /** The node the merge event was written to; null when it is not known. */
  parentNodeId: string | null
  /** The merge event's message id, which approve returns; null when going back to an earlier merge. */
  mergeEventMessageId: string | null
  branchTitle: string
}

/**
 * `resumed`: the parent is open, marked and asked to take focus. `stayed`: the
 * user had already left the branch, so nothing moved (review M3). `no-parent`:
 * the parent is not in the tree, so the branch stays open (S17's fallback).
 */
export type MergeResumeResult = 'resumed' | 'stayed' | 'no-parent'

type ConversationTarget = {
  nodeId: string
  branchFollowupBootstrap: BranchFollowupBootstrap | null
}

type UseDiscussionTreeUiStateParams = {
  containerWidth: number
}

/**
 * Interaction state controller for the discussion tree view.
 * Centralizes fold/menu/conversation/panel state plus event handlers.
 */
export const useDiscussionTreeUiState = ({
  containerWidth,
}: UseDiscussionTreeUiStateParams) => {
  const [expandedFoldMenuNodeId, setExpandedFoldMenuNodeId] = useState<string | null>(null)
  const [expandedCardOptionsNodeId, setExpandedCardOptionsNodeId] = useState<string | null>(null)
  // A10b: the open node id lives in the store so the sidebar outline can read
  // and set it; only the branch-followup bootstrap stays local, keyed to the
  // node it was created for so a store-side change never replays it.
  const dispatch = useAppDispatch()
  const openNodeId = useAppSelector(selectOpenNodeId)
  const [pendingBootstrap, setPendingBootstrap] = useState<{
    nodeId: string
    bootstrap: BranchFollowupBootstrap
  } | null>(null)
  const conversationTarget = useMemo<ConversationTarget | null>(
    () =>
      openNodeId
        ? {
            nodeId: openNodeId,
            branchFollowupBootstrap:
              pendingBootstrap?.nodeId === openNodeId ? pendingBootstrap.bootstrap : null,
          }
        : null,
    [openNodeId, pendingBootstrap],
  )
  const [conversationPanelWidth, setConversationPanelWidth] = useState(DEFAULT_PANEL_WIDTH)
  const [conversationPanelFullscreen, setConversationPanelFullscreen] = useState(false)
  // Opening a node from outside the canvas (the sidebar outline, A10b) writes
  // the store directly and never runs openConversation. Any open — from here
  // or from the store — starts docked, the same as a canvas open, so the reset
  // follows the open node id rather than living only in the canvas opener.
  // The bootstrap is one-shot on the same terms: once the open node leaves the
  // node it was made for, it is dropped, so coming back opens the persisted
  // conversation instead of replaying the turn overlay. The updater reads the
  // latest queued bootstrap, so a branch open's own bootstrap always survives.
  // A11a: the tree's keyboard focus — which card holds the tree's one tab stop.
  // Separate from the open node: focusing never opens. It follows any open,
  // the Outline's included, but only as state; DOM focus stays where the user is.
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(openNodeId)
  // A11a review: a one-shot request that the panel of the node about to open
  // take DOM focus — set only by node changes made from inside the panel ("Back
  // to parent", a created branch), whose control unmounts with the old panel.
  // Any open of another node, or a close, drops it, so a later open from the
  // tree or the Outline never moves focus.
  const [panelFocusRequestNodeId, setPanelFocusRequestNodeId] = useState<string | null>(null)
  // A11b: session state only, and one-shot on the bootstrap's terms: it is
  // dropped as soon as the open node leaves the parent it marks.
  const [mergeArrival, setMergeArrival] = useState<MergeArrival | null>(null)
  const [lastOpenNodeId, setLastOpenNodeId] = useState(openNodeId)
  if (openNodeId !== lastOpenNodeId) {
    setLastOpenNodeId(openNodeId)
    if (openNodeId !== null) {
      setConversationPanelFullscreen(false)
      setFocusedNodeId(openNodeId)
    }
    setPendingBootstrap((current) => (current && current.nodeId !== openNodeId ? null : current))
    setPanelFocusRequestNodeId((current) => (current === openNodeId ? current : null))
    setMergeArrival((current) => (current && current.parentNodeId !== openNodeId ? null : current))
  }

  // A12a spec §6: the tree's menus are controlled state, so a change of layout
  // mode closes them rather than leave one open over a region that recomposed.
  const layoutMode = useAppSelector(selectLayoutMode)
  const [lastLayoutMode, setLastLayoutMode] = useState(layoutMode)
  if (layoutMode !== lastLayoutMode) {
    setLastLayoutMode(layoutMode)
    setExpandedFoldMenuNodeId(null)
    setExpandedCardOptionsNodeId(null)
  }

  // A11b: the tree-level polite announcement, which outlives any one panel.
  // Emptied first and written on the next frame, so a repeat is spoken again.
  const [treeAnnouncement, setTreeAnnouncement] = useState('')
  const treeAnnouncementFrameRef = useRef<number | null>(null)
  const announceInTree = useCallback((text: string) => {
    if (treeAnnouncementFrameRef.current !== null) window.cancelAnimationFrame(treeAnnouncementFrameRef.current)
    setTreeAnnouncement('')
    treeAnnouncementFrameRef.current = window.requestAnimationFrame(() => {
      treeAnnouncementFrameRef.current = null
      setTreeAnnouncement(text)
    })
  }, [])
  useEffect(
    () => () => {
      if (treeAnnouncementFrameRef.current !== null) window.cancelAnimationFrame(treeAnnouncementFrameRef.current)
    },
    [],
  )

  // Read at call time, not from a render: approve can settle after the panel
  // that started it has gone, holding that render's callbacks.
  const store = useStore<RootState>()
  /**
   * A11b — resume after an approved merge (spec "Resume"): open the parent the
   * way "Back to parent" does, with its panel asked to take focus and its
   * merge event marked. Only while the branch is still the open node; `isInTree`
   * says whether a node can be opened.
   */
  const resumeAfterMerge = useCallback(
    (request: MergeResumeRequest, isInTree: (nodeId: string) => boolean): MergeResumeResult => {
      if (selectOpenNodeId(store.getState()) !== request.childNodeId) {
        return 'stayed'
      }
      if (request.parentNodeId === null || !isInTree(request.parentNodeId)) {
        return 'no-parent'
      }
      setMergeArrival({
        parentNodeId: request.parentNodeId,
        childNodeId: request.childNodeId,
        mergeEventMessageId: request.mergeEventMessageId,
        branchTitle: request.branchTitle,
      })
      setPanelFocusRequestNodeId(request.parentNodeId)
      dispatch(setOpenNodeId(request.parentNodeId))
      return 'resumed'
    },
    [store, dispatch],
  )
  const [foldedNodeIds, setFoldedNodeIds] = useState<Record<string, boolean>>({})

  // A11a: the parent card's branch-being-created mark. Set on confirm, ended by
  // the child reaching the layout (derived by the view), a failure, or the
  // timeout — never by the mutation settling, because a success opens the
  // child and unmounts the panel the mutation lives in. Each reply's follow-up
  // menu has its own mutation, so requests can overlap: each start gets a token
  // and a failure ends only its own request.
  const [branchPending, setBranchPending] = useState<BranchPending | null>(null)
  const branchPendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const branchRequestTokenRef = useRef(0)
  // The pending entry as last committed, for a branch success to read at call
  // time: the success callback is the one captured when the request started.
  const branchPendingRef = useRef(branchPending)
  useLayoutEffect(() => {
    branchPendingRef.current = branchPending
  }, [branchPending])

  const clearBranchPendingTimer = useCallback(() => {
    if (branchPendingTimerRef.current !== null) {
      clearTimeout(branchPendingTimerRef.current)
      branchPendingTimerRef.current = null
    }
  }, [])

  // Branching happens from one of the open node's own replies, so the open
  // node is the parent. A start from another parent replaces the entry. The
  // timeout is one fallback for the whole mark, restarted by every start.
  const startBranchPending = useCallback((): number | null => {
    if (openNodeId === null) {
      return null
    }

    branchRequestTokenRef.current += 1
    const token = branchRequestTokenRef.current
    setBranchPending((current) =>
      current && current.parentNodeId === openNodeId
        ? { ...current, requestTokens: [...current.requestTokens, token] }
        : { parentNodeId: openNodeId, requestTokens: [token], childNodeIds: [] },
    )
    clearBranchPendingTimer()
    branchPendingTimerRef.current = setTimeout(() => {
      branchPendingTimerRef.current = null
      setBranchPending(null)
    }, BRANCH_PENDING_TIMEOUT_MS)
    return token
  }, [openNodeId, clearBranchPendingTimer])

  // A success reports only the child it created, so it ends the oldest request
  // in flight (see openConversationWithBranchFollowup). Requests from one parent
  // are interchangeable for the mark, so a failure whose own token a success
  // already took ends the oldest one left instead.
  const failBranchPending = useCallback((token: number | null) => {
    if (token === null) {
      return
    }

    setBranchPending((current) => {
      if (!current || current.requestTokens.length === 0) {
        return current
      }

      const ended = current.requestTokens.includes(token) ? token : current.requestTokens[0]
      const requestTokens = current.requestTokens.filter((candidate) => candidate !== ended)
      return requestTokens.length === 0 && current.childNodeIds.length === 0
        ? null
        : { ...current, requestTokens }
    })
  }, [])

  // The fallback has nothing left to end once every request has.
  useEffect(() => {
    if (branchPending === null) {
      clearBranchPendingTimer()
    }
  }, [branchPending, clearBranchPendingTimer])

  useEffect(() => clearBranchPendingTimer, [clearBranchPendingTimer])

  const requestPanelFocus = useCallback((nodeId: string) => {
    setPanelFocusRequestNodeId(nodeId)
  }, [])

  const consumePanelFocusRequest = useCallback(() => {
    setPanelFocusRequestNodeId(null)
  }, [])

  // A12a spec §10 (L4): a docked panel leaves the tree one card column — at
  // 1024 with the sidebar open, a 736 px canvas caps it at 400 px. A container
  // that cannot hold a card column beside the narrowest panel is below `lg`,
  // where the panel fills its own region and ignores widths, so it is not capped.
  // Fullscreen is not docked: it still takes the whole container.
  const minTreeWidth = MIN_TREE_WIDTH_REM * useRootFontSize()
  const dockedMaxWidth =
    containerWidth - minTreeWidth >= MIN_PANEL_WIDTH ? containerWidth - minTreeWidth : containerWidth

  const clampPanelWidth = (candidate: number) => {
    if (!containerWidth) {
      return candidate
    }

    const bounded = Math.min(candidate, dockedMaxWidth)
    return Math.max(Math.min(MIN_PANEL_WIDTH, containerWidth), bounded)
  }

  const clearMenus = () => {
    setExpandedFoldMenuNodeId(null)
    setExpandedCardOptionsNodeId(null)
  }

  const foldNode = (nodeId: string) => {
    setFoldedNodeIds((current) => {
      if (current[nodeId]) {
        return current
      }

      return { ...current, [nodeId]: true }
    })
    clearMenus()
  }

  const unfoldNode = (nodeId: string) => {
    setFoldedNodeIds((current) => {
      if (current[nodeId] === false) {
        return current
      }

      return { ...current, [nodeId]: false }
    })
  }

  // A11a: auto-follow reveals a hidden target by unfolding it and its folded
  // ancestors in one write. Each is an explicit unfold, the same as choosing it
  // from the "N+" menu, so it stays unfolded until the user folds it again.
  const unfoldNodes = (nodeIds: string[]) => {
    setFoldedNodeIds((current) =>
      nodeIds.every((nodeId) => current[nodeId] === false)
        ? current
        : { ...current, ...Object.fromEntries(nodeIds.map((nodeId) => [nodeId, false])) },
    )
  }

  const openConversation = (nodeId: string) => {
    dispatch(setOpenNodeId(nodeId))
    setPendingBootstrap(null)
    clearMenus()
    setConversationPanelFullscreen(false)
  }

  // A success ends the oldest request in flight and records its child, so the
  // parent's mark clears once the child reaches the tree layout.
  const recordBranchChild = (nodeId: string) => {
    setBranchPending((current) =>
      current && current.requestTokens.length > 0
        ? {
            ...current,
            requestTokens: current.requestTokens.slice(1),
            childNodeIds: [...current.childNodeIds, nodeId],
          }
        : current,
    )
  }

  const openConversationWithBranchFollowup = (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => {
    // A12a spec §11 (H1, R2-14): a branch that lands after the user left does
    // not pull them back. Read at call time — this callback can be the one
    // captured when the request started. The parent is the pending entry's,
    // else the node open when this callback was made. Left: another node is
    // open, or the conversation is off screen (a narrow user back in the tree
    // or the list; a closed panel). Then only the mark is resolved: no open,
    // no bootstrap overlay, no focus request.
    // The parent is never another one's (A12a R2-26): this runs from the branch
    // mutation's per-call `onSuccess` (`AssistantMessageAnnotations.tsx`), which
    // TanStack Query skips once its observer unmounts, and the panel is keyed
    // per node, so a second parent's branch cannot start while the first's
    // callback is live. Moving the success to a hook-level `onSuccess` would
    // break that; record the parent per request token first.
    const state = store.getState()
    const parentNodeId = branchPendingRef.current?.parentNodeId ?? openNodeId
    if (selectOpenNodeId(state) !== parentNodeId || !selectIsConversationVisible(state)) {
      recordBranchChild(nodeId)
      return
    }

    dispatch(setOpenNodeId(nodeId))
    setPendingBootstrap({ nodeId, bootstrap: branchFollowupBootstrap })
    // The branch was confirmed in the follow-up menu, which unmounts with the
    // parent's panel: focus goes to the child's panel when it opens.
    setPanelFocusRequestNodeId(nodeId)
    recordBranchChild(nodeId)
    clearMenus()
    setConversationPanelFullscreen(false)
  }

  const closeConversation = () => {
    dispatch(setOpenNodeId(null))
    setPendingBootstrap(null)
  }

  // A resize — pointer drag or the separator's arrow keys — is a docked width:
  // it leaves fullscreen, whose width follows the container, not the store.
  const handlePanelResize = (nextWidth: number) => {
    setConversationPanelWidth(clampPanelWidth(nextWidth))
    setConversationPanelFullscreen(false)
  }

  const resetPanelToDefault = () => {
    setConversationPanelWidth(clampPanelWidth(DEFAULT_PANEL_WIDTH))
    setConversationPanelFullscreen(false)
  }

  const expandToFullscreen = () => {
    if (containerWidth) {
      setConversationPanelWidth(clampPanelWidth(containerWidth))
    }
    setConversationPanelFullscreen(true)
  }

  // Read from the docked width as rendered, so a stored width above the cap
  // does not report a 400 px panel as fullscreen (A12a, L4).
  const isPanelNearFullscreen =
    containerWidth > 0 && clampPanelWidth(conversationPanelWidth) >= containerWidth * 0.8
  const isPanelFullscreenLike = conversationPanelFullscreen || isPanelNearFullscreen

  // An open never writes the clamped width back (A12a, L3): at a narrow width it
  // would overwrite the user's docked choice with the screen's width.
  // The stored width is what the user chose; the rendered width is clamped to
  // the container as it is now. The panel is a non-shrinking sibling of the
  // canvas, so a width chosen on a wide window must not overflow a narrower
  // one — and widening the window again restores the choice.
  const panelWidth = conversationPanelFullscreen
    ? containerWidth || conversationPanelWidth
    : clampPanelWidth(conversationPanelWidth)

  // The separator's announced range (A10): the clamp's own bounds, the docked
  // cap included (A12a, L4), widened to include the current width so the value
  // never sits outside its range — fullscreen's whole width included, and
  // before the container is measured, the width is the only bound known.
  const panelWidthMin = Math.min(
    containerWidth ? Math.min(MIN_PANEL_WIDTH, containerWidth) : MIN_PANEL_WIDTH,
    panelWidth,
  )
  const panelWidthMax = Math.max(dockedMaxWidth, panelWidth)

  const togglePanelFullScreen = () => {
    if (isPanelFullscreenLike) {
      resetPanelToDefault()
      return
    }

    expandToFullscreen()
  }

  const onCardOptionsOpenChange = (nodeId: string, nextOpen: boolean) => {
    if (nextOpen) {
      setExpandedFoldMenuNodeId(null)
    }
    setExpandedCardOptionsNodeId(nextOpen ? nodeId : null)
  }

  const onFoldedMenuOpenChange = (nodeId: string, nextOpen: boolean) => {
    if (nextOpen) {
      setExpandedCardOptionsNodeId(null)
    }
    setExpandedFoldMenuNodeId(nextOpen ? nodeId : null)
  }

  const focusNode = useCallback((nodeId: string) => {
    setFocusedNodeId(nodeId)
  }, [])

  return {
    foldedNodeIds,
    expandedFoldMenuNodeId,
    expandedCardOptionsNodeId,
    conversationTarget,
    conversationNodeId: conversationTarget?.nodeId ?? null,
    conversationPanelWidth,
    conversationPanelFullscreen,
    isPanelFullscreenLike,
    panelWidth,
    panelWidthMin,
    panelWidthMax,
    foldNode,
    unfoldNode,
    unfoldNodes,
    openConversation,
    openConversationWithBranchFollowup,
    closeConversation,
    handlePanelResize,
    togglePanelFullScreen,
    onCardOptionsOpenChange,
    onFoldedMenuOpenChange,
    clearMenus,
    focusedNodeId,
    focusNode,
    branchPending,
    startBranchPending,
    failBranchPending,
    panelFocusRequestNodeId,
    requestPanelFocus,
    consumePanelFocusRequest,
    mergeArrival,
    resumeAfterMerge,
    treeAnnouncement,
    announceInTree,
  }
}
