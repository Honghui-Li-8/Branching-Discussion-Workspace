import { useEffect, useRef } from 'react'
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
import { ModelMarkdown } from './ModelMarkdown'
import { DEBUG_RAW_MARKDOWN } from '../../devFlags'
import { Button } from '../ui/button'
import { ICONS } from '../../lib/icons'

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
    <div className="mb-5 flex justify-start">
      <div className="min-w-0 w-full">
        <div
          className="w-full rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm leading-relaxed text-slate-700 shadow-sm"
          style={{ overflowWrap: 'anywhere' }}
        >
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
              onBranchFollowupCreated={onBranchFollowupCreated}
            >
              <ModelMarkdown content={message.content} />
            </AssistantMessageAnnotationWrapper>
          )}
        </div>

        {canBranchFromReply ? (
          <div className="mt-1 flex justify-start">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={(event) => wholeReplyRef.current?.selectWholeReply(event.currentTarget)}
            >
              <ICONS.branch className="h-4 w-4" aria-hidden="true" />
              Branch from this reply
            </Button>
          </div>
        ) : null}

        {citations.length > 0 ? (
          <div className="mt-2 mr-4 flex flex-col gap-1">
            {citations.map((citation, index) => (
              <div
                key={`${message.id}-${citation.messageId}-${citation.chunkIndex ?? index}`}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 shadow-sm"
              >
                <p className="m-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                  {formatCitationLabel(citation, index)}
                </p>
                <p className="mt-1 mb-0 text-[11px] leading-snug text-slate-600">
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
