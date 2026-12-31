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
 * row (P4.x) and the slice that flips them. From A11d/4 every composer state
 * of the spec's matrix (C0–C13) has a case here: Send's state as assistive
 * technology sees it (never native `disabled`), the refusal, the status line
 * (never itself live) and the conversation's two live regions. Assertions are on role, name,
 * description, text, `aria-*`, tRPC calls and keys, and the fake server's
 * data; every rendered case ends with the ADR-0004 axe scan. Focus is asserted
 * in the browser, not here (see the jsdom focus case).
 */
import { StrictMode, type ReactNode, type Ref } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TRPCClientError, createTRPCClient, httpBatchLink } from '@trpc/client'
import type { AppRouter } from '@branching/shared'

import { DiscussionTreeView } from '../DiscussionTreeView'
import { WorkspaceLayout } from '../WorkspaceLayout'
import type { BranchFollowupBootstrap } from '../discussion-tree/hooks/useDiscussionTreeUiState'
import { parseConversationStreamEvent } from '../discussion-tree/hooks/conversationStreamState'
import { STREAM_SILENCE_TIMEOUT_MS } from '../discussion-tree/hooks/useNodeConversation'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { trpcFetch } from '../../testing/trpcFetch'
import { seriousViolations } from '../../testing/axe'
import { landmarkNames, landmarkOutline } from '../../testing/landmarks'
import { installMatchMedia, type MatchMediaControl } from '../../testing/matchMedia'
import { showRegion } from '../../store/slices/appShellSlice'
import { MERGE_FLOW_TEXT } from '../merge/mergeFlowState'
import { COMPOSER_TEXT, sendFailedText } from './composerState'
import { ConversationStatusLine } from './ConversationStatusLine'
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
const COPY = COMPOSER_TEXT
const QUESTION = 'What about churn?'
const NEXT_QUESTION = 'And for teams?'
const GENERATION_FAILED = 'Assistant generation failed.'
/** Status polls run every second; a step change can take a poll or two to show. */
const POLL_WAIT = { timeout: 4_000 }

const treeRegion = () => screen.getByRole('region', { name: 'Discussion tree view' })
const panel = () => screen.getByRole('region', { name: 'Conversation' })
const composer = () => within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
const sendButton = () => within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Send' })
const LIVE = '[role="status"], [role="alert"], [aria-live]'
/**
 * Visible matches in the thread and on the status line: outside the panel's
 * header, which quotes the latest message as its conclusion, and outside the
 * live regions, which repeat what they announce.
 */
const inThread = (text: string | RegExp) =>
  within(panel())
    .queryAllByText(text)
    .filter((element) => !element.closest('header') && !element.closest(LIVE))
/** The conversation's two live regions, mounted with the panel and empty until something is announced. */
const politeRegion = () => within(panel()).getByRole('status', { name: 'Conversation updates' })
const alertRegion = () => within(panel()).getByRole('alert', { name: 'Conversation alerts' })
const mergeAlertRegion = () => within(panel()).getByRole('alert', { name: 'Merge alerts' })
/** The status line shows `text` once, and the line is not a live region (progress is never read out). */
const expectLine = (text: string | RegExp) => {
  const lines = inThread(text)
  expect(lines).toHaveLength(1)
  expect(lines[0].closest(LIVE)).toBeNull()
}
/**
 * Send as assistive technology sees it. Never natively `disabled` (H4), so it
 * keeps focus; `disabled` is `aria-disabled` with its reason as the
 * description; `busy` is `aria-busy` too, and the label stays "Send".
 */
const expectSend = (state: 'enabled' | 'busy' | { reason: string }) => {
  const send = sendButton()
  expect(send.hasAttribute('disabled')).toBe(false)
  expect(send.textContent).toBe('Send')
  if (state === 'enabled') {
    expect(send.hasAttribute('aria-disabled')).toBe(false)
    expect(send.hasAttribute('aria-busy')).toBe(false)
  } else if (state === 'busy') {
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(send.getAttribute('aria-busy')).toBe('true')
  } else {
    expect(within(panel()).getByRole('button', { name: 'Send', description: state.reason })).toBe(send)
    expect(send.getAttribute('aria-disabled')).toBe('true')
    expect(send.hasAttribute('aria-busy')).toBe(false)
  }
}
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

      // C2: nothing to send yet.
      expectSend({ reason: COPY.empty })
      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      expect(record.outcome).toBe('created')
      expect(turn.source().url).toBe(`http://localhost:3001/chat/turns/${record.turnId}/stream`)
      expect(turn.source().withCredentials).toBe(true)
      expect(inThread(QUESTION)).toHaveLength(1)

      // C4: Send is busy and keeps its label; the line says "Sending…" with
      // its counter, silently; the message itself carries nothing (P4.9).
      await turn.started()
      expectSend('busy')
      expectLine(/^Sending… \(\d+s\)$/)
      expect(within(panel()).queryAllByText(/Sending\.\.\./)).toHaveLength(0)
      expect(politeRegion().textContent).toBe('')
      expect(alertRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)

      // C5: Send waits for the reply and says why; the stage line is silent too.
      await turn.status('generating')
      await turn.tokens('Churn ', 'falls.')
      expect(inThread('Churn falls.')).toHaveLength(1)
      expectSend({ reason: REPLY_WAIT })
      // Review F13 (1): the reason shows once, under Merge, and is Send's description too.
      expect(within(panel()).queryAllByText(REPLY_WAIT).filter((element) => !element.closest(LIVE))).toHaveLength(1)
      // Review F13 (3): the stage line ends in the ellipsis character, as "Sending…" does.
      expectLine(/^Generating response… \(\d+s\)$/)
      expect(within(panel()).queryAllByText(/\.\.\./)).toHaveLength(0)
      expect(politeRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)

      const readsBefore = callsTo(calls, 'messagesByNode')
      await turn.complete('Churn falls.')
      await settled()

      // The completion refetches the thread, and the saved reply survives it, once.
      expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(readsBefore)
      expect(inThread('Churn falls.')).toHaveLength(1)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(inThread(/Generating response/)).toHaveLength(0)
      // C5 → C2: announced politely; the reply in the thread is what shows it.
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.replyReady))
      expect(inThread(COPY.replyReady)).toHaveLength(0)
      expectSend({ reason: COPY.empty })
      expect(alertRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    /** Enter, then Send: each refused once, assertively, with the draft kept and nothing sent. */
    const expectRefusedTwice = async (backend: ConversationBackend, reason: string) => {
      typeMessage(NEXT_QUESTION)
      pressEnter()
      await waitFor(() => expect(alertRegion().textContent).toBe(reason))
      expect(composer().value).toBe(NEXT_QUESTION)

      // Send runs the same refusal (review M9), announced again for this activation.
      await act(async () => {
        fireEvent.click(sendButton())
      })
      expect(alertRegion().textContent).toBe('')
      await waitFor(() => expect(alertRegion().textContent).toBe(reason))
      expect(composer().value).toBe(NEXT_QUESTION)
      expect(backend.sends).toHaveLength(1)
      expect(politeRegion().textContent).toBe('')
    }

    it('P4.3, C4: after the send resolves, before the first turn.status, a second send is refused, the draft kept and the first stream left open', async () => {
      const { container, backend, calls, openBranch, send } = renderFlow()
      await openBranch()
      const first = await send(QUESTION)
      expectSend('busy')

      await expectRefusedTwice(backend, REPLY_WAIT)

      expect(callsTo(calls, 'conversationSend')).toBe(1)
      expect(FakeEventSource.latest(first.turnId ?? '').closed).toBe(false)
      expectSend('busy')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('P4.3, C5: while the reply is generating, a second send is refused, the draft kept and the reply keeps streaming', async () => {
      const { container, backend, calls, openBranch, send, settled } = renderFlow()
      await openBranch()
      const first = await send(QUESTION)
      const turn = stream(first.turnId ?? '')
      await turn.status('generating')
      await turn.tokens('Partial reply')
      expect(inThread('Partial reply')).toHaveLength(1)

      await expectRefusedTwice(backend, REPLY_WAIT)

      expect(callsTo(calls, 'conversationSend')).toBe(1)
      expect(turn.source().closed).toBe(false)
      expect(inThread('Partial reply')).toHaveLength(1)
      expectSend({ reason: REPLY_WAIT })
      expect(await seriousViolations(container)).toHaveLength(0)

      // The reply finishes; the kept draft can go now.
      await turn.complete('Partial reply.')
      await settled()
      expectSend('enabled')
      pressEnter()
      await waitFor(() => expect(backend.sends).toHaveLength(2))
      expect(backend.sends[1].text).toBe(NEXT_QUESTION)
      await settled()
    })

    // Review F6: C2's rule holds underneath the reply wait. An empty box has
    // nothing to keep, so Enter and Send on it are a silent no-op.
    it('C5: Enter or Send on an empty box while the reply is generating announces nothing', async () => {
      const { container, backend, openBranch, send, settled } = renderFlow()
      await openBranch()
      const first = await send(QUESTION)
      const turn = stream(first.turnId ?? '')
      await turn.status('generating')
      expect(composer().value).toBe('')

      pressEnter()
      await act(async () => {
        fireEvent.click(sendButton())
      })
      await act(() => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())))

      expect(alertRegion().textContent).toBe('')
      expect(backend.sends).toHaveLength(1)
      expectSend({ reason: REPLY_WAIT })
      expect(await seriousViolations(container)).toHaveLength(0)
      await turn.complete('Churn falls.')
      await settled()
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

    it('P4.7, C7: a reply that fails after the message was saved says so under the message, until the next send', async () => {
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
      const [question] = inThread(QUESTION)
      expect(inThread(QUESTION)).toHaveLength(1)
      expect(inThread(COPY.notSent)).toHaveLength(0)
      // ...with the reply's failure noted under it, and nothing saying the send failed.
      const [note] = inThread(COPY.replyFailed)
      expect(inThread(COPY.replyFailed)).toHaveLength(1)
      expect(question.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(inThread(/Failed to send message|Couldn't send/)).toHaveLength(0)
      expect(within(panel()).queryByRole('button', { name: 'Retry' })).toBeNull()
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.replyFailed))
      expect(alertRegion().textContent).toBe('')
      // C7 → C3: the user can send again.
      expectSend({ reason: COPY.empty })
      typeMessage(NEXT_QUESTION)
      expectSend('enabled')
      expect(await seriousViolations(container)).toHaveLength(0)

      // The note lasts until the next send (this session only, R1-15).
      pressEnter()
      await waitFor(() => expect(backend.sends).toHaveLength(2))
      expect(inThread(COPY.replyFailed)).toHaveLength(0)
      await settled()
    })

    it('C6: a send that failed before the server saved it keeps its words as "Not sent", with the reason on the line', async () => {
      const flow = renderFlow()
      await flow.openBranch()
      flow.backend.failNext('conversationSend', 'Network down.')
      typeMessage(QUESTION)
      sendButton().focus()
      fireEvent.click(sendButton())
      expect(await within(panel()).findByText(COPY.notSent)).toBeTruthy()
      await flow.settled()

      expectLine(sendFailedText('Network down.'))
      await waitFor(() => expect(politeRegion().textContent).toBe(sendFailedText('Network down.')))
      expect(alertRegion().textContent).toBe('')
      expect(inThread(QUESTION)).toHaveLength(1)
      expectSend({ reason: COPY.empty })
      expect(await seriousViolations(flow.container)).toHaveLength(0)

      // Dismiss removes the failed message and its controls; focus goes to the box, not the page.
      within(panel()).getByRole('button', { name: 'Dismiss' }).focus()
      fireEvent.click(within(panel()).getByRole('button', { name: 'Dismiss' }))
      await waitFor(() => expect(inThread(QUESTION)).toHaveLength(0))
      expect(document.activeElement).toBe(composer())
      expect(inThread(/Couldn't send/)).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    it('C6 → C4: Retry moves focus to the box as the failed message turns into a send', async () => {
      const flow = renderFlow()
      await failFirstSend(flow)
      const hold = flow.backend.hold('conversationSend')

      within(panel()).getByRole('button', { name: 'Retry' }).focus()
      retry()

      expect(document.activeElement).toBe(composer())
      await waitFor(() => expect(flow.backend.sends).toHaveLength(2))
      expectSend('busy')
      expect(inThread(/Couldn't send/)).toHaveLength(0)
      await act(async () => hold.resolve())
      await flow.settled()
      expect(inThread(COPY.notSent)).toHaveLength(0)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
    })

    // Review F1: Retry is a send, so it waits for a reply in flight like Send
    // and Enter do (P4.3), and says so without moving focus off Retry.
    it('P4.3, C5: Retry on a "Not sent" message while another reply is generating is refused; that reply keeps streaming', async () => {
      const flow = renderFlow()
      await failFirstSend(flow)
      const second = await flow.send(NEXT_QUESTION)
      const turn = stream(second.turnId ?? '')
      await turn.status('generating')
      await turn.tokens('Partial reply')
      expect(inThread('Partial reply')).toHaveLength(1)

      const retryButton = within(panel()).getByRole('button', { name: 'Retry' })
      retryButton.focus()
      retry()

      await waitFor(() => expect(alertRegion().textContent).toBe(REPLY_WAIT))
      expect(document.activeElement).toBe(retryButton)
      expect(flow.backend.sends).toHaveLength(2)
      expect(turn.source().closed).toBe(false)
      expect(inThread('Partial reply')).toHaveLength(1)
      expect(inThread(COPY.notSent)).toHaveLength(1)
      expectSend({ reason: REPLY_WAIT })
      expect(await seriousViolations(flow.container)).toHaveLength(0)

      // The reply finishes; Retry sends now, with the message's own key.
      await turn.complete('Partial reply.')
      await flow.settled()
      retry()
      await waitFor(() => expect(flow.backend.sends[2]?.outcome).toBe('created'))
      await flow.settled()
      expect(flow.backend.sends[2].idempotencyKey).toBe(flow.backend.sends[0].idempotencyKey)
      expect(inThread(COPY.notSent)).toHaveLength(0)
    })

    it('P4.3, C4: Retry on a "Not sent" message while another send is on its way is refused, not swallowed', async () => {
      const flow = renderFlow()
      await failFirstSend(flow)
      const held = flow.backend.hold('conversationSend')
      typeMessage(NEXT_QUESTION)
      pressEnter()
      await waitFor(() => expect(flow.backend.sends).toHaveLength(2))
      expectSend('busy')

      retry()

      await waitFor(() => expect(alertRegion().textContent).toBe(REPLY_WAIT))
      expect(flow.backend.sends).toHaveLength(2)
      expect(inThread(COPY.notSent)).toHaveLength(1)
      await act(async () => held.resolve())
      await flow.settled()
      expect(flow.backend.sends).toHaveLength(2)
      expect(await seriousViolations(flow.container)).toHaveLength(0)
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
      // C13 resolved (review F13 (4)): the refetch brought the turn's reply, so
      // its status is known and the line no longer says it is not; Send is free.
      await waitFor(() => expect(inThread(COPY.streamLost)).toHaveLength(0))
      expect(inThread(/Failed to send message/)).toHaveLength(0)
      expect(politeRegion().textContent).not.toBe(COPY.streamLost)
      expectSend({ reason: COPY.empty })
      typeMessage(NEXT_QUESTION)
      expectSend('enabled')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('P4.14, C13: a stream lost for good with no saved reply keeps "Reply status unknown." after the refetch', async () => {
      const { container, calls, openBranch, send, settled } = renderFlow()
      await openBranch()
      const record = await send(QUESTION)
      const turn = stream(record.turnId ?? '')
      await turn.status('generating')
      await turn.tokens('Churn ')
      const readsBefore = callsTo(calls, 'messagesByNode')

      await turn.fail()
      await settled()

      expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(readsBefore)
      expect(inThread('Churn ')).toHaveLength(0)
      expectLine(COPY.streamLost)
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.streamLost))
      expectSend({ reason: COPY.empty })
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

    /**
     * Holds the hook's silence timers (`STREAM_SILENCE_TIMEOUT_MS`) so a case
     * can fire the live one; every other timer runs for real. A plain wrapper,
     * not a jest mock: Testing Library reads a mocked `setTimeout` as fake
     * timers.
     */
    const holdSilenceTimers = () => {
      const realSetTimeout = window.setTimeout
      const realClearTimeout = window.clearTimeout
      const held = new Map<number, () => void>()
      let nextId = 1_000_000
      window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay !== STREAM_SILENCE_TIMEOUT_MS || typeof handler !== 'function') {
          return realSetTimeout(handler, delay, ...args)
        }
        nextId += 1
        held.set(nextId, () => handler(...args))
        return nextId
      }) as typeof window.setTimeout
      window.clearTimeout = ((id?: number) => {
        if (id !== undefined && held.delete(id)) return
        realClearTimeout(id)
      }) as typeof window.clearTimeout
      return {
        live: () => held.size,
        fire: () =>
          act(async () => {
            const timers = [...held.values()]
            held.clear()
            timers.forEach((timer) => timer())
          }),
        restore: () => {
          window.setTimeout = realSetTimeout
          window.clearTimeout = realClearTimeout
        },
      }
    }

    // Review F2: a turn whose generator died leaves the stream open (or
    // reconnecting) with heartbeats only, which never reach script. The wait
    // is bounded: silence for STREAM_SILENCE_TIMEOUT_MS ends the turn as lost.
    it('P4.14, C13: a stream that goes silent while reconnecting is ended as lost after the bound; Send and Merge are free', async () => {
      const silence = holdSilenceTimers()
      try {
        const { container, backend, calls, openBranch, send, settled } = renderFlow()
        await openBranch()
        const record = await send(QUESTION)
        const turn = stream(record.turnId ?? '')
        await turn.status('generating')
        await turn.tokens('Churn ')
        await settled()
        // Each event re-arms the one bound; it has not run out yet.
        expect(silence.live()).toBe(1)
        expect(inThread(/Generating response/)).toHaveLength(1)

        // The server's turn died: the browser reconnects, and nothing arrives.
        saveReplyOnServer(backend, BRANCH_ID, record.turnId ?? '', 'Churn falls.')
        await act(async () => {
          turn.source().reconnecting()
        })
        const readsBefore = callsTo(calls, 'messagesByNode')
        await silence.fire()
        await settled()

        expect(turn.source().closed).toBe(true)
        expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(readsBefore)
        await waitFor(() => expect(inThread('Churn falls.')).toHaveLength(1))
        expect(inThread(/Generating response/)).toHaveLength(0)
        // The refetch brought the reply: no "Reply status unknown." (review F13 (4)).
        await waitFor(() => expect(inThread(COPY.streamLost)).toHaveLength(0))
        expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false)
        typeMessage(NEXT_QUESTION)
        expectSend('enabled')
        expect(await seriousViolations(container)).toHaveLength(0)
      } finally {
        silence.restore()
      }
    })

    it('P4.14: the silence bound does nothing once the turn has ended', async () => {
      const silence = holdSilenceTimers()
      try {
        const { openBranch, send, settled } = renderFlow()
        await openBranch()
        const record = await send(QUESTION)
        const turn = stream(record.turnId ?? '')
        await turn.status('generating')
        await turn.complete('Churn falls.')
        await settled()

        await silence.fire()
        await settled()

        expect(inThread('Churn falls.')).toHaveLength(1)
        expect(inThread(COPY.streamLost)).toHaveLength(0)
        await waitFor(() => expect(politeRegion().textContent).toBe(COPY.replyReady))
        expectSend({ reason: COPY.empty })
      } finally {
        silence.restore()
      }
    })
  })

  describe('composer states (A11d/4)', () => {
    it('C2 (H4): with an empty box Send stays focusable, never natively disabled, and says why; activating it does nothing and announces nothing', async () => {
      const { container, calls, openBranch, settled } = renderFlow()
      await openBranch()

      expectSend({ reason: COPY.empty })
      expectLine(COPY.empty)
      sendButton().focus()
      fireEvent.click(sendButton())
      pressEnter()
      await settled()

      expect(document.activeElement).toBe(sendButton())
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(alertRegion().textContent).toBe('')
      expect(politeRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)

      // C3: text makes Send available, and the reason goes.
      typeMessage(QUESTION)
      expectSend('enabled')
      expect(inThread(COPY.empty)).toHaveLength(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('C4 (H4): a send from Send leaves focus in the box, never on the page', async () => {
      const { container, backend, openBranch, settled } = renderFlow()
      await openBranch()
      const held = backend.hold('conversationSend')
      typeMessage(QUESTION)
      sendButton().focus()

      fireEvent.click(sendButton())

      expect(document.activeElement).toBe(composer())
      expect(composer().value).toBe('')
      await waitFor(() => expect(backend.sends).toHaveLength(1))
      expectSend('busy')
      expectLine(/^Sending… \(\d+s\)$/)
      expect(await seriousViolations(container)).toHaveLength(0)
      await act(async () => held.resolve())
      await settled()
    })

    it('C0: while the conversation loads, a send is refused and the draft kept', async () => {
      const { container, backend, calls, settled } = renderFlow()
      const held = backend.hold('messagesByNode')
      const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
        'treeitem',
        { name: ROOT_TITLE },
      )
      fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
      await waitFor(() => expectSend({ reason: COPY.loading }))

      typeMessage(QUESTION)
      pressEnter()

      await waitFor(() => expect(alertRegion().textContent).toBe(COPY.loading))
      expect(composer().value).toBe(QUESTION)
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      await act(async () => held.resolve())
      await settled()
      expectSend('enabled')
    })

    it('C1: a conversation that did not load refuses sends with the reason, announced politely once', async () => {
      const { container, backend, calls, settled } = renderFlow()
      backend.failNext('messagesByNode', 'Network down.')
      const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
        'treeitem',
        { name: ROOT_TITLE },
      )
      fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
      await waitFor(() => expectSend({ reason: COPY.loadFailed }))
      await settled()
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.loadFailed))

      typeMessage(QUESTION)
      fireEvent.click(sendButton())

      await waitFor(() => expect(alertRegion().textContent).toBe(COPY.loadFailed))
      expect(composer().value).toBe(QUESTION)
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    // Walk W4: the conclusion is derived from the loaded messages, so a failed
    // load does not know whether there is one; the header must not say "none".
    it('C1: the header claims no conclusion while the messages failed to load; Retry brings it back', async () => {
      const { backend, settled } = renderFlow()
      backend.failNext('messagesByNode', 'Network down.')
      const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
        'treeitem',
        { name: ROOT_TITLE },
      )
      fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
      await waitFor(() => expectSend({ reason: COPY.loadFailed }))
      await settled()
      const header = () => panel().querySelector('header')!
      expect(within(header()).queryByText('No conclusion yet.')).toBeNull()
      expect(header().querySelector('p[title]')).toBeNull()

      fireEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))

      await waitFor(() => expect(inThread(ROOT_REPLY_TEXT)).toHaveLength(1))
      await settled()
      const conclusion = header().querySelector('p[title]')
      expect(conclusion?.textContent).toBeTruthy()
      expect(conclusion?.textContent).not.toBe('No conclusion yet.')
    })

    it('the header quotes a Markdown reply without its markers', async () => {
      const { openBranch, send, settled } = renderFlow()
      await openBranch()
      const { turnId } = await send(QUESTION)
      await stream(turnId ?? '').complete('1. **Churn** falls with `annual` plans.')

      await waitFor(() =>
        expect(panel().querySelector('header p[title]')?.textContent).toBe('1. Churn falls with annual plans.'),
      )
      await settled()
    })

    it('C1 → C3: Retry on the failed load loads the messages again and frees Send (P1.6)', async () => {
      const { container, backend, calls, settled } = renderFlow()
      backend.failNext('messagesByNode', 'Network down.')
      const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
        'treeitem',
        { name: ROOT_TITLE },
      )
      fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
      await waitFor(() => expectSend({ reason: COPY.loadFailed }))
      await settled()
      expect(inThread(/^Failed to load messages: /)).toHaveLength(1)
      expect(inThread(ROOT_REPLY_TEXT)).toHaveLength(0)
      const loadsBefore = callsTo(calls, 'messagesByNode')
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(within(panel()).getByRole('button', { name: 'Retry' }))

      await waitFor(() => expect(inThread(ROOT_REPLY_TEXT)).toHaveLength(1))
      await settled()
      expect(callsTo(calls, 'messagesByNode')).toBe(loadsBefore + 1)
      expect(inThread(/^Failed to load messages: /)).toHaveLength(0)
      typeMessage(QUESTION)
      expectSend('enabled')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('C11: while a merge proposal is generated, Send runs A11c\'s refusal like Enter; the conversation regions carry no merge text', async () => {
      const { container, backend, calls, openBranch, settled } = renderFlow()
      await openBranch()
      const held = backend.hold('initiateNodeMerge')
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await within(panel()).findByRole('button', { name: MERGE, busy: true })
      const reason = MERGE_FLOW_TEXT.sendBlockedGenerating
      expectSend({ reason })
      expectLine(reason)

      typeMessage(QUESTION)
      fireEvent.click(sendButton())

      await waitFor(() => expect(mergeAlertRegion().textContent).toBe(reason))
      // Shown once (on the status line, which Send now names as its description), never in a conversation region.
      expectLine(reason)
      expectSend({ reason })
      expect(alertRegion().textContent).toBe('')
      expect(politeRegion().textContent).toBe('')
      expect(composer().value).toBe(QUESTION)
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      await act(async () => held.resolve())
      await within(panel()).findByRole('group', { name: 'Merge proposal' })
      await settled()
      expectSend({ reason: MERGE_FLOW_TEXT.sendBlockedPending })
    })
  })

  describe('the status line and its live regions', () => {
    const LINE = { message: 'Generating response… (3s)', className: 'border-info-wash bg-info-tint text-info-strong' }
    const renderLine = (props: Partial<Parameters<typeof ConversationStatusLine>[0]>, present: boolean) => {
      const base = {
        entry: LINE,
        lineId: 'line',
        announcement: null,
        refusal: null,
        isUserPresent: () => present,
      }
      const view = render(<ConversationStatusLine {...base} {...props} />)
      return { ...view, update: (next: Partial<Parameters<typeof ConversationStatusLine>[0]>) => view.rerender(<ConversationStatusLine {...base} {...next} />) }
    }
    const regions = () => [screen.getByRole('status', { name: 'Conversation updates' }), screen.getByRole('alert', { name: 'Conversation alerts' })]
    const nextFrame = () => act(() => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())))

    it('progress is visible and silent; an outcome present at mount is not news', async () => {
      const { container } = renderLine({ announcement: COPY.replyReady }, true)
      await nextFrame()

      expect(screen.getByText(LINE.message).closest(LIVE)).toBeNull()
      expect(regions().map((region) => region.textContent)).toEqual(['', ''])
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('announces a new outcome politely and each refusal assertively, on the next frame', async () => {
      const { update } = renderLine({}, true)

      update({ announcement: COPY.streamLost, refusal: { text: REPLY_WAIT, id: 1 } })
      expect(regions().map((region) => region.textContent)).toEqual(['', ''])
      await nextFrame()
      expect(regions().map((region) => region.textContent)).toEqual([COPY.streamLost, REPLY_WAIT])

      // The same refusal again is a new activation: emptied, then spoken again.
      update({ announcement: COPY.streamLost, refusal: { text: REPLY_WAIT, id: 2 } })
      expect(regions()[1].textContent).toBe('')
      await nextFrame()
      expect(regions()[1].textContent).toBe(REPLY_WAIT)
    })

    it('announces nothing while the user is away (A12a\'s presence rule); the line still shows the outcome', async () => {
      const { container, update } = renderLine({}, false)

      update({ entry: { ...LINE, message: COPY.streamLost }, announcement: COPY.streamLost, refusal: { text: REPLY_WAIT, id: 1 } })
      await nextFrame()

      expect(regions().map((region) => region.textContent)).toEqual(['', ''])
      expect(screen.getByText(COPY.streamLost).closest(LIVE)).toBeNull()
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
      // C8: the follow-up was sent by the branch menu, so Send waits (not busy)
      // and the line shows the stage, silently; the follow-up carries nothing (P4.9).
      expectSend({ reason: REPLY_WAIT })
      expectLine(/^Loading context… \(\d+s\)$/)
      expect(within(panel()).queryAllByText(/Sending/)).toHaveLength(0)
      expect(FakeEventSource.all(seeded.turnId)).toHaveLength(1)
      // Inside act: the status poll answers every second while the scan runs.
      await act(async () => {
        expect(await seriousViolations(flow.container)).toHaveLength(0)
      })

      await turn.status('generating')
      await turn.tokens('Monthly customers ', 'in their first quarter.')
      expect(inThread(BOOTSTRAP_REPLY)).toHaveLength(1)
      expectSend({ reason: REPLY_WAIT })

      await turn.complete(BOOTSTRAP_REPLY)
      const script = flow.backend.scriptStatus(seeded.turnId, ['completed'])
      expectSend({ reason: COPY.empty })
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.replyReady))
      // The status poll sees the completion too, and stops.
      await waitFor(() => expect(script.polls()).toBeGreaterThan(0), POLL_WAIT)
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
      expectSend({ reason: REPLY_WAIT })

      const script = flow.backend.scriptStatus(seeded.turnId, ['pending'])
      const pollsBefore = script.polls()
      await turn.complete(BOOTSTRAP_REPLY)

      // Same render as the reply: no pending follow-up below it, Send no longer
      // waiting on the bootstrap, and no poll needed (review M1).
      expect(script.polls()).toBe(pollsBefore)
      expectSend({ reason: COPY.empty })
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
      expectSend({ reason: COPY.empty })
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
      expectSend({ reason: REPLY_WAIT })

      // C9: the saved follow-up shows as sent, the reply's failure under it (as C7).
      await waitFor(() => expect(inThread(COPY.replyFailed)).toHaveLength(1), POLL_WAIT)
      await flow.settled()

      const [followup] = inThread(FOLLOWUP)
      const [note] = inThread(COPY.replyFailed)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(followup.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(inThread(/Failed to send message|Couldn't send/)).toHaveLength(0)
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.replyFailed))
      expectSend({ reason: COPY.empty })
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
      expectSend({ reason: REPLY_WAIT })

      await turn.fail()
      await flow.settled()

      expect(turn.source().closed).toBe(true)
      expect(inThread('Not sent')).toHaveLength(0)
      expect(inThread(FOLLOWUP)).toHaveLength(1)
      expect(inThread('Monthly customers')).toHaveLength(0)
      // C13 frees the composer although the status poll still says live.
      expectLine(COPY.streamLost)
      expectSend({ reason: COPY.empty })

      // The status poll still says live; the lost stream is not reopened.
      const script = flow.backend.scriptStatus(seeded.turnId, ['processing'])
      await waitFor(() => expect(script.polls()).toBeGreaterThan(0), POLL_WAIT)
      await flow.settled()
      expect(FakeEventSource.all(seeded.turnId)).toHaveLength(2)
      expectSend({ reason: COPY.empty })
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
      // C10 behaves as C6: the reason on the line, Send free.
      expectLine(sendFailedText(GENERATION_FAILED))
      expectSend({ reason: COPY.empty })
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
      const { container, openBranch } = renderFlow()
      await openBranch()
      // Send is never natively disabled now (A11d/4), so the jsdom gap is shown on a stand-in.
      const standIn = document.createElement('button')
      standIn.textContent = 'Stand-in'
      panel().appendChild(standIn)
      standIn.focus()

      standIn.disabled = true

      // A browser moves focus to body here (A13's R12); jsdom does not.
      expect(document.activeElement).toBe(standIn)
      standIn.remove()
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('shell landmarks (A13 stage 2; A-T3e §4)', () => {
    /** Located by its name only, so the landmark assertions below are what decide the case. */
    const conversationRegion = () => {
      const element = document.querySelector<HTMLElement>('[aria-label="Conversation"]')
      if (!element) throw new Error('the conversation panel is not rendered')
      return element
    }

    it('wide, a node open: the exact landmark list of the signed-in shell', async () => {
      const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch(backend.handlers),
      })
      const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
        'treeitem',
        { name: ROOT_TITLE },
      )
      fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
      await waitFor(() => expect(within(conversationRegion()).getAllByText(ROOT_REPLY_TEXT)).not.toHaveLength(0))

      expect(landmarkNames('complementary')).toEqual([])
      expect(landmarkNames('navigation')).toEqual(['Workspace navigation'])
      expect(landmarkNames('main')).toEqual(['Workspace'])
      // No guide shown here: the guide strip stays mounted for its live region,
      // unnamed, so it is not a landmark (a named "Guide" region while it shows something).
      expect(landmarkNames('region')).toEqual(['Discussion tree view', 'Conversation'])
      // Review M1: the tree and the conversation are siblings in `main`, so the
      // tree region ends before the conversation starts.
      expect(landmarkOutline()).toEqual([
        'navigation "Workspace navigation" in (top)',
        'main "Workspace" in (top)',
        'region "Discussion tree view" in main "Workspace"',
        'region "Conversation" in main "Workspace"',
      ])
    })

    describe('narrow (A12a: one region at a time)', () => {
      let media: MatchMediaControl
      beforeEach(() => {
        media = installMatchMedia({ wide: false })
      })
      afterEach(() => {
        media.restore()
      })

      it('each region: the exact landmark outline, none nested in another', async () => {
        const backend = createConversationBackend(createMergeBackend(APP_BRANCH))
        const { store } = renderWithProviders(<WorkspaceLayout />, {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch(backend.handlers),
        })
        await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).not.toBeNull())

        // Landing is the list (A12a R2-7).
        expect(store.getState().appShell.layoutMode).toBe('narrow')
        expect(landmarkOutline()).toEqual(['navigation "Workspace navigation" in (top)', 'main "Workspace" in (top)'])

        act(() => {
          store.dispatch(showRegion('tree'))
        })
        const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
          'treeitem',
          { name: ROOT_TITLE },
        )
        expect(landmarkOutline()).toEqual([
          'main "Workspace" in (top)',
          'region "Discussion tree view" in main "Workspace"',
        ])

        fireEvent.click(within(card).getByRole('button', { name: `Open ${ROOT_TITLE}` }))
        await waitFor(() => expect(within(conversationRegion()).getAllByText(ROOT_REPLY_TEXT)).not.toHaveLength(0))
        expect(store.getState().appShell.region).toBe('conversation')
        expect(landmarkOutline()).toEqual(['main "Workspace" in (top)', 'region "Conversation" in main "Workspace"'])
      })
    })
  })
})
