import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import type { PoolClient } from 'pg'
import { restoreWorkspaceFromJsonFile } from '../../utils/workspace/importExport'
import { getClient, query } from '../client.js'
import { resolveSeedPath } from './exampleWorkspaces'
import { FORMER_INTRO_SAMPLES, isUntouchedFormerSample } from './formerIntroSamples'
import { seedIntroWorkspace } from './introWorkspace'

// The locks, triggers and cascades are checked on Postgres in `introWorkspace.pg.test.ts`.
jest.mock('../client.js', () => ({ getClient: jest.fn(), query: jest.fn() }))

const queryMock = query as unknown as jest.MockedFunction<typeof query>
const getClientMock = getClient as jest.MockedFunction<typeof getClient>

const former = Object.entries(FORMER_INTRO_SAMPLES)

/** Answers the check's five queries with the rows a login seed would have left. */
const clientHolding = async (title: string, file: string, editContent = (content: string) => content) => {
  const seed = await restoreWorkspaceFromJsonFile(resolveSeedPath(file))
  const answers = [
    [{ title }],
    seed.nodes.map((node) => ({ title: node.title, updated_at: new Date(node.updatedAt) })),
    seed.messages.map((message, index) => ({
      role: message.role,
      content: index === 0 ? editContent(message.content) : message.content,
      created_at: new Date(message.createdAt),
    })),
    (seed.annotations ?? []).map(({ kind, quote }) => ({ kind, quote, changed: false })),
    [],
  ]
  return { query: jest.fn(async () => ({ rows: answers.shift() })) } as unknown as PoolClient
}

describe('former intro samples', () => {
  beforeEach(() => {
    queryMock.mockReset()
    getClientMock.mockReset()
  })

  test.each(former)('"%s" is the title its kept seed had', async (title, file) => {
    expect((await restoreWorkspaceFromJsonFile(resolveSeedPath(file))).workspace.title).toBe(title)
  })

  test('the current sample is not listed as a former one', async () => {
    const current = await restoreWorkspaceFromJsonFile(resolveSeedPath('introWorkspace.json'))
    expect(Object.keys(FORMER_INTRO_SAMPLES)).not.toContain(current.workspace.title)
  })

  test.each(former)('"%s" is untouched as seeded, and not once a message is edited', async (title, file) => {
    expect(await isUntouchedFormerSample(await clientHolding(title, file), 'w1')).toBe(true)
    const edited = await clientHolding(title, file, (content) => `${content} (mine)`)
    expect(await isUntouchedFormerSample(edited, 'w1')).toBe(false)
  })

  test('a workspace with any other title is never a former sample', async () => {
    const client = await clientHolding('My own workspace', former[0][1])
    expect(await isUntouchedFormerSample(client, 'w1')).toBe(false)
  })

  test('a login that has the current sample and no former one writes nothing', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ id: 'w1', title: 'Museum Evening Hours' }] } as never)
    queryMock.mockResolvedValueOnce({ rows: [] } as never)

    expect((await seedIntroWorkspace('u1')).id).toBe('w1')
    expect(getClientMock).not.toHaveBeenCalled()
  })
})
