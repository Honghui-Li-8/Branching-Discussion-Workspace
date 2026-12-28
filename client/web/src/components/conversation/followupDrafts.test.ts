/**
 * A11e — the follow-up draft is kept per reply for the page session, so the
 * typed text survives the menu closing (×, Escape, the library's Tab-out) and
 * the reply's wrapper unmounting (a node switch), and comes back on reopen.
 */
import type { BranchFailure } from './branchFailureReason'
import {
  attemptAfterFailure,
  clearFollowupDraft,
  confirmBranchSource,
  isBranchSourceUnconfirmed,
  latestUnconfirmedToken,
  markBranchSourceUnconfirmed,
  readFollowupDraft,
  resetFollowupDrafts,
  resolveFollowupAttempt,
  updateFollowupDraft,
} from './followupDrafts'

afterEach(resetFollowupDrafts)

describe('follow-up drafts', () => {
  it('a reply with no draft reads as empty', () => {
    expect(readFollowupDraft('m-unknown')).toEqual({ text: '', attempt: null, failure: null })
  })

  it('keeps the latest text per reply', () => {
    updateFollowupDraft('m1', { text: 'Why' })
    updateFollowupDraft('m1', { text: 'Why so?' })
    updateFollowupDraft('m2', { text: 'Other reply' })

    expect(readFollowupDraft('m1').text).toBe('Why so?')
    expect(readFollowupDraft('m2').text).toBe('Other reply')
  })

  it('clearing one reply leaves the others', () => {
    updateFollowupDraft('m1', { text: 'Why so?' })
    updateFollowupDraft('m2', { text: 'Other reply' })

    clearFollowupDraft('m1')

    expect(readFollowupDraft('m1').text).toBe('')
    expect(readFollowupDraft('m2').text).toBe('Other reply')
  })

  it('a read is a copy: changing it does not change the store', () => {
    updateFollowupDraft('m1', { text: 'Kept' })
    const read = readFollowupDraft('m1')
    read.text = 'Changed'

    expect(readFollowupDraft('m1').text).toBe('Kept')
  })

  it('keeps the attempt and the failure beside the text; a text update leaves them', () => {
    const failure = { text: "Couldn't branch. Try again.", retryable: true, mayHaveWritten: true, renewKey: false }
    updateFollowupDraft('m1', {
      attempt: { key: 'k1', selectionFingerprint: 'sel-a', keyRenewed: false, mayHaveWrittenText: null },
      failure: { selectionFingerprint: 'sel-a', failure },
    })
    updateFollowupDraft('m1', { text: 'Edited' })

    expect(readFollowupDraft('m1')).toEqual({
      text: 'Edited',
      attempt: { key: 'k1', selectionFingerprint: 'sel-a', keyRenewed: false, mayHaveWrittenText: null },
      failure: { selectionFingerprint: 'sel-a', failure },
    })
  })
})

/**
 * A11e — which idempotency key a Branch press sends. A retry from the same
 * selection replays the first request, so a lost response is not duplicated.
 * But a replay returns what the server stored, so once the server may have
 * written, an edited follow-up needs a fresh key: the server then refuses the
 * duplicate selection instead of silently answering with the old text
 * (review M3, option a).
 */
describe('branch attempts', () => {
  const keys = (...values: string[]) => {
    const queue = [...values]
    return () => {
      const next = queue.shift()
      if (!next) throw new Error('no key left')
      return next
    }
  }
  const failureOf = (patch: Partial<BranchFailure>): BranchFailure => ({
    text: "Couldn't branch.",
    retryable: true,
    mayHaveWritten: false,
    renewKey: false,
    ...patch,
  })
  const serverError = failureOf({ mayHaveWritten: true })
  const unknownConflict = failureOf({ mayHaveWritten: true, renewKey: true })
  const rateLimited = failureOf({})
  const sent = (key: string, mayHaveWrittenText: string | null = null, keyRenewed = false) => ({
    key,
    selectionFingerprint: 'sel-a',
    keyRenewed,
    mayHaveWrittenText,
  })

  it('a first press gets a fresh key', () => {
    expect(resolveFollowupAttempt(null, { selectionFingerprint: 'sel-a', text: 'Why?' }, keys('k1'))).toEqual(
      sent('k1'),
    )
  })

  it('another selection is a new attempt with a fresh key', () => {
    expect(resolveFollowupAttempt(sent('k1', 'Why?'), { selectionFingerprint: 'sel-b', text: 'Why?' }, keys('k2'))).toEqual(
      { key: 'k2', selectionFingerprint: 'sel-b', keyRenewed: false, mayHaveWrittenText: null },
    )
  })

  it('a retry with the same text after a may-have-written failure replays the key', () => {
    expect(resolveFollowupAttempt(sent('k1', 'Why?'), { selectionFingerprint: 'sel-a', text: 'Why?' }, keys())).toEqual(
      sent('k1', 'Why?'),
    )
  })

  it('a retry with edited text after a may-have-written failure gets a fresh key (review M3)', () => {
    expect(
      resolveFollowupAttempt(sent('k1', 'Why?'), { selectionFingerprint: 'sel-a', text: 'Why not?' }, keys('k2')),
    ).toEqual(sent('k2'))
  })

  it('edited text after a failure that wrote nothing keeps the key: there is nothing to replay', () => {
    expect(resolveFollowupAttempt(sent('k1'), { selectionFingerprint: 'sel-a', text: 'Why not?' }, keys())).toEqual(
      sent('k1'),
    )
  })

  it('a server error or lost response records the text the server may have written', () => {
    expect(attemptAfterFailure(sent('k1'), serverError, 'Why?', keys())).toEqual(sent('k1', 'Why?'))
  })

  it('a failure that wrote nothing leaves the attempt as it was', () => {
    expect(attemptAfterFailure(sent('k1', 'Why?'), rateLimited, 'Why not?', keys())).toEqual(sent('k1', 'Why?'))
  })

  it('an unknown conflict renews the key once; the new key has sent nothing yet', () => {
    expect(attemptAfterFailure(sent('k1'), unknownConflict, 'Why?', keys('k2'))).toEqual(sent('k2', null, true))
  })

  it('a second unknown conflict keeps the renewed key and records its text', () => {
    expect(attemptAfterFailure(sent('k2', null, true), unknownConflict, 'Why?', keys())).toEqual(
      sent('k2', 'Why?', true),
    )
  })
})

// A11e final review H1: after a branch from a saved suggestion fails in a way that may
// have written, the row may already be the branch's. Until a load started after that
// failure lands, the suggestion is "unconfirmed" and cannot be removed. Nothing else
// clears it: not a keystroke, not another press, not a later refusal.
describe('unconfirmed branch sources', () => {
  it('a suggestion is confirmed until a branch from it may have written', () => {
    expect(isBranchSourceUnconfirmed('a1')).toBe(false)
    markBranchSourceUnconfirmed('a1')
    expect(isBranchSourceUnconfirmed('a1')).toBe(true)
    expect(isBranchSourceUnconfirmed('a2')).toBe(false)
  })

  it('draft writes, a cleared failure and a cleared draft leave it unconfirmed', () => {
    markBranchSourceUnconfirmed('a1')
    updateFollowupDraft('m1', { text: 'x', failure: null })
    clearFollowupDraft('m1')
    expect(isBranchSourceUnconfirmed('a1')).toBe(true)
  })

  it('the refetch after the latest may-have-written failure confirms it; an older one does not', () => {
    const first = markBranchSourceUnconfirmed('a1')
    const second = markBranchSourceUnconfirmed('a1')
    confirmBranchSource('a1', first)
    expect(isBranchSourceUnconfirmed('a1')).toBe(true)
    confirmBranchSource('a1', second)
    expect(isBranchSourceUnconfirmed('a1')).toBe(false)
  })

  it('a load started after the failure confirms it; one started before does not', () => {
    const before = latestUnconfirmedToken()
    markBranchSourceUnconfirmed('a1')
    expect(confirmBranchSource('a1', before)).toBe(false)
    expect(isBranchSourceUnconfirmed('a1')).toBe(true)

    markBranchSourceUnconfirmed('a2')
    expect(confirmBranchSource('a1', latestUnconfirmedToken())).toBe(true)
    expect(isBranchSourceUnconfirmed('a1')).toBe(false)
    expect(isBranchSourceUnconfirmed('a2')).toBe(true)
  })

  it('an ended session drops them', () => {
    markBranchSourceUnconfirmed('a1')
    resetFollowupDrafts()
    expect(isBranchSourceUnconfirmed('a1')).toBe(false)
  })
})
