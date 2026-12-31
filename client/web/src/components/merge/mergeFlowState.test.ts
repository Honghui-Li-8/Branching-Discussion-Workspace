import { describe, expect, test } from '@jest/globals'
import {
  MERGE_FLOW_TEXT,
  deriveMergeFlow,
  deriveProposalCard,
  type MergeFlow,
  type MergeFlowInput,
  type ProposalCard,
  type ProposalCardInput,
} from './mergeFlowState'

/** S5: an app-created branch, loaded, idle, nothing proposed. Each row changes only what its state needs. */
const IDLE_BRANCH: MergeFlowInput = {
  isRoot: false,
  isMerged: false,
  hasBranchOrigin: true,
  isLoadingMessages: false,
  isReplyInFlight: false,
  proposal: 'none',
  inFlight: null,
  lastOutcome: null,
}

const absent = { state: 'absent' } as const
const enabled = { state: 'enabled' } as const
const disabled = (reason: string) => ({ state: 'disabled', reason }) as const
const busy = (label: string) => ({ state: 'busy', label }) as const
const allowed = { state: 'allowed' } as const
const blocked = (reason: string) => ({ state: 'blocked', reason }) as const
const silent = (text: string) => ({ text, location: 'panel', politeness: 'silent' }) as const
const polite = (text: string) => ({ text, location: 'panel', politeness: 'polite' }) as const
const T = MERGE_FLOW_TEXT
/** The card's gate when no proposal is pending: there is no card to act on. */
const noCard = { state: 'absent' } as const
const cardEnabled = { state: 'enabled' } as const

// The spec's state/action matrix (A11b-spec.md), one row per state. A11c's
// rows first; later slices add theirs.
const MATRIX: Array<[string, Partial<MergeFlowInput>, MergeFlow]> = [
  ['S1 root', { isRoot: true, hasBranchOrigin: false }, { merge: absent, cancel: absent, card: noCard, status: null, send: allowed }],
  [
    'S2 no branch origin',
    { hasBranchOrigin: false },
    { merge: disabled(T.noBranchOrigin), cancel: absent, card: noCard, status: null, send: allowed },
  ],
  [
    'S3 messages loading',
    { isLoadingMessages: true, hasBranchOrigin: false },
    { merge: disabled(T.loading), cancel: absent, card: noCard, status: null, send: allowed },
  ],
  [
    'S4 reply in flight',
    { isReplyInFlight: true },
    { merge: disabled(T.replyInFlight), cancel: absent, card: noCard, status: null, send: allowed },
  ],
  ['S5 idle, mergeable', {}, { merge: enabled, cancel: absent, card: noCard, status: null, send: allowed }],
  [
    'S6 generating',
    { inFlight: 'initiate' },
    {
      merge: busy(T.generatingLabel),
      cancel: absent,
      card: noCard,
      status: silent(T.generating),
      send: blocked(T.sendBlockedGenerating),
    },
  ],
  [
    'S7 generation failed',
    { lastOutcome: 'generation_failed' },
    { merge: enabled, cancel: absent, card: noCard, status: polite(T.generationFailed), send: allowed },
  ],
  [
    'S8 proposal pending (on mount)',
    { proposal: 'pending' },
    { merge: absent, cancel: enabled, card: cardEnabled, status: null, send: blocked(T.sendBlockedPending) },
  ],
  [
    'S8 proposal pending (on initiate success)',
    { proposal: 'pending', lastOutcome: 'proposal_ready' },
    {
      merge: absent,
      cancel: enabled,
      card: cardEnabled,
      status: polite(T.proposalReady),
      send: blocked(T.sendBlockedPending),
    },
  ],
  [
    'S8b proposal pending, no branch origin: only Cancel merge acts',
    { proposal: 'pending', hasBranchOrigin: false },
    {
      merge: absent,
      cancel: enabled,
      card: disabled(T.noBranchOrigin),
      status: null,
      send: blocked(T.sendBlockedPending),
    },
  ],
  [
    'S8b cancelling: the card keeps its reason',
    { proposal: 'pending', hasBranchOrigin: false, inFlight: 'cancel' },
    {
      merge: absent,
      cancel: busy(T.cancellingLabel),
      card: disabled(T.noBranchOrigin),
      status: silent(T.cancelling),
      send: blocked(T.sendBlockedPending),
    },
  ],
  [
    'S11 card action in flight: Cancel merge waits, the card shows which action is busy',
    { proposal: 'pending', inFlight: 'review' },
    { merge: absent, cancel: { state: 'disabled' }, card: { state: 'busy' }, status: null, send: blocked(T.sendBlockedPending) },
  ],
  [
    'S12 card action failed: the card says so; the panel is back to S8',
    { proposal: 'pending' },
    { merge: absent, cancel: enabled, card: cardEnabled, status: null, send: blocked(T.sendBlockedPending) },
  ],
  [
    'S13 cancelling',
    { proposal: 'pending', inFlight: 'cancel' },
    // A11c review M1: the card's actions wait too, so approve cannot race the cancel.
    {
      merge: absent,
      cancel: busy(T.cancellingLabel),
      card: { state: 'disabled' },
      status: silent(T.cancelling),
      send: blocked(T.sendBlockedPending),
    },
  ],
  [
    'S13 -> S5 merge cancelled',
    { lastOutcome: 'cancelled' },
    { merge: enabled, cancel: absent, card: noCard, status: polite(T.cancelled), send: allowed },
  ],
  [
    'S14 cancel failed',
    { proposal: 'pending', lastOutcome: 'cancel_failed' },
    { merge: absent, cancel: enabled, card: cardEnabled, status: polite(T.cancelFailed), send: blocked(T.sendBlockedPending) },
  ],
  [
    'S15 proposal changed, refreshed to a newer pending proposal',
    { proposal: 'pending', lastOutcome: 'proposal_changed' },
    {
      merge: absent,
      cancel: enabled,
      card: cardEnabled,
      status: polite(T.proposalChanged),
      send: blocked(T.sendBlockedPending),
    },
  ],
  [
    'S15 proposal changed, refreshed to none',
    { lastOutcome: 'proposal_changed' },
    { merge: enabled, cancel: absent, card: noCard, status: polite(T.proposalChanged), send: allowed },
  ],
  [
    'S15 proposal changed, refreshed to approved',
    { isMerged: true, proposal: 'approved', lastOutcome: 'proposal_changed' },
    { merge: absent, cancel: absent, card: noCard, status: polite(T.proposalChanged), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S16 already merged (before the node list refreshes)',
    { proposal: 'pending', lastOutcome: 'already_merged' },
    { merge: absent, cancel: absent, card: noCard, status: polite(T.alreadyMerged), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S16 already merged (after it refreshes)',
    { isMerged: true, proposal: 'approved', lastOutcome: 'already_merged' },
    { merge: absent, cancel: absent, card: noCard, status: polite(T.alreadyMerged), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S17 fallback: approved with no parent to open (before the node list refreshes)',
    { proposal: 'approved', lastOutcome: 'parent_missing' },
    { merge: absent, cancel: absent, card: noCard, status: polite(T.parentMissing), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S17 fallback: approved with no parent to open (after it refreshes)',
    { isMerged: true, proposal: 'approved', lastOutcome: 'parent_missing' },
    { merge: absent, cancel: absent, card: noCard, status: polite(T.parentMissing), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S18 merged',
    { isMerged: true, proposal: 'approved' },
    { merge: absent, cancel: absent, card: noCard, status: null, send: blocked(T.sendBlockedMerged) },
  ],
]

describe('deriveMergeFlow: the state/action matrix', () => {
  test.each(MATRIX)('%s', (_state, facts, expected) => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, ...facts })).toEqual(expected)
  })
})

// Where two states' conditions hold together, the spec's order decides.
describe('deriveMergeFlow: the first matching rule wins', () => {
  test('a root is never offered Merge, whatever else holds', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, isRoot: true, isLoadingMessages: true, isReplyInFlight: true })
    expect(flow.merge).toEqual(absent)
  })

  test('a merged node is never offered Merge, even with a pending proposal', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, isMerged: true, proposal: 'pending' })
    expect([flow.merge, flow.cancel]).toEqual([absent, absent])
  })

  test('a pending proposal replaces Merge, even while a reply streams', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, proposal: 'pending', isReplyInFlight: true }).merge).toEqual(absent)
  })

  test('generating stays busy while messages refetch', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, inFlight: 'initiate', isLoadingMessages: true }).merge.state).toBe('busy')
  })

  test('loading outranks a missing branch point, which cannot be known until the messages arrive', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, isLoadingMessages: true, hasBranchOrigin: false }).merge).toEqual(
      disabled(MERGE_FLOW_TEXT.loading),
    )
  })

  test('a request in flight outranks the last outcome: a retry never shows the stale failure', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, inFlight: 'initiate', lastOutcome: 'generation_failed' })
    expect(flow.status).toEqual(silent(T.generating))
  })

  test('a merged node blocks new messages only: branching from a reply stays allowed (VP-01, D7)', () => {
    expect(T.sendBlockedMerged).toBe('This branch has been merged. No new messages here; you can still branch from a reply.')
  })

  test('the blocked-send reason names the card actions by their labels (FA-09)', () => {
    expect(T.sendBlockedPending).toMatch(/request a revision/)
    expect(T.sendBlockedPending).not.toMatch(/reject/i)
  })

  test('a send names the pending card once it shows, even before generation settles', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, inFlight: 'initiate', proposal: 'pending' })
    expect(flow.send).toEqual(blocked(T.sendBlockedPending))
  })

  test('a proposal that exists after a failed generation drops "Try again": there is no Merge to retry with (L3)', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, proposal: 'pending', lastOutcome: 'generation_failed' })
    expect([flow.merge, flow.status]).toEqual([absent, null])
  })

  test('the card waits on any panel request in flight, not only a cancel', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, proposal: 'pending', inFlight: 'initiate' }).card).toEqual({ state: 'disabled' })
  })

  test('a missing branch point outranks a reply in flight: it will not clear when the reply does', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, hasBranchOrigin: false, isReplyInFlight: true }).merge).toEqual(
      disabled(MERGE_FLOW_TEXT.noBranchOrigin),
    )
  })
})

// The proposal card's actions (A11b, S8–S13): the panel's gate combined with
// the card's own mode, field and request. Each row changes only what its
// state needs from a pending card on an app-created branch.
const PENDING_CARD: ProposalCardInput = {
  gate: { state: 'enabled' },
  mode: 'pending',
  acting: null,
  isDraftEmpty: false,
  failure: null,
}

const NO_ACTIONS: ProposalCard = {
  approve: absent,
  edit: absent,
  reject: absent,
  confirmEdit: absent,
  discardEdit: absent,
  submitRevision: absent,
  cancelRevision: absent,
  validation: null,
  failure: null,
}
const waiting = { state: 'disabled' } as const

const CARD_MATRIX: Array<[string, Partial<ProposalCardInput>, Partial<ProposalCard>]> = [
  ['S8 proposal pending', {}, { approve: enabled, edit: enabled, reject: enabled }],
  ['S9 editing', { mode: 'editing' }, { confirmEdit: enabled, discardEdit: enabled }],
  [
    'S9 editing, empty: Confirm edit waits with the inline reason',
    { mode: 'editing', isDraftEmpty: true },
    { confirmEdit: disabled(T.emptyConclusion), discardEdit: enabled, validation: T.emptyConclusion },
  ],
  ['S10 requesting revision', { mode: 'rejecting' }, { submitRevision: enabled, cancelRevision: enabled }],
  [
    'S10 requesting revision, empty: Submit waits with the inline reason',
    { mode: 'rejecting', isDraftEmpty: true },
    { submitRevision: disabled(T.emptyRevision), cancelRevision: enabled, validation: T.emptyRevision },
  ],
  [
    'S11 approving: Approve busy, Edit and Request revision wait',
    { acting: 'approve', gate: { state: 'busy' } },
    { approve: busy(T.approvingLabel), edit: waiting, reject: waiting },
  ],
  [
    'S11 saving an edit: Confirm edit busy, Discard edit waits',
    { mode: 'editing', acting: 'edit', gate: { state: 'busy' } },
    { confirmEdit: busy(T.savingLabel), discardEdit: waiting },
  ],
  [
    'S11 revising: Submit busy, Cancel waits',
    { mode: 'rejecting', acting: 'revise', gate: { state: 'busy' } },
    { submitRevision: busy(T.revisingLabel), cancelRevision: waiting },
  ],
  [
    'S11 the new card while the revision settles: everything waits',
    { gate: { state: 'busy' } },
    { approve: waiting, edit: waiting, reject: waiting },
  ],
  [
    'S12 approve failed: actions back, the failure on the card',
    { failure: 'approve' },
    { approve: enabled, edit: enabled, reject: enabled, failure: T.approveFailed },
  ],
  [
    'S12 revise failed (edit): actions back, the failure on the card',
    { mode: 'editing', failure: 'revise' },
    { confirmEdit: enabled, discardEdit: enabled, failure: T.reviseFailed },
  ],
  [
    'S12 revise failed (reject): actions back, the failure on the card',
    { mode: 'rejecting', failure: 'revise' },
    { submitRevision: enabled, cancelRevision: enabled, failure: T.reviseFailed },
  ],
  [
    'S9 the server found the conclusion empty: inline validation',
    { mode: 'editing', failure: 'empty_conclusion' },
    { confirmEdit: enabled, discardEdit: enabled, validation: T.emptyConclusion },
  ],
  [
    'S8b no branch origin: Approve, Edit and Request revision disabled with the S2 reason',
    { gate: disabled(T.noBranchOrigin) },
    { approve: disabled(T.noBranchOrigin), edit: disabled(T.noBranchOrigin), reject: disabled(T.noBranchOrigin) },
  ],
  [
    'S13 cancelling: Approve, Edit and Request revision wait (A11c review M1)',
    { gate: { state: 'disabled' } },
    { approve: waiting, edit: waiting, reject: waiting },
  ],
  [
    'S13 cancelling from an open form: the request waits, leaving the form does not',
    { mode: 'editing', gate: { state: 'disabled' } },
    { confirmEdit: waiting, discardEdit: enabled },
  ],
  ['no pending proposal: no actions', { gate: { state: 'absent' } }, {}],
]

describe('deriveProposalCard: the card rows of the matrix', () => {
  test.each(CARD_MATRIX)('%s', (_state, facts, expected) => {
    expect(deriveProposalCard({ ...PENDING_CARD, ...facts })).toEqual({ ...NO_ACTIONS, ...expected })
  })

  test("the card's own request outranks the gate: the acting action stays busy, not merely waiting", () => {
    const card = deriveProposalCard({ ...PENDING_CARD, acting: 'approve', gate: { state: 'disabled' } })
    expect(card.approve).toEqual(busy(T.approvingLabel))
  })
})
