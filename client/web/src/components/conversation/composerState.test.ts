import { describe, expect, test } from '@jest/globals'
import { MERGE_FLOW_TEXT } from '../merge/mergeFlowState'
import {
  COMPOSER_TEXT,
  deriveComposer,
  sendFailedText,
  type Composer,
  type ComposerInput,
  type ComposerStatus,
} from './composerState'

/** C3: loaded, idle, text in the box, no merge in the way. Each row changes only what its state needs. */
const IDLE_WITH_TEXT: ComposerInput = {
  hasText: true,
  isSendPending: false,
  streamPhase: 'idle',
  stageLabel: null,
  lastOutcome: null,
  failureReason: null,
  isLoadingMessages: false,
  loadError: null,
  bootstrap: null,
  mergeSend: { state: 'allowed' },
  readOnly: false,
}

const T = COMPOSER_TEXT
const STAGE = 'Generating response...'
const enabled = { state: 'enabled' } as const
const disabled = (reason: string) => ({ state: 'disabled', reason }) as const
const busy = (label: string) => ({ state: 'busy', label }) as const
const refused = (text: string) => ({ text, source: 'conversation' }) as const
const mergeRefused = (text: string) => ({ text, source: 'merge' }) as const
const progress = (text: string): ComposerStatus => ({
  text,
  severity: 'info',
  politeness: 'silent',
  placement: 'line',
  isProgress: true,
})
const onLine = (text: string, severity: ComposerStatus['severity']): ComposerStatus => ({
  text,
  severity,
  politeness: 'polite',
  placement: 'line',
  isProgress: false,
})
const inThread = (text: string, severity: ComposerStatus['severity']): ComposerStatus => ({
  text,
  severity,
  politeness: 'polite',
  placement: 'thread',
  isProgress: false,
})

// The spec's composer matrix (A11d-spec.md, "Composer state × action
// matrix"), one row per state: Send's state, what Enter or Send does instead
// of sending, and the status entry (location and politeness).
const MATRIX: Array<[string, Partial<ComposerInput>, Composer]> = [
  [
    'C0 messages loading',
    { isLoadingMessages: true },
    { send: disabled(T.loading), refusal: refused(T.loading), status: null },
  ],
  [
    'C1 load failed',
    { loadError: 'Network down.' },
    { send: disabled(T.loadFailed), refusal: refused(T.loadFailed), status: inThread(T.loadFailed, 'error') },
  ],
  ['C2 idle, empty box', { hasText: false }, { send: disabled(T.empty), refusal: null, status: null }],
  ['C3 idle, has text', {}, { send: enabled, refusal: null, status: null }],
  [
    'C4 sending (request pending)',
    { isSendPending: true, streamPhase: 'sending' },
    { send: busy(T.sendingLabel), refusal: refused(T.replyInFlight), status: progress(T.sendingLabel) },
  ],
  [
    'C4 sending (answered, before the first turn.status)',
    { streamPhase: 'sending', stageLabel: 'Loading context...' },
    { send: busy(T.sendingLabel), refusal: refused(T.replyInFlight), status: progress(T.sendingLabel) },
  ],
  [
    'C5 generating',
    { streamPhase: 'generating', stageLabel: STAGE },
    { send: disabled(T.replyInFlight), refusal: refused(T.replyInFlight), status: progress(STAGE) },
  ],
  [
    'C5 generating, empty box: still waiting on the reply, not on text',
    { streamPhase: 'generating', stageLabel: STAGE, hasText: false },
    { send: disabled(T.replyInFlight), refusal: refused(T.replyInFlight), status: progress(STAGE) },
  ],
  [
    'C6 send failed, nothing saved',
    { streamPhase: 'error', lastOutcome: 'send_failed', failureReason: 'Network down.' },
    { send: enabled, refusal: null, status: onLine(sendFailedText('Network down.'), 'error') },
  ],
  [
    'C6 send failed, empty box',
    { streamPhase: 'error', lastOutcome: 'send_failed', failureReason: 'Network down.', hasText: false },
    { send: disabled(T.empty), refusal: null, status: onLine(sendFailedText('Network down.'), 'error') },
  ],
  [
    'C7 reply failed, message saved',
    { streamPhase: 'error', lastOutcome: 'reply_failed', failureReason: 'Assistant generation failed.' },
    { send: enabled, refusal: null, status: inThread(T.replyFailed, 'error') },
  ],
  [
    'C8 bootstrap pending (before the first turn.status)',
    { bootstrap: 'live', streamPhase: 'sending', stageLabel: 'Loading context...', hasText: false },
    { send: disabled(T.replyInFlight), refusal: refused(T.replyInFlight), status: progress('Loading context...') },
  ],
  [
    'C8 bootstrap pending, generating, text typed meanwhile',
    { bootstrap: 'live', streamPhase: 'generating', stageLabel: STAGE },
    { send: disabled(T.replyInFlight), refusal: refused(T.replyInFlight), status: progress(STAGE) },
  ],
  [
    'C9 bootstrap failed, follow-up saved',
    { bootstrap: 'saved', streamPhase: 'error', lastOutcome: 'reply_failed', failureReason: 'Assistant generation failed.' },
    { send: enabled, refusal: null, status: inThread(T.replyFailed, 'error') },
  ],
  [
    'C10 bootstrap failed, nothing saved',
    { bootstrap: 'failed', streamPhase: 'error', lastOutcome: 'send_failed', failureReason: 'Follow-up generation failed.' },
    { send: enabled, refusal: null, status: onLine(sendFailedText('Follow-up generation failed.'), 'error') },
  ],
  [
    'C11 merge blocks sends (generating a proposal)',
    { mergeSend: { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedGenerating } },
    {
      send: disabled(MERGE_FLOW_TEXT.sendBlockedGenerating),
      refusal: mergeRefused(MERGE_FLOW_TEXT.sendBlockedGenerating),
      status: null,
    },
  ],
  [
    'C12 read-only (merged)',
    { readOnly: true, mergeSend: { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedMerged } },
    {
      send: disabled(MERGE_FLOW_TEXT.sendBlockedMerged),
      refusal: mergeRefused(MERGE_FLOW_TEXT.sendBlockedMerged),
      status: null,
    },
  ],
  [
    'C13 stream lost',
    { streamPhase: 'error', lastOutcome: 'stream_lost', failureReason: T.streamLost },
    { send: enabled, refusal: null, status: onLine(T.streamLost, 'info') },
  ],
  [
    'C5 → C3: the reply finished; announced, and the thread shows it',
    { streamPhase: 'done' },
    { send: enabled, refusal: null, status: inThread(T.replyReady, 'info') },
  ],
]

describe('deriveComposer: the composer matrix (A11d spec, C0–C13)', () => {
  test.each(MATRIX)('%s', (_name, overrides, expected) => {
    expect(deriveComposer({ ...IDLE_WITH_TEXT, ...overrides })).toEqual(expected)
  })
})

describe('deriveComposer: C11 wraps the state underneath', () => {
  const pending = { state: 'blocked', reason: MERGE_FLOW_TEXT.sendBlockedPending } as const

  test('over C3: Send waits with the merge reason, and the refusal is the merge flow’s', () => {
    expect(deriveComposer({ ...IDLE_WITH_TEXT, mergeSend: pending })).toEqual({
      send: disabled(MERGE_FLOW_TEXT.sendBlockedPending),
      refusal: mergeRefused(MERGE_FLOW_TEXT.sendBlockedPending),
      status: null,
    })
  })

  test('over C5: the merge reason wins Send and the refusal; the reply’s progress stays on the line', () => {
    expect(
      deriveComposer({ ...IDLE_WITH_TEXT, streamPhase: 'generating', stageLabel: STAGE, mergeSend: pending }),
    ).toEqual({
      send: disabled(MERGE_FLOW_TEXT.sendBlockedPending),
      refusal: mergeRefused(MERGE_FLOW_TEXT.sendBlockedPending),
      status: progress(STAGE),
    })
  })
})

describe('deriveComposer: rules the matrix implies', () => {
  test('one refusal for Enter and Send, present exactly where Send cannot act and is not waiting for text (review M9)', () => {
    for (const [, overrides] of MATRIX) {
      const composer = deriveComposer({ ...IDLE_WITH_TEXT, ...overrides })
      const waitsForText = composer.send.state === 'disabled' && composer.send.reason === T.empty
      expect(composer.refusal === null).toBe(composer.send.state === 'enabled' || waitsForText)
    }
  })

  test('progress is never announced; outcomes are, politely', () => {
    for (const [, overrides] of MATRIX) {
      const { status } = deriveComposer({ ...IDLE_WITH_TEXT, ...overrides })
      if (!status) continue
      expect(status.politeness).toBe(status.isProgress ? 'silent' : 'polite')
    }
  })

  test('a failure without a reason still says the message was not sent', () => {
    expect(deriveComposer({ ...IDLE_WITH_TEXT, streamPhase: 'error', lastOutcome: 'send_failed' }).status?.text).toBe(
      T.sendFailed,
    )
  })

  test('a failed bootstrap says nothing once a later send of the user’s has replied (its outcome was cleared)', () => {
    for (const bootstrap of ['saved', 'failed'] as const) {
      expect(deriveComposer({ ...IDLE_WITH_TEXT, bootstrap, streamPhase: 'done', lastOutcome: null }).status).toEqual(
        inThread(T.replyReady, 'info'),
      )
    }
  })

  test('a new send clears the last outcome: C4 shows progress, not the old failure', () => {
    expect(
      deriveComposer({ ...IDLE_WITH_TEXT, isSendPending: true, streamPhase: 'sending', lastOutcome: null }).status,
    ).toEqual(progress(T.sendingLabel))
  })
})
