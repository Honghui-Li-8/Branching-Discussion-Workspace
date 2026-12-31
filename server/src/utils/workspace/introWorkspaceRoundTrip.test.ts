import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseBranchEventMetadata, parseMergeEventMetadata } from '@branching/shared'
import { getClient, query } from '../../db/client.js'
import { listNodesByWorkspace } from '../../db/queries/node.js'
import { getWorkspaceById } from '../../db/queries/workspace.js'
import {
  createWorkspaceFromRestoredData,
  exportWorkspaceToJsonFile,
  restoreWorkspaceFromJsonFile,
  type CreateWorkspaceFromRestoredDataResult,
  type WorkspaceExportPayload,
} from './importExport'

jest.mock('../../db/client.js', () => ({
  getClient: jest.fn(),
  query: jest.fn(),
}))

jest.mock('../../db/queries/workspace.js', () => ({
  getWorkspaceById: jest.fn(),
}))

jest.mock('../../db/queries/node.js', () => ({
  listNodesByWorkspace: jest.fn(),
}))

const getClientMock = getClient as jest.MockedFunction<typeof getClient>
const queryMock = query as jest.MockedFunction<typeof query>
const getWorkspaceByIdMock = getWorkspaceById as jest.MockedFunction<typeof getWorkspaceById>
const listNodesByWorkspaceMock = listNodesByWorkspace as jest.MockedFunction<typeof listNodesByWorkspace>

type StoredWorkspace = {
  id: string
  title: string
  author_user_id: string
  root_node_id: string
  created_at: string
  updated_at: string
}

type StoredNode = {
  id: string
  workspace_id: string
  author_user_id: string
  parent_node_id: string
  depth: number
  type: WorkspaceExportPayload['nodes'][number]['type']
  title: string
  status: WorkspaceExportPayload['nodes'][number]['status']
  confidence: WorkspaceExportPayload['nodes'][number]['confidence']
  summary: string
  conclusion: string | null
  rationale: string | null
  created_at: string
  updated_at: string
}

type StoredMessage = {
  id: string
  node_id: string
  author_user_id: string
  role: WorkspaceExportPayload['messages'][number]['role']
  content: string
  created_at: string
  metadata: Record<string, unknown>
}

type StoredAnnotation = {
  id: string
  message_id: string
  leads_to_node_id: string | null
  kind: string
  quote: string
  start_offset: number | null
  end_offset: number | null
  selector_json: unknown
  created_by_user_id: string
  idempotency_key: string
}

type FakeStore = {
  workspaceById: Map<string, StoredWorkspace>
  nodeById: Map<string, StoredNode>
  messageById: Map<string, StoredMessage>
  annotationById: Map<string, StoredAnnotation>
  users: Set<string>
}

const INTRO_WORKSPACE_JSON_PATH = resolve(
  process.cwd(),
  'server/src/db/seeds/introWorkspace.json',
)

const GUIDED_EXAMPLE_JSON_PATH = resolve(
  process.cwd(),
  'server/src/db/seeds/guided-example.json',
)

/* A09: the same round-trip runs over every seed a user can create from. */
const SEED_CASES: ReadonlyArray<[label: string, jsonPath: string, exportFileName: string]> = [
  ['intro workspace', INTRO_WORKSPACE_JSON_PATH, 'introWorkspace.exported.json'],
  ['guided example', GUIDED_EXAMPLE_JSON_PATH, 'guided-example.exported.json'],
]

/** Swaps every id in `text` that `ids` knows for its counterpart. */
const swapIds = (text: string, ids: Record<string, string>): string =>
  Object.entries(ids).reduce((out, [from, to]) => out.split(from).join(to), text)

/** A message's metadata with every id string swapped through `ids`. */
const swapMetadataIds = (
  metadata: Record<string, unknown> | undefined,
  ids: Record<string, string>,
): Record<string, unknown> | undefined =>
  metadata === undefined
    ? undefined
    : Object.fromEntries(
        Object.entries(metadata).map(([key, value]) => [key, typeof value === 'string' && ids[value] ? ids[value] : value]),
      )

const makeUuid = (index: number): string =>
  `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`

const invertMap = (input: Record<string, string>): Record<string, string> => {
  const output: Record<string, string> = {}
  for (const [source, persisted] of Object.entries(input)) {
    output[persisted] = source
  }
  return output
}

const canonicalizePayload = (payload: WorkspaceExportPayload): WorkspaceExportPayload => ({
  ...payload,
  nodes: [...payload.nodes].sort((left, right) => left.sourceNodeId.localeCompare(right.sourceNodeId)),
  messages: [...payload.messages].sort((left, right) =>
    left.sourceMessageId.localeCompare(right.sourceMessageId),
  ),
  ...(payload.annotations
    ? {
        annotations: [...payload.annotations].sort((left, right) =>
          left.sourceAnnotationId.localeCompare(right.sourceAnnotationId),
        ),
      }
    : {}),
})

/** `pg` parses a timestamptz column to a `Date`, though the row types say string. */
const asPgTimestamp = (stored: string): string => new Date(stored) as unknown as string

const setupFakeDatabase = (
  payload: WorkspaceExportPayload,
): { store: FakeStore } => {
  const users = new Set<string>([
    payload.workspace.authorUserId,
    ...payload.nodes.map((node) => node.authorUserId),
    ...payload.messages.map((message) => message.authorUserId),
  ])

  const store: FakeStore = {
    workspaceById: new Map<string, StoredWorkspace>(),
    nodeById: new Map<string, StoredNode>(),
    messageById: new Map<string, StoredMessage>(),
    annotationById: new Map<string, StoredAnnotation>(),
    users,
  }

  let nextGeneratedId = 1
  let generatedWorkspaceId = ''
  let generatedRootNodeId = ''

  const clientQueryMock = jest.fn(async (sql: string, params?: unknown[]) => {
    const compactSql = sql.replace(/\s+/g, ' ').trim()
    if (compactSql === 'BEGIN' || compactSql === 'COMMIT' || compactSql === 'ROLLBACK') {
      return { rows: [] } as never
    }

    if (compactSql.includes('FROM users') && compactSql.includes('ANY($1::uuid[])')) {
      const requested = ((params?.[0] as string[]) ?? []).filter((userId) => store.users.has(userId))
      return { rows: requested.map((id) => ({ id })) } as never
    }

    if (compactSql.includes('SELECT gen_random_uuid() AS workspace_id, gen_random_uuid() AS root_node_id')) {
      generatedWorkspaceId = makeUuid(nextGeneratedId)
      nextGeneratedId += 1
      generatedRootNodeId = makeUuid(nextGeneratedId)
      nextGeneratedId += 1
      return {
        rows: [
          {
            workspace_id: generatedWorkspaceId,
            root_node_id: generatedRootNodeId,
          },
        ],
      } as never
    }

    if (compactSql.startsWith('INSERT INTO workspaces (id, title, root_node_id, author_user_id, created_at, updated_at)')) {
      const [id, title, rootNodeId, authorUserId, createdAt, updatedAt] = (params ?? []) as [
        string,
        string,
        string,
        string,
        string,
        string,
      ]

      store.workspaceById.set(id, {
        id,
        title,
        author_user_id: authorUserId,
        root_node_id: rootNodeId,
        created_at: createdAt,
        updated_at: updatedAt,
      })
      return { rows: [] } as never
    }

    if (compactSql.startsWith('INSERT INTO nodes ( id, workspace_id, author_user_id, parent_node_id')) {
      const [
        id,
        workspaceId,
        authorUserId,
        type,
        title,
        status,
        confidence,
        summary,
        conclusion,
        rationale,
        createdAt,
        updatedAt,
      ] = (params ?? []) as [string, string, string, StoredNode['type'], string, StoredNode['status'], StoredNode['confidence'], string, string | null, string | null, string, string]

      store.nodeById.set(id, {
        id,
        workspace_id: workspaceId,
        author_user_id: authorUserId,
        parent_node_id: id,
        depth: 0,
        type,
        title,
        status,
        confidence,
        summary,
        conclusion,
        rationale,
        created_at: createdAt,
        updated_at: updatedAt,
      })
      return { rows: [] } as never
    }

    if (compactSql.startsWith('INSERT INTO nodes ( workspace_id, author_user_id, parent_node_id') && compactSql.includes('RETURNING id')) {
      const [
        workspaceId,
        authorUserId,
        parentNodeId,
        type,
        title,
        status,
        confidence,
        summary,
        conclusion,
        rationale,
        createdAt,
        updatedAt,
      ] = (params ?? []) as [string, string, string, StoredNode['type'], string, StoredNode['status'], StoredNode['confidence'], string, string | null, string | null, string, string]

      const parentNode = store.nodeById.get(parentNodeId)
      if (!parentNode) {
        throw new Error(`Parent node ${parentNodeId} not found in fake DB`)
      }

      const id = makeUuid(nextGeneratedId)
      nextGeneratedId += 1
      store.nodeById.set(id, {
        id,
        workspace_id: workspaceId,
        author_user_id: authorUserId,
        parent_node_id: parentNodeId,
        depth: parentNode.depth + 1,
        type,
        title,
        status,
        confidence,
        summary,
        conclusion,
        rationale,
        created_at: createdAt,
        updated_at: updatedAt,
      })
      return { rows: [{ id }] } as never
    }

    if (compactSql.startsWith('INSERT INTO messages (id, node_id, author_user_id, role, content, created_at, metadata)')) {
      const [id, nodeId, authorUserId, role, content, createdAt, metadataJson] = (params ?? []) as [
        string,
        string,
        string,
        StoredMessage['role'],
        string,
        string,
        string,
      ]
      store.messageById.set(id, {
        id,
        node_id: nodeId,
        author_user_id: authorUserId,
        role,
        content,
        created_at: createdAt,
        metadata: JSON.parse(metadataJson) as Record<string, unknown>,
      })
      return { rows: [] } as never
    }

    if (compactSql.startsWith('INSERT INTO message_annotations ( id, message_id, leads_to_node_id')) {
      const [id, messageId, leadsToNodeId, kind, quote, startOffset, endOffset, selectorJson, createdBy, key] =
        (params ?? []) as [string, string, string | null, string, string, number | null, number | null, string, string, string]
      if (!store.messageById.has(messageId)) {
        throw new Error(`Annotation message ${messageId} not found in fake DB`)
      }
      store.annotationById.set(id, {
        id,
        message_id: messageId,
        leads_to_node_id: leadsToNodeId,
        kind,
        quote,
        start_offset: startOffset,
        end_offset: endOffset,
        selector_json: JSON.parse(selectorJson),
        created_by_user_id: createdBy,
        idempotency_key: key,
      })
      return { rows: [] } as never
    }

    if (
      compactSql.includes('FROM workspaces w') &&
      compactSql.includes('LEFT JOIN nodes rn ON rn.id = w.root_node_id') &&
      compactSql.includes('WHERE w.id = $1')
    ) {
      const workspaceId = (params?.[0] as string) ?? ''
      const workspace = store.workspaceById.get(workspaceId)
      if (!workspace) {
        return { rows: [] } as never
      }

      const rootNode = store.nodeById.get(workspace.root_node_id)
      const summary = rootNode?.summary.trim() ? rootNode.summary : null

      return {
        rows: [
          {
            ...workspace,
            created_at: asPgTimestamp(workspace.created_at),
            updated_at: asPgTimestamp(workspace.updated_at),
            summary,
          },
        ],
      } as never
    }

    throw new Error(`Unexpected SQL in fake DB: ${compactSql}`)
  })

  getClientMock.mockResolvedValue({
    query: clientQueryMock,
    release: jest.fn(),
  } as never)

  getWorkspaceByIdMock.mockImplementation(async (workspaceId: string) => {
    const workspace = store.workspaceById.get(workspaceId)
    if (!workspace) return null
    const rootNode = store.nodeById.get(workspace.root_node_id)
    const summary = rootNode?.summary.trim() ? rootNode.summary : null

    return {
      id: workspace.id,
      title: workspace.title,
      summary,
      authorUserId: workspace.author_user_id,
      rootNodeId: workspace.root_node_id,
      createdAt: asPgTimestamp(workspace.created_at),
      updatedAt: asPgTimestamp(workspace.updated_at),
    }
  })

  listNodesByWorkspaceMock.mockImplementation(async (workspaceId: string) =>
    [...store.nodeById.values()]
      .filter((node) => node.workspace_id === workspaceId)
      .sort(
        (left, right) =>
          left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
      )
      .map((node) => ({
        id: node.id,
        workspaceId: node.workspace_id,
        authorUserId: node.author_user_id,
        parentNodeId: node.parent_node_id,
        depth: node.depth,
        type: node.type,
        title: node.title,
        status: node.status,
        confidence: node.confidence,
        summary: node.summary,
        conclusion: node.conclusion,
        rationale: node.rationale,
        createdAt: asPgTimestamp(node.created_at),
        updatedAt: asPgTimestamp(node.updated_at),
      })),
  )

  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM message_annotations a')) {
      const workspaceId = (params?.[0] as string) ?? ''
      const rows = [...store.annotationById.values()]
        .filter((annotation) => {
          const message = store.messageById.get(annotation.message_id)
          return message !== undefined && store.nodeById.get(message.node_id)?.workspace_id === workspaceId
        })
        .sort((left, right) => left.id.localeCompare(right.id))
        .map(({ idempotency_key: _key, ...annotation }) => annotation)
      return { rows } as never
    }

    if (sql.includes('FROM messages m') && sql.includes('JOIN nodes n')) {
      const workspaceId = (params?.[0] as string) ?? ''
      const rows = [...store.messageById.values()]
        .filter((message) => store.nodeById.get(message.node_id)?.workspace_id === workspaceId)
        .sort(
          (left, right) =>
            left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
        )
        .map((message) => ({
          id: message.id,
          node_id: message.node_id,
          author_user_id: message.author_user_id,
          role: message.role,
          content: message.content,
          created_at: asPgTimestamp(message.created_at),
          metadata: message.metadata,
        }))
      return { rows } as never
    }

    throw new Error(`Unexpected query() SQL in fake DB: ${sql}`)
  })

  return { store }
}

const runSeedImport = async (jsonPath: string): Promise<{
  sourcePayload: WorkspaceExportPayload
  imported: CreateWorkspaceFromRestoredDataResult
  store: FakeStore
}> => {
  const sourcePayload = await restoreWorkspaceFromJsonFile(jsonPath)
  const { store } = setupFakeDatabase(sourcePayload)

  const imported = await createWorkspaceFromRestoredData({
    restoredData: sourcePayload,
    targetAuthorUserId: sourcePayload.workspace.authorUserId,
    workspaceTitle: sourcePayload.workspace.title,
    preserveOriginalAuthors: true,
  })

  return { sourcePayload, imported, store }
}

const remapExportedPayloadToSourceIds = (
  exportedPayload: WorkspaceExportPayload,
  sourcePayload: WorkspaceExportPayload,
  imported: CreateWorkspaceFromRestoredDataResult,
): WorkspaceExportPayload => {
  const persistedToSourceNodeId = invertMap(imported.sourceToPersistedNodeId)
  const persistedToSourceMessageId = invertMap(imported.sourceToPersistedMessageId)
  const persistedToSourceAnnotationId = invertMap(imported.sourceToPersistedAnnotationId)
  const persistedToSource = {
    ...persistedToSourceNodeId,
    ...persistedToSourceMessageId,
    ...persistedToSourceAnnotationId,
  }

  return {
    formatVersion: exportedPayload.formatVersion,
    exportedAt: sourcePayload.exportedAt,
    workspace: {
      ...exportedPayload.workspace,
      sourceWorkspaceId: sourcePayload.workspace.sourceWorkspaceId,
      rootNodeSourceId: persistedToSourceNodeId[exportedPayload.workspace.rootNodeSourceId],
    },
    nodes: exportedPayload.nodes.map((node) => ({
      ...node,
      sourceNodeId: persistedToSourceNodeId[node.sourceNodeId],
      sourceParentNodeId: persistedToSourceNodeId[node.sourceParentNodeId],
      workspaceSourceId: sourcePayload.workspace.sourceWorkspaceId,
    })),
    messages: exportedPayload.messages.map(({ metadata, ...message }) => ({
      ...message,
      sourceMessageId: persistedToSourceMessageId[message.sourceMessageId],
      nodeSourceId: persistedToSourceNodeId[message.nodeSourceId],
      content: swapIds(message.content, persistedToSource),
      ...(metadata ? { metadata: swapMetadataIds(metadata, persistedToSource) } : {}),
    })),
    ...(exportedPayload.annotations
      ? {
          annotations: exportedPayload.annotations.map((annotation) => ({
            ...annotation,
            sourceAnnotationId: persistedToSourceAnnotationId[annotation.sourceAnnotationId],
            messageSourceId: persistedToSourceMessageId[annotation.messageSourceId],
            leadsToNodeSourceId:
              annotation.leadsToNodeSourceId === null ? null : persistedToSourceNodeId[annotation.leadsToNodeSourceId],
          })),
        }
      : {}),
  }
}

describe.each(SEED_CASES)('%s import/export round-trip', (label, jsonPath, exportFileName) => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test(`imports ${label} with correct node/message data and relations`, async () => {
    const { sourcePayload, imported, store } = await runSeedImport(jsonPath)

    expect(Object.keys(imported.sourceToPersistedNodeId)).toHaveLength(sourcePayload.nodes.length)
    expect(Object.keys(imported.sourceToPersistedMessageId)).toHaveLength(sourcePayload.messages.length)
    expect(store.nodeById.size).toBe(sourcePayload.nodes.length)
    expect(store.messageById.size).toBe(sourcePayload.messages.length)

    for (const sourceNode of sourcePayload.nodes) {
      const persistedNodeId = imported.sourceToPersistedNodeId[sourceNode.sourceNodeId]
      expect(persistedNodeId).toBeDefined()

      const persistedNode = store.nodeById.get(persistedNodeId)
      expect(persistedNode).toBeDefined()
      expect(persistedNode?.workspace_id).toBe(imported.workspace.id)
      expect(persistedNode?.title).toBe(sourceNode.title)
      expect(persistedNode?.type).toBe(sourceNode.type)
      expect(persistedNode?.status).toBe(sourceNode.status)
      expect(persistedNode?.confidence).toBe(sourceNode.confidence)
      expect(persistedNode?.summary).toBe(sourceNode.summary)
      expect(persistedNode?.conclusion).toBe(sourceNode.conclusion)
      expect(persistedNode?.rationale).toBe(sourceNode.rationale)
      expect(persistedNode?.created_at).toBe(sourceNode.createdAt)
      expect(persistedNode?.updated_at).toBe(sourceNode.updatedAt)

      if (sourceNode.sourceNodeId === sourcePayload.workspace.rootNodeSourceId) {
        expect(persistedNode?.parent_node_id).toBe(persistedNodeId)
        expect(persistedNode?.depth).toBe(0)
      } else {
        expect(persistedNode?.parent_node_id).toBe(
          imported.sourceToPersistedNodeId[sourceNode.sourceParentNodeId],
        )
        expect(persistedNode?.depth).toBe(sourceNode.depth)
      }
    }

    for (const sourceMessage of sourcePayload.messages) {
      const persistedMessageId = imported.sourceToPersistedMessageId[sourceMessage.sourceMessageId]
      expect(persistedMessageId).toBeDefined()

      const persistedMessage = store.messageById.get(persistedMessageId)
      expect(persistedMessage).toBeDefined()
      expect(persistedMessage?.node_id).toBe(imported.sourceToPersistedNodeId[sourceMessage.nodeSourceId])
      expect(persistedMessage?.role).toBe(sourceMessage.role)
      const sourceToPersisted = {
        ...imported.sourceToPersistedNodeId,
        ...imported.sourceToPersistedMessageId,
        ...imported.sourceToPersistedAnnotationId,
      }
      // Structural messages name ids (FA-01): stored with the persisted ones.
      expect(persistedMessage?.content).toBe(swapIds(sourceMessage.content, sourceToPersisted))
      expect(persistedMessage?.metadata).toEqual(swapMetadataIds(sourceMessage.metadata, sourceToPersisted) ?? {})
      expect(persistedMessage?.created_at).toBe(sourceMessage.createdAt)
      expect(persistedMessage?.author_user_id).toBe(sourceMessage.authorUserId)
    }
  })

  test(`exports imported ${label} into equivalent JSON payload`, async () => {
    const { sourcePayload, imported } = await runSeedImport(jsonPath)
    const tempDir = await mkdtemp(join(tmpdir(), 'intro-workspace-roundtrip-'))
    const outputPath = join(tempDir, exportFileName)

    const exportedPayload = await exportWorkspaceToJsonFile(imported.workspace.id, outputPath)
    const exportedFilePayload = JSON.parse(await readFile(outputPath, 'utf8')) as WorkspaceExportPayload
    expect(exportedFilePayload).toEqual(exportedPayload)

    const remappedToSourcePayload = remapExportedPayloadToSourceIds(
      exportedPayload,
      sourcePayload,
      imported,
    )

    expect(canonicalizePayload(remappedToSourcePayload)).toEqual(canonicalizePayload(sourcePayload))

    await rm(tempDir, { recursive: true, force: true })
  })

  test(`re-exports a re-imported ${label} unchanged`, async () => {
    const { sourcePayload, imported } = await runSeedImport(jsonPath)
    const tempDir = await mkdtemp(join(tmpdir(), 'intro-workspace-reexport-'))
    try {
      const firstPath = join(tempDir, exportFileName)
      await exportWorkspaceToJsonFile(imported.workspace.id, firstPath)
      const firstExport = await restoreWorkspaceFromJsonFile(firstPath)
      const copy = await createWorkspaceFromRestoredData({
        restoredData: firstExport,
        targetAuthorUserId: sourcePayload.workspace.authorUserId,
        preserveOriginalAuthors: true,
      })
      const secondExport = await exportWorkspaceToJsonFile(copy.workspace.id, join(tempDir, 'second.json'))

      expect(canonicalizePayload(remapExportedPayloadToSourceIds(secondExport, firstExport, copy))).toEqual(
        canonicalizePayload(firstExport),
      )
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})

/** What the schema's cascades do when a node's subtree goes (`deleteNodeForAuthor`). */
const deleteNodeSubtree = (store: FakeStore, nodeId: string): void => {
  for (const node of [...store.nodeById.values()]) {
    if (node.parent_node_id === nodeId && node.id !== nodeId) deleteNodeSubtree(store, node.id)
  }
  for (const message of [...store.messageById.values()]) {
    if (message.node_id === nodeId) deleteStoredMessage(store, message.id)
  }
  for (const annotation of store.annotationById.values()) {
    if (annotation.leads_to_node_id === nodeId) annotation.leads_to_node_id = null
  }
  store.nodeById.delete(nodeId)
}

/** Deleting a message takes its highlights with it. */
const deleteStoredMessage = (store: FakeStore, messageId: string): void => {
  for (const annotation of [...store.annotationById.values()]) {
    if (annotation.message_id === messageId) store.annotationById.delete(annotation.id)
  }
  store.messageById.delete(messageId)
}

describe('export after a record named by a structural message is deleted', () => {
  const structuralMessage = (store: FakeStore, eventType: string): StoredMessage =>
    [...store.messageById.values()].find((message) => message.metadata.eventType === eventType)!

  /** Exports the workspace, then imports the written file as a second workspace in the same store. */
  const exportAndImport = async (workspaceId: string, targetAuthorUserId: string) => {
    const tempDir = await mkdtemp(join(tmpdir(), 'workspace-deleted-reference-'))
    try {
      const outputPath = join(tempDir, 'workspace.json')
      const exported = await exportWorkspaceToJsonFile(workspaceId, outputPath)
      const restored = await restoreWorkspaceFromJsonFile(outputPath)
      const copy = await createWorkspaceFromRestoredData({ restoredData: restored, targetAuthorUserId })
      return { exported, copy }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('a deleted merged branch leaves its merge event exportable and importable', async () => {
    const { sourcePayload, imported, store } = await runSeedImport(INTRO_WORKSPACE_JSON_PATH)
    const mergeEvent = structuralMessage(store, 'merge_event')
    const branchId = mergeEvent.metadata.sourceNodeId as string
    deleteNodeSubtree(store, branchId)

    const { exported, copy } = await exportAndImport(imported.workspace.id, sourcePayload.workspace.authorUserId)

    expect(exported.missingReferences).toEqual({ nodes: [branchId], messages: [] })
    const copiedEvent = store.messageById.get(copy.sourceToPersistedMessageId[mergeEvent.id])!
    expect(parseMergeEventMetadata(copiedEvent.metadata)).toMatchObject({
      sourceBranchTitle: mergeEvent.metadata.sourceBranchTitle,
      conclusion: mergeEvent.metadata.conclusion,
    })
    // Still names a branch that is gone, but not the original workspace's id for it.
    expect(copiedEvent.metadata.sourceNodeId).not.toBe(branchId)
    expect(store.nodeById.has(copiedEvent.metadata.sourceNodeId as string)).toBe(false)
    // The copy dangles as the original did, so it has to export too.
    const again = await exportAndImport(copy.workspace.id, sourcePayload.workspace.authorUserId)
    expect(again.exported.messages).toHaveLength(exported.messages.length)
  })

  test('a deleted source message leaves the events that name it exportable and importable', async () => {
    const { sourcePayload, imported, store } = await runSeedImport(INTRO_WORKSPACE_JSON_PATH)
    const mergeEvent = structuralMessage(store, 'merge_event')
    const originId = mergeEvent.metadata.sourceBranchOriginMessageId as string
    const branchEvent = [...store.messageById.values()].find(
      (message) => message.metadata.eventType === 'branch_event' && message.metadata.sourceMessageId === originId,
    )!
    deleteStoredMessage(store, originId)

    const { exported, copy } = await exportAndImport(imported.workspace.id, sourcePayload.workspace.authorUserId)

    expect(exported.missingReferences).toEqual({ nodes: [], messages: [originId] })
    const copiedMerge = store.messageById.get(copy.sourceToPersistedMessageId[mergeEvent.id])!
    const copiedBranch = store.messageById.get(copy.sourceToPersistedMessageId[branchEvent.id])!
    expect(parseMergeEventMetadata(copiedMerge.metadata)).not.toBeNull()
    expect(parseBranchEventMetadata(copiedBranch.metadata)).not.toBeNull()
    // One deleted message is still one message in the copy, in the content as well.
    expect(copiedBranch.metadata.sourceMessageId).toBe(copiedMerge.metadata.sourceBranchOriginMessageId)
    expect(copiedMerge.content).toContain(copiedMerge.metadata.sourceBranchOriginMessageId)
    expect(copiedMerge.content).not.toContain(originId)
  })

  test('an unknown reference the export did not record is still rejected', async () => {
    const payload = await restoreWorkspaceFromJsonFile(INTRO_WORKSPACE_JSON_PATH)
    const mergeEvent = payload.messages.find((message) => message.metadata?.eventType === 'merge_event')!
    mergeEvent.metadata!.sourceNodeId = makeUuid(0xdead)

    await expect(
      createWorkspaceFromRestoredData({
        restoredData: payload,
        targetAuthorUserId: payload.workspace.authorUserId,
      }),
    ).rejects.toThrow('metadata.sourceNodeId references an unknown node')
  })
})

describe('messages that share a createdAt', () => {
  /** Exports hold milliseconds, so messages stored microseconds apart tie in the file. */
  const TIED_AT = '2026-03-21T00:00:00.123Z'

  const loadIntroPayload = (): Promise<WorkspaceExportPayload> => restoreWorkspaceFromJsonFile(INTRO_WORKSPACE_JSON_PATH)

  beforeEach(() => {
    jest.clearAllMocks()
  })

  test.each([
    ['branch_event', 'sourceMessageId'],
    ['merge_event', 'sourceBranchOriginMessageId'],
  ])('a %s whose id sorts before the message it names imports', async (eventType, key) => {
    const original = await loadIntroPayload()
    const originalEvent = original.messages.find((message) => message.metadata?.eventType === eventType)!
    const eventId = '00000000-0000-4000-8000-aaaaaaaaaaaa'
    const payload = JSON.parse(
      swapIds(JSON.stringify(original), { [originalEvent.sourceMessageId]: eventId }),
    ) as WorkspaceExportPayload
    const event = payload.messages.find((message) => message.sourceMessageId === eventId)!
    const named = payload.messages.find((message) => message.sourceMessageId === event.metadata![key])!
    expect(eventId < named.sourceMessageId).toBe(true)
    event.createdAt = named.createdAt
    const { store } = setupFakeDatabase(payload)

    const imported = await createWorkspaceFromRestoredData({
      restoredData: payload,
      targetAuthorUserId: payload.workspace.authorUserId,
    })

    const persistedEvent = store.messageById.get(imported.sourceToPersistedMessageId[eventId])!
    const persistedNamedId = imported.sourceToPersistedMessageId[named.sourceMessageId]
    expect(persistedEvent.metadata[key]).toBe(persistedNamedId)
    expect(store.messageById.has(persistedNamedId)).toBe(true)
  })

  test('tied messages keep the order of the export file through a round trip', async () => {
    const payload = await loadIntroPayload()
    // Descending ids: a tie broken by source id would reverse the file.
    payload.messages.sort((left, right) => right.sourceMessageId.localeCompare(left.sourceMessageId))
    for (const message of payload.messages) message.createdAt = TIED_AT
    setupFakeDatabase(payload)

    const imported = await createWorkspaceFromRestoredData({
      restoredData: payload,
      targetAuthorUserId: payload.workspace.authorUserId,
    })
    const tempDir = await mkdtemp(join(tmpdir(), 'workspace-tied-messages-'))
    try {
      const exported = await exportWorkspaceToJsonFile(imported.workspace.id, join(tempDir, 'workspace.json'))

      expect(exported.messages.map((message) => message.sourceMessageId)).toEqual(
        payload.messages.map((message) => imported.sourceToPersistedMessageId[message.sourceMessageId]),
      )
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})
