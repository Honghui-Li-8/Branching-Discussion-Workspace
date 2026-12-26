import { describe, expect, test } from '@jest/globals'
import { resolve } from 'node:path'
import {
  STRUCTURAL_MESSAGE_TYPES,
  parseBranchEventMetadata,
  parseMergeEventMetadata,
  parseMergeProposalMetadata,
} from '@branching/shared'
import { restoreWorkspaceFromJsonFile, type WorkspaceExportPayload } from './importExport'

// FA-01 (pre-A14 review): the login-seeded sample workspace is the first
// screen a reviewer sees. It must read as a real decision with one finished
// loop — branched, explored, concluded, approved and merged back — not as
// placeholder content: no "(dummy example)", no one-line topics, and no branch
// without a recorded branch point (its Merge would be disabled).

const INTRO_PATH = resolve(process.cwd(), 'server/src/db/seeds/introWorkspace.json')

type Message = WorkspaceExportPayload['messages'][number]

const load = () => restoreWorkspaceFromJsonFile(INTRO_PATH)

const messagesOf = (payload: WorkspaceExportPayload, nodeId: string): Message[] =>
  payload.messages
    .filter((message) => message.nodeSourceId === nodeId)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))

const isStructural = (message: Message) => message.metadata?.eventType !== undefined

describe('intro workspace seed (FA-01)', () => {
  test('has a specific "Project Decision: …" title, not a placeholder', async () => {
    const payload = await load()
    expect(payload.workspace.title).toMatch(/^Project Decision: \S.{8,}/)
    expect(JSON.stringify(payload)).not.toMatch(/dummy|placeholder|lorem/i)
  })

  test('every topic is a real conversation: a question and at least one reply', async () => {
    const payload = await load()
    for (const node of payload.nodes) {
      const conversation = messagesOf(payload, node.sourceNodeId).filter((message) => !isStructural(message))
      expect({ node: node.title, roles: conversation.map((message) => message.role) }).toEqual({
        node: node.title,
        roles: expect.arrayContaining(['user', 'assistant']),
      })
      expect(node.summary.trim().length).toBeGreaterThan(0)
    }
  })

  test('every branch opens with a branch event backed by a highlight on the parent reply', async () => {
    const payload = await load()
    const root = payload.workspace.rootNodeSourceId
    const branches = payload.nodes.filter((node) => node.sourceNodeId !== root)
    expect(branches.length).toBeGreaterThanOrEqual(3)

    for (const branch of branches) {
      const [first] = messagesOf(payload, branch.sourceNodeId)
      const event = parseBranchEventMetadata(first?.metadata)
      expect(event).not.toBeNull()
      expect(first.role).toBe('user')
      expect(event!.branchNodeId).toBe(branch.sourceNodeId)
      expect(event!.sourceNodeId).toBe(branch.sourceParentNodeId)

      const origin = payload.messages.find((message) => message.sourceMessageId === event!.sourceMessageId)!
      expect(origin.nodeSourceId).toBe(branch.sourceParentNodeId)
      expect(origin.role).toBe('assistant')

      const annotation = payload.annotations!.find((item) => item.sourceAnnotationId === event!.sourceAnnotationId)!
      expect(annotation.kind).toBe('branch')
      expect(annotation.messageSourceId).toBe(origin.sourceMessageId)
      expect(annotation.leadsToNodeSourceId).toBe(branch.sourceNodeId)
      // The highlight's offsets locate its quote in the reply, the way the reader draws it.
      expect(origin.content.slice(annotation.startOffset!, annotation.endOffset!)).toBe(annotation.quote)
      expect(annotation.selectorJson.selector).toEqual([
        { quote: annotation.quote, start: annotation.startOffset, end: annotation.endOffset },
      ])
      expect(event!.sourceContext).toBe(annotation.quote)
      expect(first.content).toBe(annotation.quote)
    }
  })

  test('shows one finished loop: an approved proposal merged back, its conclusion on the parent', async () => {
    const payload = await load()
    const merged = payload.nodes.filter((node) => node.status === 'merged')
    expect(merged).toHaveLength(1)
    const [branch] = merged

    const proposals = messagesOf(payload, branch.sourceNodeId)
      .map((message) => ({ message, metadata: parseMergeProposalMetadata(message.metadata) }))
      .filter((item) => item.metadata !== null)
    expect(proposals).toHaveLength(1)
    const [{ message: proposal, metadata: proposalMetadata }] = proposals
    expect(proposal.role).toBe('assistant')
    expect(proposalMetadata!.mergeStatus).toBe('approved')
    expect(proposalMetadata!.proposedConclusion).toBe(branch.conclusion)
    expect(proposal.content).toBe(branch.conclusion)

    const branchEvent = parseBranchEventMetadata(messagesOf(payload, branch.sourceNodeId)[0].metadata)!
    const arrivals = messagesOf(payload, branch.sourceParentNodeId).filter(
      (message) => message.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.mergeEvent,
    )
    expect(arrivals).toHaveLength(1)
    const arrival = parseMergeEventMetadata(arrivals[0].metadata)!
    expect(arrival.sourceNodeId).toBe(branch.sourceNodeId)
    expect(arrival.sourceBranchTitle).toBe(branch.title)
    expect(arrival.conclusion).toBe(branch.conclusion)
    expect(arrival.sourceBranchOriginMessageId).toBe(branchEvent.sourceMessageId)
    // Brought back after the branch's own proposal, in the parent's timeline.
    expect(arrivals[0].createdAt > proposal.createdAt).toBe(true)
  })

  test('the other branches are still being explored, with no stale statuses', async () => {
    const payload = await load()
    const root = payload.workspace.rootNodeSourceId
    const statuses = payload.nodes.filter((node) => node.sourceNodeId !== root).map((node) => node.status)
    expect(statuses.filter((status) => status === 'exploring').length).toBeGreaterThanOrEqual(2)
    expect(statuses.every((status) => status === 'exploring' || status === 'merged')).toBe(true)
  })
})
