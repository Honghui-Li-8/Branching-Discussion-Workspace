/**
 * A11e — a refused branch says why, in words. Most refusals are read from the
 * tRPC error code; two are not (review M6): INSUFFICIENT_CREDITS arrives as the
 * message of a FORBIDDEN, and RATE_LIMITED is thrown by the client's own fetch
 * on a 429, with no data at all.
 */
import { describeBranchFailure, describeHighlightActionFailure } from './branchFailureReason'

const trpcError = (code: string, message: string, httpStatus?: number) => ({
  message,
  data: { code, httpStatus },
})
const DRAG = { wholeReply: false }
const WHOLE = { wholeReply: true }

describe('describeBranchFailure', () => {
  it('credits: the composer\'s allowance sentence; a retry cannot help', () => {
    expect(describeBranchFailure(trpcError('FORBIDDEN', 'INSUFFICIENT_CREDITS', 403), DRAG)).toEqual({
      text: "Couldn't branch. You've used your token allowance. Contact us to request more.",
      retryable: false,
      mayHaveWritten: false,
      renewKey: false,
    })
  })

  it('an unsupported model is not retryable', () => {
    const failure = describeBranchFailure(
      trpcError('BAD_REQUEST', 'Unsupported model "gpt-x". Allowed models: gpt-5', 400),
      DRAG,
    )
    expect(failure.text).toBe("Couldn't branch. This conversation's model isn't available on this server.")
    expect(failure.retryable).toBe(false)
    expect(failure.mayHaveWritten).toBe(false)
  })

  it('a missing provider key is not retryable', () => {
    const failure = describeBranchFailure(
      trpcError('PRECONDITION_FAILED', 'OPENAI_API_KEY is required for model "gpt-5".', 412),
      DRAG,
    )
    expect(failure.text).toBe("Couldn't branch. This server isn't set up for this model yet.")
    expect(failure.retryable).toBe(false)
  })

  it('another bad request is refused with no detail and no "Try again."', () => {
    const failure = describeBranchFailure(trpcError('BAD_REQUEST', 'selection is invalid', 400), DRAG)
    expect(failure).toEqual({ text: "Couldn't branch.", retryable: false, mayHaveWritten: false, renewKey: false })
  })

  it('a selection that already has a branch: a drag names the text (review M5)', () => {
    const failure = describeBranchFailure(trpcError('CONFLICT', 'SELECTION_ALREADY_BRANCHED', 409), DRAG)
    expect(failure.text).toBe("Couldn't branch. This text already has a branch. Select different text.")
    expect(failure.retryable).toBe(false)
    expect(failure.renewKey).toBe(false)
  })

  it('a reply that already has a branch: "Branch from this reply" names the reply (review M5)', () => {
    const failure = describeBranchFailure(trpcError('CONFLICT', 'SELECTION_ALREADY_BRANCHED', 409), WHOLE)
    expect(failure.text).toBe("Couldn't branch. This reply already has a branch.")
    expect(failure.retryable).toBe(false)
  })

  it('rate limited (the client\'s own 429 error): slow down, then try again', () => {
    expect(describeBranchFailure({ message: 'RATE_LIMITED' }, DRAG)).toEqual({
      text: "Couldn't branch. Too many requests — please slow down. Try again.",
      retryable: true,
      mayHaveWritten: false,
      renewKey: false,
    })
  })

  it('an unknown CONFLICT is retryable with a fresh key, and may have written (review M6)', () => {
    expect(
      describeBranchFailure(trpcError('CONFLICT', 'Idempotency record exists without a branch node link.', 409), DRAG),
    ).toEqual({ text: "Couldn't branch. Try again.", retryable: true, mayHaveWritten: true, renewKey: true })
  })

  it('an unknown CONFLICT once the key was renewed: no "Try again.", the renewal is spent (review L)', () => {
    expect(
      describeBranchFailure(trpcError('CONFLICT', 'Source annotation does not belong to this message.', 409), {
        wholeReply: false,
        keyRenewed: true,
      }),
    ).toEqual({ text: "Couldn't branch.", retryable: false, mayHaveWritten: true, renewKey: false })
  })

  it('a server error is retryable, generic, and may have written (review M3)', () => {
    expect(describeBranchFailure(trpcError('INTERNAL_SERVER_ERROR', 'boom', 500), DRAG)).toEqual({
      text: "Couldn't branch. Try again.",
      retryable: true,
      mayHaveWritten: true,
      renewKey: false,
    })
  })

  it('a lost response (network failure, no data) is retryable with the same key and may have written', () => {
    expect(describeBranchFailure({ message: 'Failed to fetch', data: null }, DRAG)).toEqual({
      text: "Couldn't branch. Try again.",
      retryable: true,
      mayHaveWritten: true,
      renewKey: false,
    })
  })
})

// A11e: Save as suggestion and Remove highlight fail inline too, in words.
describe('describeHighlightActionFailure', () => {
  it('a failed save says so, and to try again', () => {
    expect(describeHighlightActionFailure('suggest', trpcError('INTERNAL_SERVER_ERROR', 'boom', 500))).toEqual({
      text: "Couldn't save the suggestion. Try again.",
    })
  })

  it('a failed remove says so, and to try again', () => {
    expect(describeHighlightActionFailure('remove', { message: 'Failed to fetch' })).toEqual({
      text: "Couldn't remove the highlight. Try again.",
    })
  })

  it('text that is already a suggestion says so; a retry cannot help (plan review L2)', () => {
    expect(
      describeHighlightActionFailure('suggest', trpcError('CONFLICT', 'SELECTION_ALREADY_SUGGESTED', 409)),
    ).toEqual({ text: "Couldn't save the suggestion. This text is already a suggestion." })
  })

  it('rate limited: says so, and to try again', () => {
    expect(describeHighlightActionFailure('remove', { message: 'RATE_LIMITED' })).toEqual({
      text: "Couldn't remove the highlight. Too many requests — please slow down. Try again.",
    })
  })
})
