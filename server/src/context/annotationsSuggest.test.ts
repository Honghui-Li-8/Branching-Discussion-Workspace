import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { TRPCError } from '@trpc/server'
import { createMessageAnnotationForAuthor, getMessageByIdForAuthor } from '../db/index.js'
import { createAnnotationHandlers } from './annotations'

jest.mock('../db/index.js', () => ({
  createMessageAnnotationForAuthor: jest.fn(),
  getMessageByIdForAuthor: jest.fn(),
}))
jest.mock('../db/queries/message.js', () => ({
  messageExists: jest.fn(async () => true),
  listMessagesByTurn: jest.fn(),
}))
jest.mock('../db/queries/messageAnnotation.js', () => ({
  messageAnnotationExists: jest.fn(async () => true),
}))

const createAnnotationMock = createMessageAnnotationForAuthor as jest.MockedFunction<
  typeof createMessageAnnotationForAuthor
>
const getMessageMock = getMessageByIdForAuthor as jest.MockedFunction<typeof getMessageByIdForAuthor>

const handlers = createAnnotationHandlers({
  requireSessionUserId: () => 'user-1',
  resolveOwnedRecordOrNull: async (record) => record,
  resolveOwnedRecordOrNotFound: async (record) => {
    if (!record) throw new Error('not found')
    return record
  },
  throwNotFound: (message: string) => {
    throw new TRPCError({ code: 'NOT_FOUND', message })
  },
})

const input = {
  messageId: '11111111-1111-4111-8111-111111111111',
  idempotencyKey: 'idem-new',
  selection: {
    quote: 'hello',
    startOffset: 0,
    endOffset: 5,
    selectorJson: { selector: [{ quote: 'hello', start: 0, end: 5 }] },
  },
}

const uniqueViolation = (constraint: string) =>
  Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505', constraint })

// A11e (plan review L2): Save as suggestion on text that is already a suggestion
// (a fresh key, no source annotation) hits the one-active-annotation-per-selection
// index. That answered 500, as the duplicate branch did before C1.
describe('messageSuggestFromSelection on a selection that is already a suggestion', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getMessageMock.mockResolvedValue({ id: input.messageId } as Awaited<ReturnType<typeof getMessageByIdForAuthor>>)
  })

  test('answers CONFLICT with the SELECTION_ALREADY_SUGGESTED token, not a 500', async () => {
    createAnnotationMock.mockRejectedValue(uniqueViolation('message_annotations_active_selection_identity_uq'))

    const failure = handlers.messageSuggestFromSelection(input)

    await expect(failure).rejects.toBeInstanceOf(TRPCError)
    await expect(failure).rejects.toMatchObject({ code: 'CONFLICT', message: 'SELECTION_ALREADY_SUGGESTED' })
  })

  test('another unique violation is rethrown as it is', async () => {
    const other = uniqueViolation('message_annotations_author_message_idempotency_uq')
    createAnnotationMock.mockRejectedValue(other)

    await expect(handlers.messageSuggestFromSelection(input)).rejects.toBe(other)
  })
})
