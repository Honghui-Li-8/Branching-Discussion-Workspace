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
import { isCancelledError } from '@tanstack/react-query'
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'
import type { ReactNode, Ref, RefObject } from 'react'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { trpc } from '../../trpc'
import { AssistantSelectionMenu } from './AssistantSelectionMenu'
import { BranchOriginPopup } from './BranchOriginPopup'
import { describeBranchFailure, describeHighlightActionFailure } from './branchFailureReason'
import { createAnnotationHighlightStyle, readCssToken } from './annotationHighlightStyle'
import {
  attemptAfterFailure,
  clearFollowupDraft,
  confirmBranchSource,
  isBranchSourceUnconfirmed,
  markBranchSourceUnconfirmed,
  readFollowupDraft,
  resolveFollowupAttempt,
  updateFollowupDraft,
  type FollowupAttempt,
} from './followupDrafts'
import {
  buildBranchSelectionPayload,
  buildWholeReplyRange,
  canSubmitBranchRequest,
  hasWholeReplyBranch,
} from './assistantBranchRequest'
import {
  ASSISTANT_ANNOTATION_KIND_PREFIX,
  canRemoveHighlight,
  getAnnotationInteractionMode,
  getBranchActionKind,
  isDisplayOnlyAnnotationKind,
  isPersistedMessageId,
  parseAnnotationKindTag,
  resolveAnnotationKind,
  suggestionOpenerNames,
  type AssistantAnnotationKind,
} from './assistantAnnotationLogic'
import { useAssistantAnnotationSession } from './assistantAnnotationSession'
import { useAnnotationHydration } from './assistantAnnotationHydration'
import { trackSelectionInput } from './selectionInputSource'
import { useConfirmBranchSources } from './useConfirmBranchSources'
import { findAnnotationIdFromClick } from './assistantAnnotationHitTest'
import { useBranchRequest } from '../discussion-tree/branchRequestContext'
import { useBranchStatus } from '../discussion-tree/branchStatusContext'

/** Lets a control outside the annotation layer select the whole reply. */
export type WholeReplySelectionHandle = {
  /** `opener` is the control that asked; focus returns to it when the menu is dismissed. */
  selectWholeReply: (opener?: HTMLElement) => void
}

// Which open menu came from a control (A11a): "Branch from this reply", or a saved
// suggestion's own control (A11e final review M2). Focus goes into the menu, and returns
// to the opener. A drag selection moves focus into the menu too (A11e), but only after the
// document selection is moved off the reply: collapsing it inside the reply (as focusing
// the input does) makes Recogito's selectionchange handler delete the just-dragged
// annotation and close the menu (`focusInputOnOpen: 'after-drag'` in AssistantSelectionMenu).
type MenuOpener = {
  annotationId: string
  opener: HTMLElement | null
  /** "Branch from this reply" (a transient whole-reply selection), else a saved suggestion. */
  wholeReply: boolean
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
  /**
   * FA-17: told whether the reply already has a branch from the whole of it,
   * so "Branch from this reply" can say so before anything is typed.
   */
  onWholeReplyBranchedChange?: (branched: boolean) => void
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
/** A stable empty list, so a reply with no saved annotations does not re-run the check each render. */
const NO_ANNOTATIONS: readonly BackendMessageAnnotation[] = []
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
  onWholeReplyOpen: (open: MenuOpener) => void
  /** The reply's saved annotations, from the server. */
  savedAnnotations: readonly BackendMessageAnnotation[]
  onWholeReplyBranchedChange?: (branched: boolean) => void
}

// Rendered outside <TextAnnotator> so it adds nothing to the annotated text. It opens the same
// popup a drag selection opens, by adding and selecting a transient annotation of the same shape.
const AssistantWholeReplySelector = ({
  handleRef,
  onWholeReplyOpen,
  savedAnnotations,
  onWholeReplyBranchedChange,
}: AssistantWholeReplySelectorProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()

  // FA-17: the whole-reply range is measured the way "Branch from this reply"
  // measures it, from the rendered text, and compared with the saved branches.
  useEffect(() => {
    if (!annotator || !onWholeReplyBranchedChange) {
      return
    }
    const wholeReply = buildWholeReplySelector(annotator.element)
    onWholeReplyBranchedChange(wholeReply !== null && hasWholeReplyBranch(savedAnnotations, wholeReply))
  }, [annotator, savedAnnotations, onWholeReplyBranchedChange])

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

        onWholeReplyOpen({ annotationId: id, opener: opener ?? null, wholeReply: true })
        annotator.state.store.addAnnotation(annotation)
        annotator.setSelected(id, true)
      },
    }),
    [annotator, onWholeReplyOpen],
  )

  return null
}

type AssistantSuggestionOpenersProps = {
  suggestions: Array<{ id: string; quote: string }>
  onOpen: (open: MenuOpener) => void
}

/**
 * A11e final review M2 (WCAG 2.1.1): drawn highlights are not focusable, so a saved
 * suggestion gets a control of its own, the keyboard's way to its menu (Remove
 * highlight, Branch). It works as "Branch from this reply" does: it opens the same
 * menu on the suggestion, focus goes into the follow-up box and comes back to it.
 * Hidden until focused, like a skip link: a pointer or a tap reaches the highlight
 * itself, and a reply with no suggestions adds no Tab stop. Grouped under one
 * name, so a screen reader hears them as one set (final review L3).
 */
const AssistantSuggestionOpeners = ({ suggestions, onOpen }: AssistantSuggestionOpenersProps) => {
  const annotator = useAnnotator<
    RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined
  >()

  if (suggestions.length === 0) {
    return null
  }

  const names = suggestionOpenerNames(suggestions.map(({ quote }) => quote))

  return (
    <div data-suggestion-openers="" role="group" aria-label="Saved suggestions" className="flex flex-wrap gap-1">
      {suggestions.map(({ id }, index) => (
        <button
          key={id}
          type="button"
          className="[&:not(:focus)]:sr-only mt-1 inline-flex min-h-6 min-w-6 items-center rounded-md px-2 py-1 text-caption text-text-secondary hover:bg-bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          onClick={(event) => {
            if (!annotator || !annotator.state.store.getAnnotation(id)) {
              return
            }
            annotator.cancelSelected()
            onOpen({ annotationId: id, opener: event.currentTarget, wholeReply: false })
            annotator.setSelected(id, true)
          }}
        >
          {names[index]}
        </button>
      ))}
    </div>
  )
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
  menuOpener: MenuOpener | null
  fallbackFocusRef?: RefObject<HTMLElement | null>
  /** Each annotation's kind in the server's latest list (final review H1). */
  serverKindById: ReadonlyMap<string, AssistantAnnotationKind>
}

const AssistantAnnotationPopup = ({
  messageId,
  conversationModel,
  initiallyPersistedAnnotationIds,
  readOnly,
  onBranchPendingStateChange,
  onBranchFollowupCreated,
  isBranchPending,
  menuOpener,
  fallbackFocusRef,
  serverKindById,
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
  // A11e: Save as suggestion and Remove highlight keep the menu open until the
  // server answers; a failure is said in the menu of the annotation it was for.
  const isHighlightActionPending = suggestMutation.isPending || deleteAnnotationMutation.isPending
  // Draws the menu again when a branch source is confirmed (H1): the list may not change.
  const [, setBranchSourceConfirmations] = useState(0)
  const redrawForConfirmation = useCallback(() => setBranchSourceConfirmations((count) => count + 1), [])
  useConfirmBranchSources(messageId, redrawForConfirmation)
  const [highlightActionFailure, setHighlightActionFailure] = useState<{
    annotationId: string
    failure: { text: string }
  } | null>(null)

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
        // Opened from a control (keyboard path), not by a drag or a click on the text.
        const openedBy = menuOpener?.annotationId === annotation.id ? menuOpener : null
        const isWholeReplyMenu = !!openedBy?.wholeReply
        setPendingDismissAnnotation(annotation.id)

        // Dismiss — closes the popup without deleting the annotation.
        // For transient annotations (just selected, not yet saved) the selection is cancelled.
        // A saved suggestion is deleted by the menu's "Remove highlight" instead.
        const handleDismiss = () => {
          if (!annotator) {
            return
          }

          clearPendingDismissState()
          setHighlightActionFailure(null)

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
          return <BranchOriginPopup selectedText={selectedText} onClose={handleDismiss} />
        }

        // Save as suggestion and Remove highlight close the menu: focus that was in
        // it goes to the opener, else the reply's own control, never <body>. A removed
        // suggestion takes its own control with it, so focus goes to the reply's.
        const closeMenuAfterAction = (beforeClose?: () => void, { removed = false } = {}) => {
          if (!annotator) {
            return
          }
          const active = document.activeElement
          const focusWasInMenu = active instanceof HTMLElement && !!active.closest('.r6o-popup')
          beforeClose?.()
          clearPendingDismissState()
          annotator.cancelSelected()
          if (focusWasInMenu) {
            const opener = openedBy && (openedBy.wholeReply || !removed) ? openedBy.opener : null
            // An opener a refetch took off the page cannot take focus (final review M1).
            ;(opener?.isConnected ? opener : fallbackFocusRef?.current)?.focus()
          }
        }

        // The menu is still open on this annotation (the user may have closed
        // it, or opened another, while a request ran).
        const isMenuStillOpen = () => !!annotator?.state.selection.isSelected(annotation.id)

        // A branch failure stored for this selection (review M4), read fresh: it
        // changes while the menu is open.
        const readStoredFailure = () => {
          const draft = readFollowupDraft(messageId)
          const selection = buildBranchSelectionPayload(annotation.target.selector)
          return draft.failure && selection && draft.failure.selectionFingerprint === selectionFingerprint(selection)
            ? draft.failure.failure
            : null
        }

        // Final review M1, H1: only while the server's own list says this row is a
        // suggestion, and not while a branch from it that may have written waits on
        // its refetch: the server may already have made the row the branch's.
        const isRemovable = () =>
          canRemoveHighlight({
            isSaved: persistedAnnotationIdSet.has(annotation.id),
            kind: getAnnotationKind(annotation),
            serverKind: serverKindById.get(annotation.id),
            unconfirmed: isBranchSourceUnconfirmed(annotation.id),
          })

        // True once a fetch of this reply's annotations that started after the
        // failure has landed (H1). A fetch cancelled by a newer one waits on that one.
        const refetchAnnotationsAfterFailure = async (): Promise<boolean> => {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              await utils.messageAnnotationsByMessage.refetch({ messageId }, undefined, {
                throwOnError: true,
                cancelRefetch: attempt === 0,
              })
              return true
            } catch (error) {
              if (!isCancelledError(error)) return false
            }
          }
          return false
        }

        const refetchAnnotations = () =>
          Promise.all([
            utils.messageAnnotationsByMessage.invalidate({ messageId }),
            utils.nodesByWorkspace.invalidate(),
          ])

        // A11e (R-07): "Remove highlight" — offered on a saved suggestion only
        // (`isRemovable`). On a branch's annotation the server's delete also
        // hard-deletes the branch and its subtree, so it is never offered there.
        // The menu stays open until the server answers: a failure is said there.
        const handleRemoveHighlight = () => {
          if (!annotator || isHighlightActionPending || isBranchActionPending || !isRemovable()) {
            return
          }

          const removeLocally = () => {
            annotator.removeAnnotation(annotation.id)
            removeAnnotationTracking(annotation.id)
          }

          if (!persistedAnnotationIdSet.has(annotation.id)) {
            closeMenuAfterAction(removeLocally, { removed: true })
            return
          }

          setHighlightActionFailure(null)
          deleteAnnotationMutation.mutate(
            { annotationId: annotation.id },
            {
              onSuccess: async () => {
                // The list drops it first, so the held list the close lets in agrees.
                utils.messageAnnotationsByMessage.setData({ messageId }, (currentAnnotations) =>
                  currentAnnotations?.filter((existingAnnotation) => existingAnnotation.id !== annotation.id),
                )
                if (isMenuStillOpen()) {
                  closeMenuAfterAction(removeLocally, { removed: true })
                } else if (annotator.state.store.getAnnotation(annotation.id)) {
                  removeLocally()
                }
                await refetchAnnotations()
              },
              onError: async (error) => {
                console.error('[assistant-selection] failed to delete annotation', {
                  messageId,
                  annotationId: annotation.id,
                  error: error.message,
                })
                setHighlightActionFailure({
                  annotationId: annotation.id,
                  failure: describeHighlightActionFailure('remove', error),
                })
                await refetchAnnotations()
              },
            },
          )
        }

        // A11e: the menu stays open until the server says yes. Nothing on the
        // reply changes before that — no re-kind, no persisted mark, no close —
        // so a refusal leaves the menu, the typed follow-up, focus on Branch and
        // a reason, and nothing to roll back (closing it then leaves no highlight).
        const handleConfirmSelection = (inputText: string) => {
          if (!annotator || isBranchActionPending || isHighlightActionPending) {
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
                // The branch may exist: show what the server has (review M3). Until
                // that list lands, this suggestion may be the branch's row, so it
                // cannot be removed (final review H1); a failed refetch keeps it so
                // until a later load lands (`useConfirmBranchSources`).
                const unconfirmedToken = markBranchSourceUnconfirmed(annotation.id)
                const [annotationsRefetched] = await Promise.all([
                  refetchAnnotationsAfterFailure(),
                  utils.nodesByWorkspace.invalidate(),
                ])
                if (annotationsRefetched) {
                  confirmBranchSource(annotation.id, unconfirmedToken)
                  redrawForConfirmation()
                }
              }
            },
            onSettled: () => {
              onBranchPendingStateChange(false)
            },
          })
        }

        // Save as suggestion: the menu stays open until the server answers (A11e).
        // On success the list already holds the suggestion when the menu closes,
        // so the highlight the held list then draws keeps it (N3).
        const handleSuggestSelection = (inputText: string) => {
          if (!annotator || isHighlightActionPending || isBranchActionPending) {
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

          console.log('[assistant-selection] selected text', {
            messageId,
            kind: 'suggestion',
            text: selectedText,
            inputText,
            annotationId: annotation.id,
          })
          setHighlightActionFailure(null)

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
                // Read fresh: the render's `annotation` may be stale.
                const current = annotator.state.store.getAnnotation(annotation.id)
                if (current) {
                  setAnnotationKind(annotator, current, 'suggestion')
                  markAnnotationPersisted(annotation.id)
                }
                if (isMenuStillOpen()) {
                  closeMenuAfterAction()
                }
                await utils.messageAnnotationsByMessage.invalidate({ messageId })
              },
              onError: async (error) => {
                console.error('[assistant-selection] failed to create suggestion from selection', {
                  messageId,
                  annotationId: annotation.id,
                  error: error.message,
                })
                setHighlightActionFailure({
                  annotationId: annotation.id,
                  failure: describeHighlightActionFailure('suggest', error),
                })
                await utils.messageAnnotationsByMessage.invalidate({ messageId })
              },
            },
          )
        }

        const isSavedAnnotation = persistedAnnotationIdSet.has(annotation.id)
        const storedDraft = readFollowupDraft(messageId)
        // A stored failure belongs to the selection it came from (review M4).
        const storedFailure = readStoredFailure()

        return (
          <AssistantSelectionMenu
            selectedText={selectedText}
            onBranch={handleConfirmSelection}
            onSuggest={handleSuggestSelection}
            onRemove={handleRemoveHighlight}
            // A new selection can be saved as a suggestion; a saved highlight is
            // already one, or is a branch's. Only a saved suggestion can be removed.
            canSuggest={!isSavedAnnotation}
            canRemove={isRemovable()}
            onDismiss={handleDismiss}
            isBranchActionPending={isBranchActionPending}
            focusInputOnOpen={openedBy ? true : isSavedAnnotation ? false : 'after-drag'}
            returnFocusTo={openedBy?.opener?.isConnected ? openedBy.opener : null}
            fallbackFocus={fallbackFocusRef?.current ?? null}
            initialDraft={storedDraft.text}
            onDraftChange={(text) => updateFollowupDraft(messageId, { text, failure: null })}
            failure={storedFailure}
            actionFailure={
              highlightActionFailure?.annotationId === annotation.id ? highlightActionFailure.failure : null
            }
            isHighlightActionPending={isHighlightActionPending}
            // As the library's own focus-out close: the draft is already kept.
            onFocusLeave={() => {
              setHighlightActionFailure(null)
              annotator?.cancelSelected()
            }}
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
  /** A click opens the menu: no control opened it, so none takes focus back. */
  onPointerOpen: () => void
}

const AssistantExistingAnnotationClickHandler = ({
  readOnly,
  onPointerOpen,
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

        onPointerOpen()
        annotator.setSelected(annotationId, interactionMode === 'edit')
      }
    }

    annotator.element.addEventListener('click', handleClick)
    return () => {
      annotator.element.removeEventListener('click', handleClick)
    }
  }, [annotator, readOnly, onPointerOpen])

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
  onWholeReplyBranchedChange,
  onBranchFollowupCreated,
  children,
}: AssistantMessageAnnotationWrapperProps) => {
  const [isBranchPending, setIsBranchPending] = useState(false)
  const [menuOpener, setMenuOpener] = useState<MenuOpener | null>(null)
  const clearMenuOpener = useCallback(() => setMenuOpener(null), [])
  const shouldEnableAnnotations = useMemo(() => isPersistedMessageId(messageId), [messageId])
  // What made a selection decides whether the menu takes focus (final review L2).
  useEffect(() => {
    trackSelectionInput(document)
  }, [])

  const annotationSource = useMemo(() => buildAnnotationSource(messageId), [messageId])
  // A11e (F7): highlights on design tokens, read from the stylesheet at runtime.
  const highlightStyleFor = useMemo(
    () => createAnnotationHighlightStyle(readCssToken(document.documentElement)),
    [],
  )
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
  const serverKindById = useMemo(
    () => new Map((messageAnnotationsQuery.data ?? []).map((annotation) => [annotation.id, annotation.kind] as const)),
    [messageAnnotationsQuery.data],
  )
  // The status of the branch behind a highlight: unknown until its row and node have loaded.
  const branchStatusOf = useBranchStatus()
  const branchNodeIdById = useMemo(
    () => new Map((messageAnnotationsQuery.data ?? []).map(({ id, leadsToNodeId }) => [id, leadsToNodeId] as const)),
    [messageAnnotationsQuery.data],
  )
  const highlightStyleOf = (annotation: TextAnnotation) => {
    const branchNodeId = branchNodeIdById.get(annotation.id)
    return highlightStyleFor(getAnnotationKind(annotation), branchNodeId ? branchStatusOf(branchNodeId) : undefined)
  }
  const savedSuggestions = useMemo(
    () =>
      (messageAnnotationsQuery.data ?? [])
        .filter((annotation) => annotation.kind === 'suggestion')
        .map(({ id, quote }) => ({ id, quote })),
    [messageAnnotationsQuery.data],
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
        style={highlightStyleOf}
      >
        {children}
        <AssistantAnnotationLoadAnimator
          shouldAnimateOnLoad={initialAnnotations.length > 0}
        />
        <AssistantExistingAnnotationClickHandler readOnly={readOnly} onPointerOpen={clearMenuOpener} />
        {!readOnly ? <AssistantWholeWordSelectionEnforcer /> : null}
        <AssistantAnnotationPopup
          messageId={messageId}
          conversationModel={conversationModel}
          initiallyPersistedAnnotationIds={initialPersistedAnnotationIds}
          readOnly={readOnly}
          onBranchPendingStateChange={setIsBranchPending}
          onBranchFollowupCreated={onBranchFollowupCreated}
          isBranchPending={isBranchPending}
          menuOpener={menuOpener}
          fallbackFocusRef={fallbackFocusRef}
          serverKindById={serverKindById}
        />
      </TextAnnotator>
      {!readOnly ? <AssistantSuggestionOpeners suggestions={savedSuggestions} onOpen={setMenuOpener} /> : null}
      <AssistantAnnotationHydration
        initialAnnotations={initialAnnotations}
        suspendHydration={isBranchPending}
      />
      {!readOnly && wholeReplyRef ? (
        <AssistantWholeReplySelector
          handleRef={wholeReplyRef}
          onWholeReplyOpen={setMenuOpener}
          savedAnnotations={messageAnnotationsQuery.data ?? NO_ANNOTATIONS}
          onWholeReplyBranchedChange={onWholeReplyBranchedChange}
        />
      ) : null}
    </Annotorious>
  )
}
