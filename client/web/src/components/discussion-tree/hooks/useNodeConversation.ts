import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useAuth } from '../../useAuth'
import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'
import { parseMessageMetadata } from '@branching/shared/metadata'
import { trpc } from '../../../trpc'
import type { TreeMessage } from '../../../types/tree'
import { DEBUG_RAW_MARKDOWN } from '../../../devFlags'
import { invalidateMessagesByNode } from './mutationInvalidation'
import { apiBaseUrl } from '../../../lib/env'
import type { BranchFollowupBootstrap } from './useDiscussionTreeUiState'
import {
  conversationStreamReducer,
  type ConversationStreamPhase,
  getConversationStreamStatusLabel,
  initialConversationStreamState,
  parseConversationStreamEvent,
  type TurnStage,
} from './conversationStreamState'

type RouterOutputs = inferRouterOutputs<AppRouter>
type NodeMessage = RouterOutputs['messagesByNode'][number]

const STREAM_COMPLETE_FALLBACK_MS = 750
const STREAM_POSTPROCESS_WINDOW_MS = 15_000
/**
 * How long a turn in flight may go without a stream event before it is ended
 * as lost (C13, review F2). The server's heartbeats are SSE comments, which
 * never reach script, so a turn whose generator died (a restart mid-reply)
 * looks like an open, or endlessly reconnecting, silent stream. Above the
 * longest expected gap between stage events; the value is the owner's at R1.
 */
export const STREAM_SILENCE_TIMEOUT_MS = 120_000
/** The reducer's error text for a turn whose stream closed for good before it ended (C13; draft copy, R1-4/R1-10). */
export const STREAM_LOST_MESSAGE = 'Reply status unknown.'

const loggedUnknownMessageRoles = new Set<string>()

const mapMessageRoleToTreeRole = (role: NodeMessage['role']): TreeMessage['role'] => {
  switch (role) {
    case 'user':
      return 'user'
    case 'assistant':
      return 'assistant'
    case 'system':
      return 'assistant'
    default: {
      const rawRole = role as string
      if (!loggedUnknownMessageRoles.has(rawRole)) {
        loggedUnknownMessageRoles.add(rawRole)
        console.warn('[node-conversation] Unknown message role received from API.', {
          role: rawRole,
        })
      }
      const _exhaustiveCheck: never = role
      void _exhaustiveCheck
      return 'assistant'
    }
  }
}

const createIdempotencyKey = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }

  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const upsertNodeMessage = (
  current: NodeMessage[] | undefined,
  incomingMessage: NodeMessage,
): NodeMessage[] => {
  if (!current || current.length === 0) {
    return [incomingMessage]
  }

  if (current.some((message) => message.id === incomingMessage.id)) {
    return current
  }

  return [...current, incomingMessage]
}

type UseNodeConversationParams = {
  nodeId: string | null
  canSendMessages: boolean
  conversationModel: string
  branchFollowupBootstrap?: BranchFollowupBootstrap | null
}

type MessageUpdatePatch = {
  role?: NodeMessage['role']
  content?: string
}

type PendingMessage = {
  id: string
  role: 'user'
  content: string
  status: 'pending' | 'failed'
  /**
   * Minted on the message's first send and reused by every retry, so the
   * server's replay answers a retry with the turn it already made. Null
   * until the first send (a bootstrap overlay never had one).
   */
  idempotencyKey: string | null
  /** The one fresh key a `CONFLICT` answer allows has been used. */
  hasRemintedKey?: boolean
}

/**
 * How the last turn ended, when it did not end with a reply:
 * - `send_failed`: the send failed before the server saved the message (C6, C10);
 * - `reply_failed`: the message was saved and its reply failed (C7, C9);
 * - `stream_lost`: the reply stream closed for good before the turn ended
 *   (C13), until the refetched thread shows that turn's reply.
 */
export type ConversationTurnOutcome = 'send_failed' | 'reply_failed' | 'stream_lost'

/**
 * The branch bootstrap's follow-up as the thread shows it: `live` while its
 * reply is written (C8), `failed` while it stands as "Not sent" (C10),
 * `saved` when it failed after the server saved the follow-up (C9); null when
 * there is none, it completed, or the user dismissed or retried it.
 */
export type BranchBootstrapState = 'live' | 'failed' | 'saved' | null

type UseNodeConversationResult = {
  messages: TreeMessage[]
  pendingMessageIds: Set<string>
  failedMessageIds: Set<string>
  isLoadingMessages: boolean
  isSendingMessage: boolean
  isUpdatingMessage: boolean
  isDeletingMessage: boolean
  isGeneratingResponse: boolean
  streamPhase: ConversationStreamPhase
  streamStage: TurnStage | null
  streamStatusLabel: string | null
  messagesLoadError: string | null
  messageSendError: string | null
  messageUpdateError: string | null
  messageDeleteError: string | null
  sendMessage: (text: string) => boolean
  updateMessage: (messageId: string, patch: MessageUpdatePatch) => boolean
  deleteMessage: (messageId: string) => boolean
  retryFailedMessage: (messageId: string) => boolean
  dismissFailedMessage: (messageId: string) => void
  /** Refetches the node's messages (a failed load's Retry, A11d/5). */
  refetchMessages: () => void
  lastOutcome: ConversationTurnOutcome | null
  bootstrapState: BranchBootstrapState
}

/**
 * Loads and writes node discussion messages via tRPC.
 * Uses conversationSend + SSE stream events for progressive status/output updates.
 *
 * Contract: one instance per node and branch-bootstrap turn. The panel is
 * keyed on both (`DiscussionTreeView.tsx`), so `nodeId` and the bootstrap's
 * identity never change inside an instance; only the bootstrap's polled
 * status does. StrictMode-safe: the bootstrap stream lives in an effect whose
 * cleanup closes it, so the development double mount reconnects; reducer
 * binding is idempotent on reducer state, not on a ref; and the follow-up
 * overlay is derived during render. No effect calls a state setter.
 *
 * Known gap, development only (review F12): a Fast Refresh during a normal
 * send's reply runs the unmount cleanup, which closes that turn's stream and
 * its silence bound; only the bootstrap stream has an effect that reconnects,
 * so the composer waits until the node changes or the page reloads.
 */
export const useNodeConversation = ({
  nodeId,
  canSendMessages,
  conversationModel,
  branchFollowupBootstrap = null,
}: UseNodeConversationParams) => {
  const utils = trpc.useUtils()
  const { refreshBalance } = useAuth()
  const [pendingMessages, setPendingMessages] = useState<PendingMessage[]>([])
  // What the user did with the bootstrap's follow-up overlay; set only in
  // event handlers. Either one retires the overlay for this instance.
  const [overlayDisposition, setOverlayDisposition] = useState<'dismissed' | 'retried' | null>(null)
  // How the last turn this instance sent or streamed ended; set only in send
  // callbacks and stream listeners. A bootstrap's own failure is derived below.
  const [turnOutcome, setTurnOutcome] = useState<ConversationTurnOutcome | null>(null)
  // The turn whose stream was lost (C13), set with that outcome: once the
  // refetch shows its reply, its status is known again (review F13).
  const [lostTurnId, setLostTurnId] = useState<string | null>(null)
  const [streamState, dispatchStreamAction] = useReducer(
    conversationStreamReducer,
    initialConversationStreamState,
  )
  const streamStateRef = useRef(streamState)
  const streamSourceRef = useRef<EventSource | null>(null)
  const streamTurnIdRef = useRef<string | null>(null)
  const streamAuthorUserIdRef = useRef<string | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  // Set synchronously when a send is queued and cleared when it settles: the
  // render-time `isPending` is stale for a second activation in the same tick.
  const sendInFlightRef = useRef(false)
  const postprocessWindowTimerRef = useRef<number | null>(null)
  // The open stream's silence bound (STREAM_SILENCE_TIMEOUT_MS), re-armed by every event.
  const silenceTimerRef = useRef<number | null>(null)

  const messagesQuery = trpc.messagesByNode.useQuery(
    { nodeId: nodeId ?? '' },
    { enabled: Boolean(nodeId) },
  )
  const branchFollowupStatusQuery = trpc.branchFollowupStatus.useQuery(
    { turnId: branchFollowupBootstrap?.turnId ?? '' },
    {
      enabled: Boolean(branchFollowupBootstrap?.turnId),
      refetchInterval: (query) => {
        const data = query.state.data
        if (!branchFollowupBootstrap) {
          return false
        }

        return !data || data.status === 'pending' || data.status === 'processing'
          ? 1000
          : false
      },
      refetchOnWindowFocus: false,
    },
  )

  useEffect(() => {
    if (
      !nodeId ||
      !messagesQuery.data ||
      !DEBUG_RAW_MARKDOWN
    ) {
      return
    }

    console.log('[node-conversation] fetched messages', {
      nodeId,
      messages: messagesQuery.data.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
      })),
    })
  }, [messagesQuery.data, nodeId])

  // Keyed on `utils` (memoised per query client), not `utils.messagesByNode`:
  // each property read through the utils proxy is a new object, which would
  // give these callbacks, and the bootstrap stream effect, a new identity on
  // every render.
  const invalidateNodeMessages = useCallback(async (targetNodeId: string) => {
    await invalidateMessagesByNode(utils.messagesByNode.invalidate, targetNodeId)
  }, [utils])

  const clearStreamTimers = () => {
    if (fallbackTimerRef.current === null) {
      // no-op
    } else {
      window.clearTimeout(fallbackTimerRef.current)
      fallbackTimerRef.current = null
    }

    if (postprocessWindowTimerRef.current !== null) {
      window.clearTimeout(postprocessWindowTimerRef.current)
      postprocessWindowTimerRef.current = null
    }

    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
    }
  }

  /** Closes the open turn stream; with `onlyTurnId`, only when that turn's stream is the open one. */
  const closeTurnStream = useCallback((onlyTurnId?: string) => {
    if (onlyTurnId !== undefined && streamTurnIdRef.current !== onlyTurnId) {
      return
    }
    clearStreamTimers()
    if (!streamSourceRef.current) {
      streamTurnIdRef.current = null
      return
    }

    streamSourceRef.current.close()
    streamSourceRef.current = null
    streamTurnIdRef.current = null
  }, [])

  const connectTurnStream = useCallback((turnId: string) => {
    if (streamTurnIdRef.current === turnId && streamSourceRef.current) {
      return
    }

    closeTurnStream()

    const streamUrl = `${apiBaseUrl}/chat/turns/${encodeURIComponent(turnId)}/stream`
    const source = new EventSource(streamUrl, { withCredentials: true })
    streamSourceRef.current = source
    streamTurnIdRef.current = turnId

    // The stream lost for good (C13): a turn still in flight is ended as lost
    // and the thread refetched, which shows the reply if it was saved.
    const endLostTurn = () => {
      if (streamSourceRef.current !== source) {
        return
      }
      const latestState = streamStateRef.current
      if (latestState.phase !== 'sending' && latestState.phase !== 'generating') {
        return
      }

      closeTurnStream()
      dispatchStreamAction({ type: 'sendFailed', errorMessage: STREAM_LOST_MESSAGE })
      setTurnOutcome('stream_lost')
      setLostTurnId(turnId)
      if (nodeId) {
        void invalidateNodeMessages(nodeId)
      }
    }

    // Bounded wait (review F2): silence for STREAM_SILENCE_TIMEOUT_MS while
    // the turn is in flight, open or reconnecting, ends it as lost.
    const armSilenceTimer = () => {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current)
      }
      silenceTimerRef.current = window.setTimeout(() => {
        silenceTimerRef.current = null
        endLostTurn()
      }, STREAM_SILENCE_TIMEOUT_MS)
    }
    armSilenceTimer()

    const bindEvent = (
      eventType:
        | 'turn.started'
        | 'turn.status'
        | 'token.delta'
        | 'message.completed'
        | 'turn.error'
        | 'summary.completed'
        | 'summary.failed',
    ) => {
      source.addEventListener(eventType, (event) => {
        if (!(event instanceof MessageEvent)) {
          return
        }

        const parsedEvent = parseConversationStreamEvent(event.data)
        if (!parsedEvent) {
          return
        }

        if (streamSourceRef.current === source) {
          armSilenceTimer()
        }

        if (parsedEvent.type === 'message.completed' && nodeId) {
          utils.messagesByNode.setData({ nodeId }, (current) => {
            const fallbackAuthorUserId = current?.find((message) =>
              message.role === 'user' || message.role === 'assistant'
            )?.authorUserId ?? null
            const authorUserId = streamAuthorUserIdRef.current ?? fallbackAuthorUserId
            if (!authorUserId) {
              return current
            }

            return upsertNodeMessage(current, {
              id: parsedEvent.payload.messageId,
              authorUserId,
              nodeId,
              turnId: parsedEvent.turnId,
              role: 'assistant',
              content: parsedEvent.payload.content,
              createdAt: parsedEvent.ts,
            })
          })

          void invalidateNodeMessages(nodeId)
        }

        // The reducer reaching `done` or `error` for a bootstrap turn is what
        // retires its follow-up overlay (derived below), in this same render.
        dispatchStreamAction({
          type: 'eventReceived',
          event: parsedEvent,
        })

        if (parsedEvent.type === 'turn.error') {
          setTurnOutcome('reply_failed')
        }

        if (
          parsedEvent.type === 'turn.error' ||
          parsedEvent.type === 'summary.completed' ||
          (parsedEvent.type === 'summary.failed' && parsedEvent.payload.terminal)
        ) {
          closeTurnStream()
        }
      })
    }

    bindEvent('turn.started')
    bindEvent('turn.status')
    bindEvent('token.delta')
    bindEvent('message.completed')
    bindEvent('turn.error')
    bindEvent('summary.completed')
    bindEvent('summary.failed')

    // A source that will reconnect by itself reports `error` while CONNECTING
    // and is left alone (the silence bound still runs); only CLOSED (a non-2xx
    // answer, for one) is final. A closed source is closed here even when its
    // turn has already ended.
    source.addEventListener('error', () => {
      if (source.readyState !== EventSource.CLOSED || streamSourceRef.current !== source) {
        return
      }

      endLostTurn()
      closeTurnStream()
    })
  }, [
    closeTurnStream,
    invalidateNodeMessages,
    nodeId,
    utils,
  ])

  useEffect(() => {
    streamStateRef.current = streamState
  }, [streamState])

  useEffect(
    () => () => {
      closeTurnStream()
    },
    [closeTurnStream],
  )

  const resolvedBranchFollowupBootstrap = useMemo(() => {
    if (!branchFollowupBootstrap) {
      return null
    }

    return {
      ...branchFollowupBootstrap,
      status: branchFollowupStatusQuery.data?.status ?? branchFollowupBootstrap.status,
      userFollowupMessageId:
        branchFollowupStatusQuery.data?.userFollowupMessageId
        ?? branchFollowupBootstrap.userFollowupMessageId,
    }
  }, [branchFollowupBootstrap, branchFollowupStatusQuery.data])
  const bootstrapTurnId = resolvedBranchFollowupBootstrap?.turnId ?? null
  const bootstrapStatus = resolvedBranchFollowupBootstrap?.status ?? null
  const bootstrapFailureMessage =
    branchFollowupStatusQuery.data?.error ?? 'Follow-up generation failed.'
  const isBootstrapLive = bootstrapStatus === 'pending' || bootstrapStatus === 'processing'

  // (a) The bootstrap's stream: open while its status is live, closed by the
  // cleanup. A StrictMode remount, or the status leaving `pending`/`processing`,
  // runs the cleanup; the remount then connects again. The cleanup closes only
  // the bootstrap's own stream, never a later send's.
  useEffect(() => {
    if (!nodeId || !bootstrapTurnId || !isBootstrapLive) {
      return
    }

    connectTurnStream(bootstrapTurnId)
    return () => {
      closeTurnStream(bootstrapTurnId)
    }
  }, [bootstrapTurnId, closeTurnStream, connectTurnStream, isBootstrapLive, nodeId])

  // (b) Reducer binding, idempotent on reducer state. The reducer is the
  // bootstrap's while it is untouched (`idle`, no turn) or bound to the
  // bootstrap's turn; once a send of the user's has taken it, the bootstrap
  // never takes it back. A status change never re-dispatches `sendRequested`,
  // which would clear the streamed draft. Dispatches only: this synchronises
  // the reducer with the server's polled turn status.
  useEffect(() => {
    if (!bootstrapTurnId || !bootstrapStatus) {
      return
    }

    const isUntouched = streamState.phase === 'idle' && streamState.turnId === null
    const isBootstrapInFlight =
      streamState.turnId === bootstrapTurnId &&
      (streamState.phase === 'sending' || streamState.phase === 'generating')

    if (isBootstrapLive) {
      if (isUntouched) {
        dispatchStreamAction({ type: 'sendRequested' })
        dispatchStreamAction({ type: 'turnBound', turnId: bootstrapTurnId })
      }
      return
    }

    if (bootstrapStatus === 'failed' && (isUntouched || isBootstrapInFlight)) {
      if (isUntouched) {
        dispatchStreamAction({ type: 'turnBound', turnId: bootstrapTurnId })
      }
      dispatchStreamAction({ type: 'sendFailed', errorMessage: bootstrapFailureMessage })
      return
    }

    // Completed while the reducer still waits on the stream (the poll can
    // see the end before the stream's last event, and (a) closes the stream
    // when the status stops being live): end the turn; the refetch in (c)
    // brings the reply.
    if (bootstrapStatus === 'completed' && isBootstrapInFlight) {
      dispatchStreamAction({ type: 'sendCompleted' })
    }
  }, [
    bootstrapFailureMessage,
    bootstrapStatus,
    bootstrapTurnId,
    isBootstrapLive,
    streamState.phase,
    streamState.turnId,
  ])

  // (c) The thread follows the bootstrap: each status it reaches (the first
  // live one, completion, failure) refetches the node's messages. Idempotent.
  useEffect(() => {
    if (!nodeId || !bootstrapTurnId || !bootstrapStatus) {
      return
    }

    void invalidateNodeMessages(nodeId)
  }, [bootstrapStatus, bootstrapTurnId, invalidateNodeMessages, nodeId])

  // The follow-up overlay, derived. Pending while the bootstrap is live and
  // the reducer has not ended its turn (so `message.completed` retires it in
  // the same render that upserts the reply, with no status poll in between).
  // Failed only when the server saved nothing (C10); a follow-up the server
  // saved shows as the saved message instead, and is never re-sent. Gone once
  // the user dismissed or retried it. The saved copy is hidden only while the
  // overlay stands in for it.
  const bootstrapOverlayId = bootstrapTurnId ? `branch-followup:${bootstrapTurnId}` : null
  const hasReducerEndedBootstrap =
    bootstrapTurnId !== null &&
    streamState.turnId === bootstrapTurnId &&
    (streamState.phase === 'done' || streamState.phase === 'error')
  const bootstrapOverlay = useMemo<PendingMessage | null>(() => {
    if (!resolvedBranchFollowupBootstrap || !bootstrapOverlayId || overlayDisposition !== null) {
      return null
    }

    const overlay = {
      id: bootstrapOverlayId,
      role: 'user' as const,
      content: resolvedBranchFollowupBootstrap.text,
      idempotencyKey: null,
    }
    if (isBootstrapLive && !hasReducerEndedBootstrap) {
      return { ...overlay, status: 'pending' }
    }
    if (
      resolvedBranchFollowupBootstrap.status === 'failed' &&
      !resolvedBranchFollowupBootstrap.userFollowupMessageId
    ) {
      return { ...overlay, status: 'failed' }
    }
    return null
  }, [
    bootstrapOverlayId,
    hasReducerEndedBootstrap,
    isBootstrapLive,
    overlayDisposition,
    resolvedBranchFollowupBootstrap,
  ])
  const hiddenPersistedMessageId = bootstrapOverlay
    ? (resolvedBranchFollowupBootstrap?.userFollowupMessageId ?? null)
    : null

  const conversationSendMutation = trpc.conversationSend.useMutation()

  const updateMessageMutation = trpc.messageUpdate.useMutation({
    onMutate: () => ({
      targetNodeId: nodeId,
    }),
    onSuccess: async (_updatedMessage, _input, context) => {
      if (!context?.targetNodeId) {
        return
      }

      await invalidateNodeMessages(context.targetNodeId)
    },
  })
  const deleteMessageMutation = trpc.messageDelete.useMutation({
    onMutate: () => ({
      targetNodeId: nodeId,
    }),
    onSuccess: async (_deletedMessage, _input, context) => {
      if (!context?.targetNodeId) {
        return
      }

      await invalidateNodeMessages(context.targetNodeId)
    },
  })

  const persistedMessages = useMemo<TreeMessage[]>(
    () =>
      (messagesQuery.data ?? [])
        .filter((message) => message.id !== hiddenPersistedMessageId)
        .map((message) => ({
          id: message.id,
          role: mapMessageRoleToTreeRole(message.role),
          content: message.content,
          metadata: parseMessageMetadata(message.metadata),
        })),
    [hiddenPersistedMessageId, messagesQuery.data],
  )

  // The bootstrap's overlay comes first: it was sent before anything queued here.
  const localMessages = useMemo<PendingMessage[]>(
    () => (bootstrapOverlay ? [bootstrapOverlay, ...pendingMessages] : pendingMessages),
    [bootstrapOverlay, pendingMessages],
  )

  const messages = useMemo<TreeMessage[]>(() => {
    const localPendingMessages = localMessages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
    }))

    const activeStreamingDraft =
      streamState.assistantDraft.length > 0
        ? [{
            id: `stream-${streamState.turnId ?? 'draft'}`,
            role: 'assistant' as const,
            content: streamState.assistantDraft,
          }]
        : []

    return [...persistedMessages, ...localPendingMessages, ...activeStreamingDraft]
  }, [localMessages, persistedMessages, streamState.assistantDraft, streamState.turnId])

  const pendingMessageIds = useMemo(
    () =>
      new Set(
        localMessages
          .filter((message) => message.status === 'pending')
          .map((message) => message.id),
      ),
    [localMessages],
  )
  const failedMessageIds = useMemo(
    () =>
      new Set(
        localMessages
          .filter((message) => message.status === 'failed')
          .map((message) => message.id),
      ),
    [localMessages],
  )

  // One refusal for every path that sends (Send, Enter, Retry): a send while
  // a reply is in flight would reset the reducer, dropping that reply's draft,
  // and close its stream (P4.3, review F1).
  const isReplyInFlight =
    streamState.phase === 'sending' ||
    streamState.phase === 'generating' ||
    bootstrapOverlay?.status === 'pending'

  const queueMessage = (pendingMessage: PendingMessage): boolean => {
    if (
      !nodeId ||
      !canSendMessages ||
      sendInFlightRef.current ||
      conversationSendMutation.isPending ||
      isReplyInFlight
    ) {
      return false
    }
    sendInFlightRef.current = true
    setTurnOutcome(null)

    const queuedMessage: PendingMessage = {
      ...pendingMessage,
      status: 'pending',
      idempotencyKey: pendingMessage.idempotencyKey ?? createIdempotencyKey(),
    }
    const storeMessage = (patch: Partial<PendingMessage>) =>
      setPendingMessages((current) =>
        current.map((message) =>
          message.id === queuedMessage.id ? { ...message, ...patch } : message,
        ),
      )
    setPendingMessages((current) =>
      current.some((message) => message.id === queuedMessage.id)
        ? current.map((message) =>
            message.id === queuedMessage.id ? queuedMessage : message,
          )
        : [...current, queuedMessage],
    )

    conversationSendMutation.reset()
    dispatchStreamAction({ type: 'sendRequested' })

    const attempt = (idempotencyKey: string, hasRemintedKey: boolean) => {
      conversationSendMutation.mutate(
        {
          nodeId,
          text: queuedMessage.content,
          model: conversationModel,
          idempotencyKey,
        },
        {
          onSuccess: async (result, input) => {
            sendInFlightRef.current = false
            connectTurnStream(result.turnId)
            dispatchStreamAction({
              type: 'turnBound',
              turnId: result.turnId,
            })

            utils.messagesByNode.setData({ nodeId: input.nodeId }, (current) =>
              upsertNodeMessage(current, result.userMessage),
            )
            streamAuthorUserIdRef.current = result.userMessage.authorUserId
            const assistantMessage = result.assistantMessage
            if (assistantMessage) {
              utils.messagesByNode.setData({ nodeId: input.nodeId }, (current) =>
                upsertNodeMessage(current, assistantMessage),
              )
            }

            setPendingMessages((current) =>
              current.filter((message) => message.id !== queuedMessage.id),
            )

            if (result.error) {
              setTurnOutcome('reply_failed')
              dispatchStreamAction({
                type: 'sendFailed',
                errorMessage: result.error,
              })
              closeTurnStream()
            } else if (result.status === 'completed') {
              clearStreamTimers()
              fallbackTimerRef.current = window.setTimeout(() => {
                if (streamTurnIdRef.current !== result.turnId) {
                  return
                }

                const latestState = streamStateRef.current
                if (latestState.phase !== 'done' && latestState.phase !== 'error') {
                  dispatchStreamAction({ type: 'sendCompleted' })
                }
                postprocessWindowTimerRef.current = window.setTimeout(() => {
                  if (streamTurnIdRef.current !== result.turnId) {
                    return
                  }
                  closeTurnStream()
                }, STREAM_POSTPROCESS_WINDOW_MS)
              }, STREAM_COMPLETE_FALLBACK_MS)
            }

            await invalidateNodeMessages(input.nodeId)
            void refreshBalance()
          },
          onError: (error) => {
            // The server holds a turn for this key without its message
            // (`recoverIdempotentConversationTurnReplay`), so the same key can
            // never succeed: mint one fresh key, store it, and retry once. A
            // second CONFLICT is an ordinary failure.
            if (error.data?.code === 'CONFLICT' && !hasRemintedKey) {
              const freshKey = createIdempotencyKey()
              storeMessage({ idempotencyKey: freshKey, hasRemintedKey: true })
              // After this callback returns: the observer is still notifying.
              queueMicrotask(() => attempt(freshKey, true))
              return
            }

            sendInFlightRef.current = false
            closeTurnStream()
            let errorMessage = error.message
            if (error.message === 'INSUFFICIENT_CREDITS') {
              errorMessage = "You've used your token allowance. Contact us to request more."
              void refreshBalance()
            } else if (error.message === 'RATE_LIMITED') {
              errorMessage = 'Too many requests — please slow down.'
            }
            dispatchStreamAction({
              type: 'sendFailed',
              errorMessage,
            })
            storeMessage({ status: 'failed' })
            setTurnOutcome('send_failed')
          },
        },
      )
    }

    attempt(queuedMessage.idempotencyKey ?? createIdempotencyKey(), queuedMessage.hasRemintedKey ?? false)
    return true
  }

  const sendMessage = (text: string): boolean => {
    const trimmed = text.trim()
    if (!trimmed.length) {
      return false
    }

    return queueMessage({
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: 'user',
      content: trimmed,
      status: 'pending',
      idempotencyKey: createIdempotencyKey(),
    })
  }

  const retryFailedMessage = (messageId: string): boolean => {
    // The failed overlay of a bootstrap the server saved nothing for (C10):
    // its retry becomes an ordinary queued message, and the overlay retires.
    if (bootstrapOverlay?.status === 'failed' && bootstrapOverlay.id === messageId) {
      const didQueue = queueMessage({ ...bootstrapOverlay, status: 'pending' })
      if (didQueue) {
        setOverlayDisposition('retried')
      }
      return didQueue
    }

    const failedMessage = pendingMessages.find(
      (message) => message.id === messageId && message.status === 'failed',
    )
    if (!failedMessage) {
      return false
    }

    return queueMessage(failedMessage)
  }

  const updateMessage = (messageId: string, patch: MessageUpdatePatch): boolean => {
    if (
      !nodeId ||
      !canSendMessages ||
      updateMessageMutation.isPending ||
      (patch.content === undefined && patch.role === undefined)
    ) {
      return false
    }

    updateMessageMutation.reset()
    updateMessageMutation.mutate({
      id: messageId,
      ...patch,
    })
    return true
  }

  const deleteMessage = (messageId: string): boolean => {
    if (!nodeId || !canSendMessages || deleteMessageMutation.isPending) {
      return false
    }

    deleteMessageMutation.reset()
    deleteMessageMutation.mutate({
      id: messageId,
    })
    return true
  }

  const dismissFailedMessage = (messageId: string) => {
    if (bootstrapOverlay?.id === messageId) {
      setOverlayDisposition('dismissed')
    }
    setPendingMessages((current) =>
      current.filter((message) => message.id !== messageId),
    )
    const isLastFailedMessage = [...failedMessageIds].every((failedId) => failedId === messageId)
    if (turnOutcome === 'send_failed' && isLastFailedMessage) {
      setTurnOutcome(null)
    }
  }

  const refetchMessages = () => {
    void messagesQuery.refetch()
  }

  // A bootstrap that failed by its polled status (not by a stream event, which
  // sets `turnOutcome`): reply failed when the server saved the follow-up,
  // send failed while its "Not sent" overlay stands.
  const bootstrapOutcome: ConversationTurnOutcome | null =
    resolvedBranchFollowupBootstrap?.status === 'failed' &&
    streamState.phase === 'error' &&
    streamState.turnId === bootstrapTurnId
      ? resolvedBranchFollowupBootstrap.userFollowupMessageId
        ? 'reply_failed'
        : bootstrapOverlay?.status === 'failed'
          ? 'send_failed'
          : null
      : null

  // C13 resolved: the lost turn's reply is in the refetched thread.
  const isLostReplyRecovered =
    turnOutcome === 'stream_lost' &&
    lostTurnId !== null &&
    (messagesQuery.data ?? []).some((message) => message.role === 'assistant' && message.turnId === lostTurnId)

  const bootstrapState: BranchBootstrapState =
    bootstrapOverlay?.status === 'pending'
      ? 'live'
      : bootstrapOverlay?.status === 'failed'
        ? 'failed'
        : resolvedBranchFollowupBootstrap?.status === 'failed' && resolvedBranchFollowupBootstrap.userFollowupMessageId
          ? 'saved'
          : null

  const result: UseNodeConversationResult = {
    messages,
    pendingMessageIds,
    failedMessageIds,
    isLoadingMessages: messagesQuery.isLoading,
    isSendingMessage:
      conversationSendMutation.isPending || streamState.phase === 'sending',
    isUpdatingMessage: updateMessageMutation.isPending,
    isDeletingMessage: deleteMessageMutation.isPending,
    isGeneratingResponse: streamState.phase === 'generating',
    streamPhase: streamState.phase,
    streamStage: streamState.stage,
    streamStatusLabel: getConversationStreamStatusLabel(streamState),
    messagesLoadError: messagesQuery.error?.message ?? null,
    messageSendError:
      streamState.errorMessage ?? conversationSendMutation.error?.message ?? null,
    messageUpdateError: updateMessageMutation.error?.message ?? null,
    messageDeleteError: deleteMessageMutation.error?.message ?? null,
    sendMessage,
    updateMessage,
    deleteMessage,
    retryFailedMessage,
    dismissFailedMessage,
    refetchMessages,
    lastOutcome: isLostReplyRecovered ? null : (turnOutcome ?? bootstrapOutcome),
    bootstrapState,
  }

  return result
}

export type { BranchFollowupBootstrap } from './useDiscussionTreeUiState'
