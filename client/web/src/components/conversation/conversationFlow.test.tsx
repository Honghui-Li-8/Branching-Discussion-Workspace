/**
 * @jest-environment jsdom
 *
 * A11d — the conversation-flow seam. The real tree view and the real
 * conversation panel render through the real provider stack, as in A11b's
 * merge seam (`merge/mergeFlow.test.tsx`), with the same two ESM-only layers
 * stubbed (the annotation layer and the Markdown renderer) and the same
 * `ResizeObserver` / `scrollIntoView` stubs. What this seam adds:
 * - a server that answers sends: `testing/conversationFixtures.ts` over A11b's
 *   merge backend, emulating the server's idempotency-key replay (a known key
 *   replays its saved message; a key whose turn has no message answers
 *   `CONFLICT`), with `hold` / `failNext` and a record of every key sent;
 * - the turn stream: a fake `EventSource` (contract in that file) that
 *   delivers ordered envelopes, saves the reply on `message.completed`, and
 *   can be lost for good (`fail()`);
 * - a branch bootstrap entry: the annotation stub captures
 *   `onBranchFollowupCreated`, and `createBranch(seeded)` calls it the way the
 *   real follow-up menu does after `branchAndSendFollowup` (then refreshes the
 *   tree), with the branch first seeded on the server (`seedBranch`) and its
 *   `branchFollowupStatus` scripted;
 * - StrictMode: `renderFlow({ strict: true })` wraps the tree view in
 *   `<StrictMode>`, so the development double-mount runs (the helper is
 *   unchanged).
 *
 * The "today" cases pin behaviour A11d changes, so each later commit shows as
 * a test diff: they assert the gap as it stands and are named after the spec
 * row (P4.x) and the slice that flips them. Assertions are on role, name,
 * description, text, `aria-*`, tRPC calls and keys, and the fake server's
 * data; every rendered case ends with the ADR-0004 axe scan. Focus is asserted
 * in the browser, not here (see the jsdom focus case).
 */
import { StrictMode, type ReactNode, type Ref } from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { TRPCClientError, createTRPCClient, httpBatchLink } from '@trpc/client'
import type { AppRouter } from '@branching/shared'

import { DiscussionTreeView } from '../DiscussionTreeView'
import type { BranchFollowupBootstrap } from '../discussion-tree/hooks/useDiscussionTreeUiState'
import { parseConversationStreamEvent } from '../discussion-tree/hooks/conversationStreamState'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { trpcFetch } from '../../testing/trpcFetch'
import { seriousViolations } from '../../testing/axe'
import {
  APP_BRANCH,
  BRANCH_ID,
  BRANCH_REPLY_TEXT,
  BRANCH_TITLE,
  ROOT_ID,
  ROOT_REPLY_TEXT,
  ROOT_TITLE,
  createMergeBackend,
} from '../../testing/mergeFixtures'
import {
  FakeEventSource,
  KEY_SPENT_MESSAGE,
  createConversationBackend,
  type ConversationBackend,
  type SeededBranch,
  type SendRecord,
} from '../../testing/conversationFixtures'

jest.setTimeout(30_000)

/** What the annotation stub captured from the last rendered, branchable reply. */
const mockBranchEntry: {
  create: ((nodeId: string, bootstrap: BranchFollowupBootstrap) => void) | null
  refreshTree: (() => Promise<void>) | null
} = { create: null, refreshTree: null }

jest.mock('./AssistantMessageAnnotations', () => {
  const react = jest.requireActual<typeof import('react')>('react')
  const { trpc } = jest.requireActual<typeof import('../../trpc')>('../../trpc')
  return {
    AssistantMessageAnnotationWrapper: ({
      children,
      wholeReplyRef,
      readOnly,
      onBranchFollowupCreated,
    }: {
      children: ReactNode
      wholeReplyRef?: Ref<{ selectWholeReply: () => void }>
      readOnly?: boolean
      onBranchFollowupCreated?: (nodeId: string, bootstrap: BranchFollowupBootstrap) => void
    }) => {
      react.useImperativeHandle(wholeReplyRef, () => ({ selectWholeReply: () => {} }))
      const utils = trpc.useUtils()
      react.useEffect(() => {
        if (readOnly || !onBranchFollowupCreated) return
        mockBranchEntry.create = onBranchFollowupCreated
        mockBranchEntry.refreshTree = () => utils.nodesByWorkspace.invalidate()
      })
      return <>{children}</>
    },
  }
})

jest.mock('./ModelMarkdown', () => ({
  ModelMarkdown: ({ content }: { content: string }) => <p>{content}</p>,
}))

const MERGE = 'Merge branch back to parent'
const REPLY_WAIT = 'Available when the reply finishes.'
const QUESTION = 'What about churn?'
const NEXT_QUESTION = 'And for teams?'
const GENERATION_FAILED = 'Assistant generation failed.'
/** Status polls run every second; a step change can take a poll or two to show. */
const POLL_WAIT = { timeout: 4_000 }

const treeRegion = () => screen.getByRole('region', { name: 'Discussion tree view' })
const panel = () => screen.getByRole('complementary', { name: 'Conversation' })
const composer = () => within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
const sendButton = () => within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Send' })
/** Matches outside the panel's header, which quotes the latest message as its conclusion. */
const inThread = (text: string | RegExp) =>
  within(panel())
    .queryAllByText(text)
    .filter((element) => !element.closest('header'))
const lastOf = <T,>(items: T[]): T | undefined => items[items.length - 1]
const callsTo = (calls: string[], procedure: string) => calls.filter((call) => call === procedure).length
const typeMessage = (text: string) => fireEvent.change(composer(), { target: { value: text } })
const pressEnter = () => fireEvent.keyDown(composer(), { key: 'Enter' })

/** Drives one turn's stream, each event inside `act`. */
const stream = (turnId: string) => {
  const emit = (type: Parameters<FakeEventSource['emit']>[0], payload: Record<string, unknown>) =>
    act(async () => {
      FakeEventSource.latest(turnId).emit(type, payload)
    })
  return {
    source: () => FakeEventSource.latest(turnId),
    started: () => emit('turn.started', { status: 'loading_context' }),
    status: (stage: string) => emit('turn.status', { status: stage, detail: null }),
    tokens: async (...deltas: string[]) => {
      for (const delta of deltas) await emit('token.delta', { delta })
    },
    complete: (content: string) => emit('message.completed', { messageId: FakeEventSource.replyId(), content }),
    turnError: (message: string) => emit('turn.error', { code: 'generation_failed', message }),
    fail: () =>
      act(async () => {
        FakeEventSource.latest(turnId).fail()
      }),
  }
}

/** Renders the real tree and panel over a fresh conversation backend on `APP_BRANCH`. */
const renderFlow = ({ strict = false }: { strict?: boolean } = {}) => {
  const backend: ConversationBackend = createConversationBackend(createMergeBackend(APP_BRANCH))
  const calls: string[] = []
  const tree = strict ? (
    <StrictMode>
      <DiscussionTreeView />
    </StrictMode>
  ) : (
    <DiscussionTreeView />
  )
  const rendered = renderWithProviders(tree, {
    authStatus: 'authenticated',
    fetchImpl: trpcFetch(backend.handlers, calls),
  })
  const settled = () => waitFor(() => expect(rendered.queryClient.isFetching()).toBe(0))
  const openNode = async (title: string, replyText: string) => {
    const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
      'treeitem',
      { name: title },
    )
    fireEvent.click(within(card).getByRole('button', { name: `Open ${title}` }))
    expect(await within(panel()).findAllByText(replyText)).not.toHaveLength(0)
    await settled()
  }
  /** Opens the app-created branch and waits for Merge to be offered (so a stuck turn shows on it). */
  const openBranch = async () => {
    await openNode(BRANCH_TITLE, BRANCH_REPLY_TEXT)
    await waitFor(() =>
      expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false),
    )
  }
  const openRoot = () => openNode(ROOT_TITLE, ROOT_REPLY_TEXT)
  /**
   * Types `text`, presses Enter, and waits for the server to answer the send;
   * when it made a turn, also for the client to open that turn's stream.
   */
  const send = async (text: string): Promise<SendRecord> => {
    const before = backend.sends.length
    typeMessage(text)
    pressEnter()
    await waitFor(() => expect(['created', 'replayed', 'conflict', 'failed']).toContain(backend.sends[before]?.outcome))
    const record = backend.sends[before]
    if (record.turnId) await waitFor(() => expect(FakeEventSource.all(record.turnId ?? '')).not.toHaveLength(0))
    return record
  }
  /**
   * The follow-up menu confirmed a branch: `branchAndSendFollowup` answered,
   * so the tree gets the bootstrap and then refreshes its nodes, in that
   * order (`AssistantMessageAnnotations`, `onSuccess`).
   */
  const createBranch = async (seeded: SeededBranch) => {
    const { create, refreshTree } = mockBranchEntry
    if (!create || !refreshTree) throw new Error('createBranch: no branchable reply is rendered.')
    await act(async () => {
      create(seeded.nodeId, seeded.bootstrap)
      await refreshTree()
    })
  }
  return { backend, calls, settled, openNode, openBranch, openRoot, send, createBranch, ...rendered }
}

/** The panel's Merge control, refusing activation and saying why. */
const expectMergeWaiting = (reason: string) => {
  const merge = within(panel()).getByRole('button', { name: MERGE, description: reason })
  expect(merge.getAttribute('aria-disabled')).toBe('true')
}

describe('conversation-flow seam (A11d)', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView
  const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  let restoreEventSource: () => void = () => {}

  beforeAll(() => {
    class InertResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
    Element.prototype.scrollIntoView = jest.fn()
  })

  afterAll(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
    if (originalResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  })

  beforeEach(() => {
    restoreEventSource = FakeEventSource.install()
    mockBranchEntry.create = null
    mockBranchEntry.refreshTree = null
  })

  afterEach(() => {
    cleanup()
    restoreEventSource()
  })

  describe('harness contract', () => {
    const client = (backend: ConversationBackend) =>
      createTRPCClient<AppRouter>({
        links: [httpBatchLink({ url: 'http://localhost:3001/trpc', fetch: trpcFetch(backend.handlers) })],
      })
    const input = (idempotencyKey: string) => ({ nodeId: BRANCH_ID, text: QUESTION, model: 'placeholder', idempotencyKey })
    const savedCopies = (backend: ConversationBackend) =>
      backend.state.messagesByNode[BRANCH_ID].filter((row) => row.content === QUESTION)

    it('a new key saves the message; the same key replays it without saving again', async () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      const first = await client(backend).conversationSend.mutate(input('key-1'))
      const again = await client(backend).conversationSend.mutate(input('key-1'))

      expect(first.status).toBe('processing')
      expect(again.turnId).toBe(first.turnId)
      expect(again.userMessage.id).toBe(first.userMessage.id)
      expect(savedCopies(backend)).toHaveLength(1)
      expect(backend.sends.map((send) => [send.idempotencyKey, send.outcome])).toEqual([
        ['key-1', 'created'],
        ['key-1', 'replayed'],
      ])
    })

    it('a key whose turn has no message answers CONFLICT, and the client sees the code', async () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      backend.keyWithoutMessage('key-spent')

      const error = await client(backend).conversationSend.mutate(input('key-spent')).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(TRPCClientError)
      expect((error as TRPCClientError<AppRouter>).data?.code).toBe('CONFLICT')
      expect((error as TRPCClientError<AppRouter>).message).toBe(KEY_SPENT_MESSAGE)
      expect(savedCopies(backend)).toHaveLength(0)
      expect(backend.sends[0].outcome).toBe('conflict')
    })

    it('failNext fails one send and saves nothing; hold keeps it until released', async () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      backend.failNext('conversationSend', 'Network down.')
      await expect(client(backend).conversationSend.mutate(input('key-1'))).rejects.toThrow('Network down.')
      expect(savedCopies(backend)).toHaveLength(0)

      const held = backend.hold('conversationSend')
      const pending = client(backend).conversationSend.mutate(input('key-1'))
      await waitFor(() => expect(backend.sends).toHaveLength(2))
      expect(backend.sends[1].outcome).toBe('pending')
      held.resolve()
      await pending
      expect(backend.sends.map((send) => send.outcome)).toEqual(['failed', 'created'])
      expect(savedCopies(backend)).toHaveLength(1)
    })

    it('a scripted status takes one step per poll and repeats the last; a seeded branch is on the server', async () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      const seeded = backend.seedBranch({ title: 'Churn risk', followup: QUESTION })
      const script = backend.scriptStatus(seeded.turnId, ['pending', 'processing', { status: 'failed', error: GENERATION_FAILED }])
      const poll = () => client(backend).branchFollowupStatus.query({ turnId: seeded.turnId })

      expect((await poll())?.status).toBe('pending')
      expect((await poll())?.status).toBe('processing')
      expect(await poll()).toEqual({
        turnId: seeded.turnId,
        status: 'failed',
        userFollowupMessageId: seeded.followupMessageId,
        error: GENERATION_FAILED,
      })
      expect((await poll())?.status).toBe('failed')
      expect(script.polls()).toBe(4)

      expect(backend.state.nodes.find((node) => node.id === seeded.nodeId)?.parentNodeId).toBe(ROOT_ID)
      expect(backend.state.messagesByNode[seeded.nodeId].map((row) => [row.turnId, row.content])).toEqual([
        [null, `Branched from: ${ROOT_REPLY_TEXT}`],
        [seeded.turnId, QUESTION],
      ])
      expect(seeded.bootstrap).toEqual({
        turnId: seeded.turnId,
        userFollowupMessageId: seeded.followupMessageId,
        text: QUESTION,
        status: 'pending',
      })
    })

    it('the fake EventSource sends parseable envelopes in order and saves the reply on completion', () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      const seeded = backend.seedBranch({ title: 'Churn risk', followup: QUESTION })
      const source = new FakeEventSource(`http://localhost:3001/chat/turns/${seeded.turnId}/stream`, {
        withCredentials: true,
      })
      const received: unknown[] = []
      for (const type of ['token.delta', 'message.completed', 'error']) {
        source.addEventListener(type, (event) =>
          received.push(event instanceof MessageEvent ? parseConversationStreamEvent(String(event.data)) : event.type),
        )
      }

      source.emit('token.delta', { delta: 'Churn ' })
      source.emit('message.completed', { messageId: 'reply-1', content: 'Churn falls.' })

      expect(source.withCredentials).toBe(true)
      expect(FakeEventSource.latest(seeded.turnId)).toBe(source)
      expect(received).toMatchObject([
        { type: 'token.delta', turnId: seeded.turnId, seq: 1, eventId: 1, payload: { delta: 'Churn ' } },
        { type: 'message.completed', seq: 2, eventId: 2, payload: { messageId: 'reply-1', content: 'Churn falls.' } },
      ])
      expect(lastOf(backend.state.messagesByNode[seeded.nodeId])).toMatchObject({
        id: 'reply-1',
        role: 'assistant',
        turnId: seeded.turnId,
        content: 'Churn falls.',
      })

      source.fail()
      expect(source.readyState).toBe(FakeEventSource.CLOSED)
      expect(lastOf(received)).toBe('error')
      // A lost source delivers nothing more, but the server still saves the reply.
      expect(source.emit('message.completed', { messageId: 'reply-2', content: 'Saved anyway.' })).toBe(false)
      expect(received).toHaveLength(3)
      expect(lastOf(backend.state.messagesByNode[seeded.nodeId])?.content).toBe('Saved anyway.')
    })
  })

  describe('sends and streams', () => {
    it('a send shows the user message, tokens stream into a draft, and message.completed leaves the reply', async () => {
      const { container, calls, openBranch, send, settled } = renderFlow()
      await openBranch()

      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      expect(record.outcome).toBe('created')
      expect(turn.source().url).toBe(`http://localhost:3001/chat/turns/${record.turnId}/stream`)
      expect(turn.source().withCredentials).toBe(true)
      expect(inThread(QUESTION)).toHaveLength(1)

      await turn.started()
      await turn.status('generating')
      await turn.tokens('Churn ', 'falls.')
      expect(inThread('Churn falls.')).toHaveLength(1)

      const readsBefore = callsTo(calls, 'messagesByNode')
      await turn.complete('Churn falls.')
      await settled()

      // The completion refetches the thread, and the saved reply survives it, once.
      expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(readsBefore)
      expect(inThread('Churn falls.')).toHaveLength(1)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(inThread(/Generating response/)).toHaveLength(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('TODAY (P4.3, flips in A11d/4): after the send resolves, before the first turn.status, a second send goes through and closes the first stream', async () => {
      const { container, backend, openBranch, send } = renderFlow()
      await openBranch()
      const first = await send(QUESTION)

      const second = await send(NEXT_QUESTION)

      expect(backend.sends.map((call) => call.text)).toEqual([QUESTION, NEXT_QUESTION])
      expect(second.outcome).toBe('created')
      expect(FakeEventSource.latest(first.turnId ?? '').closed).toBe(true)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('TODAY (P4.3, flips in A11d/4): while the reply is generating, a second send goes through and drops the draft', async () => {
      const { container, backend, openBranch, send } = renderFlow()
      await openBranch()
      const first = await send(QUESTION)
      const turn = stream(first.turnId ?? '')
      await turn.status('generating')
      await turn.tokens('Partial reply')
      expect(inThread('Partial reply')).toHaveLength(1)

      await send(NEXT_QUESTION)

      expect(backend.sends).toHaveLength(2)
      expect(turn.source().closed).toBe(true)
      expect(inThread('Partial reply')).toHaveLength(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    /** Fails the first send of `QUESTION` before the server saves anything: "Not sent" with Retry. */
    const failFirstSend = async (flow: ReturnType<typeof renderFlow>) => {
      await flow.openBranch()
      flow.backend.failNext('conversationSend', 'Network down.')
      const failed = await flow.send(QUESTION)
      expect(failed.outcome).toBe('failed')
      expect(await within(panel()).findByText('Not sent')).toBeTruthy()
      return failed
    }
    const retry = () => fireEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))
    const savedQuestions = (backend: ConversationBackend) =>
      backend.state.messagesByNode[BRANCH_ID].filter((row) => row.content === QUESTION)

    it('P4.5: Retry after a failed send reuses its idempotency key', async () => {
      const flow = renderFlow()
      const failed = await failFirstSend(flow)

      retry()
      await waitFor(() => expect(flow.backend.sends).toHaveLength(2))
      await waitFor(() => expect(flow.backend.sends[1].outcome).toBe('created'))
      await flow.settled()

      expect(flow.backend.sends[1].idempotencyKey).toBe(failed.idempotencyKey)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(savedQuestions(flow.backend)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('P4.5, H1: a CONFLICT on the retried key mints one new key and the retry succeeds', async () => {
      const flow = renderFlow()
      const failed = await failFirstSend(flow)
      // The server made the turn but never saved the message: the key is spent.
      flow.backend.keyWithoutMessage(failed.idempotencyKey)

      retry()
      await waitFor(() => expect(flow.backend.sends).toHaveLength(3))
      await waitFor(() => expect(flow.backend.sends[2].outcome).toBe('created'))
      await flow.settled()

      const [first, spent, fresh] = flow.backend.sends
      expect([first.outcome, spent.outcome, fresh.outcome]).toEqual(['failed', 'conflict', 'created'])
      expect(spent.idempotencyKey).toBe(first.idempotencyKey)
      expect(fresh.idempotencyKey).not.toBe(first.idempotencyKey)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(savedQuestions(flow.backend)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('P4.5, H1: a second CONFLICT is an ordinary failure; "Not sent" stays and a later Retry keeps the one fresh key', async () => {
      const flow = renderFlow()
      const failed = await failFirstSend(flow)
      flow.backend.keyWithoutMessage(failed.idempotencyKey)
      const spentRetry = flow.backend.hold('conversationSend')
      const freshRetry = flow.backend.hold('conversationSend')

      retry()
      await waitFor(() => expect(flow.backend.sends).toHaveLength(2))
      await act(async () => spentRetry.resolve())
      await waitFor(() => expect(flow.backend.sends).toHaveLength(3))
      // The fresh key turns out spent as well.
      flow.backend.keyWithoutMessage(flow.backend.sends[2].idempotencyKey)
      await act(async () => freshRetry.resolve())

      expect(await within(panel()).findByText('Not sent')).toBeTruthy()
      await flow.settled()
      expect(flow.backend.sends.map((send) => send.outcome)).toEqual(['failed', 'conflict', 'conflict'])
      expect(flow.backend.sends).toHaveLength(3)
      expect(savedQuestions(flow.backend)).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)

      // No second re-mint: the next Retry sends the stored fresh key once.
      retry()
      await waitFor(() => expect(flow.backend.sends).toHaveLength(4))
      expect(await within(panel()).findByText('Not sent')).toBeTruthy()
      await flow.settled()
      expect(flow.backend.sends[3]).toMatchObject({
        idempotencyKey: flow.backend.sends[2].idempotencyKey,
        outcome: 'conflict',
      })
      expect(flow.backend.sends).toHaveLength(4)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('two Send activations in one tick make one send (the synchronous in-flight guard)', async () => {
      const { container, backend, calls, openBranch, settled } = renderFlow()
      await openBranch()

      typeMessage(QUESTION)
      // One batch: the second activation runs on the first one's render, before
      // the send mutation's pending flag (or the cleared box) reaches it.
      act(() => {
        sendButton().click()
        sendButton().click()
      })
      await waitFor(() => expect(backend.sends).toHaveLength(1))
      await settled()

      expect(callsTo(calls, 'conversationSend')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('TODAY (P4.7, flips in A11d/4): a reply that fails after the message was saved reads "Failed to send message"', async () => {
      const { container, backend, openBranch, send, settled } = renderFlow()
      await openBranch()
      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      await turn.started()
      await turn.status('generating')

      await turn.turnError(GENERATION_FAILED)
      await settled()

      // The server saved the message, and the thread shows it as sent...
      expect(backend.state.messagesByNode[BRANCH_ID].filter((row) => row.content === QUESTION)).toHaveLength(1)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(inThread('Not sent')).toHaveLength(0)
      // ...but the line says the send failed.
      expect(inThread(`Failed to send message: ${GENERATION_FAILED}`)).toHaveLength(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    /** The server saved a reply for `turnId` on `nodeId` that no stream event delivered. */
    const saveReplyOnServer = (backend: ConversationBackend, nodeId: string, turnId: string, content: string) =>
      backend.state.messagesByNode[nodeId].push({
        id: FakeEventSource.replyId(),
        authorUserId: 'user-1',
        nodeId,
        turnId,
        role: 'assistant',
        content,
        createdAt: new Date(Date.UTC(2026, 0, 4)).toISOString(),
      })

    it('P4.14, C13: a stream lost for good ends the turn, frees Merge and refetches, and the saved reply shows', async () => {
      const { container, backend, calls, openBranch, send, settled } = renderFlow()
      await openBranch()
      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      await turn.started()
      await turn.status('generating')
      await turn.tokens('Churn ')
      await settled()
      expectMergeWaiting(REPLY_WAIT)
      const readsBefore = callsTo(calls, 'messagesByNode')

      // The server finished the reply; the stream closed before delivering it.
      saveReplyOnServer(backend, BRANCH_ID, record.turnId ?? '', 'Churn falls.')
      await turn.fail()
      await settled()

      expect(turn.source().readyState).toBe(FakeEventSource.CLOSED)
      expect(turn.source().closed).toBe(true)
      expect(FakeEventSource.all(record.turnId ?? '')).toHaveLength(1)
      expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(readsBefore)
      await waitFor(() => expect(inThread('Churn falls.')).toHaveLength(1))
      expect(inThread('Churn ')).toHaveLength(0)
      expect(inThread(/Generating response/)).toHaveLength(0)
      expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false)
      // The line's copy is A11d/4's (C13 shows "Reply status unknown." alone).
      expect(inThread('Failed to send message: Reply status unknown.')).toHaveLength(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('P4.14: a stream that is reconnecting by itself (CONNECTING) is left alone', async () => {
      const { container, calls, openBranch, send, settled } = renderFlow()
      await openBranch()
      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      await turn.status('generating')
      await turn.tokens('Churn ')
      await settled()
      const readsBefore = callsTo(calls, 'messagesByNode')

      await act(async () => {
        turn.source().reconnecting()
      })
      await settled()

      expect(turn.source().closed).toBe(false)
      expect(callsTo(calls, 'messagesByNode')).toBe(readsBefore)
      expect(inThread(/Generating response/)).toHaveLength(1)
      expectMergeWaiting(REPLY_WAIT)
      expect(inThread(/Reply status unknown/)).toHaveLength(0)

      // The browser reconnects; the turn carries on to its reply.
      turn.source().readyState = FakeEventSource.OPEN
      await turn.tokens('falls.')
      await turn.complete('Churn falls.')
      await settled()
      expect(inThread('Churn falls.')).toHaveLength(1)
      expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('regression guards (green before and after A11d)', () => {
    it('two Enter key-downs make one send', async () => {
      const { container, backend, calls, openBranch, settled } = renderFlow()
      await openBranch()

      typeMessage(QUESTION)
      pressEnter()
      pressEnter()
      await waitFor(() => expect(backend.sends).toHaveLength(1))
      await settled()

      expect(callsTo(calls, 'conversationSend')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a double click on Send makes one send', async () => {
      const { container, backend, calls, openBranch, settled } = renderFlow()
      await openBranch()

      typeMessage(QUESTION)
      fireEvent.click(sendButton())
      fireEvent.click(sendButton())
      await waitFor(() => expect(backend.sends).toHaveLength(1))
      await settled()

      expect(callsTo(calls, 'conversationSend')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('branch bootstrap', () => {
    const FOLLOWUP = 'Which customers churn first?'
    const BOOTSTRAP_REPLY = 'Monthly customers in their first quarter.'

    /** Opens the root, seeds a branch from its reply and confirms it, as the follow-up menu would. */
    const startBranch = async (
      flow: ReturnType<typeof renderFlow>,
      configure?: (seeded: SeededBranch) => void,
      options: { saved?: boolean } = {},
    ) => {
      await flow.openRoot()
      const seeded = flow.backend.seedBranch({ title: 'Churn risk', followup: FOLLOWUP, ...options })
      configure?.(seeded)
      await flow.createBranch(seeded)
      expect(await within(treeRegion()).findByRole('treeitem', { name: 'Churn risk' })).toBeTruthy()
      await waitFor(() => expect(inThread(FOLLOWUP)).not.toHaveLength(0))
      return seeded
    }

    it('pending → completed: the follow-up waits, the reply streams in, then both show as saved', async () => {
      const flow = renderFlow()
      const seeded = await startBranch(flow)
      const turn = stream(seeded.turnId)

      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread('Sending...')).toHaveLength(1)
      expect(FakeEventSource.all(seeded.turnId)).toHaveLength(1)

      await turn.status('generating')
      await turn.tokens('Monthly customers ', 'in their first quarter.')
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)

      await turn.complete(BOOTSTRAP_REPLY)
      flow.backend.scriptStatus(seeded.turnId, ['completed'])
      await waitFor(() => expect(inThread('Sending...')).toHaveLength(0), POLL_WAIT)
      await flow.settled()

      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expect(flow.backend.sends).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode, pending → completed: the double mount reopens the stream once, and message.completed retires the follow-up overlay before any status poll', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(flow)
      const turn = stream(seeded.turnId)

      // The stream lives in an effect whose cleanup closes it: the simulated
      // unmount closed the first source, the remount opened the second.
      const sources = FakeEventSource.all(seeded.turnId)
      expect(sources).toHaveLength(2)
      expect(sources[0].closed).toBe(true)
      expect(turn.source()).toBe(sources[1])
      expect(turn.source().closed).toBe(false)

      await turn.status('generating')
      await turn.tokens('Monthly customers ', 'in their first quarter.')
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expect(inThread('Sending...')).toHaveLength(1)

      const script = flow.backend.scriptStatus(seeded.turnId, ['pending'])
      const pollsBefore = script.polls()
      await turn.complete(BOOTSTRAP_REPLY)

      // Same render as the reply: no pending follow-up below it, no poll needed (review M1).
      expect(script.polls()).toBe(pollsBefore)
      expect(inThread('Sending...')).toHaveLength(0)
      const [followup] = inThread(FOLLOWUP)
      const [reply] = inThread(BOOTSTRAP_REPLY)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expect(followup.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      script.push('completed')
      await waitFor(() => expect(turn.source().closed).toBe(true), POLL_WAIT)
      await flow.settled()
      expect(FakeEventSource.all(seeded.turnId)).toHaveLength(2)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expect(flow.backend.sends).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode: a status that reaches completed before the stream\'s last event ends the turn and the refetch brings the reply', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(flow)
      const turn = stream(seeded.turnId)
      await turn.status('generating')
      await turn.tokens('Monthly customers ')
      expect(within(panel()).getAllByText(/Generating response/)).not.toHaveLength(0)

      // The server finished; the poll sees it before the stream delivers the reply.
      flow.backend.state.messagesByNode[seeded.nodeId].push({
        id: FakeEventSource.replyId(),
        authorUserId: 'user-1',
        nodeId: seeded.nodeId,
        turnId: seeded.turnId,
        role: 'assistant',
        content: BOOTSTRAP_REPLY,
        createdAt: new Date(Date.UTC(2026, 0, 4)).toISOString(),
      })
      flow.backend.scriptStatus(seeded.turnId, ['completed'])

      await waitFor(() => expect(turn.source().closed).toBe(true), POLL_WAIT)
      await waitFor(() => expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1))
      await flow.settled()
      expect(inThread('Monthly customers')).toHaveLength(0)
      expect(inThread(/Generating response/)).toHaveLength(0)
      expect(inThread('Sending...')).toHaveLength(0)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode: a status change from pending to processing keeps the streamed tokens', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(flow)
      const turn = stream(seeded.turnId)
      await turn.status('generating')
      await turn.tokens('Monthly customers ')

      const script = flow.backend.scriptStatus(seeded.turnId, ['processing'])
      await waitFor(() => expect(script.polls()).toBeGreaterThan(0), POLL_WAIT)
      await flow.settled()

      expect(inThread('Monthly customers')).toHaveLength(1)
      await turn.tokens('in their first quarter.')
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode, live → failed with a saved follow-up (P4.6, C9): the saved follow-up shows once with the failure note, no Retry and no resend', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(flow, (branch) =>
        flow.backend.scriptStatus(branch.turnId, ['pending', { status: 'failed', error: GENERATION_FAILED }]),
      )
      const turn = stream(seeded.turnId)
      expect(inThread('Sending...')).toHaveLength(1)

      // The status line's copy is A11d/4's (P4.7); here it is the reducer's error as the panel shows it today.
      expect(
        await within(panel()).findByText(`Failed to send message: ${GENERATION_FAILED}`, undefined, POLL_WAIT),
      ).toBeTruthy()
      await flow.settled()

      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread('Sending...')).toHaveLength(0)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(within(panel()).queryByRole('button', { name: 'Retry' })).toBeNull()
      expect(turn.source().closed).toBe(true)
      expect(flow.backend.sends).toHaveLength(0)
      expect(flow.backend.state.messagesByNode[seeded.nodeId].filter((row) => row.content === FOLLOWUP)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode, C8 → C13: a bootstrap stream lost for good retires the overlay, shows the saved follow-up and does not reopen the stream', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(flow)
      const turn = stream(seeded.turnId)
      await turn.status('generating')
      await turn.tokens('Monthly customers ')
      expect(inThread('Sending...')).toHaveLength(1)

      await turn.fail()
      await flow.settled()

      expect(turn.source().closed).toBe(true)
      expect(inThread('Sending...')).toHaveLength(0)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread('Monthly customers')).toHaveLength(0)
      expect(inThread('Failed to send message: Reply status unknown.')).toHaveLength(1)

      // The status poll still says live; the lost stream is not reopened.
      const script = flow.backend.scriptStatus(seeded.turnId, ['processing'])
      await waitFor(() => expect(script.polls()).toBeGreaterThan(0), POLL_WAIT)
      await flow.settled()
      expect(FakeEventSource.all(seeded.turnId)).toHaveLength(2)
      expect(inThread('Sending...')).toHaveLength(0)
      expect(flow.backend.sends).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode, failed with nothing saved (scripted status only, C10): "Not sent" with Retry and Dismiss; Dismiss removes it', async () => {
      const flow = renderFlow({ strict: true })
      await startBranch(
        flow,
        (branch) => flow.backend.scriptStatus(branch.turnId, [{ status: 'failed', error: GENERATION_FAILED }]),
        { saved: false },
      )

      expect(await within(panel()).findByText('Not sent', undefined, POLL_WAIT)).toBeTruthy()
      expect(within(panel()).getByRole('button', { name: 'Retry' })).toBeTruthy()
      expect(await seriousViolations(flow.container)).toHaveLength(0)

      fireEvent.click(within(panel()).getByRole('button', { name: 'Dismiss' }))

      await waitFor(() => expect(inThread(FOLLOWUP)).toHaveLength(0))
      expect(inThread('Not sent')).toHaveLength(0)
      expect(flow.backend.sends).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('StrictMode, C10: Retry on a follow-up the server saved nothing for mints its key on the first send and keeps it', async () => {
      const flow = renderFlow({ strict: true })
      const seeded = await startBranch(
        flow,
        (branch) => flow.backend.scriptStatus(branch.turnId, [{ status: 'failed', error: GENERATION_FAILED }]),
        { saved: false },
      )
      expect(await within(panel()).findByText('Not sent', undefined, POLL_WAIT)).toBeTruthy()

      flow.backend.failNext('conversationSend', 'Network down.')
      fireEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))
      await waitFor(() => expect(flow.backend.sends[0]?.outcome).toBe('failed'))
      expect(await within(panel()).findByText('Not sent')).toBeTruthy()
      expect(inThread(FOLLOWUP)).toHaveLength(1)

      fireEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))
      await waitFor(() => expect(flow.backend.sends[1]?.outcome).toBe('created'))
      await flow.settled()

      expect(flow.backend.sends[0]).toMatchObject({ nodeId: seeded.nodeId, text: FOLLOWUP })
      expect(flow.backend.sends[1].idempotencyKey).toBe(flow.backend.sends[0].idempotencyKey)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(flow.backend.state.messagesByNode[seeded.nodeId].filter((row) => row.content === FOLLOWUP)).toHaveLength(1)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })
  })

  describe('harness self-checks', () => {
    it('seeded red: an unnamed icon button in the panel turns the scan red', async () => {
      const { container, openBranch } = renderFlow()
      await openBranch()
      const rogue = document.createElement('button')
      rogue.innerHTML = '<svg aria-hidden="true"></svg>'
      panel().appendChild(rogue)

      const violations = await seriousViolations(container)

      expect(violations.map((violation) => violation.id)).toContain('button-name')
      rogue.remove()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('jsdom keeps focus on a button that becomes disabled under it, so focus after send is asserted in the browser (review H4)', async () => {
      const { container, backend, openBranch, settled } = renderFlow()
      await openBranch()
      typeMessage(QUESTION)
      sendButton().focus()

      fireEvent.click(sendButton())
      await waitFor(() => expect(backend.sends).toHaveLength(1))
      await settled()

      // A browser moves focus to body here (A13's R12); jsdom does not.
      expect(sendButton().disabled).toBe(true)
      expect(document.activeElement).toBe(sendButton())
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })
})
