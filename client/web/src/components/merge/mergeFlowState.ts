// A11c — the merge flow as one pure function. The panel, its header and (from
// A11b) the proposal card render from what it returns, so the spec's
// state/action matrix (A11b-spec.md, S1–S19) is executable: its table test
// grows by slice. Rules are checked in the spec's order and the first match
// wins.

export type MergeProposalFact = 'none' | 'pending' | 'approved'

/** A merge request this panel started and is still waiting on. */
export type MergeInFlight = 'initiate' | 'cancel'

/** How the last merge request this panel made ended; cleared when the next one starts. */
export type MergeOutcome = 'proposal_ready' | 'generation_failed' | 'cancelled' | 'cancel_failed' | 'already_merged'

export type MergeFlowInput = {
  isRoot: boolean
  isMerged: boolean
  /** The node's conversation holds its branch event: the condition approve checks on the server. */
  hasBranchOrigin: boolean
  isLoadingMessages: boolean
  /** `isSendingMessage || isGeneratingResponse`: stream phase `sending` or `generating`, never the terminal `done`/`error`. */
  isReplyInFlight: boolean
  proposal: MergeProposalFact
  inFlight: MergeInFlight | null
  lastOutcome: MergeOutcome | null
}

/**
 * One merge control. Disabled and busy controls stay rendered and focusable
 * (`aria-disabled`, never native `disabled`); `reason` is shown and linked as
 * the control's description, `label` replaces its visible text.
 */
export type MergeControl =
  | { state: 'absent' }
  | { state: 'enabled' }
  | { state: 'disabled'; reason: string }
  | { state: 'busy'; label: string }

/**
 * The merge entry in the panel's visible status line. That line is never a
 * live region; `politeness` says which of the panel's two merge regions, if
 * any, carries the same text when it appears. Starts and the elapsed counter
 * are silent.
 */
export type MergeStatus = {
  text: string
  location: 'panel'
  politeness: 'silent' | 'polite' | 'assertive'
}

/** Whether a send is refused because of the merge flow; a refusal is announced assertively. */
export type MergeSendGate = { state: 'allowed' } | { state: 'blocked'; reason: string }

export type MergeFlow = {
  merge: MergeControl
  cancel: MergeControl
  status: MergeStatus | null
  send: MergeSendGate
}

export const MERGE_FLOW_TEXT = {
  generatingLabel: 'Generating…',
  cancellingLabel: 'Cancelling…',
  loading: 'Loading conversation…',
  noBranchOrigin: "This branch has no recorded branch point, so it can't be merged.",
  replyInFlight: 'Available when the reply finishes.',
  generating: 'Generating merge proposal',
  cancelling: 'Cancelling merge',
  proposalReady: 'Proposal ready',
  generationFailed: "Couldn't generate a proposal. Try again.",
  cancelled: 'Merge cancelled',
  cancelFailed: "Couldn't cancel the merge. Try again.",
  alreadyMerged: 'This branch was already merged.',
  sendBlockedGenerating: 'A merge proposal is being generated. Wait for it to finish.',
  sendBlockedPending: 'A merge proposal is pending. Approve it, edit or reject it, or cancel the merge first.',
  sendBlockedMerged: 'This node has been merged and is read-only.',
} as const

/** What the panel shows and announces (politely) for each outcome. */
export const MERGE_OUTCOME_TEXT: Record<MergeOutcome, string> = {
  proposal_ready: MERGE_FLOW_TEXT.proposalReady,
  generation_failed: MERGE_FLOW_TEXT.generationFailed,
  cancelled: MERGE_FLOW_TEXT.cancelled,
  cancel_failed: MERGE_FLOW_TEXT.cancelFailed,
  already_merged: MERGE_FLOW_TEXT.alreadyMerged,
}

const ABSENT: MergeControl = { state: 'absent' }
const ENABLED: MergeControl = { state: 'enabled' }

/** Merged as far as this panel knows: by the node list, or by a `NODE_IS_MERGED` the node list has not caught up with (S16). */
const isReadOnly = (input: MergeFlowInput) => input.isMerged || input.lastOutcome === 'already_merged'

const deriveMergeControl = (input: MergeFlowInput): MergeControl => {
  // S1: a control that can never act is noise.
  if (input.isRoot) return ABSENT
  // S16, S18: the read-only banner says why.
  if (isReadOnly(input)) return ABSENT
  // S8: the proposal card and Cancel merge take its place.
  if (input.proposal === 'pending') return ABSENT
  // S6
  if (input.inFlight === 'initiate') return { state: 'busy', label: MERGE_FLOW_TEXT.generatingLabel }
  // S3: before the branch event can be seen, so a loading branch never reads as unmergeable.
  if (input.isLoadingMessages) return { state: 'disabled', reason: MERGE_FLOW_TEXT.loading }
  // S2
  if (!input.hasBranchOrigin) return { state: 'disabled', reason: MERGE_FLOW_TEXT.noBranchOrigin }
  // S4
  if (input.isReplyInFlight) return { state: 'disabled', reason: MERGE_FLOW_TEXT.replyInFlight }
  // S5, and S7: a failed generation leaves Merge ready to retry.
  return ENABLED
}

const deriveCancelControl = (input: MergeFlowInput): MergeControl => {
  if (input.isRoot || isReadOnly(input) || input.proposal !== 'pending') return ABSENT
  // S13: busy, so a second activation is refused.
  if (input.inFlight === 'cancel') return { state: 'busy', label: MERGE_FLOW_TEXT.cancellingLabel }
  // S8, and S14: a failed cancel leaves it ready to retry.
  return ENABLED
}

const deriveStatus = (input: MergeFlowInput): MergeStatus | null => {
  // A request in flight outranks the last outcome, so a stale failure never covers a retry.
  if (input.inFlight === 'initiate') return { text: MERGE_FLOW_TEXT.generating, location: 'panel', politeness: 'silent' }
  if (input.inFlight === 'cancel') return { text: MERGE_FLOW_TEXT.cancelling, location: 'panel', politeness: 'silent' }
  if (input.lastOutcome) return { text: MERGE_OUTCOME_TEXT[input.lastOutcome], location: 'panel', politeness: 'polite' }
  return null
}

const deriveSendGate = (input: MergeFlowInput): MergeSendGate => {
  if (isReadOnly(input)) return { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedMerged }
  // The card is on screen, so it names the way out, even if the request that made it has not settled.
  if (input.proposal === 'pending') return { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedPending }
  if (input.inFlight === 'initiate') return { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedGenerating }
  return { state: 'allowed' }
}

export const deriveMergeFlow = (input: MergeFlowInput): MergeFlow => ({
  merge: deriveMergeControl(input),
  cancel: deriveCancelControl(input),
  status: deriveStatus(input),
  send: deriveSendGate(input),
})

/** The id of a pending proposal card, so the panel can move focus to it once it renders (S8). */
export const mergeProposalCardId = (messageId: string) => `merge-proposal-${messageId}`
