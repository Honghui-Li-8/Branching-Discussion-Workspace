import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  STRUCTURAL_MESSAGE_TYPES,
  isStructuralMessageMetadata,
  parseBranchEventMetadata,
  parseMergeEventMetadata,
  parseMergeProposalMetadata,
} from '@branching/shared'
import { getClient, query } from '../../db/client.js'
import type { MessageRole } from '../../db/models/message.js'
import type { NodeConfidence, NodeStatus, NodeType } from '../../db/models/node.js'
import type { WorkspaceRecord } from '../../db/models/workspace.js'
import { getWorkspaceById, listNodesByWorkspace } from '../../db/queries/internal.js'

const nodeTypeSchema = z.enum(['decision', 'question', 'option', 'constraint'])
const nodeStatusSchema = z.enum([
  'open',
  'exploring',
  'needs_approval',
  'approved',
  'deferred',
  'closed',
  'merged',
])
const nodeConfidenceSchema = z.enum(['low', 'medium', 'high'])
const messageRoleSchema = z.enum(['user', 'assistant', 'system'])

const workspaceExportNodeSchema = z.object({
  sourceNodeId: z.uuid(),
  sourceParentNodeId: z.uuid(),
  workspaceSourceId: z.uuid(),
  authorUserId: z.uuid(),
  depth: z.number().int().nonnegative(),
  type: nodeTypeSchema,
  title: z.string(),
  status: nodeStatusSchema,
  confidence: nodeConfidenceSchema,
  summary: z.string(),
  conclusion: z.string().nullable(),
  rationale: z.string().nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
})

const workspaceExportMessageSchema = z.object({
  sourceMessageId: z.uuid(),
  nodeSourceId: z.uuid(),
  authorUserId: z.uuid(),
  role: messageRoleSchema,
  content: z.string(),
  createdAt: z.string().min(1),
  /**
   * FA-01: a structural message's metadata (branch event, merge proposal,
   * merge event). Ids inside it are source ids and are remapped on import.
   * Optional: plain messages, and seeds written before this, have none.
   */
  metadata: z.record(z.string(), z.unknown()).optional(),
})

const selectorRangeSchema = z.object({
  quote: z.string().min(1),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
})

/**
 * FA-01: a recorded branch point — the highlight on the parent's reply that a
 * branch was started from (`message_annotations`).
 */
const workspaceExportAnnotationSchema = z.object({
  sourceAnnotationId: z.uuid(),
  messageSourceId: z.uuid(),
  leadsToNodeSourceId: z.uuid().nullable(),
  authorUserId: z.uuid(),
  kind: z.enum(['branch', 'suggestion', 'suggestion-branch']),
  quote: z.string().min(1),
  startOffset: z.number().int().nonnegative().nullable(),
  endOffset: z.number().int().nonnegative().nullable(),
  selectorJson: z.object({ selector: z.array(selectorRangeSchema).min(1) }),
})

const workspaceExportSchema = z.object({
  formatVersion: z.literal('workspace-export.v1'),
  exportedAt: z.string().min(1),
  workspace: z.object({
    sourceWorkspaceId: z.uuid(),
    title: z.string(),
    authorUserId: z.uuid(),
    rootNodeSourceId: z.uuid(),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  }),
  nodes: z.array(workspaceExportNodeSchema),
  messages: z.array(workspaceExportMessageSchema),
  annotations: z.array(workspaceExportAnnotationSchema).optional(),
  /**
   * Deleted records that surviving structural messages still name: a merge
   * event outlives its branch, and either event outlives its source message.
   * Listed so the import can tell them from a broken reference.
   */
  missingReferences: z
    .object({ nodes: z.array(z.uuid()), messages: z.array(z.uuid()) })
    .optional(),
})

type ExportMessageRow = {
  id: string
  node_id: string
  author_user_id: string
  role: MessageRole
  content: string
  created_at: string | Date
  metadata: unknown
}

type ExportAnnotationRow = {
  id: string
  message_id: string
  leads_to_node_id: string | null
  created_by_user_id: string
  kind: 'branch' | 'suggestion' | 'suggestion-branch'
  quote: string
  start_offset: number | null
  end_offset: number | null
  selector_json: { selector: Array<{ quote: string; start: number; end: number }> }
}

type GeneratedIdsRow = {
  workspace_id: string
  root_node_id: string
}

type IdRow = {
  id: string
}

type WorkspaceRow = {
  id: string
  title: string
  summary: string | null
  author_user_id: string
  root_node_id: string
  created_at: string
  updated_at: string
}

export type WorkspaceExportPayload = z.infer<typeof workspaceExportSchema>

export type CreateWorkspaceFromRestoredDataInput = {
  restoredData: WorkspaceExportPayload
  targetAuthorUserId: string
  workspaceTitle?: string
  preserveOriginalAuthors?: boolean
}

export type CreateWorkspaceFromRestoredDataResult = {
  workspace: WorkspaceRecord
  sourceToPersistedNodeId: Record<string, string>
  sourceToPersistedMessageId: Record<string, string>
  sourceToPersistedAnnotationId: Record<string, string>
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

const validateWorkspaceExportPayload = (payload: WorkspaceExportPayload): WorkspaceExportPayload => {
  if (payload.nodes.length === 0) {
    throw new Error('Workspace export must contain at least one node.')
  }

  const nodeById = new Map<string, WorkspaceExportPayload['nodes'][number]>()
  for (const node of payload.nodes) {
    if (node.workspaceSourceId !== payload.workspace.sourceWorkspaceId) {
      throw new Error(`Node ${node.sourceNodeId} references an unexpected workspace id.`)
    }
    if (nodeById.has(node.sourceNodeId)) {
      throw new Error(`Duplicate node source id found: ${node.sourceNodeId}`)
    }
    nodeById.set(node.sourceNodeId, node)
  }

  const rootNode = nodeById.get(payload.workspace.rootNodeSourceId)
  if (!rootNode) {
    throw new Error('Root node not found in exported nodes array.')
  }
  if (rootNode.sourceParentNodeId !== rootNode.sourceNodeId || rootNode.depth !== 0) {
    throw new Error('Root node must be self-parented and have depth=0.')
  }

  const selfParentNodeCount = payload.nodes.filter(
    (node) => node.sourceParentNodeId === node.sourceNodeId,
  ).length
  if (selfParentNodeCount !== 1) {
    throw new Error('Export must contain exactly one self-parented root node.')
  }

  for (const node of payload.nodes) {
    if (node.sourceNodeId === payload.workspace.rootNodeSourceId) {
      continue
    }
    if (node.sourceParentNodeId === node.sourceNodeId) {
      throw new Error(`Non-root node ${node.sourceNodeId} cannot be self-parented.`)
    }
    const parentNode = nodeById.get(node.sourceParentNodeId)
    if (!parentNode) {
      throw new Error(`Parent node ${node.sourceParentNodeId} not found for node ${node.sourceNodeId}.`)
    }
    if (node.depth <= parentNode.depth) {
      throw new Error(`Node ${node.sourceNodeId} depth must be greater than its parent depth.`)
    }
  }

  const messageIdSet = new Set<string>()
  for (const message of payload.messages) {
    if (messageIdSet.has(message.sourceMessageId)) {
      throw new Error(`Duplicate message source id found: ${message.sourceMessageId}`)
    }
    messageIdSet.add(message.sourceMessageId)

    if (!nodeById.has(message.nodeSourceId)) {
      throw new Error(`Message ${message.sourceMessageId} references unknown node ${message.nodeSourceId}.`)
    }
  }

  const messageNodeById = new Map(payload.messages.map((message) => [message.sourceMessageId, message.nodeSourceId]))
  const annotationIdSet = new Set<string>()
  for (const annotation of payload.annotations ?? []) {
    if (annotationIdSet.has(annotation.sourceAnnotationId)) {
      throw new Error(`Duplicate annotation source id found: ${annotation.sourceAnnotationId}`)
    }
    annotationIdSet.add(annotation.sourceAnnotationId)
    const messageNodeId = messageNodeById.get(annotation.messageSourceId)
    if (!messageNodeId) {
      throw new Error(`Annotation ${annotation.sourceAnnotationId} references unknown message ${annotation.messageSourceId}.`)
    }
    if (annotation.leadsToNodeSourceId !== null) {
      const branch = nodeById.get(annotation.leadsToNodeSourceId)
      if (!branch || branch.sourceParentNodeId !== messageNodeId) {
        throw new Error(
          `Annotation ${annotation.sourceAnnotationId} must lead to a child of its message's node.`,
        )
      }
    }
  }

  // Every id a structural message names must exist in the payload, or be listed
  // as deleted, so the import can remap it (`remapStructuralMessage`).
  const missingNodeIds = new Set(payload.missingReferences?.nodes)
  const missingMessageIds = new Set(payload.missingReferences?.messages)
  for (const message of payload.messages) {
    if (!message.metadata) continue
    for (const [key, kind] of Object.entries(METADATA_ID_KINDS)) {
      const value = message.metadata[key]
      if (value === undefined) continue
      const known =
        typeof value === 'string' &&
        (kind === 'node'
          ? nodeById.has(value) || missingNodeIds.has(value)
          : kind === 'message'
            ? messageIdSet.has(value) || missingMessageIds.has(value)
            : annotationIdSet.has(value))
      if (!known) {
        throw new Error(`Message ${message.sourceMessageId} metadata.${key} references an unknown ${kind}.`)
      }
    }
  }

  return payload
}

/** The metadata keys that hold ids, and what each names (`@branching/shared` metadata schemas). */
const METADATA_ID_KINDS: Record<string, 'node' | 'message' | 'annotation'> = {
  sourceNodeId: 'node',
  branchNodeId: 'node',
  sourceMessageId: 'message',
  sourceBranchOriginMessageId: 'message',
  sourceAnnotationId: 'annotation',
}

type IdMaps = {
  node: Record<string, string>
  message: Record<string, string>
  annotation: Record<string, string>
  /** Deleted records (`missingReferences`), each with a fresh id that names nothing. */
  missing: Record<string, string>
}

/**
 * FA-01: a structural message's metadata with every source id swapped for the
 * persisted one, checked against its event's schema. The content of a merge
 * event names the origin message id too (`buildMergeEventContent`), so the
 * content is remapped the same way.
 */
const remapStructuralMessage = (
  message: WorkspaceExportPayload['messages'][number],
  ids: IdMaps,
): { content: string; metadata: Record<string, unknown> } => {
  if (!message.metadata) {
    return { content: message.content, metadata: {} }
  }
  const metadata: Record<string, unknown> = { ...message.metadata }
  let content = message.content
  for (const [key, kind] of Object.entries(METADATA_ID_KINDS)) {
    const sourceId = metadata[key]
    if (typeof sourceId !== 'string') continue
    const persistedId = ids[kind][sourceId] ?? ids.missing[sourceId]
    if (!persistedId) {
      throw new Error(
        `Message ${message.sourceMessageId} metadata.${key} names a ${kind} with no imported id.`,
      )
    }
    metadata[key] = persistedId
    content = content.split(sourceId).join(persistedId)
  }

  const valid =
    metadata.eventType === STRUCTURAL_MESSAGE_TYPES.branchEvent
      ? parseBranchEventMetadata(metadata) !== null
      : metadata.eventType === STRUCTURAL_MESSAGE_TYPES.mergeProposal
        ? parseMergeProposalMetadata(metadata) !== null
        : metadata.eventType === STRUCTURAL_MESSAGE_TYPES.mergeEvent
          ? parseMergeEventMetadata(metadata) !== null
          : false
  if (!valid) {
    throw new Error(`Message ${message.sourceMessageId} has metadata that is not a valid structural event.`)
  }
  return { content, metadata }
}

const parseWorkspaceExportPayload = (value: unknown): WorkspaceExportPayload => {
  const parsed = workspaceExportSchema.parse(value)
  return validateWorkspaceExportPayload(parsed)
}

const listMessagesByWorkspace = async (workspaceId: string): Promise<ExportMessageRow[]> => {
  const result = await query<ExportMessageRow>(
    `
    SELECT m.id, m.node_id, m.author_user_id, m.role, m.content, m.created_at, m.metadata
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    WHERE n.workspace_id = $1
    ORDER BY m.created_at ASC, m.id ASC
    `,
    [workspaceId],
  )
  return result.rows
}

const listAnnotationsByWorkspace = async (workspaceId: string): Promise<ExportAnnotationRow[]> => {
  const result = await query<ExportAnnotationRow>(
    `
    SELECT
      a.id,
      a.message_id,
      a.leads_to_node_id,
      a.created_by_user_id,
      a.kind,
      a.quote,
      a.start_offset,
      a.end_offset,
      a.selector_json
    FROM message_annotations a
    JOIN messages m ON m.id = a.message_id
    JOIN nodes n ON n.id = m.node_id
    WHERE n.workspace_id = $1
      AND a.deleted_at IS NULL
    ORDER BY a.created_at ASC, a.id ASC
    `,
    [workspaceId],
  )
  return result.rows
}

/** `pg` returns timestamptz columns as `Date`, whatever the row types say; the export holds ISO strings. */
const toIsoTimestamp = (value: string | Date): string => new Date(value).toISOString()

/** A branch event can outlive its highlight (removed later): it then travels without the link. */
const exportableMetadata = (metadata: object, exportedAnnotationIds: ReadonlySet<string>): Record<string, unknown> => {
  const { sourceAnnotationId, ...rest } = metadata as Record<string, unknown>
  return typeof sourceAnnotationId === 'string' && exportedAnnotationIds.has(sourceAnnotationId)
    ? { ...rest, sourceAnnotationId }
    : rest
}

/** The nodes and messages that exported structural messages name but the workspace no longer has. */
const findMissingReferences = (
  messages: WorkspaceExportPayload['messages'],
  nodeIds: ReadonlySet<string>,
): NonNullable<WorkspaceExportPayload['missingReferences']> => {
  const messageIds = new Set(messages.map((message) => message.sourceMessageId))
  const missingNodes = new Set<string>()
  const missingMessages = new Set<string>()
  for (const { metadata } of messages) {
    for (const [key, kind] of Object.entries(METADATA_ID_KINDS)) {
      const id = metadata?.[key]
      if (typeof id !== 'string') continue
      if (kind === 'node' && !nodeIds.has(id)) missingNodes.add(id)
      if (kind === 'message' && !messageIds.has(id)) missingMessages.add(id)
    }
  }
  return { nodes: [...missingNodes], messages: [...missingMessages] }
}

export const exportWorkspaceToJsonFile = async (
  workspaceId: string,
  filePath: string,
): Promise<WorkspaceExportPayload> => {
  const workspace = await getWorkspaceById(workspaceId)
  if (!workspace) {
    throw new Error(`Workspace ${workspaceId} not found.`)
  }

  const nodes = await listNodesByWorkspace(workspaceId)
  if (nodes.length === 0) {
    throw new Error(`Workspace ${workspaceId} has no nodes and cannot be exported.`)
  }

  const messages = await listMessagesByWorkspace(workspaceId)
  const annotations = await listAnnotationsByWorkspace(workspaceId)
  const exportedAnnotationIds = new Set(annotations.map((annotation) => annotation.id))

  const exportedMessages = messages.map((message) => ({
    sourceMessageId: message.id,
    nodeSourceId: message.node_id,
    authorUserId: message.author_user_id,
    role: message.role,
    content: message.content,
    createdAt: toIsoTimestamp(message.created_at),
    // Only structural metadata travels (branch, proposal, merge): the rest
    // (citations, retrieval) names ids of a conversation that is not re-run.
    ...(isStructuralMessageMetadata(message.metadata)
      ? { metadata: exportableMetadata(message.metadata, exportedAnnotationIds) }
      : {}),
  }))
  const missingReferences = findMissingReferences(exportedMessages, new Set(nodes.map((node) => node.id)))

  const payload = parseWorkspaceExportPayload({
    formatVersion: 'workspace-export.v1',
    exportedAt: new Date().toISOString(),
    workspace: {
      sourceWorkspaceId: workspace.id,
      title: workspace.title,
      authorUserId: workspace.authorUserId,
      rootNodeSourceId: workspace.rootNodeId,
      createdAt: toIsoTimestamp(workspace.createdAt),
      updatedAt: toIsoTimestamp(workspace.updatedAt),
    },
    nodes: nodes.map((node) => ({
      sourceNodeId: node.id,
      sourceParentNodeId: node.parentNodeId,
      workspaceSourceId: node.workspaceId,
      authorUserId: node.authorUserId,
      depth: node.depth,
      type: node.type,
      title: node.title,
      status: node.status,
      confidence: node.confidence,
      summary: node.summary,
      conclusion: node.conclusion,
      rationale: node.rationale,
      createdAt: toIsoTimestamp(node.createdAt),
      updatedAt: toIsoTimestamp(node.updatedAt),
    })),
    messages: exportedMessages,
    ...(annotations.length > 0
      ? {
          annotations: annotations.map((annotation) => ({
            sourceAnnotationId: annotation.id,
            messageSourceId: annotation.message_id,
            leadsToNodeSourceId: annotation.leads_to_node_id,
            authorUserId: annotation.created_by_user_id,
            kind: annotation.kind,
            quote: annotation.quote,
            startOffset: annotation.start_offset,
            endOffset: annotation.end_offset,
            selectorJson: annotation.selector_json,
          })),
        }
      : {}),
    ...(missingReferences.nodes.length > 0 || missingReferences.messages.length > 0 ? { missingReferences } : {}),
  })

  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')

  return payload
}

export const restoreWorkspaceFromJsonFile = async (filePath: string): Promise<WorkspaceExportPayload> => {
  const raw = await readFile(filePath, 'utf8')

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid JSON format in file: ${filePath}`)
  }

  return parseWorkspaceExportPayload(parsed)
}

const ensureUsersExist = async (client: PoolClient, userIds: string[]): Promise<void> => {
  if (userIds.length === 0) {
    return
  }

  const uniqueIds = [...new Set(userIds)]
  const existingUsers = await client.query<IdRow>(
    `
    SELECT id
    FROM users
    WHERE id = ANY($1::uuid[])
    `,
    [uniqueIds],
  )

  const found = new Set(existingUsers.rows.map((row) => row.id))
  const missing = uniqueIds.filter((id) => !found.has(id))
  if (missing.length > 0) {
    throw new Error(`Cannot import workspace. Missing users: ${missing.join(', ')}`)
  }
}

const selectWorkspaceById = async (client: PoolClient, workspaceId: string): Promise<WorkspaceRecord> => {
  const result = await client.query<WorkspaceRow>(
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
    WHERE w.id = $1
    `,
    [workspaceId],
  )

  if (result.rows.length === 0) {
    throw new Error(`Failed to load imported workspace ${workspaceId}.`)
  }

  return mapWorkspaceRow(result.rows[0])
}

const sortNodesForInsert = (
  nodes: WorkspaceExportPayload['nodes'],
): WorkspaceExportPayload['nodes'] =>
  [...nodes].sort(
    (left, right) =>
      left.depth - right.depth ||
      left.createdAt.localeCompare(right.createdAt) ||
      left.sourceNodeId.localeCompare(right.sourceNodeId),
  )

/** The sort is stable, so messages that share a `createdAt` keep the order of the file. */
const sortMessagesForInsert = (
  messages: WorkspaceExportPayload['messages'],
): WorkspaceExportPayload['messages'] =>
  [...messages].sort((left, right) => left.createdAt.localeCompare(right.createdAt))

const resolveAuthor = (
  sourceAuthorId: string,
  targetAuthorUserId: string,
  preserveOriginalAuthors: boolean,
): string => (preserveOriginalAuthors ? sourceAuthorId : targetAuthorUserId)

export const createWorkspaceFromRestoredData = async (
  input: CreateWorkspaceFromRestoredDataInput,
): Promise<CreateWorkspaceFromRestoredDataResult> => {
  const restoredData = validateWorkspaceExportPayload(input.restoredData)
  const preserveOriginalAuthors = input.preserveOriginalAuthors ?? false
  const workspaceTitle = input.workspaceTitle?.trim() ? input.workspaceTitle.trim() : restoredData.workspace.title
  const rootNode = restoredData.nodes.find(
    (node) => node.sourceNodeId === restoredData.workspace.rootNodeSourceId,
  )

  if (!rootNode) {
    throw new Error('Root node missing from restored data.')
  }

  const sortedNodes = sortNodesForInsert(restoredData.nodes)
  const nonRootNodes = sortedNodes.filter((node) => node.sourceNodeId !== rootNode.sourceNodeId)
  const sortedMessages = sortMessagesForInsert(restoredData.messages)

  const client = await getClient()
  try {
    await client.query('BEGIN')

    if (preserveOriginalAuthors) {
      await ensureUsersExist(client, [
        restoredData.workspace.authorUserId,
        ...restoredData.nodes.map((node) => node.authorUserId),
        ...restoredData.messages.map((message) => message.authorUserId),
        ...(restoredData.annotations ?? []).map((annotation) => annotation.authorUserId),
      ])
    } else {
      await ensureUsersExist(client, [input.targetAuthorUserId])
    }

    const idsResult = await client.query<GeneratedIdsRow>(
      'SELECT gen_random_uuid() AS workspace_id, gen_random_uuid() AS root_node_id',
    )
    if (idsResult.rows.length === 0) {
      throw new Error('Failed to generate new workspace IDs.')
    }

    const { workspace_id: workspaceId, root_node_id: rootNodeId } = idsResult.rows[0]

    await client.query(
      `
      INSERT INTO workspaces (id, title, root_node_id, author_user_id, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        workspaceId,
        workspaceTitle,
        rootNodeId,
        resolveAuthor(
          restoredData.workspace.authorUserId,
          input.targetAuthorUserId,
          preserveOriginalAuthors,
        ),
        restoredData.workspace.createdAt,
        restoredData.workspace.updatedAt,
      ],
    )

    await client.query(
      `
      INSERT INTO nodes (
        id,
        workspace_id,
        author_user_id,
        parent_node_id,
        type,
        title,
        status,
        confidence,
        summary,
        conclusion,
        rationale,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $1, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      `,
      [
        rootNodeId,
        workspaceId,
        resolveAuthor(rootNode.authorUserId, input.targetAuthorUserId, preserveOriginalAuthors),
        rootNode.type,
        rootNode.title,
        rootNode.status,
        rootNode.confidence,
        rootNode.summary,
        rootNode.conclusion,
        rootNode.rationale,
        rootNode.createdAt,
        rootNode.updatedAt,
      ],
    )

    const sourceToPersistedNodeId: Record<string, string> = {
      [rootNode.sourceNodeId]: rootNodeId,
    }

    for (const node of nonRootNodes) {
      const parentNodeId = sourceToPersistedNodeId[node.sourceParentNodeId]
      if (!parentNodeId) {
        throw new Error(`Parent node mapping not found for source node ${node.sourceNodeId}.`)
      }

      const insertedNode = await client.query<IdRow>(
        `
        INSERT INTO nodes (
          workspace_id,
          author_user_id,
          parent_node_id,
          type,
          title,
          status,
          confidence,
          summary,
          conclusion,
          rationale,
          created_at,
          updated_at,
          merged_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
          CASE WHEN $6::text = 'merged' THEN $12::timestamptz ELSE NULL END
        )
        RETURNING id
        `,
        [
          workspaceId,
          resolveAuthor(node.authorUserId, input.targetAuthorUserId, preserveOriginalAuthors),
          parentNodeId,
          node.type,
          node.title,
          node.status,
          node.confidence,
          node.summary,
          node.conclusion,
          node.rationale,
          node.createdAt,
          node.updatedAt,
        ],
      )

      if (insertedNode.rows.length === 0) {
        throw new Error(`Failed to insert node for source id ${node.sourceNodeId}.`)
      }

      sourceToPersistedNodeId[node.sourceNodeId] = insertedNode.rows[0].id
    }

    // A branch event names its branch point before that highlight is written
    // (the highlight needs its message first), so annotation ids are minted here.
    const annotations = restoredData.annotations ?? []
    const sourceToPersistedAnnotationId: Record<string, string> = Object.fromEntries(
      annotations.map((annotation) => [annotation.sourceAnnotationId, randomUUID()]),
    )

    // An event naming a deleted record names one in the copy too: a fresh id,
    // so it can never point into the workspace it was exported from.
    const missingIds: Record<string, string> = Object.fromEntries(
      [...(restoredData.missingReferences?.nodes ?? []), ...(restoredData.missingReferences?.messages ?? [])].map(
        (id) => [id, randomUUID()],
      ),
    )

    // Minted up front too, so an event can name a message inserted after it.
    // Exports hold milliseconds, so messages can tie on `createdAt`, and a read
    // breaks that tie by id: ascending ids in file order keep the file's order.
    const messageIds = restoredData.messages.map(() => randomUUID()).sort()
    const sourceToPersistedMessageId: Record<string, string> = Object.fromEntries(
      restoredData.messages.map((message, index) => [message.sourceMessageId, messageIds[index]]),
    )
    for (const message of sortedMessages) {
      const nodeId = sourceToPersistedNodeId[message.nodeSourceId]
      if (!nodeId) {
        throw new Error(`Node mapping not found for message ${message.sourceMessageId}.`)
      }

      const { content, metadata } = remapStructuralMessage(message, {
        node: sourceToPersistedNodeId,
        message: sourceToPersistedMessageId,
        annotation: sourceToPersistedAnnotationId,
        missing: missingIds,
      })
      await client.query(
        `
        INSERT INTO messages (id, node_id, author_user_id, role, content, created_at, metadata)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        `,
        [
          sourceToPersistedMessageId[message.sourceMessageId],
          nodeId,
          resolveAuthor(message.authorUserId, input.targetAuthorUserId, preserveOriginalAuthors),
          message.role,
          content,
          message.createdAt,
          JSON.stringify(metadata),
        ],
      )
    }

    for (const annotation of annotations) {
      await client.query(
        `
        INSERT INTO message_annotations (
          id,
          message_id,
          leads_to_node_id,
          kind,
          quote,
          start_offset,
          end_offset,
          selector_json,
          created_by_user_id,
          idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
        `,
        [
          sourceToPersistedAnnotationId[annotation.sourceAnnotationId],
          sourceToPersistedMessageId[annotation.messageSourceId],
          annotation.leadsToNodeSourceId === null
            ? null
            : sourceToPersistedNodeId[annotation.leadsToNodeSourceId],
          annotation.kind,
          annotation.quote,
          annotation.startOffset,
          annotation.endOffset,
          JSON.stringify(annotation.selectorJson),
          resolveAuthor(annotation.authorUserId, input.targetAuthorUserId, preserveOriginalAuthors),
          `import:${annotation.sourceAnnotationId}`,
        ],
      )
    }

    const workspace = await selectWorkspaceById(client, workspaceId)

    await client.query('COMMIT')

    return {
      workspace,
      sourceToPersistedNodeId,
      sourceToPersistedMessageId,
      sourceToPersistedAnnotationId,
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export type {
  MessageRole,
  NodeConfidence,
  NodeStatus,
  NodeType,
}
