/**
 * @jest-environment jsdom
 *
 * A11a — the conversation-message seam. The message list renders through the
 * real provider stack with the two layers that pull ESM-only packages stubbed:
 * the annotation layer (@annotorious, @recogito) and the Markdown renderer
 * (react-markdown). The stub annotation wrapper registers the same imperative
 * handle the real one does, so the "Branch from this reply" control is tested
 * for presence, name and keyboard operation here; what activation does inside
 * the annotation layer is covered in the browser by
 * e2e/assistant-markdown-annotation.e2e.ts. The branch provenance bar is
 * tested here too: what it names, and that "Back to parent" opens the parent
 * through the store.
 *
 * A11d adds the message roles as assistive technology meets them: the one
 * branch-point row, the inherited-history section within the markup A11b's
 * S19 pins (`merge/mergeFlow.test.tsx`), a description that tells two
 * "Branch from this reply" buttons apart, and Retry on a failed load. The
 * look itself (tints, no opacity) is not observable here; it is checked in
 * the browser.
 *
 * One branch control per reply (A09 R1 item 16): visible on the last reply,
 * revealed on earlier ones by hover or focus within the reply. The reveal is
 * asserted here by its classes and its focusability; the computed opacity on
 * hover and Tab is checked in the browser (e2e/a11y-reflow.e2e.ts).
 */
import { createRef, type ReactNode, type Ref } from 'react'
import { STRUCTURAL_MESSAGE_TYPES } from '@branching/shared'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'

import { ConversationMessageList } from './ConversationMessageList'
import { BranchProvenanceBar } from './BranchProvenanceBar'
import { BranchRequestContext } from '../discussion-tree/branchRequestContext'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { seriousViolations } from '../../testing/axe'
import type { TreeMessage } from '../../types/tree'

jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
  mockSelectWholeReply.mockClear()
  mockWholeReplyBranchedIds.clear()
})

const mockSelectWholeReply = jest.fn()
/** FA-17: replies the stub annotation layer reports as already branched from as a whole. */
const mockWholeReplyBranchedIds = new Set<string>()
jest.mock('./AssistantMessageAnnotations', () => {
  const { useEffect, useImperativeHandle } = jest.requireActual<typeof import('react')>('react')
  return {
    AssistantMessageAnnotationWrapper: ({
      children,
      messageId,
      wholeReplyRef,
      onWholeReplyBranchedChange,
    }: {
      children: ReactNode
      messageId: string
      wholeReplyRef?: Ref<{ selectWholeReply: () => void }>
      onWholeReplyBranchedChange?: (branched: boolean) => void
    }) => {
      useImperativeHandle(wholeReplyRef, () => ({ selectWholeReply: mockSelectWholeReply }))
      useEffect(() => {
        onWholeReplyBranchedChange?.(mockWholeReplyBranchedIds.has(messageId))
      }, [messageId, onWholeReplyBranchedChange])
      return <>{children}</>
    },
  }
})

jest.mock('./ModelMarkdown', () => ({
  ModelMarkdown: ({ content }: { content: string }) => <p>{content}</p>,
}))

const BRANCH_FROM_REPLY = 'Branch from this reply'

const OWN_REPLY_A: TreeMessage = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'assistant',
  content: 'First own reply.',
}
const OWN_REPLY_B: TreeMessage = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'assistant',
  content: 'Second own reply.',
}
const USER_MESSAGE: TreeMessage = {
  id: '33333333-3333-4333-8333-333333333333',
  role: 'user',
  content: 'A user question.',
}
const USER_MESSAGE_2: TreeMessage = {
  id: '88888888-8888-4888-8888-888888888888',
  role: 'user',
  content: 'A second user question.',
}
const USER_MESSAGE_3: TreeMessage = {
  id: '99999999-9999-4999-8999-999999999999',
  role: 'user',
  content: 'A third user question.',
}
const INHERITED_REPLY: TreeMessage = {
  id: '44444444-4444-4444-8444-444444444444',
  role: 'assistant',
  content: 'An inherited reply.',
}
const SOURCE_TEXT = 'Annual plans convert better than monthly ones.'
/** The structural message an app-created branch starts with. */
const BRANCH_EVENT: TreeMessage = {
  id: '55555555-5555-4555-8555-555555555555',
  role: 'user',
  content: `Branched from: ${SOURCE_TEXT}`,
  metadata: {
    eventType: STRUCTURAL_MESSAGE_TYPES.branchEvent,
    sourceNodeId: 'parent-node-1',
    sourceMessageId: INHERITED_REPLY.id,
    sourceContext: SOURCE_TEXT,
    branchNodeId: 'node-1',
  },
}
// Streaming and optimistic replies carry client ids until the server persists them.
const STREAMING_REPLY: TreeMessage = {
  id: 'streaming-assistant-1',
  role: 'assistant',
  content: 'A reply still streaming.',
}

const renderMessages = ({
  messages,
  inheritedMessages = [],
  branchEventMessage = null,
  branchSummaryLabel = null,
  errorMessage = null,
  onRetryLoad,
}: {
  messages: TreeMessage[]
  inheritedMessages?: TreeMessage[]
  branchEventMessage?: TreeMessage | null
  branchSummaryLabel?: string | null
  errorMessage?: string | null
  onRetryLoad?: () => void
}) =>
  renderWithProviders(
    <ConversationMessageList
      nodeId="node-1"
      messages={messages}
      inheritedMessages={inheritedMessages}
      branchEventMessage={branchEventMessage}
      branchSummaryLabel={branchSummaryLabel}
      conversationModel="gpt-5"
      isLoading={false}
      errorMessage={errorMessage}
      inheritedErrorMessage={null}
      onRetryLoad={onRetryLoad}
      failedMessageIds={new Set()}
      onRetryFailedMessage={() => {}}
      onDismissFailedMessage={() => {}}
      onBranchFollowupCreated={() => {}}
      conversationScrollRef={createRef<HTMLDivElement>()}
      bottomAnchorRef={createRef<HTMLDivElement>()}
    />,
  )

const branchButtons = () => screen.queryAllByRole('button', { name: BRANCH_FROM_REPLY })

describe('"Branch from this reply"', () => {
  test("is a named button on each of the node's own persisted replies only", async () => {
    const { container } = renderMessages({
      messages: [USER_MESSAGE, OWN_REPLY_A, OWN_REPLY_B],
      inheritedMessages: [INHERITED_REPLY],
    })

    expect(screen.getByText(INHERITED_REPLY.content)).toBeTruthy()
    expect(branchButtons()).toHaveLength(2)

    const inheritedSection = screen.getByText(INHERITED_REPLY.content).closest('section')
    expect(inheritedSection).not.toBeNull()
    expect(
      within(inheritedSection as HTMLElement).queryByRole('button', { name: BRANCH_FROM_REPLY }),
    ).toBeNull()

    expect(await seriousViolations(container)).toEqual([])
  })

  test('is absent on a reply without a persisted id', () => {
    renderMessages({ messages: [USER_MESSAGE, STREAMING_REPLY] })

    expect(screen.getByText(STREAMING_REPLY.content)).toBeTruthy()
    expect(branchButtons()).toHaveLength(0)
  })

  test('is absent on inherited replies even when they are the only replies', () => {
    renderMessages({ messages: [USER_MESSAGE], inheritedMessages: [INHERITED_REPLY] })

    expect(screen.getByText(INHERITED_REPLY.content)).toBeTruthy()
    expect(branchButtons()).toHaveLength(0)
  })

  test('selects the whole reply when clicked', () => {
    renderMessages({ messages: [OWN_REPLY_A] })

    fireEvent.click(screen.getByRole('button', { name: BRANCH_FROM_REPLY }))

    expect(mockSelectWholeReply).toHaveBeenCalledTimes(1)
  })

  test('on a reply already branched from as a whole: unavailable, says why up front, still focusable (FA-17)', async () => {
    mockWholeReplyBranchedIds.add(OWN_REPLY_A.id)
    const { container } = renderMessages({ messages: [OWN_REPLY_A, OWN_REPLY_B] })

    const [branched, other] = branchButtons()
    expect(branched.getAttribute('aria-disabled')).toBe('true')
    expect(branched.hasAttribute('disabled')).toBe(false)
    // The reason is on screen beside it, and read as its description, before anything is typed.
    const reason = screen.getByText('This reply already has a branch.')
    expect(branched.getAttribute('aria-describedby')?.split(' ')).toContain(reason.id)
    act(() => branched.focus())
    expect(document.activeElement).toBe(branched)

    fireEvent.click(branched)
    fireEvent.keyDown(branched, { key: 'Enter' })
    expect(mockSelectWholeReply).not.toHaveBeenCalled()

    // Another reply is unaffected.
    expect(other.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(other)
    expect(mockSelectWholeReply).toHaveBeenCalledTimes(1)
    expect(await seriousViolations(container)).toEqual([])
  })

  test('is keyboard-operable: in the Tab order, focusable, and Enter activates it', () => {
    renderMessages({ messages: [OWN_REPLY_A] })
    const button = screen.getByRole('button', { name: BRANCH_FROM_REPLY })

    expect(button.tabIndex).toBe(0)
    expect(button.hasAttribute('disabled')).toBe(false)

    button.focus()
    expect(document.activeElement).toBe(button)

    // jsdom does not synthesise a native button's Enter activation, so the key
    // press is followed by the click the browser would dispatch for it.
    fireEvent.keyDown(button, { key: 'Enter', code: 'Enter' })
    fireEvent.click(button)

    expect(mockSelectWholeReply).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(button)
  })
})

describe('"Branch from this reply" descriptions (A11d, P1.9)', () => {
  test('two buttons keep one visible label and name, and each is described by its own reply', async () => {
    const { container } = renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A, OWN_REPLY_B] })

    const [first, second] = branchButtons()
    expect(first.textContent).toBe(BRANCH_FROM_REPLY)
    expect(second.textContent).toBe(BRANCH_FROM_REPLY)
    expect(screen.getByRole('button', { name: BRANCH_FROM_REPLY, description: `Reply: ${OWN_REPLY_A.content}` })).toBe(
      first,
    )
    expect(screen.getByRole('button', { name: BRANCH_FROM_REPLY, description: `Reply: ${OWN_REPLY_B.content}` })).toBe(
      second,
    )
    expect(await seriousViolations(container)).toEqual([])
  })

  test('a long reply is described by its opening words, without Markdown markers', () => {
    const longReply: TreeMessage = {
      id: '66666666-6666-4666-8666-666666666666',
      role: 'assistant',
      content: '## Pricing\n\n**Annual plans** convert better because customers commit for a whole year and churn less.',
    }
    renderMessages({ messages: [longReply] })

    expect(
      screen.getByRole('button', {
        name: BRANCH_FROM_REPLY,
        description: 'Reply: Pricing Annual plans convert better because customers commit…',
      }),
    ).toBeTruthy()
  })
})

describe('"Branch from this reply" reveal (A11d; A09 R1 item 16)', () => {
  const OWN_REPLY_C: TreeMessage = {
    id: '77777777-7777-4777-8777-777777777777',
    role: 'assistant',
    content: 'Third own reply.',
  }
  const REPLIES = [OWN_REPLY_A, OWN_REPLY_B, OWN_REPLY_C]
  const HIDDEN_CLASS = 'opacity-0'
  const REVEAL_CLASSES = ['group-hover/reply:opacity-100', 'group-focus-within/reply:opacity-100']

  /** The reply's own row: what hover and focus-within are measured against. */
  const replyRow = (reply: TreeMessage) =>
    screen.getByText(reply.content).closest(`[data-reply-id="${reply.id}"]`) as HTMLElement
  const branchControlOf = (reply: TreeMessage) =>
    within(replyRow(reply)).getByRole('button', { name: BRANCH_FROM_REPLY })

  test('each reply has exactly one branch control, named "Branch from this reply"', async () => {
    const { container } = renderMessages({
      messages: [USER_MESSAGE, OWN_REPLY_A, USER_MESSAGE_2, OWN_REPLY_B, USER_MESSAGE_3, OWN_REPLY_C],
    })

    expect(branchButtons()).toHaveLength(REPLIES.length)
    for (const reply of REPLIES) {
      const row = replyRow(reply)
      expect(row).not.toBeNull()
      expect(row.classList.contains('group/reply')).toBe(true)
      // One control in the reply's row, whatever it is named: no duplicate beside it.
      expect(within(row).getAllByRole('button')).toHaveLength(1)
      expect(within(row).getAllByRole('button', { name: BRANCH_FROM_REPLY })).toHaveLength(1)
    }
    expect(await seriousViolations(container)).toEqual([])
  })

  // Owner, r1-20 (2026-10-06): "Hidden until hover on every reply, the last one too".
  test('every reply, the last one too, hides the control until the reply is hovered or holds focus', () => {
    renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A, USER_MESSAGE_2, OWN_REPLY_B, USER_MESSAGE_3, OWN_REPLY_C] })

    for (const reply of REPLIES) {
      const control = branchControlOf(reply)
      expect(control.classList.contains(HIDDEN_CLASS)).toBe(true)
      for (const reveal of REVEAL_CLASSES) expect(control.classList.contains(reveal)).toBe(true)
      // Focus reveals it with its ring.
      expect(control.classList.contains('focus-visible:opacity-100')).toBe(true)
      expect(control.classList.contains('focus-visible:ring-focus')).toBe(true)
    }
  })

  test('the last reply hides its control too when a streaming reply follows it', () => {
    renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A, USER_MESSAGE_2, OWN_REPLY_B, STREAMING_REPLY] })

    expect(branchControlOf(OWN_REPLY_A).classList.contains(HIDDEN_CLASS)).toBe(true)
    expect(branchControlOf(OWN_REPLY_B).classList.contains(HIDDEN_CLASS)).toBe(true)
  })

  // Walk W2 / review F16-1: `hover: none` is the primary pointer only, so a
  // touchscreen laptop (a mouse that hovers, a screen that cannot) also shows it.
  test('a touch device, or any device with a touchscreen, always shows the control', () => {
    renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A, USER_MESSAGE_2, OWN_REPLY_B] })

    for (const reply of [OWN_REPLY_A, OWN_REPLY_B]) {
      const control = branchControlOf(reply)
      expect(control.classList.contains('[@media(hover:none)]:opacity-100')).toBe(true)
      expect(control.classList.contains('[@media(any-pointer:coarse)]:opacity-100')).toBe(true)
    }
  })

  // jsdom gives a native button no Enter-to-click activation, so a keyDown here
  // would prove nothing (review F16-4). The real Enter press on a revealed
  // control is the e2e "hover and Tab reveal an earlier reply's" case.
  test('a hidden control stays focusable and in the Tab order, and a click activates it', () => {
    renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A, USER_MESSAGE_2, OWN_REPLY_B] })
    const hidden = branchControlOf(OWN_REPLY_A)
    expect(hidden.classList.contains(HIDDEN_CLASS)).toBe(true)

    // Hidden by opacity only: not removed from layout, focus or the accessibility tree.
    for (const removed of ['hidden', 'invisible', 'sr-only']) expect(hidden.classList.contains(removed)).toBe(false)
    expect(hidden.hasAttribute('hidden')).toBe(false)
    expect(hidden.getAttribute('aria-hidden')).toBeNull()
    expect(hidden.closest('[aria-hidden="true"], [hidden], [inert]')).toBeNull()
    expect(hidden.tabIndex).toBe(0)
    expect(hidden.hasAttribute('disabled')).toBe(false)

    hidden.focus()
    expect(document.activeElement).toBe(hidden)
    // The focused control sits inside the row that reveals it.
    expect(replyRow(OWN_REPLY_A).contains(document.activeElement)).toBe(true)

    fireEvent.click(hidden)
    expect(mockSelectWholeReply).toHaveBeenCalledTimes(1)
  })
})

describe('branch point and inherited history (A11d, P1.3, P2.1)', () => {
  const branchPointRows = () => screen.queryAllByText(/^Branched from|^Branch point$/)

  test('a branch shows its starting point once, as plain text between the inherited history and its own thread', async () => {
    const { container } = renderMessages({
      messages: [USER_MESSAGE, OWN_REPLY_A],
      inheritedMessages: [INHERITED_REPLY],
      branchEventMessage: BRANCH_EVENT,
      branchSummaryLabel: SOURCE_TEXT,
    })

    expect(branchPointRows().map((row) => row.textContent)).toEqual([`Branched from “${SOURCE_TEXT}”`])
    // Plain text: nothing names a generic element, and the row is not a control or a landmark.
    expect(container.querySelector('[aria-label="Branch divider"]')).toBeNull()
    const row = branchPointRows()[0]
    expect(row.closest('button, [role], section')).toBeNull()
    // Between the context and the branch's own messages, in reading order.
    const order = (element: Element) => Array.from(container.querySelectorAll('*')).indexOf(element)
    expect(order(screen.getByText(INHERITED_REPLY.content))).toBeLessThan(order(row))
    expect(order(row)).toBeLessThan(order(screen.getByText(USER_MESSAGE.content)))
    expect(await seriousViolations(container)).toEqual([])
  })

  test('without a source summary the row says "Branch point"', () => {
    renderMessages({ messages: [OWN_REPLY_A], inheritedMessages: [INHERITED_REPLY] })

    expect(branchPointRows().map((row) => row.textContent)).toEqual(['Branch point'])
  })

  test('a node that is not a branch has no branch-point row', () => {
    renderMessages({ messages: [USER_MESSAGE, OWN_REPLY_A] })

    expect(branchPointRows()).toHaveLength(0)
  })

  test('inherited history is an unnamed section, expanded by default, with its toggle right after it', async () => {
    const { container } = renderMessages({
      messages: [OWN_REPLY_A],
      inheritedMessages: [USER_MESSAGE, INHERITED_REPLY],
      branchEventMessage: BRANCH_EVENT,
      branchSummaryLabel: SOURCE_TEXT,
    })

    const toggle = screen.getByRole('button', { name: /Inherited history/ })
    const section = document.getElementById(toggle.getAttribute('aria-controls')!) as HTMLElement
    expect(section.tagName).toBe('SECTION')
    // Unnamed: a named section would become a region landmark.
    expect(screen.queryByRole('region')).toBeNull()
    expect(within(section).queryByRole('heading')).toBeNull()
    expect(within(section).queryByRole('button')).toBeNull()
    // At the boundary: after the history, before the branch's own thread.
    expect(section.nextElementSibling).toBe(toggle)
    expect(toggle.compareDocumentPosition(screen.getByText(OWN_REPLY_A.content))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(toggle.textContent).toBe('Inherited historyHide')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(within(section).getByText(INHERITED_REPLY.content)).toBeTruthy()
    expect(await seriousViolations(container)).toEqual([])

    fireEvent.click(toggle)

    expect(toggle.textContent).toBe('Inherited historyShow')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(INHERITED_REPLY.content)).toBeNull()
    // Collapsing the context leaves the branch point and the branch's own thread.
    expect(branchPointRows()).toHaveLength(1)
    expect(screen.getByText(OWN_REPLY_A.content)).toBeTruthy()
    expect(await seriousViolations(container)).toEqual([])
  })

  // jsdom has no layout, so the case states it: the thread's end is 300px further
  // down the content while the history shows, and moves up as the list scrolls.
  test.each([
    { scrollsIn: 'the list', listOverflows: true },
    { scrollsIn: 'the panel, as one column', listOverflows: false },
  ])('toggling keeps the latest messages where they were, scrolling $scrollsIn', ({ listOverflows }) => {
    const conversationScrollRef = createRef<HTMLDivElement>()
    const bottomAnchorRef = createRef<HTMLDivElement>()
    renderWithProviders(
      <div data-conversation-panel="" data-testid="panel">
        <ConversationMessageList
          nodeId="node-1"
          messages={[OWN_REPLY_A]}
          inheritedMessages={[INHERITED_REPLY]}
          branchEventMessage={BRANCH_EVENT}
          branchSummaryLabel={SOURCE_TEXT}
          conversationModel="gpt-5"
          isLoading={false}
          errorMessage={null}
          inheritedErrorMessage={null}
          failedMessageIds={new Set()}
          onRetryFailedMessage={() => {}}
          onDismissFailedMessage={() => {}}
          onBranchFollowupCreated={() => {}}
          conversationScrollRef={conversationScrollRef}
          bottomAnchorRef={bottomAnchorRef}
        />
      </div>,
    )
    const list = conversationScrollRef.current!
    const scroller = listOverflows ? list : screen.getByTestId('panel')
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 })
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: listOverflows ? 1000 : 400 })
    const endTop = () => (screen.queryByText(INHERITED_REPLY.content) ? 900 : 600) - scroller.scrollTop
    bottomAnchorRef.current!.getBoundingClientRect = () => new DOMRect(0, endTop(), 1, 1)
    scroller.scrollTop = 500
    const toggle = screen.getByRole('button', { name: /Inherited history/ })

    fireEvent.click(toggle)
    expect(scroller.scrollTop).toBe(200)
    expect(endTop()).toBe(400)

    fireEvent.click(toggle)
    expect(scroller.scrollTop).toBe(500)
    expect(endTop()).toBe(400)
  })
})

describe('message load failure (A11d, P1.6)', () => {
  test('says what failed and offers Retry, which loads the messages again', async () => {
    const onRetryLoad = jest.fn()
    const { container } = renderMessages({ messages: [], errorMessage: 'Network down.', onRetryLoad })

    expect(screen.getByText('Failed to load messages: Network down.')).toBeTruthy()
    const retry = screen.getByRole('button', { name: 'Retry' })
    expect(retry.hasAttribute('disabled')).toBe(false)
    expect(await seriousViolations(container)).toEqual([])

    fireEvent.click(retry)

    expect(onRetryLoad).toHaveBeenCalledTimes(1)
  })
})

describe('branch provenance bar', () => {
  const PARENT_ID = 'parent-node-1'
  const PARENT_TITLE = 'Pricing strategy'
  const SOURCE_LABEL = 'Annual plans convert better than monthly ones'

  const renderBar = (sourceLabel: string | null = SOURCE_LABEL) =>
    renderWithProviders(
      <BranchProvenanceBar parentId={PARENT_ID} parentTitle={PARENT_TITLE} sourceLabel={sourceLabel} />,
    )

  test('names the parent node and the source reply', async () => {
    const { container } = renderBar()

    const bar = screen.getByRole('group', { name: 'Branch provenance' })
    expect(bar.textContent).toContain(`Branched from ${PARENT_TITLE}`)
    expect(within(bar).getByText(`“${SOURCE_LABEL}”`)).toBeTruthy()
    expect(await seriousViolations(container)).toEqual([])
  })

  test('names only the parent when the source has no summary', () => {
    renderBar(null)

    const bar = screen.getByRole('group', { name: 'Branch provenance' })
    expect(bar.textContent).toContain(`Branched from ${PARENT_TITLE}`)
    expect(within(bar).queryByText(/“/)).toBeNull()
  })

  test('"Back to parent" is a button that opens the parent', () => {
    const { store } = renderBar()
    const back = within(screen.getByRole('group', { name: 'Branch provenance' })).getByRole('button', {
      name: 'Back to parent',
    })
    expect(store.getState().appShell.openNodeId).toBeNull()

    fireEvent.click(back)

    expect(store.getState().appShell.openNodeId).toBe(PARENT_ID)
  })

  test('"Back to parent" asks that the parent’s panel take focus as it opens it', () => {
    const requestPanelFocus = jest.fn()
    const { store } = renderWithProviders(
      <BranchRequestContext.Provider
        value={{
          branchRequestStarted: () => null,
          branchRequestFailed: () => {},
          requestPanelFocus,
          panelFocusRequestNodeId: null,
          panelFocusRequestConsumed: () => {},
          resumeAfterMerge: () => 'no-parent',
          mergeArrival: null,
          announceInTree: () => {},
        }}
      >
        <BranchProvenanceBar parentId={PARENT_ID} parentTitle={PARENT_TITLE} sourceLabel={SOURCE_LABEL} />
      </BranchRequestContext.Provider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Back to parent' }))

    expect(requestPanelFocus).toHaveBeenCalledTimes(1)
    expect(requestPanelFocus).toHaveBeenCalledWith(PARENT_ID)
    expect(store.getState().appShell.openNodeId).toBe(PARENT_ID)
  })

  test('"Back to parent" is keyboard-operable: in the Tab order, and Enter activates it', () => {
    const { store } = renderBar()
    const back = screen.getByRole('button', { name: 'Back to parent' })

    expect(back.tabIndex).toBe(0)
    expect(back.hasAttribute('disabled')).toBe(false)
    back.focus()
    expect(document.activeElement).toBe(back)

    // As above: jsdom does not synthesise a native button's Enter activation.
    fireEvent.keyDown(back, { key: 'Enter', code: 'Enter' })
    fireEvent.click(back)

    expect(store.getState().appShell.openNodeId).toBe(PARENT_ID)
  })
})
