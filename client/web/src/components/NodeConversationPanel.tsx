import {
  type KeyboardEvent,
  type SubmitEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { TreeMessage, TreeNode } from '../types/tree'
import { useStore } from 'react-redux'
import type { RootState } from '../store'
import { useAppSelector } from '../store/hooks'
import { selectAuthUser } from '../store/slices/authSlice'
import { selectActiveWorkspace, selectIsConversationVisible } from '../store/slices/appShellSlice'
import { trpc } from '../trpc'
import { useNodeConversation } from './discussion-tree/hooks/useNodeConversation'
import { useBranchConversationView } from './discussion-tree/hooks/useBranchConversationView'
import type { TurnStage } from './discussion-tree/hooks/conversationStreamState'
import type { BranchFollowupBootstrap } from './discussion-tree/hooks/useDiscussionTreeUiState'
import { invalidateMessagesByNode, invalidateNodesByWorkspace } from './discussion-tree/hooks/mutationInvalidation'
import { parseMergeEventMetadata, parseMergeProposalMetadata, STRUCTURAL_MESSAGE_TYPES } from '@branching/shared'
import { classifyMergeError, isMergeProposalApproved, isMergeProposalPending } from './merge/mergeProposalCardLogic'
import {
  MERGE_FLOW_TEXT,
  MERGE_OUTCOME_TEXT,
  deriveMergeFlow,
  isMergedOutcome,
  mergeProposalCardId,
  type MergeInFlight,
  type MergeOutcome,
} from './merge/mergeFlowState'
import { MergeReviewContext, type MergeReview } from './merge/mergeReviewContext'
import { ConversationComposer } from './conversation/ConversationComposer'
import { COMPOSER_TEXT, deriveComposer } from './conversation/composerState'
import { markdownToPlainText } from './conversation/markdownToPlainText'
import { ConversationStatusLine, type ConversationRefusalAnnouncement } from './conversation/ConversationStatusLine'
import { CHAT_INPUT_MAX_HEIGHT, CHAT_INPUT_MIN_HEIGHT, CHAT_MODELS } from './conversation/conversationComposerConstants'
import { ConversationMessageList } from './conversation/ConversationMessageList'
import { ConversationPanelHeader } from './conversation/ConversationPanelHeader'
import { BranchProvenanceBar } from './conversation/BranchProvenanceBar'
import { useBranchRequest, usePanelFocusRequest } from './discussion-tree/branchRequestContext'
import { useIsNarrow } from './shell/useRegionVisibility'
import { useChromeOverflow } from './shell/useChromeOverflow'

const RESIZE_KEY_STEP = 24

type NodeConversationPanelProps = {
  node: TreeNode
  branchFollowupBootstrap: BranchFollowupBootstrap | null
  onOpenBranchConversation: (
    nodeId: string,
    branchFollowupBootstrap: BranchFollowupBootstrap,
  ) => void
  width: number
  /** The separator's range in pixels, for `aria-valuemin`/`aria-valuemax`. */
  minWidth: number
  maxWidth: number
  isFullscreen: boolean
  onClose: () => void
  onWidthChange: (nextWidth: number) => void
  onToggleFullScreen: () => void
  /** The open node's parent in the tree; null or absent for the root (A11a provenance bar). */
  parentNode?: { id: string; title: string } | null
  /** The composer's placeholder hint (a suggested input or follow-up); its default text when absent (A11d, q-b). */
  composerHint?: string
}

/** Outcomes the status line keeps until the next merge action starts. */
type MergeFailure = Extract<
  MergeOutcome,
  'generation_failed' | 'cancel_failed' | 'already_merged' | 'proposal_changed' | 'parent_missing'
>
/** Outcomes the status line shows for a few seconds. */
type MergeCompletion = Extract<MergeOutcome, 'proposal_ready' | 'cancelled'>
type MergeAnnouncements = { polite: string; assertive: string }

const MERGE_COMPLETION_VISIBLE_MS = 4000
/**
 * How long a settled merge action waits for its focus target to render. The
 * target's data is already fetched when the wait starts, so it normally
 * renders at once; one that never does (a failed refetch) must not pull
 * focus later, from wherever the user is by then (A11c review L4).
 */
const MERGE_FOCUS_WAIT_MS = 3000

const formatStatusElapsed = (elapsedSeconds: number): string => {
  if (elapsedSeconds < 60) {
    return `${elapsedSeconds}s`
  }

  const minutes = Math.floor(elapsedSeconds / 60)
  const seconds = elapsedSeconds % 60
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

// Walk W4: an empty string when the messages failed to load and none are
// held, so the header shows nothing rather than claiming there is no conclusion.
const getNodeConclusion = (messages: TreeMessage[] | undefined, loadError: string | null) => {
  if (loadError && !messages?.length) {
    return ''
  }

  if (!messages || messages.length === 0) {
    return 'No conclusion yet.'
  }

  const lastMessage = [...messages].reverse().find((message) => message.role === 'assistant')
  const rawConclusion = lastMessage?.content ?? messages[messages.length - 1].content
  const normalizedConclusion = markdownToPlainText(rawConclusion.replace(/```[\s\S]*?```/g, '[code]'))
    .replace(/\s+/g, ' ')
    .trim()

  if (!normalizedConclusion.length) {
    return 'No conclusion yet.'
  }

  const MAX_CONCLUSION_LENGTH = 140
  return normalizedConclusion.length > MAX_CONCLUSION_LENGTH
    ? `${normalizedConclusion.slice(0, MAX_CONCLUSION_LENGTH - 1)}…`
    : normalizedConclusion
}

const AUTO_SCROLL_BOTTOM_THRESHOLD_PX = 48

const isNearBottom = (element: HTMLElement): boolean =>
  element.scrollHeight - (element.scrollTop + element.clientHeight) <=
  AUTO_SCROLL_BOTTOM_THRESHOLD_PX

const getStageLabel = (stage: TurnStage): string => {
  switch (stage) {
    case 'loading_context':
      return 'Context'
    case 'retrieving':
      return 'Retrieval'
    case 'awaiting_model':
      return 'Model wait'
    case 'generating':
      return 'Generating'
    case 'summarizing':
      return 'Summarizing'
    case 'persisting':
      return 'Saving'
    default:
      return stage
  }
}

const formatStageDuration = (durationMs: number): string => {
  const seconds = Math.max(0, Math.floor(durationMs / 1000))
  return formatStatusElapsed(seconds)
}

/**
 * Conversation side panel for a selected tree node.
 * Renders node messages, input composer, and resize/fullscreen controls.
 */
export const NodeConversationPanel = ({
  node,
  branchFollowupBootstrap,
  onOpenBranchConversation,
  width,
  minWidth,
  maxWidth,
  isFullscreen,
  onClose,
  onWidthChange,
  onToggleFullScreen,
  parentNode = null,
  composerHint,
}: NodeConversationPanelProps) => {
  const authUser = useAppSelector(selectAuthUser)
  const activeWorkspace = useAppSelector(selectActiveWorkspace)
  // A12a: below `lg` the panel is a region of its own and fills it; the docked
  // width, the separator and the fullscreen toggle are desktop-only.
  const isNarrow = useIsNarrow()
  const [conversationModel, setConversationModel] = useState(CHAT_MODELS[0])
  const conversation = useNodeConversation({
    nodeId: node.id,
    canSendMessages: Boolean(authUser?.id),
    conversationModel,
    branchFollowupBootstrap,
  })
  const conversationView = useBranchConversationView({
    nodeId: node.id,
    localMessages: conversation.messages,
  })
  const [conversationInputText, setConversationInputText] = useState('')
  const [isResizing, setIsResizing] = useState(false)
  const [sendBlockAlert, setSendBlockAlert] = useState<string | null>(null)
  const [mergeError, setMergeError] = useState<MergeFailure | null>(null)
  const [mergeTimerStartedAtMs, setMergeTimerStartedAtMs] = useState<number | null>(null)
  const [mergeTimerNowMs, setMergeTimerNowMs] = useState(0)
  const [mergeCompletionMessage, setMergeCompletionMessage] = useState<MergeCompletion | null>(null)
  const [mergeStatusLabel, setMergeStatusLabel] = useState<string | null>(null)
  const [mergeInFlight, setMergeInFlight] = useState<MergeInFlight | null>(null)
  // A11c: a send the merge flow refused. Shown only while the same reason holds.
  const [refusedSendReason, setRefusedSendReason] = useState<string | null>(null)
  // A11c: the text of the panel's two merge live regions, empty until something is announced.
  const [mergeAnnouncements, setMergeAnnouncements] = useState<MergeAnnouncements>({ polite: '', assertive: '' })

  const utils = trpc.useUtils()

  const invalidateAfterMergeAction = useCallback(async () => {
    await Promise.all([
      invalidateMessagesByNode(utils.messagesByNode.invalidate, node.id),
      activeWorkspace
        ? invalidateNodesByWorkspace(utils.nodesByWorkspace.invalidate, activeWorkspace.id)
        : Promise.resolve(),
    ])
  }, [utils.messagesByNode.invalidate, utils.nodesByWorkspace.invalidate, node.id, activeWorkspace])

  // Declared ahead of the callbacks and mutation handlers that capture them, so the
  // React Compiler lint can see they are refs before a hook closes over them.
  const mergeCompletionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mergeActionTokenRef = useRef(0)
  // A11a review: the panel's root is the focus target when it opens from a
  // node change made inside the previous panel (Back to parent, a new branch).
  const panelRef = useRef<HTMLElement | null>(null)
  const mergeButtonRef = useRef<HTMLButtonElement | null>(null)
  // A11c (M3): `useMutation` option callbacks still run after this panel
  // unmounts. An action that settles then refreshes data only: it moves no
  // focus and announces nothing.
  const isMountedRef = useRef(false)
  const store = useStore<RootState>()
  /**
   * Whether the user is still in this panel, so a settled merge action may
   * move focus, show its outcome or resume into the parent (review M3). The
   * one "user left" test: the panel is still mounted and, read at call time,
   * the conversation is on screen — a narrow user back in the tree has left
   * it (A12a spec §11, C2).
   */
  const isUserPresent = useCallback(
    () => isMountedRef.current && selectIsConversationVisible(store.getState()),
    [store],
  )
  // The panel is keyed per node (`DiscussionTreeView`), so another node gets a
  // fresh panel: nothing here resets on a node change, and the cleanup below
  // is what stops this panel's timers once it is gone (A11b).
  /** Finds the element a settled merge action moves focus to; tried on each render until it exists or the wait ends. */
  const pendingMergeFocusRef = useRef<{ find: () => HTMLElement | null; until: number } | null>(null)
  const announceFramesRef = useRef<Record<keyof MergeAnnouncements, number | null>>({ polite: null, assertive: null })

  useEffect(() => {
    isMountedRef.current = true
    const frames = announceFramesRef.current
    return () => {
      isMountedRef.current = false
      if (frames.polite !== null) window.cancelAnimationFrame(frames.polite)
      if (frames.assertive !== null) window.cancelAnimationFrame(frames.assertive)
      if (mergeCompletionTimeoutRef.current !== null) clearTimeout(mergeCompletionTimeoutRef.current)
    }
  }, [])

  useLayoutEffect(() => {
    const pending = pendingMergeFocusRef.current
    if (!pending) return
    if (Date.now() > pending.until) {
      pendingMergeFocusRef.current = null
      return
    }
    const target = pending.find()
    if (target) {
      pendingMergeFocusRef.current = null
      target.focus()
    }
  })

  const moveMergeFocusWhenReady = useCallback((find: () => HTMLElement | null) => {
    const target = find()
    if (target) {
      pendingMergeFocusRef.current = null
      target.focus()
      return
    }
    pendingMergeFocusRef.current = { find, until: Date.now() + MERGE_FOCUS_WAIT_MS }
  }, [])

  /**
   * Writes `text` into one of the two always-mounted merge regions: emptied
   * first, then written on the next frame, so a repeated message is spoken again.
   */
  const announceMerge = useCallback((text: string, politeness: keyof MergeAnnouncements) => {
    const frames = announceFramesRef.current
    const frame = frames[politeness]
    if (frame !== null) window.cancelAnimationFrame(frame)
    setMergeAnnouncements((current) => ({ ...current, [politeness]: '' }))
    frames[politeness] = window.requestAnimationFrame(() => {
      frames[politeness] = null
      setMergeAnnouncements((current) => ({ ...current, [politeness]: text }))
    })
  }, [])

  /**
   * The one way a merge action starts (Merge, Cancel merge and the card's
   * actions): clears the last outcome, its timeout and anything still to be
   * announced, then starts the visible timer. Returns the action's token.
   */
  const beginMergeAction = useCallback((label: string): number => {
    mergeActionTokenRef.current += 1
    setMergeStatusLabel(label)
    setMergeCompletionMessage(null)
    if (mergeCompletionTimeoutRef.current !== null) {
      clearTimeout(mergeCompletionTimeoutRef.current)
      mergeCompletionTimeoutRef.current = null
    }
    setMergeError(null)
    const now = Date.now()
    setMergeTimerStartedAtMs(now)
    setMergeTimerNowMs(now)
    pendingMergeFocusRef.current = null
    const frames = announceFramesRef.current
    if (frames.polite !== null) window.cancelAnimationFrame(frames.polite)
    if (frames.assertive !== null) window.cancelAnimationFrame(frames.assertive)
    frames.polite = null
    frames.assertive = null
    setMergeAnnouncements({ polite: '', assertive: '' })
    return mergeActionTokenRef.current
  }, [])

  const endMergeAction = useCallback(() => {
    setMergeStatusLabel(null)
    setMergeInFlight(null)
  }, [])

  /** Shows an outcome in the status line and announces it politely. */
  const reportMergeOutcome = useCallback(
    (outcome: MergeOutcome) => {
      if (outcome === 'proposal_ready' || outcome === 'cancelled') {
        setMergeCompletionMessage(outcome)
        if (mergeCompletionTimeoutRef.current !== null) {
          clearTimeout(mergeCompletionTimeoutRef.current)
        }
        mergeCompletionTimeoutRef.current = setTimeout(() => {
          setMergeCompletionMessage(null)
          mergeCompletionTimeoutRef.current = null
        }, MERGE_COMPLETION_VISIBLE_MS)
      } else {
        setMergeError(outcome)
      }
      announceMerge(MERGE_OUTCOME_TEXT[outcome], 'polite')
    },
    [announceMerge],
  )

  /** A proposal card action starts (S11): its label shows in the status line, and Cancel merge waits. */
  const onMergeActionPending = useCallback(
    (label: string) => {
      const token = beginMergeAction(label)
      setMergeInFlight('review')
      return token
    },
    [beginMergeAction],
  )

  const onMergeActionSettled = useCallback(
    (token: number) => {
      if (token === mergeActionTokenRef.current) {
        endMergeAction()
      }
    },
    [endMergeAction],
  )

  const parentNodeId = parentNode?.id ?? null
  const refreshAfterNodeIsMerged = useCallback(async () => {
    await Promise.all([
      invalidateAfterMergeAction(),
      parentNodeId ? invalidateMessagesByNode(utils.messagesByNode.invalidate, parentNodeId) : Promise.resolve(),
    ])
  }, [invalidateAfterMergeAction, utils.messagesByNode.invalidate, parentNodeId])

  /**
   * S16 from initiate or cancel: the branch was merged elsewhere. The panel
   * turns read-only at once and focus goes to its root, ahead of the Merge or
   * Cancel merge control it removes; the refresh brings the tree, this
   * conversation and the parent's up to date.
   */
  const handleMergedElsewhere = useCallback(async () => {
    endMergeAction()
    if (isUserPresent()) {
      reportMergeOutcome('already_merged')
      panelRef.current?.focus()
    }
    await refreshAfterNodeIsMerged()
  }, [endMergeAction, reportMergeOutcome, refreshAfterNodeIsMerged, isUserPresent])

  /**
   * S15's focus, chosen from the refreshed data rather than the screen, which
   * still shows the old proposal: the current pending card, else Merge, else
   * the panel root (a branch that is Merged now).
   */
  const focusCurrentMergeState = useCallback(() => {
    const freshMessages = utils.messagesByNode.getData({ nodeId: node.id }) ?? []
    const pending = freshMessages.find((row) => isMergeProposalPending(parseMergeProposalMetadata(row.metadata)))
    if (pending) {
      moveMergeFocusWhenReady(() => document.getElementById(mergeProposalCardId(pending.id)))
      return
    }
    const freshNode = activeWorkspace
      ? utils.nodesByWorkspace.getData({ workspaceId: activeWorkspace.id })?.find((row) => row.id === node.id)
      : undefined
    if (freshNode?.status === 'merged') {
      panelRef.current?.focus()
      return
    }
    moveMergeFocusWhenReady(() => mergeButtonRef.current)
  }, [utils.messagesByNode, utils.nodesByWorkspace, node.id, activeWorkspace, moveMergeFocusWhenReady])

  /**
   * S15: the proposal on screen stopped being pending elsewhere (superseded,
   * cancelled or approved). The node list refreshes with the conversation
   * (review M2), so neither the tree nor a reappearing Merge contradicts the
   * server; then the status line says so and focus goes to what is there now.
   * Also a cancel that found nothing to cancel (A11c review L5).
   */
  const handleProposalChanged = useCallback(async () => {
    await invalidateAfterMergeAction()
    endMergeAction()
    if (!isUserPresent()) {
      return
    }
    reportMergeOutcome('proposal_changed')
    focusCurrentMergeState()
  }, [invalidateAfterMergeAction, endMergeAction, reportMergeOutcome, focusCurrentMergeState, isUserPresent])

  const initiateNodeMergeMutation = trpc.initiateNodeMerge.useMutation({
    onError: async (error) => {
      if (classifyMergeError(error.message) === 'node_is_merged') {
        await handleMergedElsewhere()
        return
      }
      endMergeAction()
      if (isUserPresent()) {
        reportMergeOutcome('generation_failed')
      }
      // L5: the proposal can exist although its status write failed; a refresh shows its card.
      await invalidateMessagesByNode(utils.messagesByNode.invalidate, node.id)
    },
    onSuccess: async ({ proposalMessageId }) => {
      await invalidateAfterMergeAction()
      endMergeAction()
      if (!isUserPresent()) {
        return
      }
      reportMergeOutcome('proposal_ready')
      moveMergeFocusWhenReady(() => document.getElementById(mergeProposalCardId(proposalMessageId)))
    },
  })

  const cancelMergeMutation = trpc.cancelMerge.useMutation({
    onError: async (error) => {
      if (classifyMergeError(error.message) === 'node_is_merged') {
        await handleMergedElsewhere()
        return
      }
      endMergeAction()
      // S14: Cancel merge stays, enabled again, and keeps focus.
      if (isUserPresent()) {
        reportMergeOutcome('cancel_failed')
      }
    },
    onSuccess: async ({ cancelledCount }) => {
      // L5: nothing was pending any more (cancelled in another tab, or an approve won the lock).
      if (cancelledCount === 0) {
        await handleProposalChanged()
        return
      }
      await invalidateAfterMergeAction()
      endMergeAction()
      if (!isUserPresent()) {
        return
      }
      reportMergeOutcome('cancelled')
      moveMergeFocusWhenReady(() => mergeButtonRef.current)
    },
  })

  /** S8 after a revision: the new card replaces the old one, takes focus and is announced. */
  const handleRevised = useCallback(
    async (proposalMessageId: string) => {
      await invalidateMessagesByNode(utils.messagesByNode.invalidate, node.id)
      if (!isUserPresent()) {
        return
      }
      reportMergeOutcome('proposal_ready')
      moveMergeFocusWhenReady(() => document.getElementById(mergeProposalCardId(proposalMessageId)))
    },
    [utils.messagesByNode.invalidate, node.id, reportMergeOutcome, moveMergeFocusWhenReady, isUserPresent],
  )

  const { resumeAfterMerge, mergeArrival, announceInTree } = useBranchRequest()

  /** The node a merge event is written to; null when the branch has none. */
  const readMergeParentId = useCallback((): string | null => {
    // The node the server wrote the merge event to is the branch's own parent
    // row; the tree draws a branch whose parent is gone under the root instead.
    const row = activeWorkspace
      ? utils.nodesByWorkspace.getData({ workspaceId: activeWorkspace.id })?.find((candidate) => candidate.id === node.id)
      : undefined
    return row ? (row.parentNodeId === row.id ? null : row.parentNodeId) : parentNodeId
  }, [activeWorkspace, utils.nodesByWorkspace, node.id, parentNodeId])

  const reportParentMissing = useCallback(() => {
    reportMergeOutcome('parent_missing')
    panelRef.current?.focus()
  }, [reportMergeOutcome])

  /**
   * Approved (S17): the branch, the tree and the parent's thread refresh, and
   * the parent opens with its merge event marked and its panel focused, which
   * closes this one. A user who already left is not pulled back (review M3):
   * the refresh still runs and the arrival is announced from the tree. With no
   * parent to open, this panel stays, read-only, and says so.
   */
  const handleApproved = useCallback(
    async (parentMessageId: string) => {
      const resumeParentId = readMergeParentId()
      const resumeParentTitle = parentNode && parentNode.id === resumeParentId ? parentNode.title : null
      const refresh = Promise.all([
        invalidateAfterMergeAction(),
        resumeParentId ? invalidateMessagesByNode(utils.messagesByNode.invalidate, resumeParentId) : Promise.resolve(),
      ])
      const announceArrival = () =>
        announceInTree(`Brought back into ${resumeParentTitle ?? 'the parent'}`)

      if (!isUserPresent()) {
        announceArrival()
        await refresh
        return
      }
      const result = resumeAfterMerge({
        childNodeId: node.id,
        parentNodeId: resumeParentId,
        mergeEventMessageId: parentMessageId,
        branchTitle: node.title,
      })
      if (result === 'no-parent') {
        reportParentMissing()
      } else {
        announceArrival()
      }
      await refresh
    },
    [
      readMergeParentId,
      utils.messagesByNode.invalidate,
      node.id,
      node.title,
      parentNode,
      invalidateAfterMergeAction,
      announceInTree,
      isUserPresent,
      resumeAfterMerge,
      reportParentMissing,
    ],
  )

  /** The merged marker's way back: the parent opens at the conclusion this branch brought it. */
  const handleGoToParent = useCallback(() => {
    const result = resumeAfterMerge({
      childNodeId: node.id,
      parentNodeId: readMergeParentId(),
      mergeEventMessageId: null,
      branchTitle: node.title,
    })
    if (result === 'no-parent') reportParentMissing()
  }, [resumeAfterMerge, node.id, node.title, readMergeParentId, reportParentMissing])

  const announcePolitely = useCallback((text: string) => announceMerge(text, 'polite'), [announceMerge])

  const startXRef = useRef(0)
  const startWidthRef = useRef(0)
  usePanelFocusRequest(node.id, panelRef)
  const conversationScrollRef = useRef<HTMLDivElement | null>(null)
  const conversationBottomAnchorRef = useRef<HTMLDivElement | null>(null)
  const conversationInputRef = useRef<HTMLTextAreaElement | null>(null)
  const isPinnedToBottomRef = useRef(true)
  // A11b (S17, review H1): set once the thread has been scrolled to an arrival.
  // While it holds, nothing re-pins the thread to the bottom; the user's own
  // scroll gesture or send releases it.
  const isArrivalHeldRef = useRef(false)
  // A12a spec §8 (review M3): true while the panel scrolls as one column. The
  // thread's scroller is then the panel, not the message list, so the follow,
  // the "scrolled up" test and the arrival scroll act on the panel.
  const isColumnScrollingRef = useRef(false)
  const arrivedMessageIdRef = useRef<string | null>(null)
  const currentTimedStageRef = useRef<TurnStage | null>(null)
  const currentStageStartedAtMsRef = useRef<number | null>(null)
  const [statusTimerStartedAtMs, setStatusTimerStartedAtMs] = useState<number | null>(null)
  const [statusTimerNowMs, setStatusTimerNowMs] = useState(0)
  const [stageDurationsMs, setStageDurationsMs] = useState<Partial<Record<TurnStage, number>>>({})

  const messages = conversationView.messages
  const lastMessageContent = messages[messages.length - 1]?.content ?? ''
  const streamStatusLabel = conversation.streamStatusLabel

  const isMerged = node.status === 'Merged'
  const isRootNode = node.depth === 0
  const proposalMetadata = messages
    .filter((m) => m.metadata?.eventType === STRUCTURAL_MESSAGE_TYPES.mergeProposal)
    .map((m) => parseMergeProposalMetadata(m.metadata))
  const hasPendingProposal = proposalMetadata.some(isMergeProposalPending)
  const mergeFlow = deriveMergeFlow({
    isRoot: isRootNode,
    isMerged,
    hasBranchOrigin: Boolean(conversationView.branchEventMessage),
    isLoadingMessages: conversation.isLoadingMessages,
    isReplyInFlight: conversation.isSendingMessage || conversation.isGeneratingResponse,
    proposal: hasPendingProposal ? 'pending' : proposalMetadata.some(isMergeProposalApproved) ? 'approved' : 'none',
    inFlight: mergeInFlight,
    lastOutcome: mergeError ?? mergeCompletionMessage,
  })
  const isReadOnly = isMerged || isMergedOutcome(mergeError)
  // A11b (S17): the merge event this panel's node just received, once it is in the
  // thread; or, on "Go to parent" from a merged branch, the event that branch left here.
  const arrival = mergeArrival?.parentNodeId === node.id ? mergeArrival : null
  const arrivalMessageId = arrival
    ? (arrival.mergeEventMessageId ??
      messages.find((message) => parseMergeEventMetadata(message.metadata)?.sourceNodeId === arrival.childNodeId)?.id ??
      null)
    : null
  const isArrivalInThread = arrivalMessageId !== null && messages.some((message) => message.id === arrivalMessageId)
  const mergeReview: MergeReview = {
    gate: mergeFlow.card,
    parentTitle: parentNode?.title ?? null,
    announce: announcePolitely,
    onProposalChanged: handleProposalChanged,
    onRevised: handleRevised,
    onApproved: handleApproved,
    onGoToParent: parentNode ? handleGoToParent : null,
  }

  const handleInitiateMerge = () => {
    if (mergeFlow.merge.state !== 'enabled') {
      return
    }
    beginMergeAction(MERGE_FLOW_TEXT.generating)
    setMergeInFlight('initiate')
    initiateNodeMergeMutation.mutate({ nodeId: node.id })
  }

  const handleCancelMerge = () => {
    // S13: busy, so a repeat is refused here as well as in the header.
    if (mergeFlow.cancel.state !== 'enabled') {
      return
    }
    beginMergeAction(MERGE_FLOW_TEXT.cancelling)
    setMergeInFlight('cancel')
    cancelMergeMutation.mutate({ nodeId: node.id })
  }

  const hasActiveStreamStatus =
    Boolean(streamStatusLabel) && !(streamStatusLabel?.startsWith('Error:') ?? false)
  const runtimeSummary = (() => {
    // Stage order is the insertion order of stageDurationsMs: a stage's key is added
    // the first time it completes and both are cleared together, so no separate
    // ordering ref is needed (and reading one during render would go stale).
    const stageOrder = Object.keys(stageDurationsMs) as TurnStage[]
    if (stageOrder.length === 0) {
      return null
    }

    const segmentSummaries: string[] = []
    let totalDurationMs = 0
    for (const stage of stageOrder) {
      const durationMs = stageDurationsMs[stage] ?? 0
      totalDurationMs += durationMs
      segmentSummaries.push(`${getStageLabel(stage)} ${formatStageDuration(durationMs)}`)
    }

    return `${segmentSummaries.join(' • ')} • Total ${formatStageDuration(totalDurationMs)}`
  })()

  const scrollConversationToBottom = () => {
    const bottomAnchor = conversationBottomAnchorRef.current
    if (bottomAnchor) {
      bottomAnchor.scrollIntoView({ block: 'end' })
    }

    const scrollContainer = conversationScrollRef.current
    if (!scrollContainer) {
      return
    }

    scrollContainer.scrollTop = scrollContainer.scrollHeight
  }

  const adjustConversationInputHeight = () => {
    const input = conversationInputRef.current
    if (!input) {
      return
    }

    input.style.height = 'auto'
    input.style.height = `${Math.min(
      Math.max(input.scrollHeight, CHAT_INPUT_MIN_HEIGHT),
      CHAT_INPUT_MAX_HEIGHT,
    )}px`
    input.style.overflowY = input.scrollHeight > CHAT_INPUT_MAX_HEIGHT ? 'auto' : 'hidden'
  }

  useEffect(() => {
    if (conversationInputRef.current) {
      conversationInputRef.current.style.height = `${CHAT_INPUT_MIN_HEIGHT}px`
      conversationInputRef.current.style.overflowY = 'hidden'
    }
  }, [node.id])

  useLayoutEffect(() => {
    const scrollContainer = conversationScrollRef.current
    if (!scrollContainer) {
      return
    }

    if (!isPinnedToBottomRef.current) {
      return
    }

    scrollConversationToBottom()
    const rafId = window.requestAnimationFrame(() => {
      if (!isPinnedToBottomRef.current) {
        return
      }
      scrollConversationToBottom()
    })

    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [lastMessageContent, messages.length, node.id])

  // A11b (S17, review H1): the arrival scroll wins over pin-to-bottom. Declared
  // after the pin effect, so in the commit that brings the merge event into the
  // thread it runs second and in the same task: the scroll event the browser
  // queues for both reads the event's position, not the bottom. The hold then
  // keeps every later re-pin off (the pin frame, a resize, a scroll the user
  // did not cause, the mount pin below) until the user scrolls or sends.
  // Instant, never animated (reduced motion).
  useLayoutEffect(() => {
    if (!isArrivalInThread || arrivedMessageIdRef.current === arrivalMessageId) {
      return
    }
    const arrivalEvent = conversationScrollRef.current?.querySelector<HTMLElement>('[data-merge-arrival]')
    if (!arrivalEvent) {
      return
    }
    arrivedMessageIdRef.current = arrivalMessageId
    isArrivalHeldRef.current = true
    isPinnedToBottomRef.current = false
    arrivalEvent.scrollIntoView({ block: 'start', behavior: 'auto' })
  }, [isArrivalInThread, arrivalMessageId])

  useEffect(() => {
    const scrollContainer = conversationScrollRef.current
    if (!scrollContainer) {
      return
    }

    // An arrival already in the thread at mount was scrolled to above.
    isPinnedToBottomRef.current = !isArrivalHeldRef.current
    if (!isArrivalHeldRef.current) {
      scrollConversationToBottom()
    }

    const panel = panelRef.current
    // Each scroller's offset at its last scroll event. Only a move up leaves the
    // bottom: a scroll event is dispatched a frame after the scroll that queued
    // it, so content that grew in between (a part, the status line under the
    // list in one column) reads as a gap the reader never made.
    const lastScrollTop = new WeakMap<HTMLElement, number>()
    const handleScroll = () => {
      const threadScroller = isColumnScrollingRef.current ? panel : scrollContainer
      if (!threadScroller) {
        return
      }
      const previousTop = lastScrollTop.get(threadScroller)
      lastScrollTop.set(threadScroller, threadScroller.scrollTop)
      if (isArrivalHeldRef.current) {
        return
      }
      // No earlier offset to compare: the distance from the bottom decides, as it always did.
      const movedUp = previousTop === undefined || threadScroller.scrollTop < previousTop
      isPinnedToBottomRef.current =
        isNearBottom(threadScroller) || (isPinnedToBottomRef.current && !movedUp)
    }
    // The user's own gesture, which comes before the scroll it causes.
    const releaseArrivalHold = () => {
      isArrivalHeldRef.current = false
    }
    // In one scrolling column (A12a, review M3) a gesture anywhere on the panel
    // scrolls the thread, and the panel's own scrollbar is the panel itself.
    const releaseOnColumnGesture = (event: Event) => {
      if (isColumnScrollingRef.current && (event.type !== 'pointerdown' || event.target === panel)) {
        releaseArrivalHold()
      }
    }

    scrollContainer.addEventListener('scroll', handleScroll, { passive: true })
    scrollContainer.addEventListener('wheel', releaseArrivalHold, { passive: true })
    scrollContainer.addEventListener('touchstart', releaseArrivalHold, { passive: true })
    scrollContainer.addEventListener('pointerdown', releaseArrivalHold)
    panel?.addEventListener('keydown', releaseArrivalHold)
    panel?.addEventListener('scroll', handleScroll, { passive: true })
    panel?.addEventListener('wheel', releaseOnColumnGesture, { passive: true })
    panel?.addEventListener('touchstart', releaseOnColumnGesture, { passive: true })
    panel?.addEventListener('pointerdown', releaseOnColumnGesture)
    return () => {
      scrollContainer.removeEventListener('scroll', handleScroll)
      scrollContainer.removeEventListener('wheel', releaseArrivalHold)
      scrollContainer.removeEventListener('touchstart', releaseArrivalHold)
      scrollContainer.removeEventListener('pointerdown', releaseArrivalHold)
      panel?.removeEventListener('keydown', releaseArrivalHold)
      panel?.removeEventListener('scroll', handleScroll)
      panel?.removeEventListener('wheel', releaseOnColumnGesture)
      panel?.removeEventListener('touchstart', releaseOnColumnGesture)
      panel?.removeEventListener('pointerdown', releaseOnColumnGesture)
    }
  }, [node.id])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      return
    }

    const scrollContainer = conversationScrollRef.current
    if (!scrollContainer) {
      return
    }

    const resizeObserver = new ResizeObserver(() => {
      if (!isPinnedToBottomRef.current) {
        return
      }

      scrollConversationToBottom()
    })
    const messageStack = scrollContainer.firstElementChild
    resizeObserver.observe(scrollContainer)
    if (messageStack instanceof HTMLElement) {
      resizeObserver.observe(messageStack)
    }

    return () => {
      resizeObserver.disconnect()
    }
  }, [node.id])

  useEffect(() => {
    adjustConversationInputHeight()
  }, [conversationInputText])

  useEffect(() => {
    if (!hasActiveStreamStatus) {
      return
    }

    const intervalId = window.setInterval(() => {
      setStatusTimerNowMs(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [hasActiveStreamStatus, node.id])

  useEffect(() => {
    const now = Date.now()
    const nextStage = hasActiveStreamStatus ? conversation.streamStage : null
    const previousStage = currentTimedStageRef.current

    if (
      previousStage !== null &&
      previousStage !== nextStage &&
      currentStageStartedAtMsRef.current !== null
    ) {
      const elapsedMs = Math.max(0, now - currentStageStartedAtMsRef.current)
      setStageDurationsMs((current) => ({
        ...current,
        [previousStage]: (current[previousStage] ?? 0) + elapsedMs,
      }))
      currentStageStartedAtMsRef.current = null
    }

    if (nextStage !== null && previousStage !== nextStage) {
      currentTimedStageRef.current = nextStage
      currentStageStartedAtMsRef.current = now
      setStatusTimerStartedAtMs(now)
      setStatusTimerNowMs(now)
      return
    }

    if (nextStage === null) {
      currentTimedStageRef.current = null
      currentStageStartedAtMsRef.current = null
    }
  }, [conversation.streamStage, hasActiveStreamStatus])

  // The merge timer only ticks here; beginMergeAction starts it.
  useEffect(() => {
    if (!mergeStatusLabel) {
      return
    }
    const intervalId = window.setInterval(() => {
      setMergeTimerNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(intervalId)
  }, [mergeStatusLabel])

  useEffect(() => {
    if (!isResizing) {
      return
    }

    const handlePointerMove = (event: PointerEvent) => {
      const delta = startXRef.current - event.clientX
      const nextWidth = Math.round(startWidthRef.current + delta)
      onWidthChange(nextWidth)
    }

    const handlePointerUp = () => {
      setIsResizing(false)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
    }
  }, [isResizing, onWidthChange])

  const handleResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    startXRef.current = event.clientX
    startWidthRef.current = width
    setIsResizing(true)
    onWidthChange(width)
  }

  // A11d: the composer's state, from one pure module (spec C0–C13). Derived
  // ahead of the send handler that runs its refusal: a later call that reads
  // `mergeFlow` makes the React Compiler lint read the handler as running
  // during render. The refusal is state, so a repeated one is announced again
  // (its id changes).
  const [conversationRefusal, setConversationRefusal] = useState<ConversationRefusalAnnouncement | null>(null)
  const refuseConversationSend = (text: string) =>
    setConversationRefusal((current) => ({ text, id: (current?.id ?? 0) + 1 }))
  const statusLineId = useId()
  const mergeReasonId = useId()
  const composer = deriveComposer({
    hasText: conversationInputText.trim().length > 0,
    isSendPending: conversation.isSendingMessage,
    streamPhase: conversation.streamPhase,
    stageLabel: streamStatusLabel,
    lastOutcome: conversation.lastOutcome,
    failureReason: conversation.messageSendError,
    isLoadingMessages: conversation.isLoadingMessages,
    loadError: conversation.messagesLoadError,
    bootstrap: conversation.bootstrapState,
    mergeSend: mergeFlow.send,
    readOnly: isReadOnly,
  })
  const composerStatus = composer.status

  /** Runs the composer's refusal, if any; true when the send must not go. Shared by Send, Enter and Retry. */
  const refuseBlockedSend = (): boolean => {
    // A refusal the user caused, so it is the one assertive merge announcement.
    if (mergeFlow.send.state === 'blocked') {
      setSendBlockAlert(null)
      setRefusedSendReason(mergeFlow.send.reason)
      announceMerge(mergeFlow.send.reason, 'assertive')
      return true
    }

    // A11d: the composer's own refusal (C0, C1, C4, C5, C8), the same for
    // Enter, Send and a failed message's Retry, announced once in the
    // conversation's alert region. The draft stays in the box.
    if (composer.refusal?.source === 'conversation') {
      refuseConversationSend(composer.refusal.text)
      return true
    }

    return false
  }

  /** Signed in, the hook refuses a send only while another is on its way (its synchronous guard). */
  const refuseUnqueuedSend = () => {
    if (!authUser?.id) {
      setSendBlockAlert('Login required. Please sign in before sending messages.')
      refuseConversationSend('Login required. Please sign in before sending messages.')
    } else {
      refuseConversationSend(COMPOSER_TEXT.replyInFlight)
    }
  }

  const sendConversationMessage = () => {
    const text = conversationInputText.trim()
    // An empty box has no draft to keep, so the composer's own refusals stay
    // silent for it (C2's rule, review F6); A11c's merge refusal still runs.
    if (!text.length && mergeFlow.send.state !== 'blocked') {
      return
    }

    if (refuseBlockedSend() || !text.length) {
      return
    }

    setRefusedSendReason(null)
    const didQueueSend = conversation.sendMessage(text)
    if (!didQueueSend) {
      refuseUnqueuedSend()
      return
    }

    setSendBlockAlert(null)
    setConversationInputText('')
    // The user's own message and its reply land in view (review L4), even
    // after an arrival or a scroll up left the thread off the bottom.
    isArrivalHeldRef.current = false
    isPinnedToBottomRef.current = true
    scrollConversationToBottom()
    currentTimedStageRef.current = null
    currentStageStartedAtMsRef.current = null
    setStageDurationsMs({})
    const now = Date.now()
    setStatusTimerStartedAtMs(now)
    setStatusTimerNowMs(now)

    if (conversationInputRef.current) {
      conversationInputRef.current.style.overflowY = 'hidden'
      conversationInputRef.current.style.height = `${CHAT_INPUT_MIN_HEIGHT}px`
      // A11d (H4): after a send from Send, focus goes to the box, never the page.
      conversationInputRef.current.focus()
    }
  }

  const handleConversationSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    sendConversationMessage()
  }

  const handleConversationKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendConversationMessage()
    }
  }

  const streamStatusWithElapsed = (() => {
    if (!streamStatusLabel || !hasActiveStreamStatus || statusTimerStartedAtMs === null) {
      return streamStatusLabel
    }

    const elapsedSeconds = Math.max(
      0,
      Math.floor((statusTimerNowMs - statusTimerStartedAtMs) / 1000),
    )
    return `${streamStatusLabel} (${formatStatusElapsed(elapsedSeconds)})`
  })()

  const mergeStatusWithElapsed = (() => {
    if (!mergeStatusLabel || mergeTimerStartedAtMs === null) {
      return null
    }

    const elapsedSeconds = Math.max(
      0,
      Math.floor((mergeTimerNowMs - mergeTimerStartedAtMs) / 1000),
    )
    return `${mergeStatusLabel} (${formatStatusElapsed(elapsedSeconds)})`
  })()

  // An outcome the line shows (C6, C10, C13); C7, C9 and C1 show in the thread.
  const composerOutcomeEntry =
    composerStatus && composerStatus.placement === 'line' && !composerStatus.isProgress ? composerStatus : null
  // Progress keeps today's clock: C5 and C8 are the stream's own stage line;
  // C4 says "Sending…" on the same counter.
  const progressElapsed =
    statusTimerStartedAtMs === null
      ? ''
      : ` (${formatStatusElapsed(Math.max(0, Math.floor((statusTimerNowMs - statusTimerStartedAtMs) / 1000)))})`
  const composerProgressEntry = !composerStatus?.isProgress
    ? null
    : composerStatus.text === COMPOSER_TEXT.sendingLabel
      ? `${composerStatus.text}${progressElapsed}`
      : (streamStatusWithElapsed ?? composerStatus.text)
  // C7, C9: the note goes under the saved message whose reply failed, the latest one sent.
  const replyFailedMessage =
    conversation.lastOutcome === 'reply_failed'
      ? [...messages].reverse().find((message) => message.role === 'user' && !message.metadata?.eventType)
      : undefined

  type StatusSeverity = 'error' | 'merge' | 'info'

  const refusedSendEntry =
    refusedSendReason !== null && mergeFlow.send.state === 'blocked' && mergeFlow.send.reason === refusedSendReason
      ? refusedSendReason
      : null
  // A request in flight shows its label and elapsed time; otherwise the last outcome.
  const mergeStatusEntry = mergeStatusWithElapsed ?? mergeFlow.status?.text ?? null

  // A11c: only stream and composer entries are live (`isLive`). Merge entries
  // are announced through the merge regions instead, so the start label and
  // its counter are never read out.
  const activeStatusEntry: { message: string; severity: StatusSeverity; isLive: boolean } | null =
    sendBlockAlert
      ? { message: sendBlockAlert, severity: 'error', isLive: false }
      : refusedSendEntry
        ? { message: refusedSendEntry, severity: 'error', isLive: false }
        : composerOutcomeEntry
          ? { message: composerOutcomeEntry.text, severity: composerOutcomeEntry.severity, isLive: false }
          : mergeStatusEntry
            ? {
                message: mergeStatusEntry,
                severity: mergeError === 'generation_failed' || mergeError === 'cancel_failed' ? 'error' : 'merge',
                isLive: false,
              }
            : composerProgressEntry
              ? { message: composerProgressEntry, severity: 'info', isLive: false }
              : isMerged
                ? { message: 'This branch has been merged. No new messages here; you can still branch from a reply.', severity: 'merge', isLive: false }
                : null

  const statusBarClass: Record<StatusSeverity, string> = {
    error: 'border-error-wash bg-error-tint text-error-strong',
    merge: 'border-merged-wash bg-merged-tint text-merged-strong',
    info: 'border-info-wash bg-info-tint text-info-strong',
  }

  // Keyboard resize for the separator: arrows move the seam one step; the
  // width state clamps the result the same way pointer drags are clamped.
  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? RESIZE_KEY_STEP * 4 : RESIZE_KEY_STEP
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onWidthChange(width + step)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onWidthChange(width - step)
    }
  }

  // A12a spec §8 (review M5): at narrow, when the fixed chrome leaves the message
  // list less than its floor, the panel scrolls as one column instead of clipping,
  // so focusing the composer brings it and Send into view. Every child keeps its
  // own height (`flex-none`), and the chrome below the list is scroll padding, so
  // following the latest reply never scrolls the composer away. Above the
  // threshold nothing changes.
  const compact = useChromeOverflow(panelRef, conversationScrollRef, isNarrow)

  // Review M3: the switch moves the thread to the other scroller, and the old
  // one's offset does not carry over (the list's collapses to 0 as it grows to
  // its content). Re-apply what the reader had: the held arrival (A11b S17), or
  // the bottom while following. A control the user focused inside the panel
  // (the composer as the keyboard opens) was already brought into view by
  // `useChromeOverflow`, and wins.
  useLayoutEffect(() => {
    if (isColumnScrollingRef.current === compact.overflows) {
      return
    }
    isColumnScrollingRef.current = compact.overflows
    const panel = panelRef.current
    const focused = document.activeElement
    if (!panel || (focused !== panel && panel.contains(focused))) {
      return
    }
    if (isArrivalHeldRef.current) {
      conversationScrollRef.current
        ?.querySelector<HTMLElement>('[data-merge-arrival]')
        ?.scrollIntoView({ block: 'start', behavior: 'auto' })
    } else if (isPinnedToBottomRef.current) {
      scrollConversationToBottom()
    }
  }, [compact.overflows])

  return (
    // A13 stage 2 (A-T3e §4): a named region, not a complementary pane.
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label="Conversation"
      data-conversation-panel=""
      data-compact={compact.overflows || undefined}
      className={`relative flex h-full min-h-0 shrink-0 flex-col bg-bg-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus ${compact.overflows ? 'overflow-y-auto *:flex-none' : 'overflow-hidden'} ${isNarrow ? 'w-full' : 'border-l border-border-default'}`}
      style={
        isNarrow
          ? compact.overflows
            ? { scrollPaddingBottom: `${compact.trailingChrome}px` }
            : undefined
          : { width: `${width}px` }
      }
    >
      {isNarrow ? null : (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize conversation panel"
          aria-valuenow={Math.round(width)}
          aria-valuemin={Math.round(minWidth)}
          aria-valuemax={Math.round(maxWidth)}
          tabIndex={0}
          className="absolute inset-y-0 left-0 w-2 -translate-x-1 cursor-ew-resize touch-none hover:bg-accent-wash/60 focus-visible:bg-accent-wash focus-visible:outline-none"
          onPointerDown={handleResizeStart}
          onKeyDown={handleResizeKeyDown}
        />
      )}

      <ConversationPanelHeader
        topic={node.title}
        conclusion={getNodeConclusion(messages, conversation.messagesLoadError)}
        isFullscreen={isFullscreen}
        onToggleFullScreen={onToggleFullScreen}
        showFullscreenToggle={!isNarrow}
        onClose={onClose}
        mergeFlow={mergeFlow}
        mergeButtonRef={mergeButtonRef}
        onInitiateMerge={handleInitiateMerge}
        onCancelMerge={handleCancelMerge}
        mergeReasonId={mergeReasonId}
      />
      {parentNode ? (
        <BranchProvenanceBar
          parentId={parentNode.id}
          parentTitle={parentNode.title}
          sourceLabel={conversationView.branchSummaryLabel}
        />
      ) : null}
      <MergeReviewContext.Provider value={mergeReview}>
        <ConversationMessageList
          nodeId={node.id}
          messages={messages}
          inheritedMessages={conversationView.inheritedMessages}
          branchEventMessage={conversationView.branchEventMessage}
          branchSummaryLabel={conversationView.branchSummaryLabel}
          conversationModel={conversationModel}
          isLoading={conversation.isLoadingMessages}
          errorMessage={conversation.messagesLoadError}
          inheritedErrorMessage={conversationView.inheritedMessagesLoadError}
          onRetryLoad={conversation.refetchMessages}
          failedMessageIds={conversation.failedMessageIds}
          replyFailedNote={
            replyFailedMessage ? { messageId: replyFailedMessage.id, text: COMPOSER_TEXT.replyFailed } : null
          }
          onRetryFailedMessage={(messageId) => {
            // Retry is a send: refused like Send while a reply is in flight
            // (review F1); focus stays on Retry, which stays.
            if (refuseBlockedSend()) {
              return
            }
            if (!conversation.retryFailedMessage(messageId)) {
              refuseUnqueuedSend()
              return
            }
            // The failed message's own controls go with it: focus to the box (C6, C10).
            conversationInputRef.current?.focus()
          }}
          onDismissFailedMessage={(messageId) => {
            conversation.dismissFailedMessage(messageId)
            conversationInputRef.current?.focus()
          }}
          onBranchFollowupCreated={onOpenBranchConversation}
          onNodeIsMerged={handleMergedElsewhere}
          onMergeActionPending={onMergeActionPending}
          onMergeActionSettled={onMergeActionSettled}
          mergeArrivalMessageId={arrivalMessageId}
          isMergeJustApproved={arrival?.mergeEventMessageId != null}
          conversationScrollRef={conversationScrollRef}
          bottomAnchorRef={conversationBottomAnchorRef}
        />
      </MergeReviewContext.Provider>
      {!activeStatusEntry && mergeFlow.card.state !== 'absent' ? (
        // R1 item 13: the message list is bottom-anchored, so a status line that
        // clears under a pending proposal ("Proposal ready" after a few seconds)
        // would drop the card, Approve included, under a resting pointer. The
        // line keeps its height, empty, while the card is on screen.
        <p aria-hidden="true" className="invisible m-0 shrink-0 border-t px-4 py-2 text-caption">
          {' '}
        </p>
      ) : null}
      <ConversationStatusLine
        entry={
          activeStatusEntry
            ? { message: activeStatusEntry.message, className: statusBarClass[activeStatusEntry.severity] }
            : null
        }
        lineId={statusLineId}
        announcement={composerStatus?.politeness === 'polite' ? composerStatus.text : null}
        refusal={conversationRefusal}
        isUserPresent={isUserPresent}
      />
      {runtimeSummary ? (
        <details className="shrink-0 border-t border-border-default bg-bg-subtle">
          <summary className="cursor-pointer px-4 py-1.5 text-caption text-text-muted transition-colors duration-150 hover:bg-bg-muted">
            Runtime
          </summary>
          <p className="m-0 px-4 pb-2 text-caption text-text-muted">{runtimeSummary}</p>
        </details>
      ) : null}
      {!isReadOnly ? (
        <ConversationComposer
          conversationModel={conversationModel}
          setConversationModel={setConversationModel}
          conversationInputText={conversationInputText}
          onConversationInputChange={setConversationInputText}
          onInputResize={adjustConversationInputHeight}
          onConversationKeyDown={handleConversationKeyDown}
          onConversationSubmit={handleConversationSubmit}
          conversationInputRef={conversationInputRef}
          send={composer.send}
          hint={composerHint}
          sendReasonElsewhereId={
            composer.send.state !== 'disabled'
              ? null
              : activeStatusEntry?.message === composer.send.reason
                ? statusLineId
                : // Review F13: Merge already says why ("Available when the reply finishes.").
                  mergeFlow.merge.state === 'disabled' && mergeFlow.merge.reason === composer.send.reason
                  ? mergeReasonId
                  : null
          }
        />
      ) : null}
      {/* A11c: mounted with the panel and empty until a merge announcement.
          `alert` is the assertive live role; a bare `aria-live` element may
          not carry a label (axe aria-prohibited-attr). */}
      <div role="status" aria-label="Merge updates" className="sr-only">
        {mergeAnnouncements.polite}
      </div>
      <div role="alert" aria-label="Merge alerts" className="sr-only">
        {mergeAnnouncements.assertive}
      </div>
    </section>
  )
}
