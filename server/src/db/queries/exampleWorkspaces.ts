import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ExampleWorkspaceKey } from '@branching/shared/router/schemas/core'
import { query } from '../client.js'
import type { WorkspaceRecord } from '../models/workspace.js'
import {
  createWorkspaceFromRestoredData,
  restoreWorkspaceFromJsonFile,
  type WorkspaceExportPayload,
} from '../../utils/workspace/importExport.js'

const resolveSeedPath = (fileName: string): string => {
  const candidates = [
    resolve(process.cwd(), 'server/src/db/seeds', fileName),
    resolve(process.cwd(), 'src/db/seeds', fileName),
  ]
  return candidates.find((path) => existsSync(path)) ?? candidates[0]
}

const EXAMPLE_PATHS: Record<ExampleWorkspaceKey, string> = {
  'project-decision': resolveSeedPath('introWorkspace.json'),
  'database-selection': resolveSeedPath('database-selection.json'),
  'project-walkthrough': resolveSeedPath('project-walkthrough.json'),
  'project-walkthrough-script': resolveSeedPath('project-walkthrough-script.json'),
  'guided-example': resolveSeedPath('guided-example.json'),
  'slow-reports': resolveSeedPath('example-slow-reports.json'),
  'four-day-week': resolveSeedPath('example-four-day-week.json'),
  'food-waste-talk': resolveSeedPath('example-food-waste-talk.json'),
  'museum-evenings': resolveSeedPath('example-museum-evenings.json'),
  'renovate-or-move': resolveSeedPath('example-renovate-or-move.json'),
  'supplier-contract': resolveSeedPath('example-supplier-contract.json'),
}

const cache = new Map<ExampleWorkspaceKey, Promise<WorkspaceExportPayload>>()

const loadExample = (key: ExampleWorkspaceKey): Promise<WorkspaceExportPayload> => {
  if (!cache.has(key)) {
    cache.set(key, restoreWorkspaceFromJsonFile(EXAMPLE_PATHS[key]))
  }
  return cache.get(key)!
}

const toEpochMs = (timestamp: string): number => {
  const epochMs = Date.parse(timestamp)
  if (Number.isNaN(epochMs)) {
    throw new Error(`Example seed has an unreadable timestamp: ${timestamp}`)
  }
  return epochMs
}

/**
 * Dates a copy of an example as created `now` (A09 walk, finding 5). The seed's
 * own dates are authoring dates: carried over, every copy read "Updated
 * <seed date>" and all copies tied on `created_at`, which orders the
 * workspace list. The workspace is stamped `now`; its nodes and messages keep
 * the seed's spacing and order, shifted so the newest of them lands on `now`.
 * Returns a new payload: the cached seed is never changed.
 */
export const stampExampleCopy = (data: WorkspaceExportPayload, now: Date): WorkspaceExportPayload => {
  const nowMs = now.getTime()
  const contentTimes = [
    ...data.nodes.flatMap((node) => [node.createdAt, node.updatedAt]),
    ...data.messages.map((message) => message.createdAt),
  ].map(toEpochMs)
  const shiftMs = contentTimes.length > 0 ? nowMs - Math.max(...contentTimes) : 0
  const shifted = (timestamp: string): string => new Date(toEpochMs(timestamp) + shiftMs).toISOString()
  const stampedNow = now.toISOString()

  return {
    ...data,
    workspace: { ...data.workspace, createdAt: stampedNow, updatedAt: stampedNow },
    nodes: data.nodes.map((node) => ({
      ...node,
      createdAt: shifted(node.createdAt),
      updatedAt: shifted(node.updatedAt),
    })),
    messages: data.messages.map((message) => ({ ...message, createdAt: shifted(message.createdAt) })),
  }
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The title for a new copy of an example (A09). A title equal to the base
 * counts as 1 and `<base> (n)` counts as n; the copy takes the base when none
 * exist, else one more than the highest. Renamed copies no longer match and
 * are not counted. The login-seeded intro workspace counts too, so a
 * "Project Decision" copy never takes the title the intro seed lock looks up
 * by (`introWorkspace.ts`).
 */
export const nextExampleTitle = (base: string, existingTitles: readonly string[]): string => {
  const numbered = new RegExp(`^${escapeRegExp(base)} \\((\\d+)\\)$`)
  let highest = 0
  for (const title of existingTitles) {
    if (title === base) {
      highest = Math.max(highest, 1)
      continue
    }
    const match = numbered.exec(title)
    if (match) {
      highest = Math.max(highest, Number(match[1]))
    }
  }
  return highest === 0 ? base : `${base} (${highest + 1})`
}

const listWorkspaceTitlesForAuthor = async (authorUserId: string): Promise<string[]> => {
  const result = await query<{ title: string }>(
    `
    SELECT title
    FROM workspaces
    WHERE author_user_id = $1
    `,
    [authorUserId],
  )
  return result.rows.map((row) => row.title)
}

const exampleCreateLocks = new Map<string, Promise<WorkspaceRecord>>()

export const createWorkspaceFromExample = async (
  key: ExampleWorkspaceKey,
  userId: string,
): Promise<WorkspaceRecord> => {
  // NOTE: @todo This coalescing is process-local only, like the intro seed lock
  // (`introWorkspace.ts`): two server instances could each create a copy. A
  // database guarantee needs a uniqueness constraint, which is a schema change.
  const lockKey = `${userId}:${key}`
  const inFlightCreate = exampleCreateLocks.get(lockKey)
  if (inFlightCreate) {
    return inFlightCreate
  }

  const createPromise = (async (): Promise<WorkspaceRecord> => {
    const data = await loadExample(key)
    const existingTitles = await listWorkspaceTitlesForAuthor(userId)
    const { workspace } = await createWorkspaceFromRestoredData({
      restoredData: stampExampleCopy(data, new Date()),
      targetAuthorUserId: userId,
      workspaceTitle: nextExampleTitle(data.workspace.title, existingTitles),
    })
    return workspace
  })()

  exampleCreateLocks.set(lockKey, createPromise)
  try {
    return await createPromise
  } finally {
    if (exampleCreateLocks.get(lockKey) === createPromise) {
      exampleCreateLocks.delete(lockKey)
    }
  }
}
