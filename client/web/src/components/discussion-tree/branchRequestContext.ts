import { createContext, useContext } from 'react'

/**
 * A11a — carries the start and failure of a branch request from the follow-up
 * menu, deep inside the annotation layer, up to the tree's UI-state hook, which
 * marks the parent card while the branch is being created. Success needs no
 * signal here: the new child's own arrival in the tree layout clears the mark.
 */
export type BranchRequestSignals = {
  /** The follow-up menu's Branch action was confirmed. */
  branchRequestStarted: () => void
  /** The branch request failed; the failure itself surfaces where it happened. */
  branchRequestFailed: () => void
}

const noop = () => {}

// No-ops by default, so a conversation rendered outside the tree (the e2e
// harnesses) branches exactly as before and marks nothing.
export const BranchRequestContext = createContext<BranchRequestSignals>({
  branchRequestStarted: noop,
  branchRequestFailed: noop,
})

export const useBranchRequest = (): BranchRequestSignals => useContext(BranchRequestContext)
