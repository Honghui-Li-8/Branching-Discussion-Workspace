import { describe, expect, test } from '@jest/globals'
import { MERGE_FLOW_TEXT, deriveMergeFlow, type MergeFlow, type MergeFlowInput } from './mergeFlowState'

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

// The spec's state/action matrix (A11b-spec.md), one row per state. A11c's
// rows first; later slices add theirs.
const MATRIX: Array<[string, Partial<MergeFlowInput>, MergeFlow]> = [
  ['S1 root', { isRoot: true, hasBranchOrigin: false }, { merge: absent, cancel: absent, status: null, send: allowed }],
  [
    'S2 no branch origin',
    { hasBranchOrigin: false },
    { merge: disabled(T.noBranchOrigin), cancel: absent, status: null, send: allowed },
  ],
  [
    'S3 messages loading',
    { isLoadingMessages: true, hasBranchOrigin: false },
    { merge: disabled(T.loading), cancel: absent, status: null, send: allowed },
  ],
  [
    'S4 reply in flight',
    { isReplyInFlight: true },
    { merge: disabled(T.replyInFlight), cancel: absent, status: null, send: allowed },
  ],
  ['S5 idle, mergeable', {}, { merge: enabled, cancel: absent, status: null, send: allowed }],
  [
    'S6 generating',
    { inFlight: 'initiate' },
    { merge: busy(T.generatingLabel), cancel: absent, status: silent(T.generating), send: blocked(T.sendBlockedGenerating) },
  ],
  [
    'S7 generation failed',
    { lastOutcome: 'generation_failed' },
    { merge: enabled, cancel: absent, status: polite(T.generationFailed), send: allowed },
  ],
  [
    'S8 proposal pending (on mount)',
    { proposal: 'pending' },
    { merge: absent, cancel: enabled, status: null, send: blocked(T.sendBlockedPending) },
  ],
  [
    'S8 proposal pending (on initiate success)',
    { proposal: 'pending', lastOutcome: 'proposal_ready' },
    { merge: absent, cancel: enabled, status: polite(T.proposalReady), send: blocked(T.sendBlockedPending) },
  ],
  [
    'S13 cancelling',
    { proposal: 'pending', inFlight: 'cancel' },
    { merge: absent, cancel: busy(T.cancellingLabel), status: silent(T.cancelling), send: blocked(T.sendBlockedPending) },
  ],
  [
    'S13 -> S5 merge cancelled',
    { lastOutcome: 'cancelled' },
    { merge: enabled, cancel: absent, status: polite(T.cancelled), send: allowed },
  ],
  [
    'S14 cancel failed',
    { proposal: 'pending', lastOutcome: 'cancel_failed' },
    { merge: absent, cancel: enabled, status: polite(T.cancelFailed), send: blocked(T.sendBlockedPending) },
  ],
  [
    'S16 already merged (before the node list refreshes)',
    { proposal: 'pending', lastOutcome: 'already_merged' },
    { merge: absent, cancel: absent, status: polite(T.alreadyMerged), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S16 already merged (after it refreshes)',
    { isMerged: true, proposal: 'approved', lastOutcome: 'already_merged' },
    { merge: absent, cancel: absent, status: polite(T.alreadyMerged), send: blocked(T.sendBlockedMerged) },
  ],
  [
    'S18 merged',
    { isMerged: true, proposal: 'approved' },
    { merge: absent, cancel: absent, status: null, send: blocked(T.sendBlockedMerged) },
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

  test('a send names the pending card once it shows, even before generation settles', () => {
    const flow = deriveMergeFlow({ ...IDLE_BRANCH, inFlight: 'initiate', proposal: 'pending' })
    expect(flow.send).toEqual(blocked(T.sendBlockedPending))
  })

  test('a missing branch point outranks a reply in flight: it will not clear when the reply does', () => {
    expect(deriveMergeFlow({ ...IDLE_BRANCH, hasBranchOrigin: false, isReplyInFlight: true }).merge).toEqual(
      disabled(MERGE_FLOW_TEXT.noBranchOrigin),
    )
  })
})
