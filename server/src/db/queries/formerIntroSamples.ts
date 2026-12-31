import type { PoolClient } from 'pg'
import {
  restoreWorkspaceFromJsonFile,
  type WorkspaceExportPayload,
} from '../../utils/workspace/importExport.js'
import { resolveSeedPath } from './exampleWorkspaces.js'

/**
 * Every intro sample that login used to seed, by the title it had. Login finds
 * the sample by title, so an account seeded before a retitle would otherwise get
 * the current sample beside the old one. A seeded workspace carries no marker,
 * so the old seed itself is kept: an old sample is only removed while it still
 * equals its seed (`isUntouchedFormerSample`).
 *
 * When `introWorkspace.json` changes its title, move the old file to
 * `seeds/former/` and add it here.
 */
export const FORMER_INTRO_SAMPLES: Readonly<Record<string, string>> = {
  // 2026-03-22 to 2026-12-26. Its two versions differ only in topic statuses.
  'Project Decision (dummy example)': 'former/intro-project-decision.json',
  // 2026-12-26 to 2026-12-28.
  'Project Decision: Open the Beta Before Billing?': 'former/intro-open-the-beta.json',
}

type NodeRow = { title: string; updated_at: string | Date }
type MessageRow = { role: string; content: string; created_at: string | Date }
type AnnotationRow = { kind: string; quote: string; changed: boolean }

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi

const at = (timestamp: string | Date): string => new Date(timestamp).toISOString()

/** A sample's contents without its ids, which are new in every account (merge events quote them). */
const describeContents = (nodes: NodeRow[], messages: MessageRow[], annotations: AnnotationRow[]): string =>
  JSON.stringify([
    // `updated_at` is set by a trigger on any update, so it stands for every other column.
    nodes.map((node) => JSON.stringify([node.title, at(node.updated_at)])).sort(),
    messages
      .map((message) => JSON.stringify([message.role, at(message.created_at), message.content.replace(UUID, 'id')]))
      .sort(),
    annotations.map((annotation) => JSON.stringify([annotation.kind, annotation.quote, annotation.changed])).sort(),
  ])

const describeSeed = (seed: WorkspaceExportPayload): string =>
  describeContents(
    seed.nodes.map((node) => ({ title: node.title, updated_at: node.updatedAt })),
    seed.messages.map((message) => ({ role: message.role, content: message.content, created_at: message.createdAt })),
    (seed.annotations ?? []).map(({ kind, quote }) => ({ kind, quote, changed: false })),
  )

/**
 * Whether a workspace titled like a former sample is still exactly what login
 * seeded: no topic, message or highlight added, edited or removed, and no turn
 * started. Must run in a transaction: it locks the workspace and its topics, so
 * nothing can be added between this check and the caller's delete.
 */
export const isUntouchedFormerSample = async (client: PoolClient, workspaceId: string): Promise<boolean> => {
  const locked = await client.query<{ title: string }>(
    'SELECT title FROM workspaces WHERE id = $1 FOR UPDATE',
    [workspaceId],
  )
  const seedFile = FORMER_INTRO_SAMPLES[locked.rows[0]?.title ?? '']
  if (!seedFile) {
    return false
  }

  const nodes = await client.query<NodeRow>(
    'SELECT title, updated_at FROM nodes WHERE workspace_id = $1 FOR UPDATE',
    [workspaceId],
  )
  const messages = await client.query<MessageRow>(
    `
    SELECT m.role, m.content, m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    WHERE n.workspace_id = $1
    FOR UPDATE OF m
    `,
    [workspaceId],
  )
  const annotations = await client.query<AnnotationRow>(
    `
    SELECT a.kind, a.quote, (a.deleted_at IS NOT NULL OR a.updated_at <> a.created_at) AS changed
    FROM message_annotations a
    JOIN messages m ON m.id = a.message_id
    JOIN nodes n ON n.id = m.node_id
    WHERE n.workspace_id = $1
    `,
    [workspaceId],
  )
  const turns = await client.query(
    'SELECT 1 FROM conversation_turns t JOIN nodes n ON n.id = t.node_id WHERE n.workspace_id = $1 LIMIT 1',
    [workspaceId],
  )

  const seed = await restoreWorkspaceFromJsonFile(resolveSeedPath(seedFile))
  return (
    turns.rows.length === 0 && describeContents(nodes.rows, messages.rows, annotations.rows) === describeSeed(seed)
  )
}
