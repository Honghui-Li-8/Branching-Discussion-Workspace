import { useState, type RefObject } from 'react'
import { STRUCTURAL_MESSAGE_TYPES } from '@branching/shared'
import type { BranchFollowupBootstrap } from '../discussion-tree/hooks/useDiscussionTreeUiState'
import type { TreeMessage } from '../../types/tree'
import { UserConversationMessage } from './UserConversationMessage'
import { AssistantConversationMessage } from './AssistantConversationMessage'
import { getBranchSummaryLabelForMessage } from './branchConversationView'
import { isPersistedMessageId } from './assistantAnnotationLogic'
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
  conversationScrollRef: RefObject<HTMLDivElement | null>
  bottomAnchorRef: RefObject<HTMLDivElement | null>
}

type MessageRowProps = {
  message: TreeMessage
  nodeId: string
  isFailed?: boolean
  replyFailedNote?: string | null
  readOnly?: boolean
  isLastReply?: boolean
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
}

const renderMessageRow = ({
  message,
  nodeId,
  isFailed = false,
  replyFailedNote = null,
  readOnly = false,
  isLastReply = false,
  conversationModel,
  onRetryFailedMessage,
  onDismissFailedMessage,
  onBranchFollowupCreated,
  onNodeIsMerged,
  onMergeActionPending,
  onMergeActionSettled,
  mergeArrivalMessageId = null,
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
    return <MergeEventMessage key={message.id} message={message} isArrival={message.id === mergeArrivalMessageId} />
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
      isLastReply={isLastReply}
      conversationModel={conversationModel}
      onBranchFollowupCreated={onBranchFollowupCreated}
    />
  )
}

/** Whether a row renders as an assistant reply (the last branch of `renderMessageRow`). */
const isAssistantReplyRow = (message: TreeMessage) =>
  message.role !== 'user' &&
  !getBranchSummaryLabelForMessage(message) &&
  message.metadata?.eventType !== STRUCTURAL_MESSAGE_TYPES.mergeProposal &&
  message.metadata?.eventType !== STRUCTURAL_MESSAGE_TYPES.mergeEvent

/**
 * The id of the node's last reply that can carry "Branch from this reply": its
 * control stays visible, earlier ones show on hover or focus (A09 R1 item 16).
 */
const lastBranchableReplyId = (messages: TreeMessage[]): string | null => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (isAssistantReplyRow(message) && isPersistedMessageId(message.id)) return message.id
  }
  return null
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
  nodeId,
  messages,
  conversationModel,
  errorMessage,
  onRetryFailedMessage,
  onDismissFailedMessage,
  onBranchFollowupCreated,
  onNodeIsMerged,
}: {
  nodeId: string
  messages: TreeMessage[]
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
  const [isExpanded, setIsExpanded] = useState(true)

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
  // secondary through its surface, the toggle's caption style and spacing; its
  // text keeps full contrast (no opacity). A11b's S19 pins the markup: an
  // unnamed section, the toggle its only button, whose text is exactly
  // "Inherited history" then "Hide"/"Show", expanded by default, no heading.
  return (
    <section className="mb-3 rounded-lg bg-bg-subtle px-3 pt-2 pb-3">
      <button
        type="button"
        className="flex min-h-6 w-full items-center justify-between gap-3 rounded-md px-1 text-left text-caption font-semibold uppercase tracking-wide text-text-muted transition-colors duration-150 hover:bg-bg-muted hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-bg-subtle"
        onClick={() => setIsExpanded((current) => !current)}
        aria-expanded={isExpanded}
      >
        <span>Inherited history</span>
        <span>{isExpanded ? 'Hide' : 'Show'}</span>
      </button>

      {isExpanded ? (
        <div className="mt-3 flex flex-col gap-2">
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
  conversationScrollRef,
  bottomAnchorRef,
}: ConversationMessageListProps) => {
  const lastReplyId = lastBranchableReplyId(messages)
  return (
    <div
      ref={conversationScrollRef}
      className="@container min-h-0 flex-1 overflow-y-auto bg-bg-default px-4 py-3"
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
              nodeId={nodeId}
              messages={inheritedMessages}
              conversationModel={conversationModel}
              errorMessage={inheritedErrorMessage}
              onRetryFailedMessage={onRetryFailedMessage}
              onDismissFailedMessage={onDismissFailedMessage}
              onBranchFollowupCreated={onBranchFollowupCreated}
              onNodeIsMerged={onNodeIsMerged}
            />

            {branchEventMessage || inheritedMessages.length > 0 ? (
              <BranchPointRow label={branchSummaryLabel} />
            ) : null}

            {messages.map((message) =>
              renderMessageRow({
                message,
                nodeId,
                isFailed: failedMessageIds.has(message.id),
                replyFailedNote: replyFailedNote?.messageId === message.id ? replyFailedNote.text : null,
                isLastReply: message.id === lastReplyId,
                conversationModel,
                onRetryFailedMessage,
                onDismissFailedMessage,
                onBranchFollowupCreated,
                onNodeIsMerged,
                onMergeActionPending,
                onMergeActionSettled,
                mergeArrivalMessageId,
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
