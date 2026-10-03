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
  return Object.keys(parsed)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => {
      const entry = parsed[key]
      return entry && typeof entry === 'object' && 'json' in entry ? (entry as { json: unknown }).json : entry
    })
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
