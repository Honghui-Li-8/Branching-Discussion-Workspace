/**
 * The signed-in shell without a server (A12a, C4): the auth and tRPC mocks, the
 * batch helpers and the populated tree fixture. Moved out of
 * `a11y-reflow.e2e.ts` unchanged (with A09's guidance seed in
 * `mockAuthenticated` and `nodeRow`'s workspace id) so the narrow-region file
 * (`narrow-regions.e2e.ts`) signs in and renders the same tree; the reflow
 * harness imports from here. Not a spec file (`testMatch` is `*.e2e.ts`).
 */
import type { Page } from '@playwright/test'

import { guidanceDeclinedInitScript } from '../../src/testing/guidanceSeed'

/**
 * The signed-in state, without a server. The client asks `GET /auth/me` on
 * bootstrap and `workspacesList` once authenticated; both are answered here.
 * Cross-origin (the API origin differs from Vite's), so the answers carry the
 * CORS headers a credentialed fetch requires.
 */
export type MockWorkspace = { id: string; title: string; summary: string | null }

/**
 * A11a: answers per tRPC procedure, keyed by name, each given the call's own
 * input. A procedure with no entry answers `[]`, which every list query the
 * shell issues reads as empty.
 *
 * A11c: a handler may return a Promise, which is awaited before the batch is
 * fulfilled (a held response: the whole batch waits, as it would on the wire),
 * or `trpcError(...)`, which answers that position with the server's error
 * envelope instead of `result.data`.
 */
export type TrpcFixtures = Record<string, (input: unknown) => unknown>

/**
 * The tRPC codes a fixture can fail with, as the server's error formatter
 * sends them. The merge procedures throw plain `Error`s, which tRPC reports as
 * INTERNAL_SERVER_ERROR with the message kept — the message is what the client
 * classifies (`classifyMergeError`).
 */
export const TRPC_ERROR_CODES = {
  INTERNAL_SERVER_ERROR: { jsonRpc: -32603, httpStatus: 500 },
  // A12/4: an ended session, as the server's auth middleware answers any call
  // (the client signs out with the "session expired" reason, `trpcAuthHandling.ts`).
  UNAUTHORIZED: { jsonRpc: -32001, httpStatus: 401 },
} as const

export type TrpcErrorAnswer = { __trpcError: { message: string; code: keyof typeof TRPC_ERROR_CODES } }

export const trpcError = (message: string, code: keyof typeof TRPC_ERROR_CODES = 'INTERNAL_SERVER_ERROR'): TrpcErrorAnswer => ({
  __trpcError: { message, code },
})

export const isTrpcError = (value: unknown): value is TrpcErrorAnswer =>
  typeof value === 'object' && value !== null && '__trpcError' in value

/** One batch position: `result.data`, or the error envelope with its HTTP status. */
export const batchEntry = (call: string, value: unknown) => {
  if (!isTrpcError(value)) return { httpStatus: 200, body: { result: { data: value ?? [] } } }
  const { message, code } = value.__trpcError
  const { jsonRpc, httpStatus } = TRPC_ERROR_CODES[code]
  return { httpStatus, body: { error: { message, code: jsonRpc, data: { code, httpStatus, path: call } } } }
}

/**
 * The batch's inputs, by position. The client has no transformer, so a GET
 * carries `?input={"0":{…},"1":{…}}`; an entry wrapped as `{ json }` is
 * unwrapped too, the way the jest helper (`src/testing/trpcFetch.ts`) reads it.
 */
export const batchInputs = (url: string, postBody: string | null): unknown[] => {
  const raw = postBody ?? new URL(url).searchParams.get('input')
  if (!raw) return []
  const parsed = JSON.parse(raw) as Record<string, unknown>
  // By position, not by order of keys: a call with no input (`workspacesList`)
  // has no key, so the inputs after it would otherwise shift onto the wrong call
  // (A12/5: a focus refetch batches it ahead of `nodesByWorkspace`).
  const inputs: unknown[] = []
  for (const key of Object.keys(parsed)) {
    const entry = parsed[key]
    inputs[Number(key)] = entry && typeof entry === 'object' && 'json' in entry ? (entry as { json: unknown }).json : entry
  }
  return inputs
}

/** The mocked signed-in user's `users.id`. */
export const E2E_USER_ID = 'e2e-user'

export const mockAuthenticated = async (
  page: Page,
  {
    workspaces = [] as MockWorkspace[],
    fixtures = {} as TrpcFixtures,
    // A09 (spec H2): the mocked user has declined the guidance offer, so no
    // case here measures it by accident. `fresh` leaves no record (A09's cases).
    guidance = 'declined' as 'declined' | 'fresh',
  } = {},
) => {
  if (guidance === 'declined') await page.addInitScript(guidanceDeclinedInitScript(E2E_USER_ID))
  const handlers: TrpcFixtures = { workspacesList: () => workspaces, ...fixtures }
  const cors = (origin: string) => ({
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'content-type': 'application/json',
  })
  const originOf = (url: string) => new URL(url).origin

  await page.route('**/auth/me', (route) => {
    const origin = route.request().headers()['origin'] ?? originOf(route.request().url())
    return route.fulfill({
      status: 200,
      headers: cors(origin),
      body: JSON.stringify({
        authenticated: true,
        user: {
          id: E2E_USER_ID,
          authUserId: 'e2e-auth-user',
          email: 'e2e@example.com',
          displayName: 'E2E reviewer',
          creditBalance: 100,
        },
      }),
    })
  })

  await page.route('**/trpc/**', async (route) => {
    const origin = route.request().headers()['origin'] ?? originOf(route.request().url())
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: cors(origin) })
    }
    // Batched tRPC call: one result per procedure, in order. `workspacesList`
    // answers with the caller's workspaces (empty by default); a procedure in
    // `fixtures` answers from its handler with that call's input; anything
    // else answers with an empty list, which the canvas renders as "no nodes".
    const url = route.request().url()
    const calls = url.split('/trpc/')[1]?.split('?')[0]?.split(',') ?? ['']
    const inputs = batchInputs(url, route.request().method() === 'POST' ? route.request().postData() : null)
    const entries = await Promise.all(
      calls.map(async (call, index) => batchEntry(call, await handlers[call]?.(inputs[index]))),
    )
    // As tRPC sets it: one shared status for the batch, or 207 when they differ.
    const statuses = new Set(entries.map((entry) => entry.httpStatus))
    return route.fulfill({
      status: statuses.size === 1 ? [...statuses][0] : 207,
      headers: cors(origin),
      body: JSON.stringify(entries.map((entry) => entry.body)),
    })
  })
}

/** The credentialed CORS headers an answer on the API origin needs (as `mockAuthenticated` sends them). */
const corsFor = (request: { headers: () => Record<string, string>; url: () => string }) => ({
  'access-control-allow-origin': request.headers()['origin'] ?? new URL(request.url()).origin,
  'access-control-allow-credentials': 'true',
  'content-type': 'application/json',
})

/**
 * A12/4: the visitor before and outside a session, for the public states the
 * harness never rendered (A12 spec §3, "Mocks").
 *
 *   `signed-out` — `GET /auth/me` answers "not signed in" at once: the public
 *                  shell, signed out, without waiting on a refused port.
 *   `held`       — `GET /auth/me` never answers: the auth bootstrap screen
 *                  ("Checking sign-in") stays on screen (P3).
 */
export const mockSignedOut = async (page: Page, { auth = 'signed-out' }: { auth?: 'signed-out' | 'held' } = {}) => {
  await page.route('**/auth/me', async (route) => {
    if (auth === 'held') return // never fulfilled: the bootstrap holds
    return route.fulfill({ status: 200, headers: corsFor(route.request()), body: JSON.stringify({ authenticated: false }) })
  })
}

/**
 * A12/4: the OAuth return (`/auth/callback`, `AuthCallback.tsx`) without a
 * provider. The exchange reads the provider's session through
 * `src/lib/supabaseClient.ts`, then posts its token to `<api>/auth/login`. The
 * harness has no Supabase configuration, so the real module throws at once and
 * the page navigates away before its pending state can be seen. This replaces
 * that module, as Vite serves it to this page only, with one whose session
 * carries a token, and answers the post:
 *
 *   `held`   — `/auth/login` never answers: "Completing sign-in" stays (P9);
 *   `failed` — `/auth/login` answers 401 with the server's error: the callback
 *              lands on `/login` with the "Sign-in failed" alert (P5).
 *
 * Product code is untouched: the stub is a network answer to this page's
 * module request, as every other mock here is an answer to its API request.
 */
export const AUTH_CALLBACK_FAILURE = 'Sign-in failed. Please try again.'

export const mockAuthCallback = async (page: Page, exchange: 'held' | 'failed') => {
  await page.route('**/src/lib/supabaseClient.ts*', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/javascript' },
      body: [
        'const session = { access_token: "e2e-callback-token" }',
        'const auth = {',
        '  getSession: async () => ({ data: { session }, error: null }),',
        '  signInWithOAuth: async () => ({ error: new Error("e2e: no provider") }),',
        '}',
        'export const getSupabaseClient = () => ({ auth })',
      ].join('\n'),
    }),
  )
  await page.route('**/auth/login', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: { ...corsFor(route.request()), 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' },
      })
    }
    if (exchange === 'held') return // never fulfilled: the exchange is pending
    return route.fulfill({
      status: 401,
      headers: corsFor(route.request()),
      body: JSON.stringify({ authenticated: false, error: AUTH_CALLBACK_FAILURE }),
    })
  })
}

/**
 * A11a: a small tree the populated shell renders through the real hydrator and
 * layout, in the `nodesByWorkspace` row shape (`src/testing/treeFixtures.ts`
 * builds the same rows for jest; Playwright cannot import jest helpers). It
 * carries every piece of tree chrome the reflow contract has to see:
 *
 *   Pricing strategy (root)          — "1+": Closed tangent folds into it
 *   ├─ Pricing branch  (Exploring)   — the branch the cases open; "1+": Deferred follow-up
 *   │  ├─ <220-character title>      — one unbroken 60-character token
 *   │  └─ Deferred follow-up (Deferred, folded)
 *   ├─ Merged pricing idea (Merged)  — dashed edge
 *   └─ Closed tangent (Closed, folded)
 */
export const TREE_WORKSPACE_ID = 'e2e-w1'

/** A10's populated sidebar: one workspace, active on load; A11a gives it the tree below. */
export const POPULATED: MockWorkspace[] = [
  { id: TREE_WORKSPACE_ID, title: 'MVP Branching Decisions', summary: 'Should we branch this?' },
]

/**
 * A12/5 (spec S6): a workspace title long enough to test truncation — 120
 * characters with one unbroken 40-character token — on the populated tree.
 */
export const LONG_WORKSPACE_TITLE = (() => {
  const token = 'TierBoundariesAndSeatPricingForPartners1'
  const title = `Quarterly pricing review with the platform team ${token} and the notes from every regional office`
  return title.padEnd(120, ' and more').slice(0, 120)
})()
export const LONG_TITLE_WORKSPACES: MockWorkspace[] = [
  { id: TREE_WORKSPACE_ID, title: LONG_WORKSPACE_TITLE, summary: 'Should we branch this?' },
]

export const nodeRow = (
  id: string,
  parent: string | null,
  depth: number,
  title: string,
  status: string,
  at: number,
  workspaceId = TREE_WORKSPACE_ID,
) => {
  const timestamp = new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString()
  return {
    id,
    workspaceId,
    authorUserId: 'e2e-user',
    parentNodeId: parent ?? id, // the root is its own parent (the canonical root shape)
    depth,
    type: 'decision',
    title,
    status,
    confidence: 'medium',
    summary: '',
    conclusion: null,
    rationale: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export const LONG_NODE_TITLE = (() => {
  const words = `A long node title that keeps going ${'x'.repeat(60)} and then continues with ordinary words`
  return (words + ' and more ordinary words'.repeat(10)).slice(0, 220)
})()

export const TREE_NODES = [
  nodeRow('n-root', null, 0, 'Pricing strategy', 'open', 0),
  nodeRow('n-branch', 'n-root', 1, 'Pricing branch', 'exploring', 1),
  nodeRow('n-merged', 'n-root', 1, 'Merged pricing idea', 'merged', 2),
  nodeRow('n-closed', 'n-root', 1, 'Closed tangent', 'closed', 3),
  nodeRow('n-long', 'n-branch', 2, LONG_NODE_TITLE, 'open', 4),
  nodeRow('n-deferred', 'n-branch', 2, 'Deferred follow-up', 'deferred', 5),
]

export const messageRow = (
  id: string,
  nodeId: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  at: number,
  metadata?: Record<string, unknown>,
) => ({
  id,
  authorUserId: 'e2e-user',
  nodeId,
  turnId: null,
  role,
  content,
  ...(metadata ? { metadata } : {}),
  createdAt: new Date(Date.UTC(2026, 0, 2) + at * 60_000).toISOString(),
})

// Assistant replies carry UUIDs: only a persisted id gets "Branch from this reply".
export const ROOT_MESSAGES = [
  messageRow('a1b2c3d4-0000-4000-8000-000000000001', 'n-root', 'user', 'How should we price the first paid tier?', 0),
  messageRow(
    'a1b2c3d4-0000-4000-8000-000000000002',
    'n-root',
    'assistant',
    'Start from the value a team gets in its first month.\n\nA flat seat price is simplest to explain; usage tiers track cost more closely.',
    1,
  ),
]

export const BRANCH_SOURCE_CONTEXT = 'A flat seat price is simplest to explain; usage tiers track cost more closely.'
export const BRANCH_REPLY_PARAGRAPH =
  'Usage tiers keep the entry price low for small teams while larger teams pay in proportion to what they run. The trade-off is a bill that is harder to predict, so the tier boundaries need to be few, round and visible in the product before anyone reaches them.'

export const BRANCH_MESSAGES = [
  messageRow('a1b2c3d4-0000-4000-8000-000000000010', 'n-branch', 'system', BRANCH_SOURCE_CONTEXT, 2, {
    eventType: 'branch_event',
    sourceNodeId: 'n-root',
    sourceMessageId: 'a1b2c3d4-0000-4000-8000-000000000002',
    sourceContext: BRANCH_SOURCE_CONTEXT,
    branchNodeId: 'n-branch',
  }),
  messageRow('a1b2c3d4-0000-4000-8000-000000000011', 'n-branch', 'user', 'What would usage tiers look like?', 3),
  // Six paragraphs, so the message list scrolls at every width.
  messageRow(
    'a1b2c3d4-0000-4000-8000-000000000012',
    'n-branch',
    'assistant',
    Array.from({ length: 6 }, (_, i) => `${i + 1}. ${BRANCH_REPLY_PARAGRAPH}`).join('\n\n'),
    4,
  ),
]

export const MESSAGES_BY_NODE: Record<string, unknown[]> = { 'n-root': ROOT_MESSAGES, 'n-branch': BRANCH_MESSAGES }
export const INHERITED_BY_NODE: Record<string, unknown[]> = { 'n-branch': ROOT_MESSAGES }

export const nodeIdOf = (input: unknown) => (input as { nodeId?: string } | undefined)?.nodeId ?? ''

export const TREE_FIXTURES: TrpcFixtures = {
  nodesByWorkspace: (input) =>
    (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID ? TREE_NODES : [],
  messagesByNode: (input) => MESSAGES_BY_NODE[nodeIdOf(input)] ?? [],
  inheritedMessagesByNode: (input) => INHERITED_BY_NODE[nodeIdOf(input)] ?? [],
  messageAnnotationsByMessage: () => [],
}

/**
 * Moved here from `a11y-reflow.e2e.ts` unchanged (A12a/6), so the narrow file's
 * keyboard proof runs on the same merge backend as the harness's merge cases.
 *
 * A11c: the merge procedures over the tree above, stateful per test. Pricing
 * branch is the app-created branch (it carries its branch event), so it is
 * mergeable. As the server does: initiate appends a pending proposal and sets
 * the branch to Needs Approval; cancel marks it cancelled and sets Exploring.
 * The proposal text follows the server's `placeholder` model (title: last reply).
 *
 * A11b: revise supersedes the pending proposal with a new one (an edit's text,
 * or the placeholder's conclusion with the instruction appended); approve marks
 * it approved, sets the branch Merged and appends the merge event (a `user`
 * row, as the server writes it) to the root's thread. The root's thread runs on
 * past the reply the branch came from, so it scrolls at every width and the
 * event lands at its far end.
 *
 * `hold(procedure)` holds the next call until the returned release runs, so a
 * busy state stays on screen; `failInitiate` and `failApprove` make that
 * procedure answer with the server's error envelope, changing nothing.
 */
export const ASSISTANT_GENERATION_FAILED = 'Assistant generation failed.'
const APPROVE_FAILED_ON_SERVER = 'Connection terminated unexpectedly'

export const PROPOSED_CONCLUSION = `Pricing branch: ${BRANCH_REPLY_PARAGRAPH}`

/** The root's thread after the branch was made: four long replies, so the parent's list scrolls. */
const ROOT_CONTINUATION = Array.from({ length: 4 }, (_, i) =>
  messageRow(
    `a1b2c3d4-0000-4000-8000-${String(20 + i).padStart(12, '0')}`,
    'n-root',
    i % 2 === 0 ? 'user' : 'assistant',
    `${i + 1}. ${BRANCH_REPLY_PARAGRAPH}\n\n${BRANCH_REPLY_PARAGRAPH}`,
    5 + i,
  ),
)

type MergeProcedure = 'initiateNodeMerge' | 'cancelMerge' | 'reviseMergeProposal' | 'approveMerge'

type ReviseInput = {
  proposalMessageId: string
  revision: { mode: 'edit'; editedText: string } | { mode: 'reject'; revisionInstruction: string }
}

export const createMergeFixtures = () => {
  const nodes = TREE_NODES.map((node) => ({ ...node }))
  const branchMessages: Array<ReturnType<typeof messageRow>> = [...BRANCH_MESSAGES]
  const rootMessages: Array<ReturnType<typeof messageRow>> = [...ROOT_MESSAGES, ...ROOT_CONTINUATION]
  const holds = new Map<string, Promise<void>>()
  const calls: Record<MergeProcedure, number> = {
    initiateNodeMerge: 0,
    cancelMerge: 0,
    reviseMergeProposal: 0,
    approveMerge: 0,
  }
  const control = { failInitiate: false, failApprove: false }
  let proposalCount = 0

  const branch = () => nodes.find((node) => node.id === 'n-branch')!
  const pendingProposal = () => branchMessages.find((row) => row.metadata?.mergeStatus === 'pending')
  const waitIfHeld = async (procedure: MergeProcedure) => {
    const gate = holds.get(procedure)
    holds.delete(procedure)
    await gate
  }
  const appendProposal = (conclusion: string, revisionRound: number) => {
    proposalCount += 1
    const proposal = messageRow(
      `a1b2c3d4-0000-4000-8000-${String(100 + proposalCount).padStart(12, '0')}`,
      'n-branch',
      'assistant',
      conclusion,
      10 + proposalCount,
      {
        eventType: 'merge_proposal',
        proposalId: `e2e-proposal-${proposalCount}`,
        proposedConclusion: conclusion,
        mergeStatus: 'pending',
        revisionRound,
      },
    )
    branchMessages.push(proposal)
    return proposal
  }

  const fixtures: TrpcFixtures = {
    ...TREE_FIXTURES,
    nodesByWorkspace: (input) =>
      (input as { workspaceId?: string } | undefined)?.workspaceId === TREE_WORKSPACE_ID ? nodes : [],
    messagesByNode: (input) => {
      const nodeId = nodeIdOf(input)
      if (nodeId === 'n-branch') return branchMessages
      if (nodeId === 'n-root') return rootMessages
      return MESSAGES_BY_NODE[nodeId] ?? []
    },
    initiateNodeMerge: async () => {
      calls.initiateNodeMerge += 1
      await waitIfHeld('initiateNodeMerge')
      if (control.failInitiate) return trpcError(ASSISTANT_GENERATION_FAILED)
      const proposal = appendProposal(PROPOSED_CONCLUSION, 1)
      branch().status = 'needs_approval'
      return { proposalMessageId: proposal.id, proposedConclusion: PROPOSED_CONCLUSION }
    },
    cancelMerge: async () => {
      calls.cancelMerge += 1
      await waitIfHeld('cancelMerge')
      const pending = pendingProposal()
      if (!pending?.metadata) return { cancelledCount: 0 }
      pending.metadata = { ...pending.metadata, mergeStatus: 'cancelled' }
      branch().status = 'exploring'
      return { cancelledCount: 1 }
    },
    reviseMergeProposal: async (input) => {
      calls.reviseMergeProposal += 1
      await waitIfHeld('reviseMergeProposal')
      const { proposalMessageId, revision } = input as ReviseInput
      const current = pendingProposal()
      if (!current?.metadata || current.id !== proposalMessageId) return trpcError('INVALID_PROPOSAL')
      const conclusion =
        revision.mode === 'edit'
          ? revision.editedText.trim()
          : `${PROPOSED_CONCLUSION} (Revised: ${revision.revisionInstruction.trim()})`
      current.metadata = { ...current.metadata, mergeStatus: 'superseded' }
      const next = appendProposal(conclusion, Number(current.metadata.revisionRound ?? 1) + 1)
      return { proposalMessageId: next.id, proposedConclusion: conclusion }
    },
    approveMerge: async (input) => {
      calls.approveMerge += 1
      await waitIfHeld('approveMerge')
      if (control.failApprove) return trpcError(APPROVE_FAILED_ON_SERVER)
      const pending = pendingProposal()
      if (!pending?.metadata || pending.id !== (input as { proposalMessageId?: string }).proposalMessageId) {
        return trpcError('INVALID_PROPOSAL')
      }
      const conclusion = String(pending.metadata.proposedConclusion)
      const origin = BRANCH_MESSAGES[0].metadata!.sourceMessageId as string
      pending.metadata = { ...pending.metadata, mergeStatus: 'approved' }
      Object.assign(branch(), { status: 'merged', conclusion })
      const event = messageRow(
        'a1b2c3d4-0000-4000-8000-000000000200',
        'n-root',
        'user',
        `Merged from "Pricing branch" (branched from message ${origin}): ${conclusion}`,
        30,
        {
          eventType: 'merge_event',
          sourceNodeId: 'n-branch',
          sourceBranchTitle: 'Pricing branch',
          sourceBranchOriginMessageId: origin,
          conclusion,
          mergedAt: new Date(Date.UTC(2026, 0, 2, 1)).toISOString(),
        },
      )
      rootMessages.push(event)
      return { parentMessageId: event.id }
    },
  }

  return {
    fixtures,
    calls,
    control,
    /** Holds the next call to `procedure`; the returned function releases it. */
    hold: (procedure: MergeProcedure) => {
      let release = () => {}
      holds.set(procedure, new Promise<void>((resolve) => (release = resolve)))
      return () => release()
    },
  }
}

/**
 * Moved here from `narrow-regions.e2e.ts` unchanged (A12/5), so the sweep's
 * follow-up menu cases wait the same way.
 *
 * Arms a wait for the reply's `messageAnnotationsByMessage` answer. Armed before
 * the conversation opens, so the answer cannot land first and be missed.
 *
 * Review M1 (2026-10-03): when that answer lands just after "Branch from this
 * reply" is pressed, the annotation hydration replaces the reply's annotations
 * and drops the whole-reply selection, so the follow-up menu never opens or
 * flashes (`AssistantMessageAnnotations.tsx`, `AssistantAnnotationHydration`).
 * That is a product race in `conversation/`, routed to A11d/A11e; it made item 7
 * fail about 8% of runs. Until it is fixed there, the keyboard proof presses only
 * once the answer is applied, as a reader on a settled conversation would.
 */
export const armAnnotationsAnswer = (page: Page, messageId: string) => {
  const answered = page.waitForResponse((response) => {
    const url = decodeURIComponent(response.url())
    return url.includes('/trpc/') && url.includes('messageAnnotationsByMessage') && url.includes(messageId)
  })
  // A step that fails before the wait is awaited reports its own error, not this one's.
  answered.catch(() => {})
  return async () => {
    await (await answered).finished()
    // TanStack Query notifies on a timer; React then commits and runs the
    // hydration effect. A task and two frames cover both.
    await page.evaluate(
      () => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 0)),
    )
  }
}

/**
 * Moved here from `narrow-regions.e2e.ts` unchanged (A12/6), so the sweep's
 * touch loop runs on the same backend as the keyboard loop.
 *
 * The merge backend (`createMergeFixtures`), with Pricing branch not yet made:
 * it and its subtree appear only once the user branches from the root's first
 * reply, which is the reply its branch event names. The branch is then the
 * mergeable one, so one fixture carries Branch → Explore → Approve → Resume.
 */
export const BRANCH_FOLLOWUP = 'What would usage tiers look like?'
/** The root's first reply, which "Branch from this reply" branches from. */
export const BRANCHED_REPLY_ID = ROOT_MESSAGES[1].id
const BRANCH_SUBTREE: ReadonlySet<string> = new Set(['n-branch', 'n-long', 'n-deferred'])

export const createBranchingBackend = () => {
  const merge = createMergeFixtures()
  const state = { branched: false, branchCalls: 0 }
  const fixtures: TrpcFixtures = {
    ...merge.fixtures,
    nodesByWorkspace: (input) => {
      const nodes = merge.fixtures.nodesByWorkspace(input) as Array<{ id: string }>
      return state.branched ? nodes : nodes.filter((node) => !BRANCH_SUBTREE.has(node.id))
    },
    branchAndSendFollowup: () => {
      state.branchCalls += 1
      state.branched = true
      return {
        branchNodeId: 'n-branch',
        annotationId: 'e2e-annotation-branch',
        branchEventMessageId: null,
        userFollowupMessageId: null,
        turnId: 'e2e-turn-branch',
        status: 'completed',
      }
    },
    branchFollowupStatus: () => ({ turnId: 'e2e-turn-branch', status: 'completed', userFollowupMessageId: null }),
  }
  return { merge, state, fixtures }
}
