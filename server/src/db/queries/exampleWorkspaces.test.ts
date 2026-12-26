import { resolve } from 'node:path'
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { query } from '../client.js'
import type { WorkspaceRecord } from '../models/workspace.js'
import {
  createWorkspaceFromRestoredData,
  restoreWorkspaceFromJsonFile,
  type CreateWorkspaceFromRestoredDataResult,
  type WorkspaceExportPayload,
} from '../../utils/workspace/importExport.js'
import { createWorkspaceFromExample, nextExampleTitle, stampExampleCopy } from './exampleWorkspaces'

jest.mock('../client.js', () => ({
  query: jest.fn(),
}))

jest.mock('../../utils/workspace/importExport.js', () => {
  const actual = jest.requireActual<typeof import('../../utils/workspace/importExport')>(
    '../../utils/workspace/importExport',
  )
  return {
    ...actual,
    createWorkspaceFromRestoredData: jest.fn(),
  }
})

const queryMock = query as unknown as jest.MockedFunction<typeof query>
const createFromRestoredMock = createWorkspaceFromRestoredData as jest.MockedFunction<
  typeof createWorkspaceFromRestoredData
>

const workspaceRecord = (id: string, title = 'Guided example'): WorkspaceRecord => ({
  id,
  title,
  summary: null,
  authorUserId: 'u1',
  rootNodeId: `${id}-root`,
  createdAt: '2026-10-03T00:00:00.000Z',
  updatedAt: '2026-10-03T00:00:00.000Z',
})

const createdResult = (id: string): CreateWorkspaceFromRestoredDataResult => ({
  workspace: workspaceRecord(id),
  sourceToPersistedNodeId: {},
  sourceToPersistedMessageId: {},
  sourceToPersistedAnnotationId: {},
})

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void }

const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

describe('nextExampleTitle', () => {
  test('takes the base when no copy exists', () => {
    expect(nextExampleTitle('Guided example', [])).toBe('Guided example')
    expect(nextExampleTitle('Guided example', ['My own workspace'])).toBe('Guided example')
  })

  test('numbers the second copy (2)', () => {
    expect(nextExampleTitle('Guided example', ['Guided example'])).toBe('Guided example (2)')
  })

  test('numbers after the highest copy, across gaps', () => {
    expect(
      nextExampleTitle('Guided example', ['Guided example', 'Guided example (2)', 'Guided example (5)']),
    ).toBe('Guided example (6)')
  })

  test('ignores renamed copies', () => {
    expect(nextExampleTitle('Guided example', ['Guided example draft'])).toBe('Guided example')
    expect(nextExampleTitle('Guided example', ['Guided example (2) notes'])).toBe('Guided example')
  })

  test('escapes regex characters in the base, so the intro title counts as 1', () => {
    const base = 'Project Decision: Open the Beta Before Billing?'

    expect(nextExampleTitle(base, [base])).toBe('Project Decision: Open the Beta Before Billing? (2)')
    expect(nextExampleTitle(base, [base, `${base} (2)`])).toBe('Project Decision: Open the Beta Before Billing? (3)')
    // An unescaped `?` would make the final "g" optional and count this one.
    expect(nextExampleTitle(base, ['Project Decision: Open the Beta Before Billin (4)'])).toBe(base)
  })
})

describe('stampExampleCopy', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 9, 3, 0, 0, seconds)).toISOString()
  const seed = {
    formatVersion: 'workspace-export.v1',
    exportedAt: at(0),
    workspace: {
      sourceWorkspaceId: 'aaaaaaaa-0000-4000-a000-000000000001',
      title: 'Example',
      authorUserId: 'aaaaaaaa-0000-4000-a000-000000000002',
      rootNodeSourceId: 'aaaaaaaa-0000-4000-a000-000000000003',
      createdAt: at(0),
      updatedAt: at(0),
    },
    nodes: [
      { createdAt: at(0), updatedAt: at(1) },
      { createdAt: at(2), updatedAt: at(3) },
    ],
    messages: [{ createdAt: at(1) }, { createdAt: at(4) }, { createdAt: at(2) }],
  } as unknown as WorkspaceExportPayload
  const now = new Date('2026-11-20T12:00:00.000Z')
  const secondsBeforeNow = (timestamp: string) => (now.getTime() - Date.parse(timestamp)) / 1000

  test('stamps the workspace now and ends its content at now, spacing and order kept', () => {
    const copy = stampExampleCopy(seed, now)

    expect(copy.workspace.createdAt).toBe(now.toISOString())
    expect(copy.workspace.updatedAt).toBe(now.toISOString())
    expect(copy.messages.map((message) => secondsBeforeNow(message.createdAt))).toEqual([3, 0, 2])
    expect(copy.nodes.map((node) => [secondsBeforeNow(node.createdAt), secondsBeforeNow(node.updatedAt)])).toEqual([
      [4, 3],
      [2, 1],
    ])
    expect(copy.exportedAt).toBe(seed.exportedAt)
    expect(copy.workspace.title).toBe('Example')
  })

  test('returns a new payload and leaves the seed unchanged', () => {
    const before = JSON.stringify(seed)
    const copy = stampExampleCopy(seed, now)

    expect(copy).not.toBe(seed)
    expect(JSON.stringify(seed)).toBe(before)
  })

  test('refuses an unreadable timestamp', () => {
    const broken = { ...seed, messages: [{ createdAt: 'yesterday-ish' }] } as unknown as WorkspaceExportPayload

    expect(() => stampExampleCopy(broken, now)).toThrow('unreadable timestamp: yesterday-ish')
  })
})

describe('createWorkspaceFromExample', () => {
  beforeEach(() => {
    queryMock.mockReset()
    createFromRestoredMock.mockReset()
    queryMock.mockResolvedValue({ rows: [] } as never)
  })

  test('loads the guided seed and titles the copy from the author’s titles', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ title: 'Guided example' }] } as never)
    createFromRestoredMock.mockResolvedValueOnce(createdResult('w1'))

    const workspace = await createWorkspaceFromExample('guided-example', 'u1')

    expect(workspace.id).toBe('w1')
    expect(queryMock).toHaveBeenCalledTimes(1)
    expect(queryMock.mock.calls[0][1]).toEqual(['u1'])
    expect(createFromRestoredMock).toHaveBeenCalledTimes(1)
    const input = createFromRestoredMock.mock.calls[0][0]
    expect(input.restoredData.workspace.title).toBe('Guided example')
    expect(input.restoredData.nodes).toHaveLength(1)
    expect(input.targetAuthorUserId).toBe('u1')
    expect(input.workspaceTitle).toBe('Guided example (2)')
  })

  test('coalesces concurrent creates for one user and key into one workspace', async () => {
    const pending = deferred<CreateWorkspaceFromRestoredDataResult>()
    createFromRestoredMock.mockReturnValueOnce(pending.promise)

    const first = createWorkspaceFromExample('guided-example', 'u1')
    const second = createWorkspaceFromExample('guided-example', 'u1')
    pending.resolve(createdResult('w1'))

    const [firstWorkspace, secondWorkspace] = await Promise.all([first, second])
    expect(createFromRestoredMock).toHaveBeenCalledTimes(1)
    expect(firstWorkspace).toBe(secondWorkspace)
    expect(firstWorkspace.id).toBe('w1')
  })

  test('does not coalesce different users or different keys', async () => {
    createFromRestoredMock
      .mockResolvedValueOnce(createdResult('w1'))
      .mockResolvedValueOnce(createdResult('w2'))
      .mockResolvedValueOnce(createdResult('w3'))

    const workspaces = await Promise.all([
      createWorkspaceFromExample('guided-example', 'u1'),
      createWorkspaceFromExample('guided-example', 'u2'),
      createWorkspaceFromExample('database-selection', 'u1'),
    ])

    expect(createFromRestoredMock).toHaveBeenCalledTimes(3)
    expect(workspaces.map((workspace) => workspace.id).sort()).toEqual(['w1', 'w2', 'w3'])
  })

  test('creates again once the first create has settled', async () => {
    createFromRestoredMock
      .mockResolvedValueOnce(createdResult('w1'))
      .mockResolvedValueOnce(createdResult('w2'))

    const first = await createWorkspaceFromExample('guided-example', 'u1')
    const second = await createWorkspaceFromExample('guided-example', 'u1')

    expect(createFromRestoredMock).toHaveBeenCalledTimes(2)
    expect([first.id, second.id]).toEqual(['w1', 'w2'])
  })

  test('dates each copy at its creation, leaving the seed as it is (walk finding 5)', async () => {
    createFromRestoredMock
      .mockResolvedValueOnce(createdResult('w1'))
      .mockResolvedValueOnce(createdResult('w2'))

    const before = Date.now()
    await createWorkspaceFromExample('guided-example', 'u1')
    await new Promise((settle) => setTimeout(settle, 5))
    await createWorkspaceFromExample('guided-example', 'u1')
    const after = Date.now()

    const [first, second] = createFromRestoredMock.mock.calls.map(([input]) => input.restoredData)
    for (const copy of [first, second]) {
      const created = Date.parse(copy.workspace.createdAt)
      expect(created).toBeGreaterThanOrEqual(before)
      expect(created).toBeLessThanOrEqual(after)
      expect(copy.workspace.updatedAt).toBe(copy.workspace.createdAt)
      // The newest message lands on the workspace's own time.
      expect(copy.messages[copy.messages.length - 1].createdAt).toBe(copy.workspace.createdAt)
    }
    // Two copies no longer tie on created_at, so the list orders them newest first.
    expect(Date.parse(second.workspace.createdAt)).toBeGreaterThan(Date.parse(first.workspace.createdAt))
    // Each copy keeps the seed's message spacing, measured back from its newest message.
    const seed = await restoreWorkspaceFromJsonFile(resolve(process.cwd(), 'server/src/db/seeds/guided-example.json'))
    const spacing = (messages: { createdAt: string }[]) =>
      messages.map((message) => Date.parse(messages[messages.length - 1].createdAt) - Date.parse(message.createdAt))
    expect(spacing(first.messages)).toEqual(spacing(seed.messages))
    expect(spacing(second.messages)).toEqual(spacing(seed.messages))
  })

  test('creates again after a failed create', async () => {
    createFromRestoredMock
      .mockRejectedValueOnce(new Error('insert failed'))
      .mockResolvedValueOnce(createdResult('w2'))

    await expect(createWorkspaceFromExample('guided-example', 'u1')).rejects.toThrow('insert failed')
    const retried = await createWorkspaceFromExample('guided-example', 'u1')

    expect(createFromRestoredMock).toHaveBeenCalledTimes(2)
    expect(retried.id).toBe('w2')
  })
})
