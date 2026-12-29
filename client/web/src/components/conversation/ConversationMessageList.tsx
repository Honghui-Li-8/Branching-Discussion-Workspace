import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { STRUCTURAL_MESSAGE_TYPES } from '@branching/shared'
import type { BranchFollowupBootstrap } from '../discussion-tree/hooks/useDiscussionTreeUiState'
import type { TreeMessage } from '../../types/tree'
import { UserConversationMessage } from './UserConversationMessage'
import { AssistantConversationMessage } from './AssistantConversationMessage'
import { getBranchSummaryLabelForMessage } from './branchConversationView'
import { MergeProposalCard } from '../merge/MergeProposalCard'
import { MergeEventMessage } from '../merge/MergeEventMessage'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'

type ConversationMessageListProps = {
  nodeId: string
  messages: TreeMessage[]
  inheritedMessages: TreeMessage[]
  branchEventMessage: TreeMessage | null
  branchSummaryLabel: string | null
  conversationModel: string
  isLoading: boolean
  errorMessage: string | null
  inheritedErrorMessage: string | null
  /** A11d (P1.6, C1): loads the messages again after a failed load. */
  onRetryLoad?: () => void
  failedMessageIds: Set<string>
  /** A11d (C7, C9): the note for the saved message whose reply failed, this session only. */
  replyFailedNote?: { messageId: string; text: string } | null
  onRetryFailedMessage: (messageId: string) => void
  onDismissFailedMessage: (messageId: string) => void
  onBranchFollowupCreated: (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => void
  onNodeIsMerged?: () => void
  onMergeActionPending?: (label: string) => number
  onMergeActionSettled?: (token: number) => void
  /** A11b: the merge event to mark as the arrival point (S17), or null. */
  mergeArrivalMessageId?: string | null
  /** Whether that merge was just approved, rather than gone back to. */
  isMergeJustApproved?: boolean
  conversationScrollRef: RefObject<HTMLDivElement | null>
  bottomAnchorRef: RefObject<HTMLDivElement | null>
}

type MessageRowProps = {
  message: TreeMessage
  nodeId: string
  isFailed?: boolean
  replyFailedNote?: string | null
  readOnly?: boolean
  conversationModel: string
  onRetryFailedMessage: (messageId: string) => void
  onDismissFailedMessage: (messageId: string) => void
  onBranchFollowupCreated: (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => void
  onNodeIsMerged?: () => void
  onMergeActionPending?: (label: string) => number
  onMergeActionSettled?: (token: number) => void
  mergeArrivalMessageId?: string | null
  isMergeJustApproved?: boolean
}

const renderMessageRow = ({
  message,
  nodeId,
  isFailed = false,
  replyFailedNote = null,
  readOnly = false,
  conversationModel,
  onRetryFailedMessage,
  onDismissFailedMessage,
  onBranchFollowupCreated,
  onNodeIsMerged,
  onMergeActionPending,
  onMergeActionSettled,
  mergeArrivalMessageId = null,
  isMergeJustApproved = false,
}: MessageRowProps) => {
  const branchSummaryLabel = getBranchSummaryLabelForMessage(message)
  if (branchSummaryLabel) {
    return <BranchPointRow key={message.id} label={branchSummaryLabel} />
  }

  if (message.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.mergeProposal) {
    return (
      <MergeProposalCard
        key={message.id}
        message={message}
        nodeId={nodeId}
        readOnly={readOnly}
        onNodeIsMerged={onNodeIsMerged}
        onMergeActionPending={onMergeActionPending}
        onMergeActionSettled={onMergeActionSettled}
      />
    )
  }

  if (message.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.mergeEvent) {
    const arrival = message.id !== mergeArrivalMessageId ? null : isMergeJustApproved ? 'approved' : 'revisited'
    return <MergeEventMessage key={message.id} message={message} arrival={arrival} />
  }

  if (message.role === 'user') {
    return (
      <UserConversationMessage
        key={message.id}
        message={message}
        isFailed={isFailed}
        replyFailedNote={replyFailedNote}
        onRetryFailedMessage={onRetryFailedMessage}
        onDismissFailedMessage={onDismissFailedMessage}
      />
    )
  }

  return (
    <AssistantConversationMessage
      key={message.id}
      message={message}
      readOnly={readOnly}
      conversationModel={conversationModel}
      onBranchFollowupCreated={onBranchFollowupCreated}
    />
  )
}

/**
 * A11d (P1.3, P1.4, R1-2): one structural row where the branch starts, in
 * place of a divider plus a pill. Caption scale, centred, an icon plus text
 * (never colour alone), plain text with no label on a generic element.
 */
const BranchPointRow = ({ label }: { label: string | null }) => (
  <div className="my-2 flex items-center gap-3">
    <div className="h-px min-w-4 flex-1 bg-border-default" aria-hidden="true" />
    <p className="m-0 flex min-w-0 max-w-prose items-start gap-1.5 text-center text-caption text-text-muted">
      <ICONS.branch className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {label ? `Branched from “${label}”` : 'Branch point'}
      </span>
    </p>
    <div className="h-px min-w-4 flex-1 bg-border-default" aria-hidden="true" />
  </div>
)

const LOAD_ERROR_CLASS = 'm-0 rounded-md border border-error-wash bg-error-tint p-3 text-label text-error-strong'

const InheritedHistorySection = ({
  id,
  nodeId,
  messages,
  isExpanded,
  conversationModel,
  errorMessage,
  onRetryFailedMessage,
  onDismissFailedMessage,
  onBranchFollowupCreated,
  onNodeIsMerged,
}: {
  /** What the toggle controls. */
  id: string
  nodeId: string
  messages: TreeMessage[]
  isExpanded: boolean
  conversationModel: string
  errorMessage: string | null
  onRetryFailedMessage: (messageId: string) => void
  onDismissFailedMessage: (messageId: string) => void
  onBranchFollowupCreated: (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => void
  onNodeIsMerged?: () => void
}) => {
  if (messages.length === 0) {
    if (errorMessage) {
      return (
        <section className="mb-3 rounded-lg bg-bg-subtle p-3">
          <p className={LOAD_ERROR_CLASS}>Failed to load inherited history: {errorMessage}</p>
        </section>
      )
    }

    return null
  }

  // A11d (P2.1, P2.2, R1-3): context, not this branch's own thread. It reads as
  // secondary through its surface and spacing; its text keeps full contrast (no
  // opacity). A11b's S19 pins the markup: an unnamed section with no heading and
  // no controls of its own. Its toggle follows it (`InheritedHistoryToggle`).
  return (
    <section id={id} hidden={!isExpanded} className="rounded-lg bg-bg-subtle p-3">
      {isExpanded ? (
        <div className="flex flex-col gap-2">
          {errorMessage ? <p className={LOAD_ERROR_CLASS}>Failed to load inherited history: {errorMessage}</p> : null}

          {messages.map((message) =>
            renderMessageRow({
              message,
              nodeId,
              readOnly: true,
              conversationModel,
              onRetryFailedMessage,
              onDismissFailedMessage,
              onBranchFollowupCreated,
              onNodeIsMerged,
            }),
          )}
        </div>
      ) : null}
    </section>
  )
}

/**
 * Hides or shows the inherited history. It sits where the history ends and the
 * branch's own messages start, and sticks to whichever edge of the list that
 * point has scrolled past, so it is always reachable without scrolling.
 */
const InheritedHistoryToggle = ({
  controls,
  isExpanded,
  onToggle,
}: {
  controls: string
  isExpanded: boolean
  onToggle: () => void
}) => (
  <button
    type="button"
    className="sticky -top-2 -bottom-2 z-10 -scroll-mt-10 flex min-h-6 max-w-full shrink-0 items-center gap-2 self-end rounded-full border border-border-default bg-bg-subtle px-3 py-0.5 text-caption font-semibold text-text-muted transition-colors duration-150 hover:bg-bg-muted hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
    onClick={onToggle}
    aria-expanded={isExpanded}
    aria-controls={controls}
  >
    <span>Inherited history</span>
    <span>{isExpanded ? 'Hide' : 'Show'}</span>
  </button>
)

/**
 * Scrolls the thread so that its end is back at `top` in the viewport. The
 * thread scrolls in the list, or in the panel around it when that is one column
 * (A12a spec §8).
 */
const restoreThreadEnd = (list: HTMLElement, threadEnd: HTMLElement, top: number) => {
  const scroller =
    list.scrollHeight > list.clientHeight ? list : list.closest<HTMLElement>('[data-conversation-panel]')
  if (scroller) scroller.scrollTop += threadEnd.getBoundingClientRect().top - top
}

/**
 * The inherited history's open state, whose toggle leaves the reader where they
 * were: the end of the thread stays at the same height on screen, so the
 * branch's own messages do not move while the history above them comes or goes.
 */
const useInheritedHistoryToggle = (
  listRef: RefObject<HTMLDivElement | null>,
  threadEndRef: RefObject<HTMLDivElement | null>,
) => {
  const [isExpanded, setIsExpanded] = useState(true)
  const endBeforeToggleRef = useRef<number | null>(null)

  const toggle = () => {
    endBeforeToggleRef.current = threadEndRef.current?.getBoundingClientRect().top ?? null
    setIsExpanded((current) => !current)
  }

  useLayoutEffect(() => {
    const before = endBeforeToggleRef.current
    endBeforeToggleRef.current = null
    if (before !== null && listRef.current && threadEndRef.current) {
      restoreThreadEnd(listRef.current, threadEndRef.current, before)
    }
  }, [isExpanded, listRef, threadEndRef])

  return { isExpanded, toggle }
}

export const ConversationMessageList = ({
  nodeId,
  messages,
  inheritedMessages,
  branchEventMessage,
  branchSummaryLabel,
  conversationModel,
  isLoading,
  errorMessage,
  inheritedErrorMessage,
  onRetryLoad,
  failedMessageIds,
  replyFailedNote = null,
  onRetryFailedMessage,
  onDismissFailedMessage,
  onBranchFollowupCreated,
  onNodeIsMerged,
  onMergeActionPending,
  onMergeActionSettled,
  mergeArrivalMessageId = null,
  isMergeJustApproved = false,
  conversationScrollRef,
  bottomAnchorRef,
}: ConversationMessageListProps) => {
  const historyId = useId()
  const history = useInheritedHistoryToggle(conversationScrollRef, bottomAnchorRef)
  const hasInheritedHistory = inheritedMessages.length > 0

  return (
    <div
      ref={conversationScrollRef}
      // Scroll padding: what is scrolled or focused into view clears the sticky toggle
      // (which cancels it for itself, or focusing it would scroll the thread).
      className={`@container min-h-0 flex-1 overflow-y-auto bg-bg-default px-4 py-3 ${hasInheritedHistory ? 'scroll-pt-10' : ''}`}
      style={{ minHeight: 0 }}
    >
      <div className="flex min-h-full flex-col justify-end gap-2">
        {isLoading ? (
          <p className="m-0 self-stretch rounded-md border border-dashed border-border-strong p-3 text-label text-text-muted">
            Loading messages...
          </p>
        ) : errorMessage ? (
          // A11d (P1.6, C1): the failure says what failed and offers Retry in place.
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 self-stretch rounded-md border border-error-wash bg-error-tint p-3">
            <p className="m-0 min-w-0 flex-1 text-label text-error-strong [overflow-wrap:anywhere]">
              Failed to load messages: {errorMessage}
            </p>
            {onRetryLoad ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="focus-visible:ring-focus"
                onClick={onRetryLoad}
              >
                <ICONS.retry className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
            ) : null}
          </div>
        ) : messages.length || inheritedMessages.length || branchEventMessage ? (
          <>
            <InheritedHistorySection
              id={historyId}
              nodeId={nodeId}
              messages={inheritedMessages}
              isExpanded={history.isExpanded}
              conversationModel={conversationModel}
              errorMessage={inheritedErrorMessage}
              onRetryFailedMessage={onRetryFailedMessage}
              onDismissFailedMessage={onDismissFailedMessage}
              onBranchFollowupCreated={onBranchFollowupCreated}
              onNodeIsMerged={onNodeIsMerged}
            />
            {hasInheritedHistory ? (
              <InheritedHistoryToggle controls={historyId} isExpanded={history.isExpanded} onToggle={history.toggle} />
            ) : null}

            {branchEventMessage || hasInheritedHistory ? (
              <BranchPointRow label={branchSummaryLabel} />
            ) : null}

            {messages.map((message) =>
              renderMessageRow({
                message,
                nodeId,
                isFailed: failedMessageIds.has(message.id),
                replyFailedNote: replyFailedNote?.messageId === message.id ? replyFailedNote.text : null,
                conversationModel,
                onRetryFailedMessage,
                onDismissFailedMessage,
                onBranchFollowupCreated,
                onNodeIsMerged,
                onMergeActionPending,
                onMergeActionSettled,
                mergeArrivalMessageId,
                isMergeJustApproved,
              }),
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <span className="text-3xl text-text-disabled" aria-hidden="true">✦</span>
            <p className="m-0 text-label text-text-muted">What would you like to explore?</p>
          </div>
        )}
        <div ref={bottomAnchorRef} className="h-px w-full shrink-0" aria-hidden="true" />
      </div>
    </div>
  )
}
