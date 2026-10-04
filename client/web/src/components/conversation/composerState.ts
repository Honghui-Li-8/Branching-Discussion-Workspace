// A11d — the composer as one pure function. The panel, the composer and the
// conversation status line render from what it returns, so the spec's
// composer state × action matrix (A11d-spec.md, C0–C13) is executable: its
// table test is the matrix. The shape follows A11c's `merge/mergeFlowState.ts`.
// Rules are checked in the spec's order and the first match wins; the merge
// refusal comes first, as the panel's send handler orders it.

import type { ConversationStreamPhase } from '../discussion-tree/hooks/conversationStreamState'
import type { ConversationTurnOutcome } from '../discussion-tree/hooks/useNodeConversation'
import type { MergeControl, MergeSendGate } from '../merge/mergeFlowState'

/**
 * The branch bootstrap this panel opened with:
 * - `live`: its reply is still being written (C8);
 * - `failed`: it failed and the server saved nothing, so its follow-up stands as "Not sent" (C10);
 * - `saved`: it failed after the server saved the follow-up (C9).
 * Null when there is none, or it completed, or the user dismissed or retried it.
 * Only `live` decides anything here: C9 and C10 behave as C7 and C6 through
 * `lastOutcome`, which the hook derives for the bootstrap's turn and clears on
 * the next send, so a later reply never shows the bootstrap's failure.
 */
export type ComposerBootstrap = 'live' | 'failed' | 'saved' | null

export type ComposerInput = {
  /** The box holds text once trimmed. */
  hasText: boolean
  /** The send request has not been answered yet. */
  isSendPending: boolean
  streamPhase: ConversationStreamPhase
  /** The stream's stage label while a reply is written ("Generating response..."). */
  stageLabel: string | null
  lastOutcome: ConversationTurnOutcome | null
  /** Why the last send or reply failed, as the hook reports it. */
  failureReason: string | null
  isLoadingMessages: boolean
  loadError: string | null
  bootstrap: ComposerBootstrap
  /** A11c's `mergeFlow.send`: consumed, never re-derived. */
  mergeSend: MergeSendGate
  /** Merged (C12): no composer. The merge flow's read-only banner owns the line. */
  readOnly: boolean
}

/**
 * Send. Never natively disabled: `disabled` and `busy` render as
 * `aria-disabled` (busy also `aria-busy`), the reason linked as Send's
 * description, and activation runs `refusal`. Busy keeps the visible label
 * "Send"; `label` is the busy text the status line carries (R1-9).
 */
export type ComposerSend = Exclude<MergeControl, { state: 'absent' }>

/**
 * What activating Send, or Enter in the box, does instead of sending:
 * announced assertively, once per activation. `merge` refusals are A11c's and
 * go through the merge regions; the conversation regions never carry them.
 */
export type ComposerRefusal = { text: string; source: 'conversation' | 'merge' }

/**
 * The conversation's status entry. `line`: shown on the panel's status line,
 * which is never itself live; `thread`: the thread already shows it (the
 * reply, the note under the saved message, the list's load error), so it is
 * only announced. `polite` entries are announced when they appear, and only
 * while the user is in the conversation; progress is silent and carries the
 * elapsed time.
 */
export type ComposerStatus = {
  text: string
  severity: 'info' | 'error'
  politeness: 'silent' | 'polite'
  placement: 'line' | 'thread'
  isProgress: boolean
}

export type Composer = {
  send: ComposerSend
  refusal: ComposerRefusal | null
  status: ComposerStatus | null
}

/** Draft copy, every string marked for the owner at R1 (R1-4, R1-10). */
export const COMPOSER_TEXT = {
  loading: 'Loading conversation…',
  loadFailed: "Conversation didn't load.",
  empty: 'Type a message first.',
  sendingLabel: 'Sending…',
  replyInFlight: 'Available when the reply finishes.',
  generating: 'Generating response…',
  notSent: 'Not sent',
  sendFailed: "Couldn't send.",
  replyFailed: 'Message saved. The reply failed.',
  replyReady: 'Reply ready',
  streamLost: 'Reply status unknown.',
} as const

/** "Couldn't send: <reason>" for C6 and C10; the reason names credits, rate limits or the network. */
export const sendFailedText = (reason: string | null) =>
  reason ? `Couldn't send: ${reason}` : COMPOSER_TEXT.sendFailed

const ENABLED: ComposerSend = { state: 'enabled' }
const disabled = (reason: string): ComposerSend => ({ state: 'disabled', reason })
const refuse = (text: string): ComposerRefusal => ({ text, source: 'conversation' })

/** A reply is being written for a send of this panel's (C4, C5), not a branch bootstrap's (C8). */
const isOwnTurnInFlight = (input: ComposerInput) =>
  input.isSendPending || input.streamPhase === 'sending' || input.streamPhase === 'generating'

const deriveSendAndRefusal = (input: ComposerInput): Pick<Composer, 'send' | 'refusal'> => {
  // C11 (and C12, which the merge flow also blocks): the merge reason wins.
  if (input.mergeSend.state === 'blocked') {
    return { send: disabled(input.mergeSend.reason), refusal: { text: input.mergeSend.reason, source: 'merge' } }
  }
  // C0
  if (input.isLoadingMessages) return { send: disabled(COMPOSER_TEXT.loading), refusal: refuse(COMPOSER_TEXT.loading) }
  // C1
  if (input.loadError !== null) return { send: disabled(COMPOSER_TEXT.loadFailed), refusal: refuse(COMPOSER_TEXT.loadFailed) }
  // C8: the follow-up was sent by the branch menu, so Send is waiting, not busy.
  if (input.bootstrap === 'live') {
    return { send: disabled(COMPOSER_TEXT.replyInFlight), refusal: refuse(COMPOSER_TEXT.replyInFlight) }
  }
  // C4: this panel's send is on its way.
  if (input.isSendPending || input.streamPhase === 'sending') {
    return { send: { state: 'busy', label: COMPOSER_TEXT.sendingLabel }, refusal: refuse(COMPOSER_TEXT.replyInFlight) }
  }
  // C5
  if (input.streamPhase === 'generating') {
    return { send: disabled(COMPOSER_TEXT.replyInFlight), refusal: refuse(COMPOSER_TEXT.replyInFlight) }
  }
  // C2: nothing to send, and nothing to announce.
  if (!input.hasText) return { send: disabled(COMPOSER_TEXT.empty), refusal: null }
  // C3, and C6, C7, C9, C10, C13 with text.
  return { send: ENABLED, refusal: null }
}

const deriveStatus = (input: ComposerInput): ComposerStatus | null => {
  // C12: the merge flow's read-only banner. C0: the list says it is loading.
  if (input.readOnly || input.isLoadingMessages) return null
  // C1: the list shows the error (and its Retry); announced once.
  if (input.loadError !== null) {
    return { text: COMPOSER_TEXT.loadFailed, severity: 'error', politeness: 'polite', placement: 'thread', isProgress: false }
  }
  // C4, C5, C8: visible and silent.
  if (input.bootstrap === 'live' || isOwnTurnInFlight(input)) {
    const isSending = input.bootstrap !== 'live' && (input.isSendPending || input.streamPhase === 'sending')
    return {
      text: isSending ? COMPOSER_TEXT.sendingLabel : (input.stageLabel ?? COMPOSER_TEXT.generating),
      severity: 'info',
      politeness: 'silent',
      placement: 'line',
      isProgress: true,
    }
  }
  // C13
  if (input.lastOutcome === 'stream_lost') {
    return { text: COMPOSER_TEXT.streamLost, severity: 'info', politeness: 'polite', placement: 'line', isProgress: false }
  }
  // C7, C9: the note under the saved message says it.
  if (input.lastOutcome === 'reply_failed') {
    return { text: COMPOSER_TEXT.replyFailed, severity: 'error', politeness: 'polite', placement: 'thread', isProgress: false }
  }
  // C6, C10: "Not sent" on the message, the reason on the line.
  if (input.lastOutcome === 'send_failed') {
    return {
      text: sendFailedText(input.failureReason),
      severity: 'error',
      politeness: 'polite',
      placement: 'line',
      isProgress: false,
    }
  }
  // C5 → C2/C3: the reply is in the thread; announced only.
  if (input.streamPhase === 'done') {
    return { text: COMPOSER_TEXT.replyReady, severity: 'info', politeness: 'polite', placement: 'thread', isProgress: false }
  }
  return null
}

export const deriveComposer = (input: ComposerInput): Composer => ({
  ...deriveSendAndRefusal(input),
  status: deriveStatus(input),
})
