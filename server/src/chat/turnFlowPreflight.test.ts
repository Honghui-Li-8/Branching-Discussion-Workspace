import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import { getNodeByIdForAuthor } from '../db/queries/node.js'
import { recoverIdempotentConversationTurnReplay } from './recoverIdempotentConversationTurnReplay.js'
import { resolveConversationTurnOrThrow } from './resolveConversationTurnOrThrow.js'
import { runConversationTurnPreflight } from './turnFlowPreflight.js'

jest.mock('../db/queries/node.js', () => ({
  getNodeByIdForAuthor: jest.fn(),
}))
// config.js is not mocked: the model checks and the CHAT_MODEL switch run for
// real, so the tests below exercise the env the A09 journey runs with.
jest.mock('./enqueuePostprocessJobsForTurn.js', () => ({
  enqueuePostprocessJobsForTurn: jest.fn(),
}))
jest.mock('./resolveConversationTurnOrThrow.js', () => ({
  resolveConversationTurnOrThrow: jest.fn(),
}))
jest.mock('./recoverIdempotentConversationTurnReplay.js', () => ({
  recoverIdempotentConversationTurnReplay: jest.fn(),
}))

const getNodeByIdForAuthorMock = getNodeByIdForAuthor as jest.MockedFunction<
  typeof getNodeByIdForAuthor
>
const resolveConversationTurnOrThrowMock =
  resolveConversationTurnOrThrow as jest.MockedFunction<typeof resolveConversationTurnOrThrow>
const recoverIdempotentConversationTurnReplayMock =
  recoverIdempotentConversationTurnReplay as jest.MockedFunction<
    typeof recoverIdempotentConversationTurnReplay
  >

const input = {
  nodeId: 'node-1',
  text: 'hello',
  model: 'gpt-5',
  idempotencyKey: 'idem-1',
}

const node = {
  id: 'node-1',
  workspaceId: 'workspace-1',
  authorUserId: 'user-1',
  parentNodeId: 'node-parent',
  depth: 1,
  type: 'question' as const,
  title: 'Branch',
  status: 'open' as const,
  confidence: 'medium' as const,
  summary: 'summary',
  conclusion: null,
  rationale: null,
  createdAt: '2026-04-26T00:00:00.000Z',
  updatedAt: '2026-04-26T00:00:00.000Z',
}

const resolvedTurn = {
  turn: {
    id: 'turn-1',
    nodeId: 'node-1',
    authorUserId: 'user-1',
    status: 'processing' as const,
    model: 'gpt-5',
    idempotencyKey: 'idem-1',
    error: null,
    completedAt: null,
    metadata: {},
    createdAt: '2026-04-26T00:00:00.000Z',
    updatedAt: '2026-04-26T00:00:00.000Z',
  },
  wasCreated: true as const,
}

const savedEnv = {
  CHAT_ALLOWED_MODELS: process.env.CHAT_ALLOWED_MODELS,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  CHAT_MODEL: process.env.CHAT_MODEL,
}

const restoreEnv = () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
}

describe('runConversationTurnPreflight', () => {
  afterEach(restoreEnv)

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.OPENAI_API_KEY = 'test-key'
    delete process.env.CHAT_MODEL
    delete process.env.CHAT_ALLOWED_MODELS
    getNodeByIdForAuthorMock.mockResolvedValue(node)
    resolveConversationTurnOrThrowMock.mockResolvedValue(resolvedTurn)
    recoverIdempotentConversationTurnReplayMock.mockResolvedValue(null)
  })

  test('rejects merged nodes before resolving a turn', async () => {
    getNodeByIdForAuthorMock.mockResolvedValueOnce({
      ...node,
      status: 'merged',
    })

    await expect(
      runConversationTurnPreflight({
        input,
        currentUserId: 'user-1',
        requestStartedAtMs: 1,
      }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'NODE_IS_MERGED',
    })

    expect(resolveConversationTurnOrThrowMock).not.toHaveBeenCalled()
    expect(recoverIdempotentConversationTurnReplayMock).not.toHaveBeenCalled()
  })

  test('preserves normal preflight behavior for open nodes', async () => {
    const result = await runConversationTurnPreflight({
      input,
      currentUserId: 'user-1',
      requestStartedAtMs: 1,
    })

    expect(result).toEqual({
      resolvedTurn,
      idempotentReplay: null,
    })
    expect(resolveConversationTurnOrThrowMock).toHaveBeenCalledWith({
      input,
      currentUserId: 'user-1',
    })
  })

  test('rejects a gpt-* turn with no API key and CHAT_MODEL unset, before any write', async () => {
    process.env.OPENAI_API_KEY = ''

    await expect(
      runConversationTurnPreflight({ input, currentUserId: 'user-1', requestStartedAtMs: 1 }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: 'OPENAI_API_KEY is required for model "gpt-5".',
    })
    expect(resolveConversationTurnOrThrowMock).not.toHaveBeenCalled()
  })

  test('still rejects a no-key gpt-* turn when CHAT_MODEL names another model', async () => {
    process.env.OPENAI_API_KEY = ''
    process.env.CHAT_MODEL = 'gpt-4o'

    await expect(
      runConversationTurnPreflight({ input, currentUserId: 'user-1', requestStartedAtMs: 1 }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })

  test('accepts a no-key gpt-* turn when CHAT_MODEL=placeholder', async () => {
    process.env.OPENAI_API_KEY = ''
    process.env.CHAT_MODEL = ' Placeholder '

    await expect(
      runConversationTurnPreflight({ input, currentUserId: 'user-1', requestStartedAtMs: 1 }),
    ).resolves.toEqual({ resolvedTurn, idempotentReplay: null })
    expect(resolveConversationTurnOrThrowMock).toHaveBeenCalledWith({ input, currentUserId: 'user-1' })
  })
})
