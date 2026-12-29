import { createContext, useContext } from 'react'
import type { ProposalCardGate } from './mergeFlowState'

/**
 * A11b: what the conversation panel gives the pending proposal card. Flow
 * outcomes live in the panel, because the card can unmount on the refresh
 * they trigger (spec "Conflict recovery"). Provided by the panel around its
 * message list, so the list itself carries none of it.
 */
export type MergeReview = {
  /** What the panel allows the card's actions (`deriveMergeFlow().card`). */
  gate: ProposalCardGate
  /** The parent's title, for the consequence line; null when it is not in the tree. */
  parentTitle: string | null
  /** Writes a card outcome (S12) into the panel's polite merge region. */
  announce: (text: string) => void
  /** S15: `INVALID_PROPOSAL` from approve or revise; the panel refreshes to the server's state. */
  onProposalChanged: () => Promise<void>
  /** S8 after a revision: the new proposal, for focus and "Proposal ready". */
  onRevised: (proposalMessageId: string) => Promise<void>
  /** Approved: the merge event written to the parent, which resume marks (S17). */
  onApproved: (parentMessageId: string) => Promise<void>
  /** The merged marker's "Go to parent": the parent, at the merged conclusion. Null with no parent in the tree. */
  onGoToParent: (() => void) | null
}

const NO_REVIEW: MergeReview = {
  gate: { state: 'enabled' },
  parentTitle: null,
  announce: () => {},
  onProposalChanged: async () => {},
  onRevised: async () => {},
  onApproved: async () => {},
  onGoToParent: null,
}

export const MergeReviewContext = createContext<MergeReview>(NO_REVIEW)

export const useMergeReview = () => useContext(MergeReviewContext)
