import { query } from '../client.js'
import type { WorkspaceRecord } from '../models/workspace.js'
import { withTransaction } from '../transaction.js'
import { resolveSeedPath } from './exampleWorkspaces.js'
import { FORMER_INTRO_SAMPLES, isUntouchedFormerSample } from './formerIntroSamples.js'
import { deleteWorkspaceForAuthor } from './scoped.js'
import {
  insertRestoredWorkspace,
  restoreWorkspaceFromJsonFile,
  type WorkspaceExportPayload,
} from '../../utils/workspace/importExport.js'

type WorkspaceRow = {
  id: string
  title: string
  summary: string | null
  author_user_id: string
  root_node_id: string
  created_at: string
  updated_at: string
}

const mapWorkspaceRow = (row: WorkspaceRow): WorkspaceRecord => ({
  id: row.id,
  title: row.title,
  summary: row.summary,
  authorUserId: row.author_user_id,
  rootNodeId: row.root_node_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

const introWorkspacePath = resolveSeedPath('introWorkspace.json')

let introWorkspaceDataPromise: Promise<WorkspaceExportPayload> | null = null
const loadIntroWorkspaceData = async (): Promise<WorkspaceExportPayload> => {
  if (!introWorkspaceDataPromise) {
    introWorkspaceDataPromise = restoreWorkspaceFromJsonFile(introWorkspacePath)
  }
  return introWorkspaceDataPromise
}

const listFormerSampleIds = async (authorUserId: string): Promise<string[]> => {
  const result = await query<{ id: string }>(
    `
    SELECT id
    FROM workspaces
    WHERE author_user_id = $1
      AND title = ANY($2::text[])
    ORDER BY id
    `,
    [authorUserId, Object.keys(FORMER_INTRO_SAMPLES)],
  )
  return result.rows.map((row) => row.id)
}

const introWorkspaceSeedLocks = new Map<string, Promise<WorkspaceRecord>>()

/**
 * Makes sure the account has the current intro sample, and removes any former
 * one the user never touched. A former sample with the user's own work in it
 * stays, beside the current one. Safe to repeat at every login.
 */
export const seedIntroWorkspace = async (authorUserId: string): Promise<WorkspaceRecord> => {
  // NOTE: @todo This lock is process-local only; it does not coordinate across multiple server instances.
  const inFlightSeed = introWorkspaceSeedLocks.get(authorUserId)
  if (inFlightSeed) {
    return inFlightSeed
  }

  const seedPromise = (async (): Promise<WorkspaceRecord> => {
    const introWorkspaceData = await loadIntroWorkspaceData()
    const introWorkspaceTitle = introWorkspaceData.workspace.title

    // @todo(seed-idempotency): Enforce DB-level uniqueness for (author_user_id, intro workspace title)
    // and replace this process-local lock with an upsert/constraint-backed flow.
    const existingResult = await query<WorkspaceRow>(
      `
      SELECT
        w.id,
        w.title,
        NULLIF(BTRIM(rn.summary), '') AS summary,
        w.author_user_id,
        w.root_node_id,
        w.created_at,
        w.updated_at
      FROM workspaces w
      LEFT JOIN nodes rn ON rn.id = w.root_node_id
      WHERE w.author_user_id = $1
        AND w.title = $2
      ORDER BY w.created_at ASC
      LIMIT 1
      `,
      [authorUserId, introWorkspaceTitle],
    )

    const existing = existingResult.rows.length > 0 ? mapWorkspaceRow(existingResult.rows[0]) : null

    const formerSampleIds = await listFormerSampleIds(authorUserId)
    if (existing && formerSampleIds.length === 0) {
      return existing
    }

    return withTransaction(async (client) => {
      const current =
        existing ??
        (
          await insertRestoredWorkspace(client, {
            restoredData: introWorkspaceData,
            targetAuthorUserId: authorUserId,
            workspaceTitle: introWorkspaceTitle,
          })
        ).workspace

      for (const formerSampleId of formerSampleIds) {
        if (await isUntouchedFormerSample(client, formerSampleId)) {
          await deleteWorkspaceForAuthor(formerSampleId, authorUserId, client)
        }
      }
      return current
    })
  })()

  introWorkspaceSeedLocks.set(authorUserId, seedPromise)
  try {
    return await seedPromise
  } finally {
    if (introWorkspaceSeedLocks.get(authorUserId) === seedPromise) {
      introWorkspaceSeedLocks.delete(authorUserId)
    }
  }
}
