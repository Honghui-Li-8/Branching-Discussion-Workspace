import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '../ui/button'
import { Cluster } from '../ui/layout'
import { cn } from '../../lib/utils'
import { trpc } from '../../trpc'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { selectAuthUser } from '../../store/slices/authSlice'
import {
  selectActiveWorkspaceId,
  selectCreatePendingKey,
  selectOpenNodeId,
  setOpenNodeId,
} from '../../store/slices/appShellSlice'
import { readGuidance } from '../../lib/guidancePreference'
import {
  GUIDE_LIVE_CLEAR_MS,
  GUIDE_STEP_NAMES,
  deriveGuide,
  type DerivedGuide,
  type GuideAction,
  type GuideActionId,
  type GuideStep,
  type GuidanceCreateInFlight,
  type GuidanceQueryState,
} from './guidanceState'
import {
  CLOSING_NOTES,
  GUIDE_ACTION_LABELS,
  OFFER_TEXT,
  OFF_PATH_COPY,
  STEP_COPY,
  chipText,
  type CopyPart,
} from './guidanceCopy'
import {
  clearGuideClosingNote,
  clearGuideFocusRequest,
  refreshGuidanceRecord,
  saveGuidanceRecord,
  setGuideClosingNote,
  useGuidanceRecord,
  useGuidanceSession,
  type GuidanceSession,
} from './guidanceSession'
import { useGuidedExampleEntry } from './useGuidedExampleEntry'

const STEPS: GuideStep[] = [1, 2, 3, 4]

/** The guide's controls that create through the shared hook, and so wait for the workspace list. */
const CREATE_ACTIONS = new Set<GuideActionId>(['try-guided-example', 'new-blank-workspace', 'start-fresh-example'])

/** Dismissal stays quieter than the way forward. */
const QUIET_ACTIONS = new Set<GuideActionId>(['not-now', 'hide-guide', 'end-guide'])

/** Programmatic focus targets: never in the tab order, ringed when focused. */
const FOCUS_TARGET =
  'm-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/** The same guide state, announcement aside: what the holds and the next derivation read. */
const sameGuide = (a: DerivedGuide | null, b: DerivedGuide) =>
  a !== null &&
  a.kind === b.kind &&
  a.step === b.step &&
  a.targetNodeId === b.targetNodeId &&
  a.workspaceId === b.workspaceId &&
  a.completed === b.completed &&
  a.actions.length === b.actions.length &&
  a.actions.every((action, index) => action.id === b.actions[index].id && action.state === b.actions[index].state)

const queryState = (query: { data: unknown; isError: boolean }): GuidanceQueryState =>
  query.isError ? 'failed' : query.data !== undefined ? 'ready' : 'loading'

const Copy = ({ parts }: { parts: CopyPart[] }) => (
  <>
    {parts.map((part, index) =>
      typeof part === 'string' ? (
        <Fragment key={index}>{part}</Fragment>
      ) : 'label' in part ? (
        <strong key={index} className="font-medium text-text-default">
          {part.label}
        </strong>
      ) : (
        <em key={index}>{part.example}</em>
      ),
    )}
  </>
)

/** Branch · Explore · Approve · Resume, the current one marked; done steps say so in text. */
const StepIndicator = ({ step }: { step: GuideStep }) => (
  <ol aria-label="Guide steps" className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-caption">
    {STEPS.map((n) => (
      <li
        key={n}
        aria-current={n === step ? 'step' : undefined}
        className={cn(n === step ? 'font-medium text-text-default' : 'text-text-muted')}
      >
        {n}. {GUIDE_STEP_NAMES[n]}
        {n < step ? ' (done)' : null}
      </li>
    ))}
  </ol>
)

/** The state's actions, in order, as native buttons named by their visible text. */
const GuideActions = ({
  actions,
  isAvailable,
  onAction,
}: {
  actions: GuideAction[]
  isAvailable: boolean
  onAction: (id: GuideActionId) => void
}) => {
  if (actions.length === 0) return null
  return (
    <Cluster gap="2">
      {actions.map(({ id, state }) => (
        <Button
          key={id}
          data-guide-action={id}
          size="sm"
          variant={id === 'try-guided-example' ? 'primary' : QUIET_ACTIONS.has(id) ? 'ghost' : 'secondary'}
          pending={state === 'busy'}
          disabled={state === 'disabled' || (CREATE_ACTIONS.has(id) && !isAvailable)}
          onClick={() => onAction(id)}
        >
          {GUIDE_ACTION_LABELS[id]}
        </Button>
      ))}
    </Cluster>
  )
}

/**
 * A09 — the guide: an in-flow strip at the top of the main region, above the
 * tree and the conversation, so it can never cover the controls it names. It
 * reads the same facts the shell and the tree read (the store's workspace and
 * open node, the `workspacesList` and `nodesByWorkspace` queries, so the
 * cache is shared) plus the browser record and the guide's session, derives
 * its state with `deriveGuide`, and renders that.
 *
 * It moves focus only after the user's own action on a guide or welcome
 * control — including the one-shot request a guided create leaves — and
 * never on a derived change. It owns one always-mounted polite region, empty
 * until it has something to say. No animation: the step is text.
 */
export const GuideRegion = () => {
  const dispatch = useAppDispatch()
  const user = useAppSelector(selectAuthUser)
  const userId = user?.id ?? null
  const activeWorkspaceId = useAppSelector(selectActiveWorkspaceId)
  const openNodeId = useAppSelector(selectOpenNodeId)
  const createPendingKey = useAppSelector(selectCreatePendingKey)
  const record = useGuidanceRecord(userId)
  const session = useGuidanceSession(userId)

  // The same queries, with the same inputs, as WorkspaceSync and the tree.
  const workspacesQuery = trpc.workspacesList.useQuery(undefined, { enabled: userId !== null })
  const followsActiveWorkspace =
    record !== null &&
    (record.status === 'active' || record.status === 'completed') &&
    record.workspaceId !== null &&
    record.workspaceId === activeWorkspaceId
  const nodesQuery = trpc.nodesByWorkspace.useQuery(
    { workspaceId: activeWorkspaceId ?? '' },
    { enabled: followsActiveWorkspace },
  )

  // Which of the guide's own controls started the create in flight, if any.
  const [startedBy, setStartedBy] = useState<GuideActionId | null>(null)
  const entry = useGuidedExampleEntry({ declineOnBlankCreate: true })
  const createInFlight: GuidanceCreateInFlight =
    createPendingKey === null
      ? 'none'
      : entry.isRequesting && startedBy !== null
        ? (startedBy as GuidanceCreateInFlight)
        : 'other-surface'

  // The last derived guide, for the step-2 announcement and the holds. It is
  // replaced during render, only when the state itself changed, so the
  // derivation settles in one extra pass (React's adjust-state-in-render).
  const [previous, setPrevious] = useState<DerivedGuide | null>(null)
  // A list fetched before the record was written cannot show that the
  // example is gone: another tab may have just created it (M3). Until the
  // list is refetched it counts as not yet returned, so O5 waits.
  const recordWrittenAt = record === null ? Number.NaN : Date.parse(record.updatedAt)
  const listPredatesRecord = !Number.isNaN(recordWrittenAt) && workspacesQuery.dataUpdatedAt < recordWrittenAt
  const listState = queryState(workspacesQuery)
  const activeWorkspaceTitle =
    workspacesQuery.data?.find((workspace) => workspace.id === activeWorkspaceId)?.title ?? null
  const guide = deriveGuide({
    record,
    activeWorkspaceId,
    activeWorkspaceTitle,
    openNodeId,
    workspacesListState: listState === 'ready' && listPredatesRecord ? 'loading' : listState,
    workspaceIds: (workspacesQuery.data ?? []).map((workspace) => workspace.id),
    nodesState: queryState(nodesQuery),
    nodes: nodesQuery.data ?? [],
    createInFlight,
    pendingRequestWorkspaceId: session.pendingRequest?.workspaceId ?? null,
    previous,
    closingNote: session.closingNote?.text ?? null,
  })
  const showsStepText = guide.kind === 'step' || guide.kind === 'off-path' || guide.kind === 'completion'

  // The polite region's text: empty when idle — cleared when the workspace
  // changes, when the guide moves to a state with nothing to say, or
  // GUIDE_LIVE_CLEAR_MS after it was written — and written once per
  // transition: the ready text once per focus request, the Explore text
  // once on entry.
  const [liveText, setLiveText] = useState('')
  const [liveWorkspaceId, setLiveWorkspaceId] = useState(activeWorkspaceId)
  const [announcedRequest, setAnnouncedRequest] = useState<GuidanceSession['pendingRequest']>(null)
  if (liveWorkspaceId !== activeWorkspaceId) {
    setLiveWorkspaceId(activeWorkspaceId)
    setLiveText('')
  }
  const request = session.pendingRequest
  const readyRequest =
    request !== null && request.workspaceId === activeWorkspaceId && showsStepText && guide.announcement !== null
      ? request
      : null
  const changed = !sameGuide(previous, guide)
  if (changed) setPrevious(guide)
  if (readyRequest !== null && readyRequest !== announcedRequest) {
    setAnnouncedRequest(readyRequest)
    setLiveText(guide.announcement ?? '')
  } else if (changed && readyRequest === null && guide.announcement !== null) {
    setLiveText(guide.announcement)
  } else if (changed && guide.announcement === null) {
    // Said once, then gone (review L1): a state with nothing to say (a hold,
    // Approve, completion, a note, the chip) must not leave the last step
    // for a screen reader to find — and nor may a long idle on its own step.
    setLiveText('')
  }
  useEffect(() => {
    if (liveText === '') return
    const timer = setTimeout(() => setLiveText(''), GUIDE_LIVE_CLEAR_MS)
    return () => clearTimeout(timer)
  }, [liveText])

  const sectionRef = useRef<HTMLElement | null>(null)
  const stepTextRef = useRef<HTMLParagraphElement | null>(null)
  const noteRef = useRef<HTMLParagraphElement | null>(null)
  // A focus move the user's own action asked for, made once its target
  // renders: the step text (Show guide, Open main topic, Open branch), the
  // chip's Show guide (Hide guide) or the closing note (End, Not now, Continue).
  const focusAfterActionRef = useRef<'step-text' | 'show-guide' | 'note' | null>(null)

  const pendingWorkspaceId = request?.workspaceId ?? null
  useLayoutEffect(() => {
    if (pendingWorkspaceId === null) return
    // Any open of another workspace drops the request.
    if (pendingWorkspaceId !== activeWorkspaceId) {
      clearGuideFocusRequest()
      return
    }
    // M1: fire once the step text for that workspace first renders — never
    // during a hold, and never before the node list has arrived.
    if (showsStepText && stepTextRef.current) {
      stepTextRef.current.focus()
      clearGuideFocusRequest()
    }
  }, [pendingWorkspaceId, activeWorkspaceId, showsStepText])
  useLayoutEffect(() => {
    const target = focusAfterActionRef.current
    const element =
      target === 'note'
        ? noteRef.current
        : target === 'step-text'
          ? stepTextRef.current
          : target === 'show-guide'
            ? sectionRef.current?.querySelector<HTMLElement>('[data-guide-action="show-guide"]')
            : null
    if (element) {
      element.focus()
      focusAfterActionRef.current = null
    }
  })

  // Completion is recorded the moment it is reached (S4). A missing example
  // ends the guide silently (O5) — the derivation asks for that only once
  // the workspace list has really returned, never while it loads or fails.
  const recordEffect = guide.recordEffect
  const recordWorkspaceId = record?.workspaceId ?? null
  useEffect(() => {
    if (userId === null || recordEffect === 'none') return
    const current = readGuidance(userId)
    if (current?.status !== 'active' || current.workspaceId !== recordWorkspaceId) return
    saveGuidanceRecord(userId, {
      ...current,
      status: recordEffect === 'mark-completed' ? 'completed' : 'ended',
      updatedAt: new Date().toISOString(),
    })
  }, [userId, recordEffect, recordWorkspaceId])

  // A closing note is session-only: it goes as soon as the user opens another node or workspace.
  const closingNote = session.closingNote
  useEffect(() => {
    if (closingNote === null) return
    if (closingNote.workspaceId !== activeWorkspaceId || closingNote.nodeId !== openNodeId) clearGuideClosingNote()
  }, [closingNote, activeWorkspaceId, openNodeId])

  const leaveNote = (text: string) => {
    if (userId === null) return
    focusAfterActionRef.current = 'note'
    setGuideClosingNote(userId, { text, workspaceId: activeWorkspaceId, nodeId: openNodeId })
  }

  /**
   * M3: the record as stored now, if it is still this guide's. Another tab
   * may have ended, finished or declined it since this tab last rendered;
   * then nothing is written and the guide re-reads instead.
   */
  const currentRecord = () => {
    if (userId === null) return null
    const current = readGuidance(userId)
    if (
      current === null ||
      (current.status !== 'active' && current.status !== 'completed') ||
      current.workspaceId !== guide.workspaceId
    ) {
      refreshGuidanceRecord()
      return null
    }
    return current
  }

  const setCollapsed = (collapsed: boolean, focus: 'step-text' | 'show-guide') => {
    const current = currentRecord()
    if (userId === null || current === null) return
    focusAfterActionRef.current = focus
    saveGuidanceRecord(userId, { ...current, collapsed, updatedAt: new Date().toISOString() })
  }

  const openNode = (nodeId: string | null) => {
    if (nodeId === null) return
    focusAfterActionRef.current = 'step-text'
    // Navigation, not a data change: the same write Back to parent and the Outline make.
    dispatch(setOpenNodeId(nodeId))
  }

  const runAction = (id: GuideActionId) => {
    switch (id) {
      case 'try-guided-example':
        setStartedBy(id)
        entry.tryGuidedExample()
        return
      case 'new-blank-workspace':
        setStartedBy(id)
        entry.createBlank()
        return
      case 'start-fresh-example':
        setStartedBy(id)
        entry.startFreshExample()
        return
      case 'not-now':
        if (userId === null) return
        // Another tab may have answered the offer already.
        if (readGuidance(userId) !== null) {
          refreshGuidanceRecord()
          return
        }
        saveGuidanceRecord(userId, {
          v: 1,
          status: 'declined',
          workspaceId: null,
          startingNodeId: null,
          collapsed: false,
          updatedAt: new Date().toISOString(),
        })
        leaveNote(CLOSING_NOTES.declined)
        return
      case 'continue-on-your-own':
        leaveNote(CLOSING_NOTES.finished)
        return
      case 'open-main-topic':
        openNode(record?.startingNodeId ?? null)
        return
      case 'open-branch':
        openNode(guide.targetNodeId)
        return
      case 'hide-guide':
        setCollapsed(true, 'show-guide')
        return
      case 'show-guide':
        setCollapsed(false, 'step-text')
        return
      case 'end-guide': {
        const current = currentRecord()
        if (userId === null || current === null) return
        saveGuidanceRecord(userId, { ...current, status: 'ended', updatedAt: new Date().toISOString() })
        leaveNote(CLOSING_NOTES.ended)
        return
      }
    }
  }

  const body = (() => {
    switch (guide.kind) {
      case 'offer':
        return (
          <>
            <p className="m-0 text-body text-text-default">{OFFER_TEXT}</p>
            <GuideActions actions={guide.actions} isAvailable={entry.isAvailable} onAction={runAction} />
          </>
        )
      case 'step':
      case 'held':
      case 'off-path':
      case 'completion': {
        const step = guide.step ?? 1
        return (
          <>
            <StepIndicator step={step} />
            <p ref={stepTextRef} tabIndex={-1} className={cn(FOCUS_TARGET, 'text-body text-text-default')}>
              {guide.kind === 'off-path' ? OFF_PATH_COPY[step] : <Copy parts={STEP_COPY[step]} />}
            </p>
            <GuideActions actions={guide.actions} isAvailable={entry.isAvailable} onAction={runAction} />
          </>
        )
      }
      case 'chip':
        return (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="m-0 text-label text-text-default">
              {chipText(GUIDE_STEP_NAMES[guide.step ?? 1], guide.step ?? 1, guide.completed)}
            </p>
            <GuideActions actions={guide.actions} isAvailable={entry.isAvailable} onAction={runAction} />
          </div>
        )
      case 'closing-note':
        return (
          <p ref={noteRef} tabIndex={-1} className={cn(FOCUS_TARGET, 'text-body text-text-default')}>
            {session.closingNote?.text}
          </p>
        )
      default:
        return null
    }
  })()

  return (
    // A `region` named "Guide" only while it shows something (A13 stage 2,
    // A-T3e §4: no empty landmark). Empty (O4), it stays mounted, unnamed, so
    // its live region is in place before the next announcement.
    <section ref={sectionRef} aria-label={body ? 'Guide' : undefined} data-guide="" className="shrink-0">
      {body ? (
        <div className="flex flex-col gap-2 border-b border-border-default bg-bg-subtle px-4 py-3">
          {body}
          {entry.error ? (
            <p role="alert" className="m-0 text-caption text-error-default">
              {entry.error}
            </p>
          ) : null}
        </div>
      ) : null}
      {/* Mounted in advance and never inside anything that hides (A-T3e §6). */}
      <div role="status" aria-label="Guide updates" className="sr-only">
        {liveText}
      </div>
    </section>
  )
}
