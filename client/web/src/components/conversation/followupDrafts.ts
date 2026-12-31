/**
 * A11e — the follow-up menu's draft, kept per reply (by message id) for the
 * page session: module memory, not storage, so it is gone on reload (ticket
 * Out of Scope). The menu reads it on open and writes every change, so every
 * close path keeps it, and so does the reply's wrapper unmounting on a node
 * switch. Only a successful branch clears it.
 *
 * Message ids are server ids, so a draft is never shown to another account,
 * and a session the server ends drops them all (`clearClientSessionState`).
 */
import type { BranchFailure } from './branchFailureReason'

/**
 * The branch request a retry replays: its idempotency key, for the selection it
 * was made from (a different selection is a new attempt with a new key).
 */
export type FollowupAttempt = {
  key: string
  selectionFingerprint: string
  /** The key was replaced once after an unknown conflict (review M6). */
  keyRenewed: boolean
  /**
   * The follow-up sent under this key when it failed in a way the server may
   * have written (a lost response, a 5xx, an unknown conflict); null while no
   * such failure has happened under this key. A replay of this key returns
   * what the server stored, so only this text may reuse it (review M3).
   */
  mayHaveWrittenText: string | null
}

export type FollowupDraft = {
  text: string
  attempt: FollowupAttempt | null
  /** The last failure, shown again only over the selection it came from (review M4). */
  failure: { selectionFingerprint: string; failure: BranchFailure } | null
}

/**
 * The attempt a Branch press belongs to: the stored one when it was made from
 * this selection, so a retry sends the same key and a lost response is
 * replayed, not duplicated; otherwise a new attempt with a fresh key.
 *
 * Edited text after a may-have-written failure is a new attempt too (review
 * M3, option a): a replay would answer with the first text as a success and
 * drop the edit. With a fresh key the server either branches with the edit
 * (nothing was written) or refuses the duplicate selection (409), and the
 * refetch after the failure has already shown the branch that exists.
 */
export const resolveFollowupAttempt = (
  stored: FollowupAttempt | null,
  press: { selectionFingerprint: string; text: string },
  newKey: () => string,
): FollowupAttempt => {
  if (
    stored &&
    stored.selectionFingerprint === press.selectionFingerprint &&
    (stored.mayHaveWrittenText === null || stored.mayHaveWrittenText === press.text)
  ) {
    return stored
  }
  return { key: newKey(), selectionFingerprint: press.selectionFingerprint, keyRenewed: false, mayHaveWrittenText: null }
}

/**
 * The attempt after a failed press. An unknown conflict renews the key once
 * (review M6): the new key has sent nothing yet. Any other failure that may
 * have written records the text sent under the key.
 */
export const attemptAfterFailure = (
  attempt: FollowupAttempt,
  failure: BranchFailure,
  sentText: string,
  newKey: () => string,
): FollowupAttempt => {
  if (failure.renewKey && !attempt.keyRenewed) {
    return { ...attempt, key: newKey(), keyRenewed: true, mayHaveWrittenText: null }
  }
  if (failure.mayHaveWritten) return { ...attempt, mayHaveWrittenText: sentText }
  return attempt
}

const EMPTY_DRAFT: FollowupDraft = { text: '', attempt: null, failure: null }

const drafts = new Map<string, FollowupDraft>()

export const readFollowupDraft = (messageId: string): FollowupDraft => ({
  ...(drafts.get(messageId) ?? EMPTY_DRAFT),
})

export const updateFollowupDraft = (messageId: string, patch: Partial<FollowupDraft>): void => {
  drafts.set(messageId, { ...(drafts.get(messageId) ?? EMPTY_DRAFT), ...patch })
}

export const clearFollowupDraft = (messageId: string): void => {
  drafts.delete(messageId)
}

/**
 * A11e final review H1: saved suggestions a branch may have turned into the
 * branch's annotation (a failure that may have written), by annotation id, with
 * the number of the latest such failure. Module memory, like the drafts, so a
 * menu closing or the reply's wrapper unmounting keeps it. Only a load of the
 * annotations started after the latest failure clears it (`confirmBranchSource`):
 * never a keystroke, a press or a later refusal.
 */
const unconfirmedBranchSources = new Map<string, number>()
let lastUnconfirmedToken = 0

/** Marks the suggestion unconfirmed; returns the token its refetch confirms with. */
export const markBranchSourceUnconfirmed = (annotationId: string): number => {
  lastUnconfirmedToken += 1
  unconfirmedBranchSources.set(annotationId, lastUnconfirmedToken)
  return lastUnconfirmedToken
}

/** The token of the latest failure on any reply: a load starting now is after it and every one before it. */
export const latestUnconfirmedToken = (): number => lastUnconfirmedToken

/**
 * A load started after failure `token` landed: confirmed, unless a later
 * failure is still waiting on its own. True if this call confirmed it.
 */
export const confirmBranchSource = (annotationId: string, token: number): boolean => {
  const failureToken = unconfirmedBranchSources.get(annotationId)
  if (failureToken === undefined || failureToken > token) return false
  return unconfirmedBranchSources.delete(annotationId)
}

export const isBranchSourceUnconfirmed = (annotationId: string): boolean => unconfirmedBranchSources.has(annotationId)

/** Drops every draft: the session ended (`clearClientSessionState`), or a test is done. */
export const resetFollowupDrafts = (): void => {
  drafts.clear()
  unconfirmedBranchSources.clear()
}
