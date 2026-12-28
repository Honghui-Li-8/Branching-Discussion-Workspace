import {
  parseMessageMetadata,
  parseBranchEventMetadata,
  parseMergeEventMetadata,
  parseMergeProposalMetadata,
  serializeBranchEventMetadata,
  serializeMergeEventMetadata,
  serializeMergeProposalMetadata,
  serializeMessageMetadata,
  type BranchEventMetadata,
  type MergeEventMetadata,
  type MergeProposalMetadata,
} from '@branching/shared'
import type {
  CreateMessageInput,
  MessageRecord,
  MessageRole,
  UpdateMessageInput,
} from '../models/message.js'
import type { PoolClient } from 'pg'
import { query } from '../client.js'

type MessageRow = {
  id: string
  node_id: string
  author_user_id: string
  turn_id: string | null
  role: MessageRole
  content: string
  metadata: unknown
  created_at: string
}

type MessageBranchSourceContextRow = {
  message_id: string
  parent_node_id: string
  workspace_id: string
}

export type MessageBranchSourceContextRecord = {
  messageId: string
  parentNodeId: string
  workspaceId: string
}

type MessageBranchSourceContextQueryExecutor = (
  sql: string,
  params: unknown[],
) => Promise<{ rows: MessageBranchSourceContextRow[] }>

type MessageRowQueryExecutor = (
  sql: string,
  params: unknown[],
) => Promise<{ rows: MessageRow[] }>

const mapMessageRow = (row: MessageRow): MessageRecord => ({
  id: row.id,
  authorUserId: row.author_user_id,
  nodeId: row.node_id,
  turnId: row.turn_id,
  role: row.role,
  content: row.content,
  metadata: parseMessageMetadata(row.metadata),
  createdAt: row.created_at,
})

const mapMessageBranchSourceContextRow = (
  row: MessageBranchSourceContextRow,
): MessageBranchSourceContextRecord => ({
  messageId: row.message_id,
  parentNodeId: row.parent_node_id,
  workspaceId: row.workspace_id,
})

const getMessageBranchSourceContextForAuthorWithExecutor = async (
  runQuery: MessageBranchSourceContextQueryExecutor,
  messageId: string,
  authorUserId: string,
): Promise<MessageBranchSourceContextRecord | null> => {
  const result = await runQuery(
    `
    SELECT
      m.id AS message_id,
      m.node_id AS parent_node_id,
      n.workspace_id AS workspace_id
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND w.author_user_id = $2
    LIMIT 1
    `,
    [messageId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageBranchSourceContextRow(result.rows[0])
}

export const getMessageBranchSourceContextForAuthor = async (
  messageId: string,
  authorUserId: string,
): Promise<MessageBranchSourceContextRecord | null> =>
  getMessageBranchSourceContextForAuthorWithExecutor(
    (sql, params) => query<MessageBranchSourceContextRow>(sql, params),
    messageId,
    authorUserId,
  )

export const getMessageBranchSourceContextForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  messageId: string,
  authorUserId: string,
): Promise<MessageBranchSourceContextRecord | null> =>
  getMessageBranchSourceContextForAuthorWithExecutor(
    (sql, params) => client.query<MessageBranchSourceContextRow>(sql, params),
    messageId,
    authorUserId,
  )

export const listMessagesForNode = async (nodeId: string): Promise<MessageRecord[]> => {
  const result = await query<MessageRow>(
    `
    SELECT id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    FROM messages
    WHERE node_id = $1
    ORDER BY created_at ASC, id ASC
    `,
    [nodeId],
  )

  return result.rows.map(mapMessageRow)
}

export const listParentMessagesUpToSource = async (
  sourceNodeId: string,
  sourceMessageId: string,
): Promise<MessageRecord[]> => {
  const result = await query<MessageRow>(
    `
    WITH source AS (
      SELECT created_at, id
      FROM messages
      WHERE id = $2
        AND node_id = $1
    )
    SELECT m.id, m.node_id, m.author_user_id, m.turn_id, m.role, m.content, m.metadata, m.created_at
    FROM messages m
    JOIN source ON TRUE
    WHERE m.node_id = $1
      AND (
        m.created_at < source.created_at
        OR (m.created_at = source.created_at AND m.id <= source.id)
      )
    ORDER BY m.created_at ASC, m.id ASC
    `,
    [sourceNodeId, sourceMessageId],
  )

  return result.rows.map(mapMessageRow)
}

export const listParentMessagesUpToSourceForAuthor = async (
  sourceNodeId: string,
  sourceMessageId: string,
  authorUserId: string,
): Promise<MessageRecord[]> => {
  const result = await query<MessageRow>(
    `
    WITH source AS (
      SELECT created_at, id
      FROM messages
      WHERE id = $2
        AND node_id = $1
    )
    SELECT m.id, m.node_id, m.author_user_id, m.turn_id, m.role, m.content, m.metadata, m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    JOIN source ON TRUE
    WHERE m.node_id = $1
      AND w.author_user_id = $3
      AND (
        m.created_at < source.created_at
        OR (m.created_at = source.created_at AND m.id <= source.id)
      )
    ORDER BY m.created_at ASC, m.id ASC
    `,
    [sourceNodeId, sourceMessageId, authorUserId],
  )

  return result.rows.map(mapMessageRow)
}

export const listMessagesByTurn = async (turnId: string): Promise<MessageRecord[]> => {
  const result = await query<MessageRow>(
    `
    SELECT
      id,
      node_id,
      author_user_id,
      turn_id,
      role,
      content,
      metadata,
      created_at
    FROM messages
    WHERE turn_id = $1
    ORDER BY created_at ASC
    `,
    [turnId],
  )

  return result.rows.map(mapMessageRow)
}

export const listMessagesForNodeForAuthor = async (
  nodeId: string,
  authorUserId: string,
): Promise<MessageRecord[]> => {
  const result = await query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.node_id = $1
      AND w.author_user_id = $2
    ORDER BY m.created_at ASC, m.id ASC
    `,
    [nodeId, authorUserId],
  )

  return result.rows.map(mapMessageRow)
}

export const getMessageById = async (id: string): Promise<MessageRecord | null> => {
  const result = await query<MessageRow>(
    `
    SELECT id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    FROM messages
    WHERE id = $1
    `,
    [id],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getMessageByIdForAuthor = async (
  id: string,
  authorUserId: string,
): Promise<MessageRecord | null> => {
  const result = await query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND w.author_user_id = $2
    `,
    [id, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const messageExists = async (id: string): Promise<boolean> => {
  const result = await query<{ id: string }>(
    `
    SELECT id
    FROM messages
    WHERE id = $1
    LIMIT 1
    `,
    [id],
  )
  return result.rows.length > 0
}

export const createMessage = async (input: CreateMessageInput): Promise<MessageRecord> => {
  const hasTurnId = input.turnId !== undefined && input.turnId !== null
  const metadata = JSON.stringify(serializeMessageMetadata(input.metadata))
  const result = await query<MessageRow>(
    `
    WITH target_turn AS (
      SELECT id
      FROM conversation_turns
      WHERE id = $6
        AND node_id = $1
        AND author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      $1,
      $2,
      $3,
      $4,
      CASE WHEN $5::boolean THEN target_turn.id ELSE NULL END,
      $7::jsonb
    FROM nodes
    LEFT JOIN target_turn ON TRUE
    WHERE id = $1
      AND ($5::boolean = FALSE OR target_turn.id IS NOT NULL)
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [
      input.nodeId,
      input.authorUserId,
      input.role,
      input.content,
      hasTurnId,
      input.turnId ?? null,
      metadata,
    ],
  )

  if (result.rows.length === 0) {
    throw new Error('Node not found')
  }

  return mapMessageRow(result.rows[0])
}

export const createMessageForAuthor = async (input: CreateMessageInput): Promise<MessageRecord | null> => {
  const hasTurnId = input.turnId !== undefined && input.turnId !== null
  const metadata = JSON.stringify(serializeMessageMetadata(input.metadata))
  const result = await query<MessageRow>(
    `
    WITH target_turn AS (
      SELECT ct.id
      FROM conversation_turns ct
      WHERE ct.id = $6
        AND ct.node_id = $1
        AND ct.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      $1,
      $2,
      $3,
      $4,
      CASE WHEN $5::boolean THEN target_turn.id ELSE NULL END,
      $7::jsonb
    FROM nodes n
    JOIN workspaces w ON w.id = n.workspace_id
    LEFT JOIN target_turn ON TRUE
    WHERE n.id = $1
      AND w.author_user_id = $2
      AND ($5::boolean = FALSE OR target_turn.id IS NOT NULL)
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [
      input.nodeId,
      input.authorUserId,
      input.role,
      input.content,
      hasTurnId,
      input.turnId ?? null,
      metadata,
    ],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const createOrGetBranchEventMessageForAuthor = async ({
  nodeId,
  authorUserId,
  content,
  metadata,
}: {
  nodeId: string
  authorUserId: string
  content: string
  metadata: BranchEventMetadata
}): Promise<MessageRecord | null> => {
  const serializedMetadata = JSON.stringify(serializeBranchEventMetadata(metadata))
  const result = await query<MessageRow>(
    `
    WITH owned_node AS (
      SELECT n.id
      FROM nodes n
      JOIN workspaces w ON w.id = n.workspace_id
      WHERE n.id = $1
        AND w.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      owned_node.id,
      $2,
      'user',
      $3,
      NULL,
      $4::jsonb
    FROM owned_node
    ON CONFLICT (node_id)
    WHERE turn_id IS NULL
      AND role = 'user'
      AND (metadata->>'eventType') = 'branch_event'
    DO UPDATE
    SET
      content = messages.content,
      metadata = messages.metadata
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [nodeId, authorUserId, content, serializedMetadata],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

const createMergeProposalMessageForAuthorWithExecutor = async (
  runQuery: MessageRowQueryExecutor,
  {
    nodeId,
    authorUserId,
    content,
    metadata,
  }: {
    nodeId: string
    authorUserId: string
    content: string
    metadata: MergeProposalMetadata
  },
): Promise<MessageRecord | null> => {
  const serializedMetadata = JSON.stringify(serializeMergeProposalMetadata(metadata))
  const result = await runQuery(
    `
    WITH owned_node AS (
      SELECT n.id
      FROM nodes n
      JOIN workspaces w ON w.id = n.workspace_id
      WHERE n.id = $1
        AND w.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      owned_node.id,
      $2,
      'assistant',
      $3,
      NULL,
      $4::jsonb
    FROM owned_node
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [nodeId, authorUserId, content, serializedMetadata],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const createMergeProposalMessageForAuthor = async (input: {
  nodeId: string
  authorUserId: string
  content: string
  metadata: MergeProposalMetadata
}): Promise<MessageRecord | null> =>
  createMergeProposalMessageForAuthorWithExecutor(
    (sql, params) => query<MessageRow>(sql, params),
    input,
  )

export const createMergeProposalMessageForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  input: {
    nodeId: string
    authorUserId: string
    content: string
    metadata: MergeProposalMetadata
  },
): Promise<MessageRecord | null> =>
  createMergeProposalMessageForAuthorWithExecutor(
    (sql, params) => client.query<MessageRow>(sql, params),
    input,
  )

export const createPendingMergeProposalMessageForAuthorIdempotent = async (input: {
  nodeId: string
  authorUserId: string
  content: string
  metadata: MergeProposalMetadata & { mergeStatus: 'pending' }
}): Promise<MessageRecord | null> => {
  const serializedMetadata = JSON.stringify(serializeMergeProposalMetadata(input.metadata))
  const result = await query<MessageRow>(
    `
    WITH owned_node AS (
      SELECT n.id
      FROM nodes n
      JOIN workspaces w ON w.id = n.workspace_id
      WHERE n.id = $1
        AND w.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      owned_node.id,
      $2,
      'assistant',
      $3,
      NULL,
      $4::jsonb
    FROM owned_node
    ON CONFLICT (node_id)
    WHERE (metadata->>'eventType') = 'merge_proposal'
      AND (metadata->>'mergeStatus') = 'pending'
    DO NOTHING
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [input.nodeId, input.authorUserId, input.content, serializedMetadata],
  )

  if (result.rows.length === 0) {
    return getPendingMergeProposalForAuthor(input.nodeId, input.authorUserId)
  }

  return mapMessageRow(result.rows[0])
}

export const getPendingMergeProposalForAuthor = async (
  nodeId: string,
  authorUserId: string,
): Promise<MessageRecord | null> => {
  const result = await query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.node_id = $1
      AND w.author_user_id = $2
      AND (m.metadata->>'eventType') = 'merge_proposal'
      AND (m.metadata->>'mergeStatus') = 'pending'
    ORDER BY m.created_at DESC
    LIMIT 1
    `,
    [nodeId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getPendingMergeProposalForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  nodeId: string,
  authorUserId: string,
  options: { lock?: boolean } = {},
): Promise<MessageRecord | null> => {
  const result = await client.query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.node_id = $1
      AND w.author_user_id = $2
      AND (m.metadata->>'eventType') = 'merge_proposal'
      AND (m.metadata->>'mergeStatus') = 'pending'
    ORDER BY m.created_at DESC
    LIMIT 1
    ${options.lock ? 'FOR UPDATE OF m' : ''}
    `,
    [nodeId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getMergeProposalMessageForNodeForAuthor = async (
  nodeId: string,
  proposalMessageId: string,
  authorUserId: string,
): Promise<MessageRecord | null> => {
  const result = await query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND m.node_id = $2
      AND w.author_user_id = $3
      AND (m.metadata->>'eventType') = 'merge_proposal'
    LIMIT 1
    `,
    [proposalMessageId, nodeId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getMergeProposalMessageForNodeForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  nodeId: string,
  proposalMessageId: string,
  authorUserId: string,
  options: { lock?: boolean } = {},
): Promise<MessageRecord | null> => {
  const result = await client.query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND m.node_id = $2
      AND w.author_user_id = $3
      AND (m.metadata->>'eventType') = 'merge_proposal'
    LIMIT 1
    ${options.lock ? 'FOR UPDATE OF m' : ''}
    `,
    [proposalMessageId, nodeId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const updateMergeProposalStatusForAuthor = async ({
  nodeId,
  proposalMessageId,
  authorUserId,
  mergeStatus,
}: {
  nodeId: string
  proposalMessageId: string
  authorUserId: string
  mergeStatus: MergeProposalMetadata['mergeStatus']
}): Promise<MessageRecord | null> => {
  const result = await query<MessageRow>(
    `
    UPDATE messages m
    SET metadata = jsonb_set(m.metadata, '{mergeStatus}', to_jsonb($4::text), false)
    FROM nodes n
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND m.node_id = $2
      AND n.id = m.node_id
      AND w.author_user_id = $3
      AND (m.metadata->>'eventType') = 'merge_proposal'
    RETURNING m.id, m.node_id, m.author_user_id, m.turn_id, m.role, m.content, m.metadata, m.created_at
    `,
    [proposalMessageId, nodeId, authorUserId, mergeStatus],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const updateMergeProposalStatusForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  {
    nodeId,
    proposalMessageId,
    authorUserId,
    mergeStatus,
  }: {
    nodeId: string
    proposalMessageId: string
    authorUserId: string
    mergeStatus: MergeProposalMetadata['mergeStatus']
  },
): Promise<MessageRecord | null> => {
  const result = await client.query<MessageRow>(
    `
    UPDATE messages m
    SET metadata = jsonb_set(m.metadata, '{mergeStatus}', to_jsonb($4::text), false)
    FROM nodes n
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND m.node_id = $2
      AND n.id = m.node_id
      AND w.author_user_id = $3
      AND (m.metadata->>'eventType') = 'merge_proposal'
    RETURNING m.id, m.node_id, m.author_user_id, m.turn_id, m.role, m.content, m.metadata, m.created_at
    `,
    [proposalMessageId, nodeId, authorUserId, mergeStatus],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const createMergeEventMessageForAuthor = async ({
  parentNodeId,
  authorUserId,
  content,
  metadata,
}: {
  parentNodeId: string
  authorUserId: string
  content: string
  metadata: MergeEventMetadata
}): Promise<MessageRecord | null> => {
  const serializedMetadata = JSON.stringify(serializeMergeEventMetadata(metadata))
  const result = await query<MessageRow>(
    `
    WITH owned_node AS (
      SELECT n.id
      FROM nodes n
      JOIN workspaces w ON w.id = n.workspace_id
      WHERE n.id = $1
        AND w.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      owned_node.id,
      $2,
      'user',
      $3,
      NULL,
      $4::jsonb
    FROM owned_node
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [parentNodeId, authorUserId, content, serializedMetadata],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const createMergeEventMessageForAuthorInTransaction = async (
  client: Pick<PoolClient, 'query'>,
  {
    parentNodeId,
    authorUserId,
    content,
    metadata,
  }: {
    parentNodeId: string
    authorUserId: string
    content: string
    metadata: MergeEventMetadata
  },
): Promise<MessageRecord | null> => {
  const serializedMetadata = JSON.stringify(serializeMergeEventMetadata(metadata))
  const result = await client.query<MessageRow>(
    `
    WITH owned_node AS (
      SELECT n.id
      FROM nodes n
      JOIN workspaces w ON w.id = n.workspace_id
      WHERE n.id = $1
        AND w.author_user_id = $2
    )
    INSERT INTO messages (node_id, author_user_id, role, content, turn_id, metadata)
    SELECT
      owned_node.id,
      $2,
      'user',
      $3,
      NULL,
      $4::jsonb
    FROM owned_node
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [parentNodeId, authorUserId, content, serializedMetadata],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getBranchOriginMetadataForNodeForAuthor = async (
  nodeId: string,
  authorUserId: string,
): Promise<BranchEventMetadata | null> => {
  const result = await query<MessageRow>(
    `
    SELECT
      m.id,
      m.node_id,
      m.author_user_id,
      m.turn_id,
      m.role,
      m.content,
      m.metadata,
      m.created_at
    FROM messages m
    JOIN nodes n ON n.id = m.node_id
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.node_id = $1
      AND w.author_user_id = $2
      AND m.role = 'user'
      AND m.turn_id IS NULL
      AND (m.metadata->>'eventType') = 'branch_event'
    ORDER BY m.created_at ASC
    LIMIT 1
    `,
    [nodeId, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return parseBranchEventMetadata(result.rows[0].metadata)
}

export const updateMessage = async (input: UpdateMessageInput): Promise<MessageRecord | null> => {
  const hasMetadata = input.metadata !== undefined
  const metadata = hasMetadata
    ? JSON.stringify(serializeMessageMetadata(input.metadata))
    : null
  const result = await query<MessageRow>(
    `
    UPDATE messages
    SET
      role = CASE WHEN $2::boolean THEN $3 ELSE role END,
      content = CASE WHEN $4::boolean THEN $5 ELSE content END,
      metadata = CASE WHEN $6::boolean THEN $7::jsonb ELSE metadata END
    WHERE id = $1
    RETURNING id, node_id, author_user_id, turn_id, role, content, metadata, created_at
    `,
    [
      input.id,
      input.role !== undefined,
      input.role ?? null,
      input.content !== undefined,
      input.content ?? null,
      hasMetadata,
      metadata,
    ],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const updateMessageForAuthor = async (
  input: UpdateMessageInput,
  authorUserId: string,
): Promise<MessageRecord | null> => {
  const hasMetadata = input.metadata !== undefined
  const metadata = hasMetadata
    ? JSON.stringify(serializeMessageMetadata(input.metadata))
    : null
  const result = await query<MessageRow>(
    `
    UPDATE messages m
    SET
      role = CASE WHEN $2::boolean THEN $3 ELSE m.role END,
      content = CASE WHEN $4::boolean THEN $5 ELSE m.content END,
      metadata = CASE WHEN $6::boolean THEN $7::jsonb ELSE m.metadata END
    FROM nodes n
    JOIN workspaces w ON w.id = n.workspace_id
    WHERE m.id = $1
      AND n.id = m.node_id
      AND w.author_user_id = $8
    RETURNING m.id, m.node_id, m.author_user_id, m.turn_id, m.role, m.content, m.metadata, m.created_at
    `,
    [
      input.id,
      input.role !== undefined,
      input.role ?? null,
      input.content !== undefined,
      input.content ?? null,
      hasMetadata,
      metadata,
      authorUserId,
    ],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapMessageRow(result.rows[0])
}

export const getBranchEventMetadataFromRecord = (
  record: MessageRecord,
): BranchEventMetadata | null => parseBranchEventMetadata(record.metadata)

export const getMergeProposalMetadataFromRecord = (
  record: MessageRecord,
): MergeProposalMetadata | null => parseMergeProposalMetadata(record.metadata)

export const getMergeEventMetadataFromRecord = (
  record: MessageRecord,
): MergeEventMetadata | null => parseMergeEventMetadata(record.metadata)

type DeletedMessageRow = {
  id: string
}

export const deleteMessage = async (id: string): Promise<{ id: string } | null> => {
  const result = await query<DeletedMessageRow>(
    `
    DELETE FROM messages
    WHERE id = $1
    RETURNING id
    `,
    [id],
  )

  if (result.rows.length === 0) {
    return null
  }

  return { id: result.rows[0].id }
}

export const deleteMessageForAuthor = async (
  id: string,
  authorUserId: string,
): Promise<{ id: string } | null> => {
  const result = await query<DeletedMessageRow>(
    `
    DELETE FROM messages m
    USING nodes n, workspaces w
    WHERE m.id = $1
      AND n.id = m.node_id
      AND w.id = n.workspace_id
      AND w.author_user_id = $2
    RETURNING m.id
    `,
    [id, authorUserId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return { id: result.rows[0].id }
}
