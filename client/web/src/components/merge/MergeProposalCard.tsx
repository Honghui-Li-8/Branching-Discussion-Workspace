import { type SubmitEvent, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { parseMergeProposalMetadata } from '@branching/shared'
import { ICONS } from '../../lib/icons'
import { trpc } from '../../trpc'
import type { TreeMessage } from '../../types/tree'
import { Button } from '../ui/button'
import { Input, Label, Textarea } from '../ui/form-field'
import { AppTooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import {
  classifyMergeError,
  isMergeProposalApproved,
  shouldRenderMergeProposalCard,
} from './mergeProposalCardLogic'
import {
  MERGE_FLOW_TEXT,
  deriveProposalCard,
  mergeControlAria,
  mergeProposalCardId,
  type MergeControl,
  type ProposalCardFailure,
  type ProposalCardMode,
} from './mergeFlowState'
import { useMergeReview } from './mergeReviewContext'

type MergeProposalCardProps = {
  message: TreeMessage
  nodeId: string
  /** A proposal in inherited history (S19): its content only, never its actions. */
  readOnly?: boolean
  onNodeIsMerged?: () => void
  /** Starts a card action in the panel: its status-line label in, the action's token out. */
  onMergeActionPending?: (label: string) => number
  onMergeActionSettled?: (token: number) => void
}

/** The control a mode change or a failed request hands focus to, once it has rendered. */
type FocusTarget = 'approve' | 'edit' | 'reject' | 'field' | 'confirmEdit' | 'submitRevision'

/** Waiting controls stay focusable: dimmed, never native `disabled` (spec S11, S13). */
const CONTROL_STATE_CLASS = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-busy:cursor-wait'

/** A card action's visible text, which is also its name: its busy label while in flight. */
const controlText = (control: MergeControl, idle: string) => (control.state === 'busy' ? control.label : idle)

/** q-a: a touch-only screen cannot hover, so a tooltip there would never show. */
const HOVER_NONE = '(hover: none)'
const subscribeHoverNone = (onChange: () => void) => {
  const query = window.matchMedia?.(HOVER_NONE)
  query?.addEventListener?.('change', onChange)
  return () => query?.removeEventListener?.('change', onChange)
}
const readHoverNone = () => window.matchMedia?.(HOVER_NONE)?.matches ?? false
const useHoverNone = () => useSyncExternalStore(subscribeHoverNone, readHoverNone, () => false)

/**
 * A11b: the merge proposal in the branch's thread (spec "Proposal states,
 * action priority and status locations"). Pending, it is a labelled group
 * the panel focuses when a proposal is ready, led by "Approve and bring back",
 * whose consequence is its tooltip and description (q-a); Edit and Request
 * revision (internally `reject`) open labelled forms in place. Every
 * action's state comes from `deriveProposalCard`. Outcomes that outlive the
 * card (a revision, an approval, a conflict) go to the panel through
 * `useMergeReview` and `onNodeIsMerged`. In inherited history it is content
 * only (S19).
 */
export const MergeProposalCard = ({
  message,
  nodeId,
  readOnly = false,
  onNodeIsMerged,
  onMergeActionPending,
  onMergeActionSettled,
}: MergeProposalCardProps) => {
  const metadata = parseMergeProposalMetadata(message.metadata)
  const review = useMergeReview()
  const baseId = useId()
  const reasonId = `${baseId}-reason`
  const fieldId = `${baseId}-field`
  const validationId = `${baseId}-validation`
  const consequenceId = `${baseId}-consequence`
  const isHoverNone = useHoverNone()

  const [mode, setMode] = useState<ProposalCardMode>('pending')
  const [editText, setEditText] = useState(metadata?.proposedConclusion ?? '')
  const [rejectInstruction, setRejectInstruction] = useState('')
  const [failure, setFailure] = useState<ProposalCardFailure | null>(null)
  const actionTokenRef = useRef(0)
  const isMountedRef = useRef(false)
  const focusTargetRef = useRef<FocusTarget | null>(null)
  const approveRef = useRef<HTMLButtonElement | null>(null)
  const editRef = useRef<HTMLButtonElement | null>(null)
  const rejectRef = useRef<HTMLButtonElement | null>(null)
  const confirmEditRef = useRef<HTMLButtonElement | null>(null)
  const submitRevisionRef = useRef<HTMLButtonElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Focus follows the mode (S9, S10) and returns to a failed action (S12).
  useLayoutEffect(() => {
    const target = focusTargetRef.current
    if (!target) return
    const element = {
      approve: approveRef,
      edit: editRef,
      reject: rejectRef,
      field: mode === 'editing' ? textareaRef : inputRef,
      confirmEdit: confirmEditRef,
      submitRevision: submitRevisionRef,
    }[target].current
    if (element) {
      focusTargetRef.current = null
      element.focus()
    }
  })

  /** S12: nothing was applied. The card says so, politely, and the failed action gets focus back. */
  const reportFailure = (kind: 'approve' | 'revise', target: FocusTarget) => {
    if (!isMountedRef.current) return
    setFailure(kind)
    review.announce(kind === 'approve' ? MERGE_FLOW_TEXT.approveFailed : MERGE_FLOW_TEXT.reviseFailed)
    focusTargetRef.current = target
  }

  const reviseMutation = trpc.reviseMergeProposal.useMutation({
    onError: async (error, variables) => {
      const kind = classifyMergeError(error.message)
      if (kind === 'node_is_merged') {
        onNodeIsMerged?.()
        return
      }
      // S15: superseded, cancelled or approved elsewhere. The refresh may unmount this card.
      if (kind === 'invalid_proposal') {
        await review.onProposalChanged()
        return
      }
      if (kind === 'empty_conclusion') {
        if (isMountedRef.current) setFailure('empty_conclusion')
        return
      }
      reportFailure('revise', variables.revision.mode === 'edit' ? 'confirmEdit' : 'submitRevision')
    },
    onSuccess: async ({ proposalMessageId }) => {
      await review.onRevised(proposalMessageId)
    },
    onSettled: () => {
      onMergeActionSettled?.(actionTokenRef.current)
    },
  })

  const approveMutation = trpc.approveMerge.useMutation({
    onError: async (error) => {
      const kind = classifyMergeError(error.message)
      if (kind === 'node_is_merged') {
        onNodeIsMerged?.()
        return
      }
      if (kind === 'invalid_proposal') {
        await review.onProposalChanged()
        return
      }
      reportFailure('approve', 'approve')
    },
    onSuccess: async ({ parentMessageId }) => {
      await review.onApproved(parentMessageId)
    },
    onSettled: () => {
      onMergeActionSettled?.(actionTokenRef.current)
    },
  })

  if (!shouldRenderMergeProposalCard(metadata)) {
    return null
  }

  if (isMergeProposalApproved(metadata)) {
    // In inherited history the marker is an ancestor's, whose parent is another node: no way back from here.
    const goToParent = readOnly ? null : review.onGoToParent
    return (
      <div className="flex justify-center">
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full border border-merged-wash bg-merged-tint px-4 py-2 text-caption text-merged-strong">
          <p className="m-0">Merged — conclusion approved</p>
          {goToParent ? (
            <button
              type="button"
              aria-label={review.parentTitle ? `Go to parent: ${review.parentTitle}` : undefined}
              onClick={goToParent}
              className="inline-flex min-h-6 items-center gap-1 rounded-md px-1.5 font-semibold underline underline-offset-2 transition-colors duration-150 hover:bg-merged-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <ICONS.return className="size-3.5 shrink-0" aria-hidden="true" />
              Go to parent
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  const proposedConclusion = metadata?.proposedConclusion ?? ''

  // Inherited history (S19), or a card the panel gives no actions (its gate is
  // absent: the node is read-only, e.g. merged elsewhere while it refreshes):
  // content only, never live-looking buttons that do nothing (review L1).
  if (readOnly || review.gate.state === 'absent') {
    return (
      <div className="flex flex-col gap-1 rounded-lg border border-border-default bg-bg-default px-4 py-3">
        <p className="m-0 text-caption font-medium uppercase tracking-wide text-text-muted">Proposed conclusion</p>
        <p className="m-0 text-body text-text-default">{proposedConclusion}</p>
      </div>
    )
  }

  const acting = approveMutation.isPending
    ? 'approve'
    : reviseMutation.isPending
      ? mode === 'editing'
        ? 'edit'
        : 'revise'
      : null
  const draft = mode === 'editing' ? editText : rejectInstruction
  const card = deriveProposalCard({
    gate: review.gate,
    mode,
    acting,
    isDraftEmpty: mode !== 'pending' && draft.trim().length === 0,
    failure,
  })

  /** Starts a request: clears the last failure and names the action in the panel's status line. */
  const beginAction = (statusLabel: string) => {
    setFailure(null)
    actionTokenRef.current = onMergeActionPending?.(statusLabel) ?? 0
  }

  const switchMode = (next: ProposalCardMode, focus: FocusTarget) => {
    setMode(next)
    setFailure(null)
    focusTargetRef.current = focus
  }

  const openEdit = () => {
    setEditText(proposedConclusion)
    switchMode('editing', 'field')
  }

  const discardEdit = () => {
    setEditText(proposedConclusion)
    switchMode('pending', 'edit')
  }

  const cancelRevision = () => {
    setRejectInstruction('')
    switchMode('pending', 'reject')
  }

  const handleApprove = () => {
    beginAction(MERGE_FLOW_TEXT.approving)
    approveMutation.mutate({ nodeId, proposalMessageId: message.id })
  }

  const handleEditConfirm = () => {
    beginAction(MERGE_FLOW_TEXT.savingEdit)
    reviseMutation.mutate({
      nodeId,
      proposalMessageId: message.id,
      revision: { mode: 'edit', editedText: editText.trim() },
    })
  }

  // Enter in the field submits the form, so the action's state decides here as well as on the button.
  const handleRejectSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (card.submitRevision.state !== 'enabled') return
    beginAction(MERGE_FLOW_TEXT.revising)
    reviseMutation.mutate({
      nodeId,
      proposalMessageId: message.id,
      revision: { mode: 'reject', revisionInstruction: rejectInstruction.trim() },
    })
  }

  const failureText = card.failure ? <p className="m-0 text-caption text-error-strong">{card.failure}</p> : null

  let body
  if (mode === 'editing') {
    body = (
      <>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fieldId}>Edit conclusion</Label>
          <Textarea
            ref={textareaRef}
            id={fieldId}
            rows={4}
            value={editText}
            aria-invalid={card.validation ? true : undefined}
            aria-describedby={card.validation ? validationId : undefined}
            onChange={(event) => {
              setEditText(event.target.value)
              setFailure(null)
            }}
          />
          {card.validation ? (
            <p id={validationId} className="m-0 text-caption text-error-strong">
              {card.validation}
            </p>
          ) : null}
        </div>
        {failureText}
        <div className="flex flex-wrap gap-2">
          <Button
            ref={confirmEditRef}
            variant="primary"
            size="sm"
            type="button"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.confirmEdit, validationId)}
            onClick={card.confirmEdit.state === 'enabled' ? handleEditConfirm : undefined}
          >
            {controlText(card.confirmEdit, 'Confirm edit')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.discardEdit, reasonId)}
            onClick={card.discardEdit.state === 'enabled' ? discardEdit : undefined}
          >
            Discard edit
          </Button>
        </div>
      </>
    )
  } else if (mode === 'rejecting') {
    body = (
      <form className="flex flex-col gap-3" onSubmit={handleRejectSubmit} noValidate>
        <p className="m-0 text-body text-text-secondary">{proposedConclusion}</p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fieldId}>What should be changed?</Label>
          <Input
            ref={inputRef}
            id={fieldId}
            type="text"
            value={rejectInstruction}
            aria-describedby={card.validation ? validationId : undefined}
            onChange={(event) => {
              setRejectInstruction(event.target.value)
              setFailure(null)
            }}
          />
          {card.validation ? (
            <p id={validationId} className="m-0 text-caption text-text-muted">
              {card.validation}
            </p>
          ) : null}
        </div>
        {failureText}
        <div className="flex flex-wrap gap-2">
          <Button
            ref={submitRevisionRef}
            variant="primary"
            size="sm"
            type="submit"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.submitRevision, validationId)}
            // A click submits through the form, like Enter; while it waits, the click does nothing.
            onClick={card.submitRevision.state === 'enabled' ? undefined : (event) => event.preventDefault()}
          >
            {controlText(card.submitRevision, 'Submit')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.cancelRevision, reasonId)}
            onClick={card.cancelRevision.state === 'enabled' ? cancelRevision : undefined}
          >
            Cancel
          </Button>
        </div>
      </form>
    )
  } else {
    const parent = review.parentTitle ? `"${review.parentTitle}"` : 'the parent'
    const consequence = `Approving adds this conclusion to ${parent}. This branch then takes no new messages; you can still branch from its replies.`
    const approveAria = mergeControlAria(card.approve, reasonId)
    const approve = (
      <Button
        ref={approveRef}
        variant="primary"
        size="sm"
        type="button"
        className={CONTROL_STATE_CLASS}
        {...approveAria}
        // q-a: the consequence is Approve's description, after its reason when it has one.
        aria-describedby={[approveAria['aria-describedby'], consequenceId].filter(Boolean).join(' ')}
        onClick={card.approve.state === 'enabled' ? handleApprove : undefined}
      >
        {controlText(card.approve, 'Approve and bring back')}
      </Button>
    )
    body = (
      <>
        <p className="m-0 text-body text-text-default">{proposedConclusion}</p>
        {/* q-a (owner, 2026-10-07): a tooltip on hover and keyboard focus; on a
            touch-only screen, which cannot hover, the line stays shown. Hidden
            or not, it is Approve's description. */}
        <p id={consequenceId} hidden={!isHoverNone} className="m-0 text-caption text-text-muted">
          {consequence}
        </p>
        {review.gate.state === 'disabled' && review.gate.reason ? (
          <p id={reasonId} className="m-0 text-caption text-text-muted">
            {review.gate.reason}
          </p>
        ) : null}
        {failureText}
        <div className="flex flex-wrap gap-2">
          {isHoverNone ? (
            approve
          ) : (
            <AppTooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>{approve}</TooltipTrigger>
                <TooltipContent className="max-w-narrow">{consequence}</TooltipContent>
              </Tooltip>
            </AppTooltipProvider>
          )}
          <Button
            ref={editRef}
            variant="secondary"
            size="sm"
            type="button"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.edit, reasonId)}
            onClick={card.edit.state === 'enabled' ? openEdit : undefined}
          >
            Edit
          </Button>
          <Button
            ref={rejectRef}
            variant="secondary"
            size="sm"
            type="button"
            className={CONTROL_STATE_CLASS}
            {...mergeControlAria(card.reject, reasonId)}
            onClick={card.reject.state === 'enabled' ? () => switchMode('rejecting', 'field') : undefined}
          >
            Request revision
          </Button>
        </div>
      </>
    )
  }

  // A11c: a labelled group the panel focuses when a proposal is ready (S8). It stays across modes.
  return (
    <div
      id={mergeProposalCardId(message.id)}
      role="group"
      aria-label="Merge proposal"
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-lg border border-border-default bg-bg-default px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <p className="m-0 text-caption font-medium uppercase tracking-wide text-text-muted">
        {mode === 'rejecting' ? 'Request revision' : 'Proposed conclusion'}
      </p>
      {body}
    </div>
  )
}
