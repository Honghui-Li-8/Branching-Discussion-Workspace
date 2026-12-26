import { useEffect, useId, useRef, useState } from 'react'
import type { TreeMessage } from '../../types/tree'
import type { BranchFollowupBootstrap } from '../discussion-tree/hooks/useDiscussionTreeUiState'
import {
  formatCitationLabel,
  getRenderableCitations,
} from './citationMetadata'
import {
  AssistantMessageAnnotationWrapper,
  type WholeReplySelectionHandle,
} from './AssistantMessageAnnotations'
import { isPersistedMessageId } from './assistantAnnotationLogic'
import { REPLY_ALREADY_BRANCHED } from './branchFailureReason'
import { ModelMarkdown } from './ModelMarkdown'
import { DEBUG_RAW_MARKDOWN } from '../../devFlags'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'
import { cn } from '../../lib/utils'

/** How much of a reply describes its "Branch from this reply" button (A-T3e §5; A09 review L7). */
const REPLY_EXCERPT_LENGTH = 60

/**
 * The reply's opening words as plain text, for the description that tells two
 * "Branch from this reply" buttons apart without changing their visible label.
 * Markdown markers are dropped; the visible label stays A09's.
 */
const replyExcerpt = (content: string): string => {
  const text = content
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/[#>*_`~|[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= REPLY_EXCERPT_LENGTH) return text
  return `${text.slice(0, REPLY_EXCERPT_LENGTH).trimEnd()}…`
}

/**
 * A11d (A09 R1 item 16, owner 2026-10-04; r1-20, owner 2026-10-06): one
 * branch affordance per reply, hidden until the reply is hovered or holds
 * focus, on every reply, the last one too. Opacity only: never
 * `display: none` or `visibility: hidden`, so the control stays in the Tab
 * order and the accessibility tree, and focus reveals it with its ring. A
 * device without hover (touch) always shows it, since nothing there could
 * reveal it; so does any device with a touchscreen (`any-pointer: coarse`),
 * because `hover: none` describes the primary pointer only and misses a
 * touchscreen laptop (walk W2, review F16-1).
 */
const REVEAL_ON_REPLY_HOVER_OR_FOCUS =
  'opacity-0 transition-[color,background-color,opacity] duration-150 group-hover/reply:opacity-100 group-focus-within/reply:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(any-pointer:coarse)]:opacity-100'

type AssistantConversationMessageProps = {
  message: TreeMessage
  conversationModel: string
  readOnly?: boolean
  onBranchFollowupCreated?: (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => void
}

export const AssistantConversationMessage = ({
  message,
  conversationModel,
  readOnly = false,
  onBranchFollowupCreated,
}: AssistantConversationMessageProps) => {
  const citations = getRenderableCitations(message)
  const wholeReplyRef = useRef<WholeReplySelectionHandle>(null)
  // Focus target when a drag-opened follow-up menu is dismissed (A11e).
  const branchFromReplyRef = useRef<HTMLButtonElement>(null)
  const excerptId = useId()
  const alreadyBranchedId = useId()
  // FA-17: a reply with a branch from the whole of it cannot be branched from
  // as a whole again (the server refuses it). The button stays, so the reply's
  // control and its focus target do not move, but it is unavailable and says
  // why up front, instead of failing after a follow-up is typed. Branching from
  // part of the reply still works, merged branches included (owner D7).
  const [isWholeReplyBranched, setIsWholeReplyBranched] = useState(false)
  // Same gate as the annotation layer: inherited replies are read-only, and streaming or
  // optimistic replies have no persisted id to branch from.
  const canBranchFromReply =
    !readOnly && isPersistedMessageId(message.id) && !DEBUG_RAW_MARKDOWN

  useEffect(() => {
    if (!DEBUG_RAW_MARKDOWN) {
      return
    }

    console.log('[assistant-message] raw markdown branch active', {
      messageId: message.id,
      content: message.content,
    })
  }, [message.content, message.id])

  return (
    // A11d (P1.2, R1-1): the reply is the panel's main text, flat and full
    // width: no card, border or shadow.
    <div className="group/reply mb-5 flex justify-start" data-reply-id={message.id}>
      <div className="min-w-0 w-full">
        <div className="w-full text-body text-text-default" style={{ overflowWrap: 'anywhere' }}>
          {DEBUG_RAW_MARKDOWN ? (
            <div data-debug-raw-markdown="true">
              <div className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-amber-700">
                Raw markdown debug
              </div>
              <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs text-slate-700">
                {message.content}
              </pre>
            </div>
          ) : (
            <AssistantMessageAnnotationWrapper
              messageId={message.id}
              conversationModel={conversationModel}
              readOnly={readOnly}
              wholeReplyRef={wholeReplyRef}
              fallbackFocusRef={branchFromReplyRef}
              onWholeReplyBranchedChange={setIsWholeReplyBranched}
              onBranchFollowupCreated={onBranchFollowupCreated}
            >
              <ModelMarkdown content={message.content} />
            </AssistantMessageAnnotationWrapper>
          )}
        </div>

        {canBranchFromReply ? (
          <div className="mt-1 flex flex-wrap items-center justify-start gap-x-2">
            <Button
              ref={branchFromReplyRef}
              type="button"
              variant="ghost"
              size="sm"
              className={cn(
                'text-text-secondary focus-visible:ring-focus',
                REVEAL_ON_REPLY_HOVER_OR_FOCUS,
                isWholeReplyBranched && 'cursor-default hover:bg-transparent active:bg-transparent',
              )}
              aria-disabled={isWholeReplyBranched || undefined}
              aria-describedby={isWholeReplyBranched ? `${alreadyBranchedId} ${excerptId}` : excerptId}
              onClick={
                isWholeReplyBranched
                  ? undefined
                  : (event) => wholeReplyRef.current?.selectWholeReply(event.currentTarget)
              }
            >
              <ICONS.branch className="h-4 w-4" aria-hidden="true" />
              Branch from this reply
            </Button>
            {isWholeReplyBranched ? (
              <span
                id={alreadyBranchedId}
                className={cn('text-caption text-text-muted', REVEAL_ON_REPLY_HOVER_OR_FOCUS)}
              >
                {REPLY_ALREADY_BRANCHED}
              </span>
            ) : null}
            {/* Hidden, but read as the button's description: which reply it branches from. */}
            <span id={excerptId} hidden>
              {`Reply: ${replyExcerpt(message.content)}`}
            </span>
          </div>
        ) : null}

        {citations.length > 0 ? (
          // A11d (P3.4): small, quiet source notes under the reply.
          <div className="mt-2 mr-4 flex flex-col gap-1">
            {citations.map((citation, index) => (
              <div
                key={`${message.id}-${citation.messageId}-${citation.chunkIndex ?? index}`}
                className="rounded-md border border-border-default px-2.5 py-2"
              >
                <p className="m-0 text-caption font-semibold uppercase tracking-wide text-text-muted">
                  {formatCitationLabel(citation, index)}
                </p>
                <p className="mt-1 mb-0 text-caption text-text-secondary">
                  {citation.excerpt ?? `Message ${citation.messageId}`}
                </p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
