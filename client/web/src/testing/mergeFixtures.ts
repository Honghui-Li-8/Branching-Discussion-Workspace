import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'
import { STRUCTURAL_MESSAGE_TYPES, type MessageMetadata } from '@branching/shared'

import type { Handlers } from './trpcFetch'
import { WORKSPACE, nodeRow, type NodeRow, type NodeRowStatus } from './treeFixtures'

// A11c — a stateful fake of the merge procedures for the jsdom merge-loop
// seam. It mirrors what the server does to the data a user can see: initiate
// appends a pending proposal and sets the branch to Needs Approval, revise
// supersedes it with a new one, cancel sets Exploring, and approve marks the
// branch Merged and appends a merge event to the parent. Conclusions follow
// the server's deterministic `placeholder` model, so a test can name them.
// Built by hand, never from the server seed, so a seed edit cannot move a test.

type RouterOutputs = inferRouterOutputs<AppRouter>
/**
 * A `messagesByNode` row. The router's inferred output loosens the metadata
 * schema's fields past use, so it is typed here as the schema's own type.
 */
export type MessageRow = Omit<RouterOutputs['messagesByNode'][number], 'metadata'> & { metadata?: MessageMetadata }

export type MergeFixture = {
  nodes: NodeRow[]
  messagesByNode: Record<string, MessageRow[]>
}

/** Releases one held call: `resolve` runs the procedure then answers; `reject` answers with an error. */
export type HeldResponse = {
  resolve: () => void
  reject: (message?: string) => void
}

export type MergeBackend = {
  /** Pass to `trpcFetch`. Every procedure here can be held or failed. */
  handlers: Handlers
  /** The live data the handlers read and write; a test may inspect or edit it. */
  state: MergeFixture
  /** Holds the next call to `procedure` until the returned handle is released. */
  hold: (procedure: string) => HeldResponse
  /** Makes the next call to `procedure` fail with `message`, changing nothing. */
  failNext: (procedure: string, message: string) => void
  /**
   * Adds a pending proposal behind the client's back, as another tab or a
   * half-failed initiate would; any pending one is superseded first. Returns
   * the new proposal's message id.
   */
  propose: (nodeId: string, conclusion: string) => string
}

export const ROOT_ID = 'mf-root'
export const BRANCH_ID = 'mf-branch'
export const ROOT_TITLE = 'Pricing strategy'
export const BRANCH_TITLE = 'Annual plans'

/** Persisted message ids are UUIDs; the client offers some controls only on those. */
const messageId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const timestamp = (at: number) => new Date(Date.UTC(2026, 0, 2) + at * 60_000).toISOString()

const message = ({
  n,
  nodeId,
  role,
  content,
  metadata,
  turnId = null,
}: {
  n: number
  nodeId: string
  role: MessageRow['role']
  content: string
  metadata?: MessageMetadata
  turnId?: string | null
}): MessageRow => ({
  id: messageId(n),
  authorUserId: 'user-1',
  nodeId,
  turnId,
  role,
  content,
  ...(metadata ? { metadata } : {}),
  createdAt: timestamp(n),
})

export const ROOT_REPLY_TEXT = 'Annual plans convert better than monthly ones.'
export const BRANCH_REPLY_TEXT = 'Customers who commit for a year churn less and need fewer reminders.'

const ROOT_MESSAGES: MessageRow[] = [
  message({ n: 1, nodeId: ROOT_ID, role: 'user', content: 'Which plan should we lead with?', turnId: 'turn-root' }),
  message({ n: 2, nodeId: ROOT_ID, role: 'assistant', content: ROOT_REPLY_TEXT, turnId: 'turn-root' }),
]

/** The user-role structural message an app-created branch starts with (`turnId: null`). */
const BRANCH_EVENT = message({
  n: 3,
  nodeId: BRANCH_ID,
  role: 'user',
  content: `Branched from: ${ROOT_REPLY_TEXT}`,
  metadata: {
    eventType: STRUCTURAL_MESSAGE_TYPES.branchEvent,
    sourceNodeId: ROOT_ID,
    sourceMessageId: messageId(2),
    sourceContext: ROOT_REPLY_TEXT,
    branchNodeId: BRANCH_ID,
  },
})

const BRANCH_REPLY = message({
  n: 4,
  nodeId: BRANCH_ID,
  role: 'assistant',
  content: BRANCH_REPLY_TEXT,
  turnId: 'turn-branch',
})

/** The conclusion the server's `placeholder` model builds from a branch: its title and last reply. */
export const deterministicConclusion = (title: string, lastReply: string, revisionInstruction?: string) => {
  const base = lastReply.replace(/\s+/g, ' ').trim()
  const cut = base.length > 280 ? `${base.slice(0, 279)}…` : base
  const conclusion = `${title}: ${cut}`
  return revisionInstruction ? `${conclusion} (Revised: ${revisionInstruction.trim()})` : conclusion
}

const branchNodes = (status: NodeRowStatus): NodeRow[] => [
  nodeRow({ id: ROOT_ID, depth: 0, title: ROOT_TITLE, at: 0 }),
  nodeRow({ id: BRANCH_ID, parent: ROOT_ID, depth: 1, title: BRANCH_TITLE, status, at: 1 }),
]

/** A root and an Open child made in the app: a branch event, then one assistant reply. Mergeable. */
export const APP_BRANCH: MergeFixture = {
  nodes: branchNodes('open'),
  messagesByNode: { [ROOT_ID]: ROOT_MESSAGES, [BRANCH_ID]: [BRANCH_EVENT, BRANCH_REPLY] },
}

/** As `APP_BRANCH`, but the child came from a seed or import: no branch event, so no branch point. */
export const SEEDED_BRANCH: MergeFixture = {
  nodes: branchNodes('open'),
  messagesByNode: { [ROOT_ID]: ROOT_MESSAGES, [BRANCH_ID]: [BRANCH_REPLY] },
}

const MERGED_CONCLUSION = deterministicConclusion(BRANCH_TITLE, BRANCH_REPLY_TEXT)

/** `APP_BRANCH` after its proposal was approved: the child is Merged and the parent has the merge event. */
export const MERGED_BRANCH: MergeFixture = {
  nodes: branchNodes('merged').map((node) =>
    node.id === BRANCH_ID ? { ...node, conclusion: MERGED_CONCLUSION } : node,
  ),
  messagesByNode: {
    [ROOT_ID]: [
      ...ROOT_MESSAGES,
      message({
        n: 6,
        nodeId: ROOT_ID,
        role: 'user',
        content: `Merged from "${BRANCH_TITLE}" (branched from message ${messageId(2)}): ${MERGED_CONCLUSION}`,
        metadata: {
          eventType: STRUCTURAL_MESSAGE_TYPES.mergeEvent,
          sourceNodeId: BRANCH_ID,
          sourceBranchTitle: BRANCH_TITLE,
          sourceBranchOriginMessageId: messageId(2),
          conclusion: MERGED_CONCLUSION,
          mergedAt: timestamp(6),
        },
      }),
    ],
    [BRANCH_ID]: [
      BRANCH_EVENT,
      BRANCH_REPLY,
      message({
        n: 5,
        nodeId: BRANCH_ID,
        role: 'assistant',
        content: MERGED_CONCLUSION,
        metadata: {
          eventType: STRUCTURAL_MESSAGE_TYPES.mergeProposal,
          proposalId: 'proposal-merged',
          proposedConclusion: MERGED_CONCLUSION,
          mergeStatus: 'approved',
          revisionRound: 1,
        },
      }),
    ],
  },
}

export const INHERITED_PENDING_TEXT = 'Lead with annual plans for teams.'
export const INHERITED_APPROVED_TEXT = 'Monthly plans stay as the entry point.'

const proposalRow = (n: number, nodeId: string, conclusion: string, mergeStatus: 'pending' | 'approved') =>
  message({
    n,
    nodeId,
    role: 'assistant',
    content: conclusion,
    metadata: {
      eventType: STRUCTURAL_MESSAGE_TYPES.mergeProposal,
      proposalId: `proposal-${n}`,
      proposedConclusion: conclusion,
      mergeStatus,
      revisionRound: 1,
    },
  })

/**
 * `APP_BRANCH` whose parent's history, up to the reply the branch came from,
 * holds proposal messages: one pending, one approved. The branch inherits
 * them (S19). The arrangement is a fixture's, not a server path: it isolates
 * how an inherited proposal renders.
 */
export const INHERITED_PROPOSAL_BRANCH: MergeFixture = {
  nodes: branchNodes('open'),
  messagesByNode: {
    [ROOT_ID]: [
      ROOT_MESSAGES[0],
      proposalRow(7, ROOT_ID, INHERITED_APPROVED_TEXT, 'approved'),
      proposalRow(8, ROOT_ID, INHERITED_PENDING_TEXT, 'pending'),
      ROOT_MESSAGES[1],
    ],
    [BRANCH_ID]: [BRANCH_EVENT, BRANCH_REPLY],
  },
}

export const SUB_BRANCH_ID = 'mf-sub-branch'
export const SUB_BRANCH_TITLE = 'Team seats'
export const SUB_BRANCH_REPLY_TEXT = 'Teams buy seats in blocks of five, so annual seat packs fit how they plan.'

/** A mergeable branch of the branch, made in the app from the branch's reply. */
const SUB_BRANCH_MESSAGES: MessageRow[] = [
  message({
    n: 20,
    nodeId: SUB_BRANCH_ID,
    role: 'user',
    content: `Branched from: ${BRANCH_REPLY_TEXT}`,
    metadata: {
      eventType: STRUCTURAL_MESSAGE_TYPES.branchEvent,
      sourceNodeId: BRANCH_ID,
      sourceMessageId: BRANCH_REPLY.id,
      sourceContext: BRANCH_REPLY_TEXT,
      branchNodeId: SUB_BRANCH_ID,
    },
  }),
  message({ n: 21, nodeId: SUB_BRANCH_ID, role: 'assistant', content: SUB_BRANCH_REPLY_TEXT, turnId: 'turn-sub' }),
]

const subBranchNode = nodeRow({ id: SUB_BRANCH_ID, parent: BRANCH_ID, depth: 2, title: SUB_BRANCH_TITLE, at: 2 })

/** `APP_BRANCH` with a mergeable branch of its own under the Open branch: approving it resumes into the branch. */
export const NESTED_BRANCH: MergeFixture = {
  nodes: [...APP_BRANCH.nodes, subBranchNode],
  messagesByNode: { ...APP_BRANCH.messagesByNode, [SUB_BRANCH_ID]: SUB_BRANCH_MESSAGES },
}

/**
 * `MERGED_BRANCH` with a mergeable branch made from the merged branch's reply,
 * which is allowed today (spec, open question 3): approving it brings the
 * conclusion into a read-only parent (review M4).
 */
export const MERGED_PARENT_BRANCH: MergeFixture = {
  nodes: [...MERGED_BRANCH.nodes, subBranchNode],
  messagesByNode: { ...MERGED_BRANCH.messagesByNode, [SUB_BRANCH_ID]: SUB_BRANCH_MESSAGES },
}

/** The server's error messages, which the client classifies. */
const NODE_IS_MERGED = 'NODE_IS_MERGED'
const INVALID_PROPOSAL = 'INVALID_PROPOSAL'

type Gate = Promise<{ ok: true } | { ok: false; message: string }>

/**
 * A fresh backend over a copy of `fixture`, so one test's merges never reach
 * the next. Unknown procedures fall through to `trpcFetch`'s `[]`.
 */
export const createMergeBackend = (fixture: MergeFixture): MergeBackend => {
  const state = JSON.parse(JSON.stringify(fixture)) as MergeFixture
  const holds = new Map<string, Gate[]>()
  const failures = new Map<string, string[]>()
  let nextMessage = 1000

  const nodeById = (nodeId: string) => state.nodes.find((node) => node.id === nodeId)
  const messagesOf = (nodeId: string) => (state.messagesByNode[nodeId] ??= [])
  const setStatus = (nodeId: string, status: NodeRowStatus) => {
    const node = nodeById(nodeId)
    if (node && node.status !== 'merged') node.status = status
  }
  const append = (row: Omit<Parameters<typeof message>[0], 'n'>) => {
    nextMessage += 1
    const created = message({ ...row, n: nextMessage })
    messagesOf(row.nodeId).push(created)
    return created
  }
  const proposals = (nodeId: string) =>
    messagesOf(nodeId).filter((row) => row.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.mergeProposal)
  const pendingProposal = (nodeId: string) => proposals(nodeId).find((row) => row.metadata?.mergeStatus === 'pending')
  const branchEvent = (nodeId: string) =>
    messagesOf(nodeId).find((row) => row.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.branchEvent)
  const lastReply = (nodeId: string) =>
    [...messagesOf(nodeId)].reverse().find((row) => row.role === 'assistant' && !row.metadata?.eventType)?.content ?? ''

  /** The branch node the merge procedures act on; as on the server, a root or merged node is refused. */
  const requireOpenBranch = (nodeId: string) => {
    const node = nodeById(nodeId)
    if (!node || node.parentNodeId === node.id) throw new Error(INVALID_PROPOSAL)
    if (node.status === 'merged') throw new Error(NODE_IS_MERGED)
    return node
  }
  const appendProposal = (nodeId: string, conclusion: string, revisionRound: number) =>
    append({
      nodeId,
      role: 'assistant',
      content: conclusion,
      metadata: {
        eventType: STRUCTURAL_MESSAGE_TYPES.mergeProposal,
        proposalId: `proposal-${nextMessage + 1}`,
        proposedConclusion: conclusion,
        mergeStatus: 'pending',
        revisionRound,
      },
    })

  const procedures: Record<string, (input: never) => unknown> = {
    workspacesList: () => [WORKSPACE],
    nodesByWorkspace: ({ workspaceId }: { workspaceId: string }) =>
      state.nodes.filter((node) => node.workspaceId === workspaceId),
    messagesByNode: ({ nodeId }: { nodeId: string }) => messagesOf(nodeId),
    // The parent's messages up to the reply the branch was made from, as the server serves them.
    inheritedMessagesByNode: ({ nodeId }: { nodeId: string }) => {
      const origin = branchEvent(nodeId)?.metadata
      if (!origin?.sourceNodeId || !origin.sourceMessageId) return []
      const parentMessages = messagesOf(origin.sourceNodeId)
      const end = parentMessages.findIndex((row) => row.id === origin.sourceMessageId)
      return end === -1 ? parentMessages : parentMessages.slice(0, end + 1)
    },
    // Replies are not faked: a test holds a send to keep a reply in flight
    // (A11c: Merge waits for it), then releases it with `reject`.
    conversationSend: () => {
      throw new Error('The merge seam does not answer sends; hold this procedure instead.')
    },
    initiateNodeMerge: ({ nodeId }: { nodeId: string }) => {
      const node = requireOpenBranch(nodeId)
      const proposal =
        pendingProposal(nodeId) ?? appendProposal(nodeId, deterministicConclusion(node.title, lastReply(nodeId)), 1)
      setStatus(nodeId, 'needs_approval')
      return { proposalMessageId: proposal.id, proposedConclusion: proposal.metadata?.proposedConclusion ?? '' }
    },
    reviseMergeProposal: ({
      nodeId,
      proposalMessageId,
      revision,
    }: {
      nodeId: string
      proposalMessageId: string
      revision: { mode: 'edit'; editedText: string } | { mode: 'reject'; revisionInstruction: string }
    }) => {
      const node = requireOpenBranch(nodeId)
      const current = proposals(nodeId).find((row) => row.id === proposalMessageId)
      if (!current?.metadata || current.metadata.mergeStatus !== 'pending') throw new Error(INVALID_PROPOSAL)
      const conclusion =
        revision.mode === 'edit'
          ? revision.editedText.trim()
          : deterministicConclusion(node.title, lastReply(nodeId), revision.revisionInstruction)
      current.metadata.mergeStatus = 'superseded'
      const next = appendProposal(nodeId, conclusion, (current.metadata.revisionRound ?? 1) + 1)
      return { proposalMessageId: next.id, proposedConclusion: conclusion }
    },
    cancelMerge: ({ nodeId }: { nodeId: string }) => {
      requireOpenBranch(nodeId)
      const pending = pendingProposal(nodeId)
      if (!pending?.metadata) return { cancelledCount: 0 }
      pending.metadata.mergeStatus = 'cancelled'
      setStatus(nodeId, 'exploring')
      return { cancelledCount: 1 }
    },
    approveMerge: ({ nodeId, proposalMessageId }: { nodeId: string; proposalMessageId: string }) => {
      const node = requireOpenBranch(nodeId)
      const proposal = proposals(nodeId).find((row) => row.id === proposalMessageId)
      const origin = branchEvent(nodeId)?.metadata
      if (!proposal?.metadata || proposal.metadata.mergeStatus !== 'pending' || !origin?.sourceMessageId) {
        throw new Error(INVALID_PROPOSAL)
      }
      const conclusion = proposal.metadata.proposedConclusion ?? ''
      proposal.metadata.mergeStatus = 'approved'
      node.status = 'merged'
      node.conclusion = conclusion
      const event = append({
        nodeId: node.parentNodeId,
        role: 'user',
        content: `Merged from "${node.title}" (branched from message ${origin.sourceMessageId}): ${conclusion}`,
        metadata: {
          eventType: STRUCTURAL_MESSAGE_TYPES.mergeEvent,
          sourceNodeId: node.id,
          sourceBranchTitle: node.title,
          sourceBranchOriginMessageId: origin.sourceMessageId,
          conclusion,
          mergedAt: timestamp(nextMessage),
        },
      })
      return { parentMessageId: event.id }
    },
  }

  const take = <T>(queues: Map<string, T[]>, procedure: string) => queues.get(procedure)?.shift()

  const handlers: Handlers = Object.fromEntries(
    Object.entries(procedures).map(([procedure, run]) => [
      procedure,
      (input: unknown) => {
        const answer = () => {
          const failure = take(failures, procedure)
          if (failure !== undefined) throw new Error(failure)
          return run(input as never)
        }
        const gate = take(holds, procedure)
        if (!gate) return answer()
        return gate.then((outcome) => {
          if (!outcome.ok) throw new Error(outcome.message)
          return answer()
        })
      },
    ]),
  )

  return {
    handlers,
    state,
    hold: (procedure) => {
      let release: (outcome: Awaited<Gate>) => void = () => {}
      const gate: Gate = new Promise((resolve) => {
        release = resolve
      })
      holds.set(procedure, [...(holds.get(procedure) ?? []), gate])
      return {
        resolve: () => release({ ok: true }),
        reject: (message = 'Assistant generation failed.') => release({ ok: false, message }),
      }
    },
    failNext: (procedure, message) => {
      failures.set(procedure, [...(failures.get(procedure) ?? []), message])
    },
    propose: (nodeId, conclusion) => {
      const current = pendingProposal(nodeId)
      if (current?.metadata) current.metadata.mergeStatus = 'superseded'
      return appendProposal(nodeId, conclusion, (current?.metadata?.revisionRound ?? 0) + 1).id
    },
  }
}
