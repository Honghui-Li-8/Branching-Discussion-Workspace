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
 */
import { createRef, type ReactNode, type Ref } from 'react'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'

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
})

const mockSelectWholeReply = jest.fn()
jest.mock('./AssistantMessageAnnotations', () => {
  const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react')
  return {
    AssistantMessageAnnotationWrapper: ({
      children,
      wholeReplyRef,
    }: {
      children: ReactNode
      wholeReplyRef?: Ref<{ selectWholeReply: () => void }>
    }) => {
      useImperativeHandle(wholeReplyRef, () => ({ selectWholeReply: mockSelectWholeReply }))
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
const INHERITED_REPLY: TreeMessage = {
  id: '44444444-4444-4444-8444-444444444444',
  role: 'assistant',
  content: 'An inherited reply.',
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
}: {
  messages: TreeMessage[]
  inheritedMessages?: TreeMessage[]
}) =>
  renderWithProviders(
    <ConversationMessageList
      nodeId="node-1"
      messages={messages}
      inheritedMessages={inheritedMessages}
      branchEventMessage={null}
      branchSummaryLabel={null}
      conversationModel="gpt-5"
      isLoading={false}
      errorMessage={null}
      inheritedErrorMessage={null}
      pendingMessageIds={new Set()}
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

    const inheritedSection = screen
      .getByRole('button', { name: /Inherited history/ })
      .closest('section')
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
