export type BranchSelectionRange = {
  quote: string
  start: number
  end: number
}

export type BranchSelectionPayload = {
  quote: string
  selectorJson: {
    selector: BranchSelectionRange[]
  }
  startOffset: number
  endOffset: number
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u

/**
 * Whole-reply selection: from the first to the last word character of the rendered text, the
 * same trimming the drag path's whole-word snap applies at its ends. Null when there is no word.
 */
export const buildWholeReplyRange = (renderedText: string): BranchSelectionRange | null => {
  let start = 0
  let end = renderedText.length

  while (start < end && !WORD_CHARACTER.test(renderedText[start]!)) {
    start += 1
  }

  while (end > start && !WORD_CHARACTER.test(renderedText[end - 1]!)) {
    end -= 1
  }

  if (start >= end) {
    return null
  }

  return { quote: renderedText.slice(start, end), start, end }
}

/** The slice of a saved annotation that says which text it covers. */
type SavedSelection = {
  kind: string
  deletedAt?: string | null
  selectorJson: { selector: ReadonlyArray<{ start: number; end: number }> }
}

/**
 * FA-17: whether the reply already has a branch from the whole of it. The
 * server refuses a second branch on the same selection (SELECTION_ALREADY_BRANCHED,
 * one active `branch` per exact range), and "Branch from this reply" always
 * selects `wholeReply`, so a saved branch over exactly that range means the
 * button can only fail. A branch from part of the reply does not count: the
 * whole reply is a different selection, and the server takes it.
 */
export const hasWholeReplyBranch = (
  saved: ReadonlyArray<SavedSelection>,
  wholeReply: Pick<BranchSelectionRange, 'start' | 'end'>,
): boolean =>
  saved.some(
    ({ kind, deletedAt, selectorJson: { selector } }) =>
      kind === 'branch' &&
      !deletedAt &&
      selector.length === 1 &&
      selector[0].start === wholeReply.start &&
      selector[0].end === wholeReply.end,
  )

export const canSubmitBranchRequest = ({
  hasPendingBranchRequest,
  isBranchMutationPending,
}: {
  hasPendingBranchRequest: boolean
  isBranchMutationPending: boolean
}): boolean => !hasPendingBranchRequest && !isBranchMutationPending

export const buildBranchSelectionPayload = (
  ranges: BranchSelectionRange[],
): BranchSelectionPayload | null => {
  const selector = ranges
    .map((range) => ({
      quote: range.quote.trim(),
      start: Math.floor(range.start),
      end: Math.floor(range.end),
    }))
    .filter(
      (range) =>
        range.quote.length > 0 &&
        Number.isFinite(range.start) &&
        Number.isFinite(range.end) &&
        range.end > range.start,
    )

  if (selector.length === 0) {
    return null
  }

  const quote = selector.map((range) => range.quote).join(' ').trim()
  if (!quote.length) {
    return null
  }

  return {
    quote,
    selectorJson: { selector },
    startOffset: Math.min(...selector.map((range) => range.start)),
    endOffset: Math.max(...selector.map((range) => range.end)),
  }
}
