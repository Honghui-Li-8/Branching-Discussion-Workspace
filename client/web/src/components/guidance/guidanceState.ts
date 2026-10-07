// A09 — the guide as one pure function. The guide region renders from what it
// returns, so the spec's guidance state map and state × action matrix
// (A09-spec.md) are executable as a table test. Rules are checked in the
// spec's order and the first match wins.
//
// Steps are derived from the raw node rows of the active workspace and the
// open node, never from a click count; the browser record only says which
// workspace is the guided one and whether the user hid, ended, finished or
// declined the guide.

import type { NodeStatus } from '@branching/shared/router/schemas/core'
import type { GuidanceRecord } from '../../lib/guidancePreference'
import { INTRO_WORKSPACE_TITLE } from './introWorkspace'

export type GuidanceQueryState = 'loading' | 'failed' | 'ready'

/** A raw `nodesByWorkspace` row: `needs_approval` and `merged`, never the tree's display labels. */
export type GuidanceNode = {
  id: string
  parentNodeId: string
  status: NodeStatus
  createdAt: string
}

/**
 * A create running through the shared create hook. `other-surface`: started
 * outside the guide (the welcome or the create menu). Otherwise the guide
 * control that started it, so that control is busy and the others wait (G1).
 */
export type GuidanceCreateInFlight =
  | 'none'
  | 'other-surface'
  | 'try-guided-example'
  | 'new-blank-workspace'
  | 'start-fresh-example'

export type GuidanceFacts = {
  record: GuidanceRecord | null
  activeWorkspaceId: string | null
  /**
   * The active workspace's title from the `workspacesList` query; null while
   * the list has not returned it. The offer reads it to find the intro workspace.
   */
  activeWorkspaceTitle: string | null
  openNodeId: string | null
  /** The `workspacesList` query's state — never the store's array, which starts empty (M2). */
  workspacesListState: GuidanceQueryState
  workspaceIds: readonly string[]
  /** The active workspace's `nodesByWorkspace` query. */
  nodesState: GuidanceQueryState
  nodes: readonly GuidanceNode[]
  createInFlight: GuidanceCreateInFlight
  /** The workspace a one-shot focus-and-announce request is waiting for, set after a guided create. */
  pendingRequestWorkspaceId: string | null
  /** The last derived guide, for the holds and the step-2 entry announcement. */
  previous: DerivedGuide | null
  /** A session-only closing note after End guide, Not now or Continue on your own. */
  closingNote: string | null
}

export type GuideKind = 'offer' | 'step' | 'held' | 'off-path' | 'completion' | 'chip' | 'closing-note' | 'none'

/** 1 Branch · 2 Explore · 3 Approve · 4 Resume. */
export type GuideStep = 1 | 2 | 3 | 4

export type GuideActionId =
  | 'try-guided-example'
  | 'new-blank-workspace'
  | 'not-now'
  | 'open-main-topic'
  | 'open-branch'
  | 'hide-guide'
  | 'show-guide'
  | 'end-guide'
  | 'continue-on-your-own'
  | 'start-fresh-example'

export type GuideAction = { id: GuideActionId; state: 'enabled' | 'busy' | 'disabled' }

/** What the guide does to the browser record when this state is derived. */
export type GuideRecordEffect = 'none' | 'end-silently' | 'mark-completed'

export type DerivedGuide = {
  kind: GuideKind
  /** The step the guide is at (off-path, held and chip states included); null for offer, note and none. */
  step: GuideStep | null
  /** Where the user should be for this step: the starting node at 1 and 4, the branch at 2 and 3. */
  targetNodeId: string | null
  /** The workspace this guide state belongs to, so a hold never carries across workspaces. */
  workspaceId: string | null
  /** The loop is finished (step 4 reached on the main topic, now or earlier): the chip reads "Done". */
  completed: boolean
  actions: GuideAction[]
  /** Text for the guide's polite region, or null. Holds, hides and the product-announced steps are silent. */
  announcement: string | null
  recordEffect: GuideRecordEffect
}

export const GUIDE_STEP_NAMES: Record<GuideStep, string> = {
  1: 'Branch',
  2: 'Explore',
  3: 'Approve',
  4: 'Resume',
}

export const GUIDE_ANNOUNCEMENTS = {
  /** After a guided create (or a reopen), once the step text first renders. */
  ready: (step: GuideStep) => `Guided example ready. Step ${step} of 4: ${GUIDE_STEP_NAMES[step]}.`,
  /** On entry to Explore, when the branch appears. Approve and Resume are the product's to announce. */
  explore: 'Step 2 of 4: Explore.',
} as const

/**
 * How long an announcement stays in the guide's polite region before it is
 * cleared, so the region is empty when idle and never holds a stale step
 * (A09 spec, "empty when idle"; review L1). Long enough for a screen reader
 * to finish the focused step text first; React Aria's live-announcer default.
 */
export const GUIDE_LIVE_CLEAR_MS = 7000

const NONE: DerivedGuide = {
  kind: 'none',
  step: null,
  targetNodeId: null,
  workspaceId: null,
  completed: false,
  actions: [],
  announcement: null,
  recordEffect: 'none',
}

const enabled = (id: GuideActionId): GuideAction => ({ id, state: 'enabled' })

/**
 * G1: while a create runs, the control that started it is busy and every
 * other create-or-dismiss control waits; a create started elsewhere holds
 * them all.
 */
const createAction = (id: GuideActionId, inFlight: GuidanceCreateInFlight): GuideAction => {
  if (inFlight === 'none') return enabled(id)
  return { id, state: inFlight === id ? 'busy' : 'disabled' }
}

const deriveOffer = (facts: GuidanceFacts): DerivedGuide => ({
  ...NONE,
  kind: 'offer',
  workspaceId: facts.activeWorkspaceId,
  actions: [
    createAction('try-guided-example', facts.createInFlight),
    createAction('new-blank-workspace', facts.createInFlight),
    createAction('not-now', facts.createInFlight),
  ],
})

type JourneyGuide = DerivedGuide & { step: GuideStep; targetNodeId: string }

/** The guide states that belong to a workspace's journey (what a hold or a finished card can carry). */
const isJourneyState = (guide: DerivedGuide | null, workspaceId: string): guide is JourneyGuide =>
  guide !== null &&
  guide.workspaceId === workspaceId &&
  guide.step !== null &&
  guide.targetNodeId !== null &&
  (guide.kind === 'step' ||
    guide.kind === 'held' ||
    guide.kind === 'off-path' ||
    guide.kind === 'completion' ||
    guide.kind === 'chip')

const mostRecent = (nodes: readonly GuidanceNode[]): GuidanceNode =>
  nodes.reduce((latest, node) => (node.createdAt >= latest.createdAt ? node : latest))

type Progress = { step: GuideStep; targetNodeId: string }

/**
 * Children of the starting node only; the furthest any child has reached
 * wins. Grandchildren and the root's self-parent are ignored.
 */
const deriveProgress = (nodes: readonly GuidanceNode[], startingNodeId: string): Progress => {
  const children = nodes.filter((node) => node.parentNodeId === startingNodeId && node.id !== startingNodeId)
  if (children.some((node) => node.status === 'merged')) return { step: 4, targetNodeId: startingNodeId }
  const awaitingApproval = children.filter((node) => node.status === 'needs_approval')
  if (awaitingApproval.length > 0) return { step: 3, targetNodeId: mostRecent(awaitingApproval).id }
  if (children.length > 0) return { step: 2, targetNodeId: mostRecent(children).id }
  return { step: 1, targetNodeId: startingNodeId }
}

/** The step's own actions; a chip and a held step replace them. */
const stepActions = (kind: GuideKind, step: GuideStep, inFlight: GuidanceCreateInFlight): GuideAction[] => {
  if (kind === 'chip') return [enabled('show-guide'), enabled('end-guide')]
  if (kind === 'held') return [enabled('hide-guide')]
  if (kind === 'off-path') {
    return [enabled(step === 2 || step === 3 ? 'open-branch' : 'open-main-topic'), enabled('hide-guide')]
  }
  if (kind === 'completion') {
    // Continue and Hide wait while a create runs, so focus stays on the busy control.
    const waits = inFlight === 'none' ? enabled : (id: GuideActionId): GuideAction => ({ id, state: 'disabled' })
    return [waits('hide-guide'), waits('continue-on-your-own'), createAction('start-fresh-example', inFlight)]
  }
  return [enabled('hide-guide')]
}

export const deriveGuide = (facts: GuidanceFacts): DerivedGuide => {
  const { record, activeWorkspaceId, previous } = facts

  // N: a closing note holds its line (and focus) until the user moves on;
  // the region clears it on any open-node or workspace change.
  if (facts.closingNote !== null) {
    return { ...NONE, kind: 'closing-note', workspaceId: activeWorkspaceId }
  }

  // W0 is the welcome screen's, not the guide's: no workspace, no guide.
  if (activeWorkspaceId === null) return NONE

  // Offer: no record for this user in this browser, and the active workspace
  // is the login-seeded intro workspace (R1 item 3) — recognised by its title,
  // the rule the server's login lookup uses. Any other workspace shows nothing.
  if (record === null) {
    return facts.activeWorkspaceTitle === INTRO_WORKSPACE_TITLE ? deriveOffer(facts) : NONE
  }

  if (record.status === 'declined' || record.status === 'ended') return NONE
  if (record.workspaceId === null || record.startingNodeId === null) return NONE

  // O5: the example is gone — but only once the list has really returned in
  // this session, so a slow or failed list never ends the guide by mistake.
  if (facts.workspacesListState === 'ready' && !facts.workspaceIds.includes(record.workspaceId)) {
    return { ...NONE, recordEffect: record.status === 'active' ? 'end-silently' : 'none' }
  }

  // O4: another workspace is active; the guide steps aside.
  if (activeWorkspaceId !== record.workspaceId) return NONE

  // A finished guide shows nothing new: its completion card (or Done chip)
  // stays only while it is already on screen in this session.
  const finished = record.status === 'completed'
  if (finished && !isJourneyState(previous, record.workspaceId)) return NONE

  // O6: the node list is loading or failed; the tree shows its own state.
  // Keep what is on screen, silently; with nothing on screen, show nothing.
  if (facts.nodesState !== 'ready') {
    return isJourneyState(previous, record.workspaceId)
      ? { ...previous, announcement: null, recordEffect: 'none' }
      : NONE
  }

  const startingNodeId = record.startingNodeId
  const progress = deriveProgress(facts.nodes, startingNodeId)
  const openNodeId = facts.openNodeId
  const openNodeKnown = openNodeId !== null && facts.nodes.some((node) => node.id === openNodeId)

  let kind: GuideKind
  let step: GuideStep = progress.step
  let targetNodeId = progress.targetNodeId

  if (openNodeId !== null && !openNodeKnown) {
    // Hold 1 (H1): the open node is not in the list yet (a branch just made).
    // Keep the last step and its copy; no off-path state, no navigation.
    kind = 'held'
    if (isJourneyState(previous, record.workspaceId)) {
      step = previous.step
      targetNodeId = previous.targetNodeId
    }
  } else if (
    // Hold 2 (H1): approve just resumed into the starting node while the list
    // still shows the branch awaiting approval. No timer: the list refetch
    // that follows the approve ends it, as does any other open.
    isJourneyState(previous, record.workspaceId) &&
    previous.step === 3 &&
    (previous.kind === 'step' || previous.kind === 'held' || previous.kind === 'chip') &&
    openNodeId === startingNodeId &&
    facts.nodes.some((node) => node.id === previous.targetNodeId && node.status === 'needs_approval')
  ) {
    kind = 'held'
    step = 3
    targetNodeId = previous.targetNodeId
  } else if (openNodeId === targetNodeId) {
    kind = step === 4 ? 'completion' : 'step'
  } else {
    // O1 (step 1, another node or the panel closed), O2 (steps 2–3), O3 (step 4).
    kind = 'off-path'
  }

  const reachedCompletion = kind === 'completion'
  const completed = finished || reachedCompletion
  const recordEffect: GuideRecordEffect = reachedCompletion && !finished ? 'mark-completed' : 'none'

  // The ready text goes out with the pending request, when step text first
  // renders for that workspace — never during a hold.
  let announcement: string | null = null
  if (
    (kind === 'step' || kind === 'off-path' || kind === 'completion') &&
    facts.pendingRequestWorkspaceId === record.workspaceId
  ) {
    announcement = GUIDE_ANNOUNCEMENTS.ready(step)
  } else if (
    kind === 'step' &&
    step === 2 &&
    isJourneyState(previous, record.workspaceId) &&
    previous.step === 1 &&
    previous.kind !== 'chip'
  ) {
    announcement = GUIDE_ANNOUNCEMENTS.explore
  }

  // C: hidden, the guide is a chip at the same step; derivation, holds and
  // the record effect carry on underneath, silently.
  if (record.collapsed) {
    return {
      kind: 'chip',
      step,
      targetNodeId,
      workspaceId: record.workspaceId,
      completed,
      actions: stepActions('chip', step, facts.createInFlight),
      announcement: null,
      recordEffect,
    }
  }

  return {
    kind,
    step,
    targetNodeId,
    workspaceId: record.workspaceId,
    completed,
    actions: stepActions(kind, step, facts.createInFlight),
    announcement,
    recordEffect,
  }
}
