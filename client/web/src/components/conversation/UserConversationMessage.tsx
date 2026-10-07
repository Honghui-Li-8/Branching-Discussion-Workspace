import type { TreeMessage } from '../../types/tree'
import { Button } from '../ui/button'
import { COMPOSER_TEXT } from './composerState'

type UserConversationMessageProps = {
  message: TreeMessage
  isFailed: boolean
  /** C7, C9: this saved message's reply failed. For this session only (R1-15). */
  replyFailedNote?: string | null
  onRetryFailedMessage: (messageId: string) => void
  onDismissFailedMessage: (messageId: string) => void
}

// A11d (P4.9): a message on its way carries nothing of its own; the status
// line carries the stage. Only a message that was not sent says so here.
// A11d (P1.1, R1-1): the user's own words are a tinted bubble on the right,
// with no shadow, so they read apart from the flat, full-width replies.
export const UserConversationMessage = ({
  message,
  isFailed,
  replyFailedNote = null,
  onRetryFailedMessage,
  onDismissFailedMessage,
}: UserConversationMessageProps) => {
  return (
    <div className="flex justify-end">
      <div className="min-w-0 max-w-[85%]">
        <div
          className={`rounded-lg border px-3 py-2 text-body ${
            isFailed
              ? 'border-error-wash bg-error-tint text-error-strong'
              : 'border-accent-wash bg-accent-tint text-text-default'
          }`}
          style={{ overflowWrap: 'anywhere' }}
        >
          <p className="m-0 whitespace-pre-wrap">{message.content}</p>
        </div>

        {isFailed ? (
          <div className="mt-1 flex items-center justify-end gap-2">
            <p className="m-0 text-caption text-error-strong">{COMPOSER_TEXT.notSent}</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="focus-visible:ring-focus"
              onClick={() => onRetryFailedMessage(message.id)}
            >
              Retry
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="focus-visible:ring-focus"
              onClick={() => onDismissFailedMessage(message.id)}
            >
              Dismiss
            </Button>
          </div>
        ) : null}

        {replyFailedNote ? (
          <p className="mt-1 mb-0 text-right text-caption text-error-strong">{replyFailedNote}</p>
        ) : null}
      </div>
    </div>
  )
}
