import { createContext, useContext, useEffect, type RefObject } from 'react'
import type { MergeArrival, MergeResumeRequest, MergeResumeResult } from './hooks/useDiscussionTreeUiState'

/**
 * A11a — signals between the open conversation panel and the tree's UI-state
 * hook, which owns the open node and the parent card's marks.
 *
 * The branch request: the follow-up menu, deep inside the annotation layer,
 * reports a confirmed branch and a failed one, so the parent card is marked
 * while the branch is being created. Each confirm gets a token, so one reply's
 * failure does not end another reply's request still in flight. Success needs
 * no signal here: the new child's own arrival in the tree layout clears the mark.
 *
 * The panel focus request: a node change made from inside the panel ("Back to
 * parent", a created branch) remounts the panel, and the control that made it
 * goes with it. The request asks that the next panel to open take DOM focus,
 * so a keyboard user lands in the new conversation instead of on `<body>`. It
 * is one-shot and names its node: opens from the tree or the Outline never set
 * it, and any open of another node drops it.
 *
 * A11b — resume after an approved merge: the panel asks the tree to open the
 * parent (`resumeAfterMerge`), the parent's panel reads which merge event to
 * mark (`mergeArrival`), and the arrival is announced from a region the tree
 * view renders outside every panel (`announceInTree`), so it survives the swap.
 */
export type BranchRequestSignals = {
  /**
   * The follow-up menu's Branch action was confirmed. Returns the request's
   * token (null when nothing is marked), which its failure hands back.
   */
  branchRequestStarted: () => number | null
  /** That branch request failed; the failure itself surfaces where it happened. */
  branchRequestFailed: (token: number | null) => void
  /** Ask that the panel for `nodeId` take focus when it opens. */
  requestPanelFocus: (nodeId: string) => void
  /** The node whose panel should take focus when it opens, or null. */
  panelFocusRequestNodeId: string | null
  /** The panel took focus: the request is spent. */
  panelFocusRequestConsumed: () => void
  /** Approve succeeded: open the parent, unless the user already left the branch or the parent is not in the tree. */
  resumeAfterMerge: (request: MergeResumeRequest) => MergeResumeResult
  /** The merge just brought back into the open parent, or null. */
  mergeArrival: MergeArrival | null
  /** Writes `text` into the tree-level polite region. */
  announceInTree: (text: string) => void
}

const noop = () => {}

// No-ops by default, so a conversation rendered outside the tree (the e2e
// harnesses) branches exactly as before, marks nothing and moves no focus.
// Outside the tree there is no parent to open, so resume never moves.
export const BranchRequestContext = createContext<BranchRequestSignals>({
  branchRequestStarted: () => null,
  branchRequestFailed: noop,
  requestPanelFocus: noop,
  panelFocusRequestNodeId: null,
  panelFocusRequestConsumed: noop,
  resumeAfterMerge: () => 'no-parent',
  mergeArrival: null,
  announceInTree: noop,
})

export const useBranchRequest = (): BranchRequestSignals => useContext(BranchRequestContext)

/**
 * The panel's side of the focus request: when a request names this panel's
 * node, focus the panel's root without scrolling, then spend the request.
 */
export const usePanelFocusRequest = (nodeId: string, panelRef: RefObject<HTMLElement | null>) => {
  const { panelFocusRequestNodeId, panelFocusRequestConsumed } = useBranchRequest()

  useEffect(() => {
    if (panelFocusRequestNodeId !== nodeId) {
      return
    }

    panelRef.current?.focus({ preventScroll: true })
    panelFocusRequestConsumed()
  }, [nodeId, panelFocusRequestNodeId, panelFocusRequestConsumed, panelRef])
}
