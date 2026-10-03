import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { query } from '../client.js'
import type { WorkspaceRecord } from '../models/workspace.js'
import {
  createWorkspaceFromRestoredData,
  type CreateWorkspaceFromRestoredDataResult,
} from '../../utils/workspace/importExport.js'
import { createWorkspaceFromExample, nextExampleTitle } from './exampleWorkspaces'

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
    const base = 'Project Decision (dummy example)'

    expect(nextExampleTitle(base, [base])).toBe('Project Decision (dummy example) (2)')
    expect(nextExampleTitle(base, [base, `${base} (2)`])).toBe('Project Decision (dummy example) (3)')
    expect(nextExampleTitle(base, ['Project Decision dummy example (4)'])).toBe(base)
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
