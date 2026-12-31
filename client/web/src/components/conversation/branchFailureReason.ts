/**
 * A11e — the words for a refused or failed branch, from the error the
 * branchAndSendFollowup mutation rejects with. Pure, and imports nothing from
 * `../../trpc` (Jest's CommonJS target cannot load `import.meta.env`).
 *
 * Most cases are read from the tRPC error code. Two are not (review M6):
 * INSUFFICIENT_CREDITS is the *message* of a FORBIDDEN (`creditGuard.ts`), and
 * RATE_LIMITED is thrown by the client's own fetch on a 429 (`trpcHttpFetch.ts`), with
 * no data. "Try again." is said only where a retry can help.
 */
export type BranchFailure = {
  /** The whole line, as shown and announced. */
  text: string
  /** A retry (Branch again) can succeed. */
  retryable: boolean
  /**
   * The server may have written before it failed (5xx, network, an unknown
   * conflict): the annotations and the tree are refetched (review M3). A
   * refusal writes nothing, so nothing is refetched.
   */
  mayHaveWritten: boolean
  /**
   * Retry with a fresh idempotency key, not the attempt's: a conflict that is
   * not the selection's means the key itself can never succeed (review M6,
   * A11d r1-14). Once per attempt.
   */
  renewKey: boolean
}

type BranchError = {
  message: string
  data?: { code?: string; httpStatus?: number } | null
}

type BranchFailureContext = {
  /** Opened by "Branch from this reply": the selection is the whole reply (review M5). */
  wholeReply: boolean
  /** The attempt's one key renewal is already spent (review M6). */
  keyRenewed?: boolean
}

const SELECTION_ALREADY_BRANCHED = 'SELECTION_ALREADY_BRANCHED'

/**
 * The reason a reply cannot be branched from as a whole again: said after a
 * refused attempt, and (FA-17) up front beside a "Branch from this reply" that
 * would be refused. Owner copy (placeholder).
 */
export const REPLY_ALREADY_BRANCHED = 'This reply already has a branch.'

const failure = (
  reason: string | null,
  { retryable, mayHaveWritten = false, renewKey = false }: { retryable: boolean; mayHaveWritten?: boolean; renewKey?: boolean },
): BranchFailure => ({
  text: ["Couldn't branch.", reason, retryable ? 'Try again.' : null].filter(Boolean).join(' '),
  retryable,
  mayHaveWritten,
  renewKey,
})

export const describeBranchFailure = (
  error: BranchError,
  { wholeReply, keyRenewed = false }: BranchFailureContext,
): BranchFailure => {
  if (error.message === 'INSUFFICIENT_CREDITS') {
    // The composer's sentence (useNodeConversation.ts), so both say the same.
    return failure("You've used your token allowance. Contact us to request more.", { retryable: false })
  }
  if (error.message === 'RATE_LIMITED') {
    return failure('Too many requests — please slow down.', { retryable: true })
  }

  switch (error.data?.code) {
    case 'BAD_REQUEST':
      return error.message.startsWith('Unsupported model')
        ? failure("This conversation's model isn't available on this server.", { retryable: false })
        : failure(null, { retryable: false })
    case 'PRECONDITION_FAILED':
      return failure("This server isn't set up for this model yet.", { retryable: false })
    case 'CONFLICT':
      if (error.message === SELECTION_ALREADY_BRANCHED) {
        return wholeReply
          ? failure(REPLY_ALREADY_BRANCHED, { retryable: false })
          : failure('This text already has a branch. Select different text.', { retryable: false })
      }
      // A second unknown conflict after the fresh key: retrying cannot help, so
      // no "Try again." (A11e impl review, Low).
      return keyRenewed
        ? failure(null, { retryable: false, mayHaveWritten: true })
        : failure(null, { retryable: true, mayHaveWritten: true, renewKey: true })
    default:
      // A server error, a lost response, anything unknown: the branch may exist.
      return failure(null, { retryable: true, mayHaveWritten: true })
  }
}

/** The follow-up menu's other two actions (A11e, R-07). */
export type HighlightAction = 'suggest' | 'remove'

const SELECTION_ALREADY_SUGGESTED = 'SELECTION_ALREADY_SUGGESTED'

const HIGHLIGHT_ACTION_LEAD: Record<HighlightAction, string> = {
  suggest: "Couldn't save the suggestion.",
  remove: "Couldn't remove the highlight.",
}

/**
 * The words for a failed Save as suggestion or Remove highlight, shown inline in
 * the menu. Both write nothing on failure that a retry would duplicate (a save
 * on text that is already a suggestion is refused), so "Try again." is said
 * except where a retry cannot help.
 */
export const describeHighlightActionFailure = (action: HighlightAction, error: BranchError): { text: string } => {
  const lead = HIGHLIGHT_ACTION_LEAD[action]
  if (error.message === 'RATE_LIMITED') {
    return { text: `${lead} Too many requests — please slow down. Try again.` }
  }
  if (action === 'suggest' && error.data?.code === 'CONFLICT' && error.message === SELECTION_ALREADY_SUGGESTED) {
    return { text: `${lead} This text is already a suggestion.` }
  }
  return { text: `${lead} Try again.` }
}
