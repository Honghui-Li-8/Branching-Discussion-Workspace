// A11c — the merge flow as one pure function. The panel, its header and (from
// A11b) the proposal card render from what it returns, so the spec's
// state/action matrix (A11b-spec.md, S1–S19) is executable: its table test
// grows by slice. Rules are checked in the spec's order and the first match
// wins.

export type MergeProposalFact = 'none' | 'pending' | 'approved'

/**
 * A merge request this panel started and is still waiting on. `review` is one
 * of the proposal card's actions (approve, save an edit, revise); the card
 * knows which, and names it in the status line.
 */
export type MergeInFlight = 'initiate' | 'cancel' | 'review'

/** How the last merge request this panel made ended; cleared when the next one starts. */
export type MergeOutcome =
  | 'proposal_ready'
  | 'generation_failed'
  | 'cancelled'
  | 'cancel_failed'
  | 'already_merged'
  | 'proposal_changed'
  /** S17's fallback: approved, but the parent is not in the tree, so the branch stays open. */
  | 'parent_missing'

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
 * the control's description, `label` replaces its visible text. A control
 * held back only while another merge action runs has no reason of its own:
 * the busy control and the status line already say what is happening.
 */
export type MergeControl =
  | { state: 'absent' }
  | { state: 'enabled' }
  | { state: 'disabled'; reason?: string }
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

/**
 * What the panel allows the pending proposal card's actions (Approve and
 * bring back, Edit, Request revision). `busy`: one of them is in flight, and the card
 * knows which. The card combines this with its own mode and fields
 * (`deriveProposalCard`).
 */
export type ProposalCardGate =
  | { state: 'absent' }
  | { state: 'enabled' }
  | { state: 'disabled'; reason?: string }
  | { state: 'busy' }

export type MergeFlow = {
  merge: MergeControl
  cancel: MergeControl
  card: ProposalCardGate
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
  sendBlockedPending: 'A merge proposal is pending. Approve it, edit it, request a revision, or cancel the merge first.',
  sendBlockedMerged: 'This branch has been merged. No new messages here; you can still branch from a reply.',
  proposalChanged: 'This proposal changed. Showing the current state.',
  // A11b: the proposal card (S8–S12). The three start labels are the status line's.
  approving: 'Approving merge',
  savingEdit: 'Saving edit',
  revising: 'Revising proposal',
  approvingLabel: 'Approving…',
  savingLabel: 'Saving…',
  revisingLabel: 'Revising…',
  emptyConclusion: 'Conclusion cannot be empty.',
  emptyRevision: 'Write what should be changed first.',
  approveFailed: "Couldn't approve. Try again.",
  reviseFailed: "Couldn't revise. Try again.",
  // A11b: resume (S17).
  parentMissing: "Merged. The parent couldn't be opened from here.",
} as const

/** What the panel shows and announces (politely) for each outcome. */
export const MERGE_OUTCOME_TEXT: Record<MergeOutcome, string> = {
  proposal_ready: MERGE_FLOW_TEXT.proposalReady,
  generation_failed: MERGE_FLOW_TEXT.generationFailed,
  cancelled: MERGE_FLOW_TEXT.cancelled,
  cancel_failed: MERGE_FLOW_TEXT.cancelFailed,
  already_merged: MERGE_FLOW_TEXT.alreadyMerged,
  proposal_changed: MERGE_FLOW_TEXT.proposalChanged,
  parent_missing: MERGE_FLOW_TEXT.parentMissing,
}

const ABSENT: MergeControl = { state: 'absent' }
const ENABLED: MergeControl = { state: 'enabled' }

/**
 * Merged as far as this panel knows: by the node list, or by an outcome the
 * node list has not caught up with — `NODE_IS_MERGED` (S16) or this panel's
 * own approval with no parent to open (S17's fallback).
 */
export const isMergedOutcome = (outcome: MergeOutcome | null) =>
  outcome === 'already_merged' || outcome === 'parent_missing'
const isReadOnly = (input: MergeFlowInput) => input.isMerged || isMergedOutcome(input.lastOutcome)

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
  // S11: held while a card action runs, so the two cannot race on the proposal.
  if (input.inFlight === 'review') return { state: 'disabled' }
  // S8, and S14: a failed cancel leaves it ready to retry.
  return ENABLED
}

const deriveCardGate = (input: MergeFlowInput): ProposalCardGate => {
  if (input.isRoot || isReadOnly(input) || input.proposal !== 'pending') return { state: 'absent' }
  // S11: the card's own action; the card shows which one is busy.
  if (input.inFlight === 'review') return { state: 'busy' }
  // S8b: approve can never succeed here, so a revision would only spend a
  // generation; Cancel merge is the way out. The reason outlives a cancel in flight.
  if (!input.hasBranchOrigin) return { state: 'disabled', reason: MERGE_FLOW_TEXT.noBranchOrigin }
  // S13 (A11c review M1): a cancel in flight may remove the proposal under the card.
  if (input.inFlight !== null) return { state: 'disabled' }
  return { state: 'enabled' }
}

const deriveStatus = (input: MergeFlowInput): MergeStatus | null => {
  // A request in flight outranks the last outcome, so a stale failure never covers a retry.
  if (input.inFlight === 'initiate') return { text: MERGE_FLOW_TEXT.generating, location: 'panel', politeness: 'silent' }
  if (input.inFlight === 'cancel') return { text: MERGE_FLOW_TEXT.cancelling, location: 'panel', politeness: 'silent' }
  // S11: the card names its action in the status line ("Approving merge"), silently.
  if (input.inFlight === 'review') return null
  // A11c review L3: a proposal that exists after all makes "Try again" wrong; there is no Merge to try with.
  if (input.lastOutcome === 'generation_failed' && input.proposal === 'pending') return null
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
  card: deriveCardGate(input),
  status: deriveStatus(input),
  send: deriveSendGate(input),
})

// ─── The proposal card (A11b, S8–S12) ──────────────────────────────────────

/** Which face the pending card shows: the proposal, the edit form or the revision form. */
export type ProposalCardMode = 'pending' | 'editing' | 'rejecting'

/** A card action that sends a request. Saving an edit and requesting a revision both revise the proposal. */
export type ProposalCardAction = 'approve' | 'edit' | 'revise'

/** Why the card's last request did not apply; cleared when the next one starts or the mode changes. */
export type ProposalCardFailure = 'approve' | 'revise' | 'empty_conclusion'

export type ProposalCardInput = {
  gate: ProposalCardGate
  mode: ProposalCardMode
  /** The card's own request in flight. */
  acting: ProposalCardAction | null
  /** The open form's field is empty once trimmed. */
  isDraftEmpty: boolean
  failure: ProposalCardFailure | null
}

export type ProposalCard = {
  approve: MergeControl
  edit: MergeControl
  reject: MergeControl
  confirmEdit: MergeControl
  discardEdit: MergeControl
  submitRevision: MergeControl
  cancelRevision: MergeControl
  /** Inline validation for the open form's field: not announced (spec "One status location per state"). */
  validation: string | null
  /** A retriable failure, shown on the card and announced politely (S12). */
  failure: string | null
}

const HELD: MergeControl = { state: 'disabled' }

/**
 * The card's actions in one place (spec availability grid, S8–S13). The
 * card's own request outranks the panel's gate: the acting button is busy and
 * every other action waits (S11). Leaving a form never sends anything, so
 * Discard edit and Cancel stay available under a disabled gate.
 */
export const deriveProposalCard = ({ gate, mode, acting, isDraftEmpty, failure }: ProposalCardInput): ProposalCard => {
  const busy = (action: ProposalCardAction, label: string): MergeControl =>
    acting === action ? { state: 'busy', label } : HELD
  const blocked: MergeControl | null =
    gate.state === 'disabled' ? { state: 'disabled', ...(gate.reason ? { reason: gate.reason } : {}) } : gate.state === 'busy' ? HELD : null
  const send = (action: ProposalCardAction, label: string, emptyReason?: string): MergeControl => {
    if (acting) return busy(action, label)
    if (blocked) return blocked
    if (emptyReason && isDraftEmpty) return { state: 'disabled', reason: emptyReason }
    return ENABLED
  }
  const leave: MergeControl = acting ? HELD : ENABLED

  const card: ProposalCard = {
    approve: ABSENT,
    edit: ABSENT,
    reject: ABSENT,
    confirmEdit: ABSENT,
    discardEdit: ABSENT,
    submitRevision: ABSENT,
    cancelRevision: ABSENT,
    validation: null,
    failure: null,
  }
  if (gate.state === 'absent') return card

  if (mode === 'pending') {
    card.approve = send('approve', MERGE_FLOW_TEXT.approvingLabel)
    // Edit and Request revision (`reject`) only open a form; they wait on the same things a request does.
    card.edit = acting ? HELD : (blocked ?? ENABLED)
    card.reject = acting ? HELD : (blocked ?? ENABLED)
    if (failure === 'approve') card.failure = MERGE_FLOW_TEXT.approveFailed
    return card
  }

  if (mode === 'editing') {
    card.confirmEdit = send('edit', MERGE_FLOW_TEXT.savingLabel, MERGE_FLOW_TEXT.emptyConclusion)
    card.discardEdit = leave
    if (isDraftEmpty || failure === 'empty_conclusion') card.validation = MERGE_FLOW_TEXT.emptyConclusion
    if (failure === 'revise') card.failure = MERGE_FLOW_TEXT.reviseFailed
    return card
  }

  card.submitRevision = send('revise', MERGE_FLOW_TEXT.revisingLabel, MERGE_FLOW_TEXT.emptyRevision)
  card.cancelRevision = leave
  if (isDraftEmpty) card.validation = MERGE_FLOW_TEXT.emptyRevision
  if (failure === 'revise') card.failure = MERGE_FLOW_TEXT.reviseFailed
  return card
}

/**
 * The attributes a merge control renders with: focusable whatever its state,
 * `aria-disabled` (and `aria-busy`) instead of native `disabled`, its reason
 * linked as its description, and activation ignored unless enabled.
 */
export const mergeControlProps = (control: MergeControl, reasonId: string, onActivate?: () => void) => ({
  ...mergeControlAria(control, reasonId),
  onClick: control.state === 'enabled' ? onActivate : undefined,
})

/** `mergeControlProps` without the handler, for a caller that wires `onClick` itself. */
export const mergeControlAria = (control: MergeControl, reasonId: string) => ({
  'aria-disabled': control.state === 'disabled' || control.state === 'busy' || undefined,
  'aria-busy': control.state === 'busy' || undefined,
  'aria-describedby': control.state === 'disabled' && control.reason ? reasonId : undefined,
})

/** The id of a pending proposal card, so the panel can move focus to it once it renders (S8). */
export const mergeProposalCardId = (messageId: string) => `merge-proposal-${messageId}`
