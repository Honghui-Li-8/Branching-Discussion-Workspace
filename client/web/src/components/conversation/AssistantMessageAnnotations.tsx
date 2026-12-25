import {
  Annotorious,
  useAnnotations,
  useAnnotator,
  useSelection,
} from '@annotorious/react'
import {
  TextAnnotationPopup,
  TextAnnotator,
  UserSelectAction,
  W3CTextFormat,
  type RecogitoTextAnnotator,
  type TextAnnotation,
  type W3CTextAnnotation,
} from '@recogito/react-text-annotator'
import { NOT_ANNOTATABLE_SELECTOR } from '@recogito/text-annotator'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'
import type { ReactNode, Ref, RefObject } from 'react'
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { trpc } from '../../trpc'
import { AssistantSelectionMenu } from './AssistantSelectionMenu'
import { describeBranchFailure } from './branchFailureReason'
import {
  attemptAfterFailure,
  clearFollowupDraft,
  readFollowupDraft,
  resolveFollowupAttempt,
  updateFollowupDraft,
  type FollowupAttempt,
} from './followupDrafts'
import {
  buildBranchSelectionPayload,
  buildWholeReplyRange,
  canSubmitBranchRequest,
} from './assistantBranchRequest'
import {
  ASSISTANT_ANNOTATION_KIND_PREFIX,
  getAnnotationInteractionMode,
  getBranchActionKind,
  isDisplayOnlyAnnotationKind,
  isPersistedMessageId,
  parseAnnotationKindTag,
  resolveAnnotationKind,
  type AssistantAnnotationKind,
} from './assistantAnnotationLogic'
import { useAssistantAnnotationSession } from './assistantAnnotationSession'
import { useAnnotationHydration } from './assistantAnnotationHydration'
import { findAnnotationIdFromClick } from './assistantAnnotationHitTest'
import { useBranchRequest } from '../discussion-tree/branchRequestContext'

/** Lets a control outside the annotation layer select the whole reply. */
export type WholeReplySelectionHandle = {
  /** `opener` is the control that asked; focus returns to it when the menu is dismissed. */
  selectWholeReply: (opener?: HTMLElement) => void
}

// Which open menu came from "Branch from this reply", so only that path moves focus (A11a).
// A drag selection must not: moving focus collapses the document selection, and Recogito's
// selectionchange handler then deletes the just-dragged annotation and closes the menu.
type WholeReplyOpen = {
  annotationId: string
  opener: HTMLElement | null
}

type AssistantMessageAnnotationWrapperProps = {
  messageId: string
  conversationModel?: string
  readOnly?: boolean
  wholeReplyRef?: Ref<WholeReplySelectionHandle>
  /**
   * The reply's "Branch from this reply" control: where focus goes when a menu
   * opened by a drag is dismissed, so it never lands on <body> (A11e).
   */
  fallbackFocusRef?: RefObject<HTMLElement | null>
  onBranchFollowupCreated?: (
    nodeId: string,
    branchFollowupBootstrap: {
      turnId: string
      userFollowupMessageId: string | null
      text: string
      status: RouterOutputs['branchAndSendFollowup']['status']
    },
  ) => void
  children: ReactNode
}

const LOCAL_ANNOTATION_USER = {
  id: 'local-assistant-annotation-user',
  name: 'Local Assistant Annotator',
}

const buildAnnotationSource = (messageId: string) => `assistant-message:${messageId}`

type RouterOutputs = inferRouterOutputs<AppRouter>
type RouterInputs = inferRouterInputs<AppRouter>
type BackendMessageAnnotation = RouterOutputs['messageAnnotationsByMessage'][number]
type BranchAndSendFollowupInput = RouterInputs['branchAndSendFollowup']

const mapBackendAnnotationToW3C = (
  annotation: BackendMessageAnnotation,
  source: string,
): W3CTextAnnotation => {
  const targets = annotation.selectorJson.selector.map((selector, index) => ({
    id: `${annotation.id}-target-${index}`,
    source,
    selector: [
      {
        type: 'TextQuoteSelector' as const,
        exact: selector.quote,
      },
      {
        type: 'TextPositionSelector' as const,
        start: selector.start,
        end: selector.end,
      },
    ],
  }))

  return {
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    type: 'Annotation',
    id: annotation.id,
    body: [
      {
        purpose: 'tagging',
        value: `${ASSISTANT_ANNOTATION_KIND_PREFIX}${annotation.kind}`,
      },
    ],
    target: targets.length === 1 ? targets[0]! : targets,
    created: annotation.createdAt,
    modified: annotation.updatedAt,
    properties: {
      kind: annotation.kind,
    },
  }
}

const createIdempotencyKey = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }

  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

type BranchSelectionPayload = NonNullable<ReturnType<typeof buildBranchSelectionPayload>>

/** Identifies a selection across menu opens, for key reuse and stored failures. */
const selectionFingerprint = (selection: BranchSelectionPayload): string => JSON.stringify(selection)

/**
 * The attempt a branch press belongs to (A11e), stored with the draft: see
 * `resolveFollowupAttempt` for when a retry reuses the idempotency key.
 */
const resolveBranchAttempt = (messageId: string, fingerprint: string, text: string): FollowupAttempt => {
  const attempt = resolveFollowupAttempt(
    readFollowupDraft(messageId).attempt,
    { selectionFingerprint: fingerprint, text },
    createIdempotencyKey,
  )
  updateFollowupDraft(messageId, { attempt })
  return attempt
}

const getSelectedTextFromAnnotation = (annotation: TextAnnotation): string =>
  annotation.target.selector
    .map((selector) => selector.quote.trim())
    .filter(Boolean)
    .join(' ')

const getAnnotationTextLength = (annotation: TextAnnotation): number =>
  annotation.target.selector.reduce(
    (total, selector) => total + selector.quote.trim().length,
    0,
  )

const getKindBody = (annotation: TextAnnotation | W3CTextAnnotation) => {
  const bodies =
    'bodies' in annotation
      ? annotation.bodies
      : Array.isArray(annotation.body)
        ? annotation.body
        : [annotation.body]

  return bodies.find((body: { value?: string }) => parseAnnotationKindTag(body.value) !== null)
}

const getAnnotationKind = (
  annotation: TextAnnotation | W3CTextAnnotation,
): AssistantAnnotationKind => {
  return resolveAnnotationKind({
    propertiesKind: annotation.properties?.kind,
    legacyTagValue: getKindBody(annotation)?.value,
  })
}

const setAnnotationKind = (
  annotator: RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation>,
  annotation: TextAnnotation,
  kind: AssistantAnnotationKind,
) => {
  annotator.state.store.updateAnnotation(annotation.id, {
    ...annotation,
    properties: {
      ...(annotation.properties ?? {}),
      kind,
    },
  })
}

const isWordCharacter = (value: string): boolean =>
  /[\p{L}\p{N}_]/u.test(value)

const buildRangeFromOffsets = (
  offsetReference: HTMLElement,
  start: number,
  end: number,
): Range | null => {
  const doc = offsetReference.ownerDocument
  if (!doc) {
    return null
  }

  const walker = doc.createTreeWalker(offsetReference, NodeFilter.SHOW_TEXT)

  let currentOffset = 0
  let startNode: Node | null = null
  let endNode: Node | null = null
  let startNodeOffset = 0
  let endNodeOffset = 0

  let textNode = walker.nextNode()
  while (textNode) {
    const text = textNode.textContent ?? ''
    const nextOffset = currentOffset + text.length

    if (!startNode && start <= nextOffset) {
      startNode = textNode
      startNodeOffset = Math.max(0, start - currentOffset)
    }

    if (!endNode && end <= nextOffset) {
      endNode = textNode
      endNodeOffset = Math.max(0, end - currentOffset)
      break
    }

    currentOffset = nextOffset
    textNode = walker.nextNode()
  }

  if (!startNode || !endNode) {
    return null
  }

  const nextRange = doc.createRange()
  nextRange.setStart(startNode, startNodeOffset)
  nextRange.setEnd(endNode, endNodeOffset)
  return nextRange
}

const snapSelectorToWholeWord = (
  selector: TextAnnotation['target']['selector'][number],
  fallbackReference: HTMLElement,
): TextAnnotation['target']['selector'][number] => {
  const offsetReference = selector.offsetReference ?? fallbackReference
  const textContent = offsetReference.textContent ?? ''

  if (!textContent.length) {
    return selector
  }

  const maxOffset = textContent.length
  let start = Math.max(0, Math.min(selector.start, maxOffset))
  let end = Math.max(start, Math.min(selector.end, maxOffset))

  while (start < end && !isWordCharacter(textContent[start]!)) {
    start += 1
  }

  while (end > start && !isWordCharacter(textContent[end - 1]!)) {
    end -= 1
  }

  while (start > 0 && isWordCharacter(textContent[start - 1]!)) {
    start -= 1
  }

  while (end < maxOffset && isWordCharacter(textContent[end]!)) {
    end += 1
  }

  if (start >= end) {
    return selector
  }

  const nextRange = buildRangeFromOffsets(offsetReference, start, end)
  if (!nextRange) {
    return selector
  }

  return {
    ...selector,
    start,
    end,
    quote: textContent.slice(start, end),
    range: nextRange,
  }
}

const getWholeWordTarget = (
  annotation: TextAnnotation,
  fallbackReference: HTMLElement,
): TextAnnotation['target'] | null => {
  let hasChanges = false

  const selectors = annotation.target.selector.map((selector) => {
    const nextSelector = snapSelectorToWholeWord(selector, fallbackReference)
    if (
      nextSelector.start !== selector.start ||
      nextSelector.end !== selector.end ||
      nextSelector.quote !== selector.quote
    ) {
      hasChanges = true
    }

    return nextSelector
  })

  if (!hasChanges) {
    return null
  }

  return {
    ...annotation.target,
    selector: selectors,
  }
}

/**
 * The whole reply as one selector. Offsets count only annotatable text, as Recogito's own do:
 * the selection popup renders inside the annotator element (`asPortal={false}`) and is marked
 * not-annotatable, so its text is skipped whether or not it is still mounted.
 */
const buildWholeReplySelector = (
  annotatorElement: HTMLElement,
): TextAnnotation['target']['selector'][number] | null => {
  const doc = annotatorElement.ownerDocument
  const walker = doc.createTreeWalker(annotatorElement, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest(NOT_ANNOTATABLE_SELECTOR)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  })

  const textNodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    textNodes.push(node as Text)
  }

  const wholeReply = buildWholeReplyRange(textNodes.map((node) => node.data).join(''))
  if (!wholeReply) {
    return null
  }

  const range = doc.createRange()
  let nodeStart = 0
  let hasStart = false
  for (const node of textNodes) {
    const nodeEnd = nodeStart + node.data.length
    if (!hasStart && wholeReply.start < nodeEnd) {
      range.setStart(node, wholeReply.start - nodeStart)
      hasStart = true
    }
    if (hasStart && wholeReply.end <= nodeEnd) {
      range.setEnd(node, wholeReply.end - nodeStart)
      return { ...wholeReply, range }
    }
    nodeStart = nodeEnd
  }

  return null
}

type AssistantWholeReplySelectorProps = {
  handleRef: Ref<WholeReplySelectionHandle>
  onWholeReplyOpen: (open: WholeReplyOpen) => void
}

// Rendered outside <TextAnnotator> so it adds nothing to the annotated text. It opens the same
// popup a drag selection opens, by adding and selecting a transient annotation of the same shape.
const AssistantWholeReplySelector = ({
  handleRef,
  onWholeReplyOpen,
}: AssistantWholeReplySelectorProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()

  useImperativeHandle(
    handleRef,
    () => ({
      selectWholeReply: (opener) => {
        if (!annotator) {
          return
        }

        annotator.cancelSelected()

        const selector = buildWholeReplySelector(annotator.element)
        if (!selector) {
          return
        }

        // Any unique client id; the drag path's ids are client-made too.
        const id = createIdempotencyKey()
        const annotation: TextAnnotation = {
          id,
          bodies: [],
          target: {
            annotation: id,
            selector: [{ id: `${id}-selector`, ...selector }],
          },
        }

        onWholeReplyOpen({ annotationId: id, opener: opener ?? null })
        annotator.state.store.addAnnotation(annotation)
        annotator.setSelected(id, true)
      },
    }),
    [annotator, onWholeReplyOpen],
  )

  return null
}

type AssistantAnnotationHydrationProps = {
  initialAnnotations: W3CTextAnnotation[]
  suspendHydration: boolean
}

const AssistantAnnotationHydration = ({
  initialAnnotations,
  suspendHydration,
}: AssistantAnnotationHydrationProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()
  const { selected } = useSelection<TextAnnotation>()

  useAnnotationHydration({
    annotator,
    initialAnnotations,
    suspend: suspendHydration,
    selectionActive: selected.length > 0,
  })

  return null
}

type AssistantAnnotationPopupProps = {
  messageId: string
  conversationModel: string
  initiallyPersistedAnnotationIds: string[]
  readOnly: boolean
  onBranchPendingStateChange: (pending: boolean) => void
  onBranchFollowupCreated?: AssistantMessageAnnotationWrapperProps['onBranchFollowupCreated']
  isBranchPending: boolean
  wholeReplyOpen: WholeReplyOpen | null
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

const AssistantAnnotationPopup = ({
  messageId,
  conversationModel,
  initiallyPersistedAnnotationIds,
  readOnly,
  onBranchPendingStateChange,
  onBranchFollowupCreated,
  isBranchPending,
  wholeReplyOpen,
  fallbackFocusRef,
}: AssistantAnnotationPopupProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()
  const utils = trpc.useUtils()
  // Marks the parent tree card while the branch is created (A11a); no-ops outside the tree.
  const { branchRequestStarted, branchRequestFailed } = useBranchRequest()
  const branchAndSendFollowupMutation = trpc.branchAndSendFollowup.useMutation()
  const suggestMutation = trpc.messageSuggestFromSelection.useMutation()
  const deleteAnnotationMutation = trpc.messageAnnotationDelete.useMutation()
  const persistedAnnotationIdSet = useMemo(
    () => new Set(initiallyPersistedAnnotationIds),
    [initiallyPersistedAnnotationIds],
  )
  const {
    clearPendingDismissState,
    consumePendingDismiss,
    markAnnotationPersisted,
    removeAnnotationTracking,
    setPendingDismissAnnotation,
  } = useAssistantAnnotationSession({
    annotator,
    initiallyPersistedAnnotationIds,
  })
  const isBranchActionPending = !canSubmitBranchRequest({
    hasPendingBranchRequest: isBranchPending,
    isBranchMutationPending: branchAndSendFollowupMutation.isPending,
  })

  return (
    <TextAnnotationPopup
      asPortal={false}
      onClose={() => {
        if (!annotator) {
          return
        }

        const { annotationId, shouldDelete } = consumePendingDismiss()
        if (!annotationId || !shouldDelete) {
          return
        }

        annotator.removeAnnotation(annotationId)
        removeAnnotationTracking(annotationId)
      }}
      popup={({ annotation }) => {
        if (readOnly) {
          return null
        }

        const selectedText = getSelectedTextFromAnnotation(annotation)
        const annotationKind = getAnnotationKind(annotation)
        const isWholeReplyMenu = wholeReplyOpen?.annotationId === annotation.id
        setPendingDismissAnnotation(annotation.id)

        // Dismiss — closes the popup without deleting the annotation.
        // For transient annotations (just selected, not yet saved) the selection is cancelled.
        // Deletion of persisted annotations is routed to the 5 s long-press on Branch.
        const handleDismiss = () => {
          if (!annotator) {
            return
          }

          clearPendingDismissState()

          const isPersistedAnnotation = persistedAnnotationIdSet.has(annotation.id)
          if (!isPersistedAnnotation) {
            // Cancel the just-made selection
            annotator.removeAnnotation(annotation.id)
            removeAnnotationTracking(annotation.id)
          }

          annotator.cancelSelected()
          // A drag leaves the text selected. Left behind, a press inside it
          // drags the text instead of starting a new selection, so dragging
          // the same words again opened nothing.
          const documentSelection = document.getSelection()
          if (documentSelection && documentSelection.rangeCount > 0 && documentSelection.containsNode(annotator.element, true)) {
            documentSelection.removeAllRanges()
          }
        }

        if (isDisplayOnlyAnnotationKind(annotationKind)) {
          return (
            <div className="max-w-[320px] rounded-[18px] border border-[#b5d8e6] bg-[#f4fbfd] p-4 text-[#2a6378] shadow-[0_18px_48px_rgba(27,79,101,0.18)] backdrop-blur-[10px]">
              <p className="m-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#4d8194]">
                Branch origin
              </p>
              <p className="mt-2 mb-0 text-sm leading-relaxed">
                {selectedText || 'Selected branch source'}
              </p>
              <p className="mt-3 mb-0 text-[12px] leading-snug text-[#5d8291]">
                Provenance highlight only. This annotation cannot be edited, converted, or deleted.
              </p>
              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  className="rounded-full border border-[#bddae5] bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-[#35667a]"
                  onClick={handleDismiss}
                >
                  Close
                </button>
              </div>
            </div>
          )
        }

        // Delete — removes the annotation locally and from the backend if persisted.
        // Triggered by the 5 s long-press on the Branch button.
        const handleDeleteAnnotation = () => {
          if (!annotator) {
            return
          }

          clearPendingDismissState()
          annotator.removeAnnotation(annotation.id)
          removeAnnotationTracking(annotation.id)
          annotator.cancelSelected()

          const isPersistedAnnotation = persistedAnnotationIdSet.has(annotation.id)
          if (!isPersistedAnnotation) {
            return
          }

          deleteAnnotationMutation.mutate(
            { annotationId: annotation.id },
            {
              onSuccess: async () => {
                await Promise.all([
                  utils.messageAnnotationsByMessage.invalidate({ messageId }),
                  utils.nodesByWorkspace.invalidate(),
                ])
              },
              onError: async (error) => {
                console.error('[assistant-selection] failed to delete annotation', {
                  messageId,
                  annotationId: annotation.id,
                  error: error.message,
                })
                await Promise.all([
                  utils.messageAnnotationsByMessage.invalidate({ messageId }),
                  utils.nodesByWorkspace.invalidate(),
                ])
              },
            },
          )
        }

        // A11e: the menu stays open until the server says yes. Nothing on the
        // reply changes before that — no re-kind, no persisted mark, no close —
        // so a refusal leaves the menu, the typed follow-up, focus on Branch and
        // a reason, and nothing to roll back (closing it then leaves no highlight).
        const handleConfirmSelection = (inputText: string) => {
          if (!annotator || isBranchActionPending) {
            return
          }

          const trimmedInputText = inputText.trim()
          if (!trimmedInputText.length) {
            return
          }

          const selection = buildBranchSelectionPayload(annotation.target.selector)
          if (!selection) {
            console.error('[assistant-selection] unable to build valid branch selection payload', {
              messageId,
              annotationId: annotation.id,
            })
            clearPendingDismissState()
            annotator.cancelSelected()
            return
          }
          const currentKind = getAnnotationKind(annotation)
          const nextBranchKind = getBranchActionKind(currentKind)
          const sourceAnnotationId =
            nextBranchKind === 'suggestion-branch' && persistedAnnotationIdSet.has(annotation.id)
              ? annotation.id
              : undefined
          const branchActionKind: BranchAndSendFollowupInput['annotationKind'] =
            nextBranchKind === 'suggestion-branch' && !sourceAnnotationId
              ? 'branch'
              : nextBranchKind === 'suggestion-branch'
                ? 'suggestion-branch'
                : 'branch'
          // One request identity per attempt: a retry from the same selection
          // reuses the key, so a lost response is replayed, not duplicated; an
          // edited retry after a may-have-written failure does not (review M3).
          const attempt = resolveBranchAttempt(messageId, selectionFingerprint(selection), trimmedInputText)
          const branchInput: BranchAndSendFollowupInput = {
            messageId,
            sourceAnnotationId,
            annotationKind: branchActionKind,
            idempotencyKey: attempt.key,
            selection,
            text: trimmedInputText,
            model: conversationModel,
          }
          updateFollowupDraft(messageId, { failure: null })
          const wholeReply = isWholeReplyMenu

          onBranchPendingStateChange(true)
          const branchRequestToken = branchRequestStarted()
          console.log('[assistant-selection] selected text', {
            messageId,
            kind: branchActionKind,
            text: selectedText,
            inputText: trimmedInputText,
            annotationId: annotation.id,
          })

          branchAndSendFollowupMutation.mutate(branchInput, {
            onSuccess: async (result) => {
              // The follow-up was sent: only a successful branch discards the draft.
              clearFollowupDraft(messageId)
              // Read fresh from the store: the render's `annotation` may be stale,
              // or gone if the menu was closed while the request was in flight.
              const current = annotator.state.store.getAnnotation(annotation.id)
              if (current) {
                setAnnotationKind(annotator, current, branchActionKind)
                markAnnotationPersisted(annotation.id)
              }
              if (annotator.state.selection.isSelected(annotation.id)) {
                clearPendingDismissState()
                annotator.cancelSelected()
              }
              onBranchFollowupCreated?.(result.branchNodeId, {
                turnId: result.turnId,
                userFollowupMessageId: result.userFollowupMessageId,
                text: trimmedInputText,
                status: result.status,
              })

              await Promise.all([
                utils.messageAnnotationsByMessage.invalidate({ messageId }),
                utils.nodesByWorkspace.invalidate(),
              ])
            },
            onError: async (error) => {
              branchRequestFailed(branchRequestToken)
              console.error('[assistant-selection] failed to branch and send follow-up', {
                messageId,
                annotationId: annotation.id,
                error: error.message,
              })
              const failure = describeBranchFailure(error, { wholeReply, keyRenewed: attempt.keyRenewed })
              // Kept with the draft: shown now, and on reopen over this selection.
              updateFollowupDraft(messageId, {
                attempt: attemptAfterFailure(attempt, failure, trimmedInputText, createIdempotencyKey),
                failure: { selectionFingerprint: attempt.selectionFingerprint, failure },
              })
              if (failure.mayHaveWritten) {
                // The branch may exist: show what the server has (review M3).
                await Promise.all([
                  utils.messageAnnotationsByMessage.invalidate({ messageId }),
                  utils.nodesByWorkspace.invalidate(),
                ])
              }
            },
            onSettled: () => {
              onBranchPendingStateChange(false)
            },
          })
        }

        const handleSuggestSelection = (inputText: string) => {
          if (!annotator || suggestMutation.isPending) {
            return
          }

          const selection = buildBranchSelectionPayload(annotation.target.selector)
          if (!selection) {
            console.error('[assistant-selection] unable to build valid suggest selection payload', {
              messageId,
              annotationId: annotation.id,
            })
            clearPendingDismissState()
            annotator.cancelSelected()
            return
          }

          setAnnotationKind(annotator, annotation, 'suggestion')
          markAnnotationPersisted(annotation.id)
          clearPendingDismissState()
          console.log('[assistant-selection] selected text', {
            messageId,
            kind: 'suggestion',
            text: selectedText,
            inputText,
            annotationId: annotation.id,
          })
          annotator.cancelSelected()

          suggestMutation.mutate(
            {
              messageId,
              sourceAnnotationId: persistedAnnotationIdSet.has(annotation.id)
                ? annotation.id
                : undefined,
              selection,
              idempotencyKey: createIdempotencyKey(),
            },
            {
              onSuccess: async (result) => {
                utils.messageAnnotationsByMessage.setData(
                  { messageId },
                  (currentAnnotations) => {
                    const current = currentAnnotations ?? []
                    const alreadyPresent = current.some(
                      (existingAnnotation) => existingAnnotation.id === result.id,
                    )
                    if (alreadyPresent) {
                      return current
                    }

                    return [...current, result]
                  },
                )
                await utils.messageAnnotationsByMessage.invalidate({ messageId })
              },
              onError: async (error) => {
                console.error('[assistant-selection] failed to create suggestion from selection', {
                  messageId,
                  annotationId: annotation.id,
                  error: error.message,
                })
                await utils.messageAnnotationsByMessage.invalidate({ messageId })
              },
            },
          )
        }

        const storedDraft = readFollowupDraft(messageId)
        const currentSelection = buildBranchSelectionPayload(annotation.target.selector)
        // A stored failure belongs to the selection it came from (review M4).
        const storedFailure =
          storedDraft.failure &&
          currentSelection &&
          storedDraft.failure.selectionFingerprint === selectionFingerprint(currentSelection)
            ? storedDraft.failure.failure
            : null

        return (
          <AssistantSelectionMenu
            selectedText={selectedText}
            onBranch={handleConfirmSelection}
            onSuggest={handleSuggestSelection}
            onDelete={handleDeleteAnnotation}
            onDismiss={handleDismiss}
            isBranchActionPending={isBranchActionPending}
            focusInputOnOpen={isWholeReplyMenu}
            returnFocusTo={isWholeReplyMenu ? wholeReplyOpen.opener : null}
            fallbackFocus={fallbackFocusRef?.current ?? null}
            initialDraft={storedDraft.text}
            onDraftChange={(text) => updateFollowupDraft(messageId, { text, failure: null })}
            failure={storedFailure}
            // As the library's own focus-out close: the draft is already kept.
            onFocusLeave={() => annotator?.cancelSelected()}
          />
        )
      }}
    />
  )
}

const AssistantWholeWordSelectionEnforcer = () => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()
  const { selected } = useSelection<TextAnnotation>()

  useEffect(() => {
    if (!annotator || selected.length === 0) {
      return
    }

    const annotation = selected[0]?.annotation
    if (!annotation) {
      return
    }

    const wholeWordTarget = getWholeWordTarget(annotation, annotator.element)
    if (!wholeWordTarget) {
      return
    }

    annotator.state.store.updateTarget(wholeWordTarget)
  }, [annotator, selected])

  return null
}

type AssistantExistingAnnotationClickHandlerProps = {
  readOnly: boolean
}

const AssistantExistingAnnotationClickHandler = ({
  readOnly,
}: AssistantExistingAnnotationClickHandlerProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()

  useEffect(() => {
    if (!annotator || readOnly) {
      return
    }

    const handleClick = (event: MouseEvent) => {
      const annotations = annotator.state.store.all()
      const annotationId = findAnnotationIdFromClick({
        target: event.target,
        clientX: event.clientX,
        clientY: event.clientY,
        doc: document,
        annotatorElement: annotator.element,
        annotations,
      })

      if (annotationId) {
        const annotation = annotations.find((candidate) => candidate.id === annotationId)
        if (!annotation) {
          return
        }

        const interactionMode = getAnnotationInteractionMode({
          kind: getAnnotationKind(annotation),
          readOnly,
        })
        if (interactionMode === 'none') {
          return
        }

        annotator.setSelected(annotationId, interactionMode === 'edit')
      }
    }

    annotator.element.addEventListener('click', handleClick)
    return () => {
      annotator.element.removeEventListener('click', handleClick)
    }
  }, [annotator, readOnly])

  return null
}

type AssistantAnnotationLoadAnimatorProps = {
  shouldAnimateOnLoad: boolean
}

const AssistantAnnotationLoadAnimator = ({
  shouldAnimateOnLoad,
}: AssistantAnnotationLoadAnimatorProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()
  const annotations = useAnnotations<TextAnnotation>()
  const hasAnimatedRef = useRef(false)
  const animationCleanupTimeoutRef = useRef<number | null>(null)
  const animationFrameRef = useRef<number | null>(null)

  useEffect(() => {
    if (
      !shouldAnimateOnLoad ||
      !annotator ||
      hasAnimatedRef.current ||
      annotations.length === 0
    ) {
      return
    }

    let attempts = 0
    const maxAttempts = 12

    const applyLoadAnimation = () => {
      if (typeof window === 'undefined') {
        return
      }

      const highlightSegments = Array.from(
        annotator.element.querySelectorAll<HTMLElement>(
          '.r6o-span-highlight-layer .r6o-annotation',
        ),
      )

      if (highlightSegments.length === 0) {
        attempts += 1
        if (attempts < maxAttempts) {
          animationFrameRef.current = window.requestAnimationFrame(applyLoadAnimation)
        }
        return
      }

      hasAnimatedRef.current = true

      const lengthByAnnotationId = new Map<string, number>(
        annotations.map((annotation) => [annotation.id, getAnnotationTextLength(annotation)]),
      )

      let maxDurationMs = 0
      highlightSegments.forEach((segment) => {
        const annotationId = segment.dataset.annotation
        const textLength = annotationId ? lengthByAnnotationId.get(annotationId) ?? 0 : 0
        const durationMs = Math.max(
          320,
          Math.min(900, Math.round(320 + Math.sqrt(textLength) * 34)),
        )

        segment.classList.remove('assistant-annotation-load-anim')
        segment.style.setProperty('--assistant-annotation-delay', '0ms')
        segment.style.setProperty('--assistant-annotation-duration', `${durationMs}ms`)
        segment.classList.add('assistant-annotation-load-anim')

        if (durationMs > maxDurationMs) {
          maxDurationMs = durationMs
        }
      })

      const totalDurationMs = maxDurationMs + 80
      animationCleanupTimeoutRef.current = window.setTimeout(() => {
        highlightSegments.forEach((segment) => {
          segment.classList.remove('assistant-annotation-load-anim')
          segment.style.removeProperty('--assistant-annotation-delay')
          segment.style.removeProperty('--assistant-annotation-duration')
        })
      }, totalDurationMs)
    }

    if (typeof window !== 'undefined') {
      animationFrameRef.current = window.requestAnimationFrame(applyLoadAnimation)
    }

    return () => {
      if (typeof window === 'undefined') {
        return
      }

      if (animationFrameRef.current !== null) {
        window.cancelAnimationFrame(animationFrameRef.current)
      }

      if (animationCleanupTimeoutRef.current !== null) {
        window.clearTimeout(animationCleanupTimeoutRef.current)
      }
    }
  }, [shouldAnimateOnLoad, annotator, annotations])

  return null
}

export const AssistantMessageAnnotationWrapper = ({
  messageId,
  conversationModel = 'gpt-5',
  readOnly = false,
  wholeReplyRef,
  fallbackFocusRef,
  onBranchFollowupCreated,
  children,
}: AssistantMessageAnnotationWrapperProps) => {
  const [isBranchPending, setIsBranchPending] = useState(false)
  const [wholeReplyOpen, setWholeReplyOpen] = useState<WholeReplyOpen | null>(null)
  const shouldEnableAnnotations = useMemo(() => isPersistedMessageId(messageId), [messageId])

  const annotationSource = useMemo(() => buildAnnotationSource(messageId), [messageId])
  const messageAnnotationsQuery = trpc.messageAnnotationsByMessage.useQuery(
    { messageId },
    { enabled: shouldEnableAnnotations },
  )
  const initialAnnotations = useMemo(
    () =>
      (messageAnnotationsQuery.data ?? []).map((annotation) =>
        mapBackendAnnotationToW3C(annotation, annotationSource),
      ),
    [annotationSource, messageAnnotationsQuery.data],
  )
  const initialPersistedAnnotationIds = useMemo(
    () => initialAnnotations.map((annotation) => annotation.id),
    [initialAnnotations],
  )

  if (!shouldEnableAnnotations) {
    return <>{children}</>
  }

  return (
    <Annotorious>
      <TextAnnotator
        className="assistant-annotation-scope"
        adapter={(container) => W3CTextFormat(annotationSource, container)}
        user={LOCAL_ANNOTATION_USER}
        annotatingEnabled={!readOnly}
        userSelectAction={(annotation) => {
          const interactionMode = getAnnotationInteractionMode({
            kind: getAnnotationKind(annotation),
            readOnly,
          })

          switch (interactionMode) {
            case 'none':
              return UserSelectAction.NONE
            case 'select':
              return UserSelectAction.SELECT
            case 'edit':
            default:
              return UserSelectAction.EDIT
          }
        }}
        style={(annotation) => {
          const kind = getAnnotationKind(annotation)

          if (kind === 'suggestion') {
            return {
              fill: '#f9d97a',
              fillOpacity: 0.18,
            }
          }

          if (kind === 'branch-origin') {
            return {
              fill: '#72bed0',
              fillOpacity: 0.18,
              underlineStyle: 'dashed',
              underlineColor: '#3389a2',
              underlineThickness: 2,
              underlineOffset: 2,
            }
          }

          return {
            fill: '#f59e0b',
            fillOpacity: 0.3,
            underlineStyle: 'solid',
            underlineColor: '#f59e0b',
            underlineThickness: 2,
            underlineOffset: 2,
          }
        }}
      >
        {children}
        <AssistantAnnotationLoadAnimator
          shouldAnimateOnLoad={initialAnnotations.length > 0}
        />
        <AssistantExistingAnnotationClickHandler readOnly={readOnly} />
        {!readOnly ? <AssistantWholeWordSelectionEnforcer /> : null}
        <AssistantAnnotationPopup
          messageId={messageId}
          conversationModel={conversationModel}
          initiallyPersistedAnnotationIds={initialPersistedAnnotationIds}
          readOnly={readOnly}
          onBranchPendingStateChange={setIsBranchPending}
          onBranchFollowupCreated={onBranchFollowupCreated}
          isBranchPending={isBranchPending}
          wholeReplyOpen={wholeReplyOpen}
          fallbackFocusRef={fallbackFocusRef}
        />
      </TextAnnotator>
      <AssistantAnnotationHydration
        initialAnnotations={initialAnnotations}
        suspendHydration={isBranchPending}
      />
      {!readOnly && wholeReplyRef ? (
        <AssistantWholeReplySelector
          handleRef={wholeReplyRef}
          onWholeReplyOpen={setWholeReplyOpen}
        />
      ) : null}
    </Annotorious>
  )
}
