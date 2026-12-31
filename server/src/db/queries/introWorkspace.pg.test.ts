import { afterAll, beforeEach, describe, expect, test } from '@jest/globals'
import { randomUUID } from 'node:crypto'
import {
  createWorkspaceFromRestoredData,
  restoreWorkspaceFromJsonFile,
} from '../../utils/workspace/importExport'
import { closePool, query } from '../client'
import { createWorkspaceFromExample, resolveSeedPath } from './exampleWorkspaces'
import { seedIntroWorkspace } from './introWorkspace'
import { deleteWorkspaceForAuthor } from './workspace'

// Replacing a former intro sample rests on row locks, triggers and cascades, so
// it is checked on a real, migrated Postgres. Opt-in, because CI has none:
//
//   psql -d postgres -c 'CREATE DATABASE bdw_test_intro'
//   DATABASE_URL=postgresql://localhost/bdw_test_intro yarn db:init
//   INTRO_TEST_DATABASE_URL=postgresql://localhost/bdw_test_intro \
//     yarn test:unit server/src/db/queries/introWorkspace.pg.test.ts
const testDatabaseUrl = process.env.INTRO_TEST_DATABASE_URL
if (testDatabaseUrl) {
  if (!new URL(testDatabaseUrl).pathname.startsWith('/bdw_test_')) {
    throw new Error('INTRO_TEST_DATABASE_URL must name a bdw_test_* database.')
  }
  process.env.DATABASE_URL = testDatabaseUrl
}
const describeOnPostgres = testDatabaseUrl ? describe : describe.skip

const CURRENT = 'Museum Evening Hours'
const FORMER = [
  ['Project Decision (dummy example)', 'former/intro-project-decision.json'],
  ['Project Decision: Open the Beta Before Billing?', 'former/intro-open-the-beta.json'],
] as const
const [, [BETA, BETA_FILE]] = FORMER

const CHILD_TABLES = ['nodes', 'messages', 'message_annotations', 'conversation_turns'] as const

let userId: string

const newUser = async (): Promise<string> => {
  const result = await query<{ id: string }>(
    'INSERT INTO users (auth_user_id) VALUES ($1) RETURNING id',
    [`test:${randomUUID()}`],
  )
  return result.rows[0].id
}

const seedSample = async (file: string, targetAuthorUserId = userId) =>
  createWorkspaceFromRestoredData({
    restoredData: await restoreWorkspaceFromJsonFile(resolveSeedPath(file)),
    targetAuthorUserId,
  })

const titles = async (author = userId): Promise<string[]> => {
  const result = await query<{ title: string }>(
    'SELECT title FROM workspaces WHERE author_user_id = $1 ORDER BY title',
    [author],
  )
  return result.rows.map((row) => row.title)
}

const childCounts = async (): Promise<Record<string, number>> => {
  const counts: Record<string, number> = {}
  for (const table of CHILD_TABLES) {
    const result = await query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table}`)
    counts[table] = result.rows[0].count
  }
  return counts
}

describeOnPostgres('seedIntroWorkspace on Postgres', () => {
  beforeEach(async () => {
    await query('DROP TRIGGER IF EXISTS test_refuse_workspace_delete ON workspaces')
    await query('TRUNCATE users, workspaces CASCADE')
    userId = await newUser()
  })

  afterAll(async () => {
    await closePool()
  })

  test('an account with no sample gets the current one, once', async () => {
    const first = await seedIntroWorkspace(userId)
    const second = await seedIntroWorkspace(userId)

    expect(first.title).toBe(CURRENT)
    expect(second.id).toBe(first.id)
    expect(await titles()).toEqual([CURRENT])
  })

  test.each(FORMER)('an untouched "%s" is replaced, leaving no child rows behind', async (_title, file) => {
    await seedIntroWorkspace(await newUser())
    const onlyCurrent = await childCounts()
    await query('TRUNCATE users, workspaces CASCADE')
    userId = await newUser()
    await seedSample(file)

    const seeded = await seedIntroWorkspace(userId)
    expect(seeded.title).toBe(CURRENT)
    expect(await titles()).toEqual([CURRENT])
    expect(await childCounts()).toEqual(onlyCurrent)

    expect((await seedIntroWorkspace(userId)).id).toBe(seeded.id)
    expect(await titles()).toEqual([CURRENT])
  })

  test('an account with the current and both former samples keeps only the current', async () => {
    const current = await seedIntroWorkspace(userId)
    for (const [, file] of FORMER) await seedSample(file)

    expect((await seedIntroWorkspace(userId)).id).toBe(current.id)
    expect(await titles()).toEqual([CURRENT])
  })

  test('concurrent logins replace it once', async () => {
    await seedSample(BETA_FILE)
    const seeded = await Promise.all([1, 2, 3].map(() => seedIntroWorkspace(userId)))

    expect(new Set(seeded.map((workspace) => workspace.id)).size).toBe(1)
    expect(await titles()).toEqual([CURRENT])
  })

  const touches: Array<[string, (sample: Awaited<ReturnType<typeof seedSample>>) => Promise<unknown>]> = [
    [
      'a new message',
      ({ workspace }) =>
        query(`INSERT INTO messages (node_id, author_user_id, role, content) VALUES ($1, $2, 'user', 'Mine')`, [
          workspace.rootNodeId,
          userId,
        ]),
    ],
    [
      'an edited message',
      ({ sourceToPersistedMessageId }) =>
        query(`UPDATE messages SET content = content || ' (mine)' WHERE id = $1`, [
          Object.values(sourceToPersistedMessageId)[0],
        ]),
    ],
    [
      'a deleted message',
      ({ workspace }) =>
        query(
          `DELETE FROM messages WHERE id = (
             SELECT id FROM messages WHERE node_id = $1 ORDER BY created_at DESC LIMIT 1)`,
          [workspace.rootNodeId],
        ),
    ],
    [
      'a new branch',
      ({ workspace }) =>
        query(
          `INSERT INTO nodes (workspace_id, author_user_id, parent_node_id, type, title, status, confidence, summary)
           VALUES ($1, $2, $3, 'question', 'Mine', 'open', 'medium', '')`,
          [workspace.id, userId, workspace.rootNodeId],
        ),
    ],
    [
      'an edited branch',
      ({ workspace }) => query(`UPDATE nodes SET summary = 'Mine' WHERE id = $1`, [workspace.rootNodeId]),
    ],
    [
      'a new highlight',
      ({ sourceToPersistedMessageId }) =>
        query(
          `INSERT INTO message_annotations
             (message_id, kind, quote, start_offset, end_offset, selector_json, created_by_user_id, idempotency_key)
           SELECT message_id, 'suggestion', quote, start_offset, end_offset, selector_json, created_by_user_id, 'mine'
           FROM message_annotations WHERE message_id = ANY($1::uuid[]) LIMIT 1`,
          [Object.values(sourceToPersistedMessageId)],
        ),
    ],
    [
      'a removed highlight',
      ({ sourceToPersistedAnnotationId }) =>
        query('UPDATE message_annotations SET deleted_at = NOW() WHERE id = $1', [
          Object.values(sourceToPersistedAnnotationId)[0],
        ]),
    ],
  ]

  test.each(touches)('a former sample with %s is kept beside one current sample', async (_name, touch) => {
    const sample = await seedSample(BETA_FILE)
    const change = await touch(sample)
    expect(change).toMatchObject({ rowCount: 1 })
    const before = await childCounts()

    const seeded = await seedIntroWorkspace(userId)
    await seedIntroWorkspace(userId)

    expect(await titles()).toEqual([CURRENT, BETA])
    await deleteWorkspaceForAuthor(seeded.id, userId)
    expect(await childCounts()).toEqual(before)
  })

  test('leaves other accounts and own workspaces that only share the title alone', async () => {
    const other = await newUser()
    await seedSample(BETA_FILE, other)
    await createWorkspaceFromRestoredData({
      restoredData: await restoreWorkspaceFromJsonFile(resolveSeedPath('guided-example.json')),
      targetAuthorUserId: userId,
      workspaceTitle: BETA,
    })

    await seedIntroWorkspace(userId)

    expect(await titles()).toEqual([CURRENT, BETA])
    expect(await titles(other)).toEqual([BETA])
  })

  test('a failed removal rolls the new sample back, and the next login succeeds', async () => {
    await seedSample(BETA_FILE)
    await query(`
      CREATE OR REPLACE FUNCTION test_refuse_workspace_delete() RETURNS TRIGGER LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'refused by test'; END; $$`)
    await query(`
      CREATE TRIGGER test_refuse_workspace_delete BEFORE DELETE ON workspaces
      FOR EACH ROW EXECUTE FUNCTION test_refuse_workspace_delete()`)

    await expect(seedIntroWorkspace(userId)).rejects.toThrow('refused by test')
    expect(await titles()).toEqual([BETA])

    await query('DROP TRIGGER test_refuse_workspace_delete ON workspaces')
    await seedIntroWorkspace(userId)
    expect(await titles()).toEqual([CURRENT])
  })

  // Unchanged behaviour, pinned: the lookup is by title, so a deleted sample returns.
  test('a deleted current sample is added again at the next login', async () => {
    const first = await seedIntroWorkspace(userId)
    await deleteWorkspaceForAuthor(first.id, userId)

    expect((await seedIntroWorkspace(userId)).id).not.toBe(first.id)
    expect(await titles()).toEqual([CURRENT])
  })

  test('a museum copy made from the create menu is not a former sample', async () => {
    await seedIntroWorkspace(userId)
    await createWorkspaceFromExample('museum-evenings', userId)
    await seedIntroWorkspace(userId)

    expect(await titles()).toEqual([CURRENT, `${CURRENT} (2)`])
  })
})
