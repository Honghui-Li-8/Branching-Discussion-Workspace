import { describe, expect, test } from '@jest/globals'
import type { NodeStatus } from '@branching/shared/router/schemas/core'
import type { GuidanceRecord } from '../../lib/guidancePreference'
import {
  GUIDE_ANNOUNCEMENTS,
  deriveGuide,
  type DerivedGuide,
  type GuideAction,
  type GuideActionId,
  type GuideStep,
  type GuidanceFacts,
  type GuidanceNode,
} from './guidanceState'
import { INTRO_WORKSPACE_TITLE } from './introWorkspace'

const WS = 'ws-guided'
const OTHER_WS = 'ws-other'
const ROOT = 'node-root'
const CHILD = 'node-child'
const CHILD_2 = 'node-child-2'
const GRANDCHILD = 'node-grandchild'
const NEW_CHILD = 'node-new-child'

const node = (id: string, parentNodeId: string, status: NodeStatus, minute: number): GuidanceNode => ({
  id,
  parentNodeId,
  status,
  createdAt: `2026-10-03T00:${String(minute).padStart(2, '0')}:00.000Z`,
})

const root = node(ROOT, ROOT, 'open', 0)
const child = (status: NodeStatus, id = CHILD, minute = 1) => node(id, ROOT, status, minute)

const ACTIVE: GuidanceRecord = {
  v: 1,
  status: 'active',
  workspaceId: WS,
  startingNodeId: ROOT,
  collapsed: false,
  updatedAt: '2026-10-03T00:00:00.000Z',
}

/** S1: the guided example open on its main topic, no branch yet. Each row changes only what its state needs. */
const START: GuidanceFacts = {
  record: ACTIVE,
  activeWorkspaceId: WS,
  activeWorkspaceTitle: 'Guided example',
  openNodeId: ROOT,
  workspacesListState: 'ready',
  workspaceIds: [WS, OTHER_WS],
  nodesState: 'ready',
  nodes: [root],
  createInFlight: 'none',
  pendingRequestWorkspaceId: null,
  previous: null,
  closingNote: null,
}

const facts = (overrides: Partial<GuidanceFacts>): GuidanceFacts => ({ ...START, ...overrides })

const on = (id: GuideActionId): GuideAction => ({ id, state: 'enabled' })
const busy = (id: GuideActionId): GuideAction => ({ id, state: 'busy' })
const waits = (id: GuideActionId): GuideAction => ({ id, state: 'disabled' })

const NOTHING: DerivedGuide = {
  kind: 'none',
  step: null,
  targetNodeId: null,
  workspaceId: null,
  completed: false,
  actions: [],
  announcement: null,
  recordEffect: 'none',
}

const offer = (actions: GuideAction[]): DerivedGuide => ({ ...NOTHING, kind: 'offer', workspaceId: WS, actions })

/** The offer's facts: no record in this browser, the login-seeded intro workspace active (R1 item 3). */
const OFFER_FACTS: Partial<GuidanceFacts> = { record: null, activeWorkspaceTitle: INTRO_WORKSPACE_TITLE }

const at = (
  kind: DerivedGuide['kind'],
  step: GuideStep,
  targetNodeId: string,
  actions: GuideAction[],
  extra: Partial<DerivedGuide> = {},
): DerivedGuide => ({
  kind,
  step,
  targetNodeId,
  workspaceId: WS,
  completed: false,
  actions,
  announcement: null,
  recordEffect: 'none',
  ...extra,
})

const HIDE = [on('hide-guide')]
const CHIP = [on('show-guide'), on('end-guide')]
const COMPLETION = [on('hide-guide'), on('continue-on-your-own'), on('start-fresh-example')]

// The spec's guidance state × action matrix (A09-spec.md), one row per state.
const MATRIX: Array<[string, GuidanceFacts, DerivedGuide]> = [
  ['W0 no workspace: the welcome screen, not the guide', facts({ activeWorkspaceId: null, record: null }), NOTHING],
  [
    'G0 offer: no record in this browser, the intro workspace active',
    facts(OFFER_FACTS),
    offer([on('try-guided-example'), on('new-blank-workspace'), on('not-now')]),
  ],
  [
    'G1 creating from the offer: Try guided example busy, the rest wait',
    facts({ ...OFFER_FACTS, createInFlight: 'try-guided-example' }),
    offer([busy('try-guided-example'), waits('new-blank-workspace'), waits('not-now')]),
  ],
  [
    'G1 creating from the offer: New blank workspace busy, the rest wait',
    facts({ ...OFFER_FACTS, createInFlight: 'new-blank-workspace' }),
    offer([waits('try-guided-example'), busy('new-blank-workspace'), waits('not-now')]),
  ],
  [
    'G1 creating from another surface: the offer waits',
    facts({ ...OFFER_FACTS, createInFlight: 'other-surface' }),
    offer([waits('try-guided-example'), waits('new-blank-workspace'), waits('not-now')]),
  ],
  [
    'G1e create failed: the offer is ready to retry (the alert is the hook’s)',
    facts({ ...OFFER_FACTS, createInFlight: 'none' }),
    offer([on('try-guided-example'), on('new-blank-workspace'), on('not-now')]),
  ],
  [
    'G0 no offer on any other workspace: no record, a workspace that is not the intro',
    facts({ record: null, activeWorkspaceTitle: 'My own decisions' }),
    NOTHING,
  ],
  [
    'G0 no offer on a renamed intro workspace: the title no longer matches (known limitation)',
    facts({ record: null, activeWorkspaceTitle: `${INTRO_WORKSPACE_TITLE} (renamed)` }),
    NOTHING,
  ],
  [
    'G0 no offer while the list has not returned the active workspace’s title',
    facts({ record: null, activeWorkspaceTitle: null }),
    NOTHING,
  ],
  [
    'G0 a declined record suppresses the offer on the intro workspace too',
    facts({ ...OFFER_FACTS, record: { ...ACTIVE, status: 'declined', workspaceId: null, startingNodeId: null } }),
    NOTHING,
  ],
  ['S1 Branch', START, at('step', 1, ROOT, HIDE)],
  [
    'S1 after a guided create: the ready announcement goes with the pending request',
    facts({ pendingRequestWorkspaceId: WS }),
    at('step', 1, ROOT, HIDE, { announcement: 'Guided example ready. Step 1 of 4: Branch.' }),
  ],
  [
    'S1 a pending request for another workspace announces nothing here',
    facts({ pendingRequestWorkspaceId: OTHER_WS }),
    at('step', 1, ROOT, HIDE),
  ],
  [
    'O1 Branch, the panel closed',
    facts({ openNodeId: null }),
    at('off-path', 1, ROOT, [on('open-main-topic'), on('hide-guide')]),
  ],
  [
    'S2 Explore (reloaded: no entry announcement)',
    facts({ nodes: [root, child('open')], openNodeId: CHILD }),
    at('step', 2, CHILD, HIDE),
  ],
  [
    'O2 Explore, on the main topic',
    facts({ nodes: [root, child('open')], openNodeId: ROOT }),
    at('off-path', 2, CHILD, [on('open-branch'), on('hide-guide')]),
  ],
  [
    'S3 Approve (silent: the product says "Proposal ready")',
    facts({ nodes: [root, child('needs_approval')], openNodeId: CHILD }),
    at('step', 3, CHILD, HIDE),
  ],
  [
    'O2 Approve, on the main topic with no approve behind it',
    facts({ nodes: [root, child('needs_approval')], openNodeId: ROOT }),
    at('off-path', 3, CHILD, [on('open-branch'), on('hide-guide')]),
  ],
  [
    'H held: the open node is not in the list, nothing on screen yet',
    facts({ openNodeId: NEW_CHILD }),
    at('held', 1, ROOT, HIDE),
  ],
  [
    'O3 merged, still on the branch',
    facts({ nodes: [root, child('merged')], openNodeId: CHILD }),
    at('off-path', 4, ROOT, [on('open-main-topic'), on('hide-guide')]),
  ],
  [
    'S4 complete: recorded completed the moment it is reached, silently',
    facts({ nodes: [root, child('merged')], openNodeId: ROOT }),
    at('completion', 4, ROOT, COMPLETION, { completed: true, recordEffect: 'mark-completed' }),
  ],
  [
    'S4 creating a fresh example: Start a fresh example busy, the rest wait',
    facts({ nodes: [root, child('merged')], openNodeId: ROOT, createInFlight: 'start-fresh-example' }),
    at('completion', 4, ROOT, [waits('hide-guide'), waits('continue-on-your-own'), busy('start-fresh-example')], {
      completed: true,
      recordEffect: 'mark-completed',
    }),
  ],
  [
    'C chip at Branch',
    facts({ record: { ...ACTIVE, collapsed: true } }),
    at('chip', 1, ROOT, CHIP),
  ],
  [
    'C chip at Explore',
    facts({ record: { ...ACTIVE, collapsed: true }, nodes: [root, child('open')], openNodeId: CHILD }),
    at('chip', 2, CHILD, CHIP),
  ],
  [
    'C chip at Approve',
    facts({ record: { ...ACTIVE, collapsed: true }, nodes: [root, child('needs_approval')], openNodeId: CHILD }),
    at('chip', 3, CHILD, CHIP),
  ],
  [
    'C chip reaching step 4 while hidden: Done, recorded completed',
    facts({ record: { ...ACTIVE, collapsed: true }, nodes: [root, child('merged')], openNodeId: ROOT }),
    at('chip', 4, ROOT, CHIP, { completed: true, recordEffect: 'mark-completed' }),
  ],
  [
    'C chip never announces, even with a pending request',
    facts({ record: { ...ACTIVE, collapsed: true }, pendingRequestWorkspaceId: WS }),
    at('chip', 1, ROOT, CHIP),
  ],
  [
    'N closing note holds the line, with no actions',
    facts({ record: { ...ACTIVE, status: 'ended' }, closingNote: 'Guide ended.' }),
    { ...NOTHING, kind: 'closing-note', workspaceId: WS },
  ],
  [
    'declined: nothing appears',
    facts({ record: { ...ACTIVE, status: 'declined', workspaceId: null, startingNodeId: null } }),
    NOTHING,
  ],
  ['ended: nothing appears', facts({ record: { ...ACTIVE, status: 'ended' } }), NOTHING],
  [
    'completed, on a fresh mount: nothing appears',
    facts({ record: { ...ACTIVE, status: 'completed' }, nodes: [root, child('merged')] }),
    NOTHING,
  ],
  ['O4 another workspace is active', facts({ activeWorkspaceId: OTHER_WS, nodes: [] }), NOTHING],
  [
    'O5 list still loading: the record is kept',
    facts({ workspacesListState: 'loading', workspaceIds: [], activeWorkspaceId: OTHER_WS }),
    NOTHING,
  ],
  [
    'O5 list failed: the record is kept',
    facts({ workspacesListState: 'failed', workspaceIds: [], activeWorkspaceId: OTHER_WS }),
    NOTHING,
  ],
  [
    'O5 list returned without the example: ended silently',
    facts({ workspaceIds: [OTHER_WS], activeWorkspaceId: OTHER_WS }),
    { ...NOTHING, recordEffect: 'end-silently' },
  ],
  [
    'O5 a finished example removed: nothing to change',
    facts({ record: { ...ACTIVE, status: 'completed' }, workspaceIds: [OTHER_WS], activeWorkspaceId: OTHER_WS }),
    NOTHING,
  ],
  ['O6 nodes loading, nothing on screen', facts({ nodesState: 'loading', nodes: [] }), NOTHING],
  ['O6 nodes failed, nothing on screen', facts({ nodesState: 'failed', nodes: [] }), NOTHING],
]

describe('deriveGuide: the state/action matrix', () => {
  test.each(MATRIX)('%s', (_state, input, expected) => {
    expect(deriveGuide(input)).toEqual(expected)
  })
})

/** Derives each step with the one before it as `previous`, as the guide region does. */
const run = (
  steps: Array<Partial<GuidanceFacts>>,
  record: GuidanceRecord = ACTIVE,
  initial: DerivedGuide | null = null,
): DerivedGuide[] => {
  const out: DerivedGuide[] = []
  let previous = initial
  for (const step of steps) {
    const guide = deriveGuide({ ...START, record, ...step, previous })
    out.push(guide)
    previous = guide
  }
  return out
}

describe('deriveGuide: progress follows the workspace, not a click count', () => {
  test('two children, one merged: the furthest wins, so the loop is complete', () => {
    const guide = deriveGuide(facts({ nodes: [root, child('merged'), child('open', CHILD_2, 2)], openNodeId: ROOT }))

    expect(guide.kind).toBe('completion')
    expect(guide.recordEffect).toBe('mark-completed')
  })

  test('branching from the other reply counts: the newest branch is the one to explore', () => {
    const nodes = [root, child('open'), child('open', CHILD_2, 2)]

    expect(deriveGuide(facts({ nodes, openNodeId: CHILD_2 }))).toEqual(at('step', 2, CHILD_2, HIDE))
    // The spec's target is the most recently created child; the older branch is off-path.
    expect(deriveGuide(facts({ nodes, openNodeId: CHILD }))).toEqual(
      at('off-path', 2, CHILD_2, [on('open-branch'), on('hide-guide')]),
    )
  })

  test('a branch awaiting approval outranks a newer open one', () => {
    const nodes = [root, child('needs_approval'), child('open', CHILD_2, 2)]

    expect(deriveGuide(facts({ nodes, openNodeId: CHILD }))).toEqual(at('step', 3, CHILD, HIDE))
  })

  test('a grandchild is ignored, whatever its status', () => {
    for (const status of ['needs_approval', 'merged'] as const) {
      const nodes = [root, child('open'), node(GRANDCHILD, CHILD, status, 2)]
      expect(deriveGuide(facts({ nodes, openNodeId: CHILD }))).toEqual(at('step', 2, CHILD, HIDE))
    }
  })

  test('merged while away (O3): the conclusion came back while the user was elsewhere', () => {
    const [, away] = run([
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD },
      { nodes: [root, child('merged'), child('open', CHILD_2, 2)], openNodeId: CHILD_2 },
    ])

    expect(away).toEqual(at('off-path', 4, ROOT, [on('open-main-topic'), on('hide-guide')]))
  })
})

describe('deriveGuide: the transitional holds (H1)', () => {
  test('after Branch: holds step 1 while the new branch is not in the list, then Explore is announced', () => {
    const [start, opened, stillOpening, caughtUp, afterwards] = run([
      { openNodeId: ROOT },
      // The product opens the new child before the list catches up.
      { openNodeId: NEW_CHILD },
      { openNodeId: NEW_CHILD },
      { nodes: [root, child('open', NEW_CHILD)], openNodeId: NEW_CHILD },
      { nodes: [root, child('open', NEW_CHILD)], openNodeId: NEW_CHILD },
    ])

    expect(start).toEqual(at('step', 1, ROOT, HIDE))
    // No "Open the main topic" state and no navigation button at any point.
    expect(opened).toEqual(at('held', 1, ROOT, HIDE))
    expect(stillOpening).toEqual(at('held', 1, ROOT, HIDE))
    expect(caughtUp).toEqual(at('step', 2, NEW_CHILD, HIDE, { announcement: GUIDE_ANNOUNCEMENTS.explore }))
    // Announced once, on entry only.
    expect(afterwards.announcement).toBeNull()
  })

  test('after Approve: holds Approve on the main topic until the branch reads merged', () => {
    const [approving, resumed, stillResumed, merged] = run([
      { nodes: [root, child('needs_approval')], openNodeId: CHILD },
      // Resume opens the parent before the list refetch lands.
      { nodes: [root, child('needs_approval')], openNodeId: ROOT },
      { nodes: [root, child('needs_approval')], openNodeId: ROOT },
      { nodes: [root, child('merged')], openNodeId: ROOT },
    ])

    expect(approving).toEqual(at('step', 3, CHILD, HIDE))
    // No "Your branch is waiting" state and no Open branch at any point.
    expect(resumed).toEqual(at('held', 3, CHILD, HIDE))
    expect(stillResumed).toEqual(at('held', 3, CHILD, HIDE))
    // The product announces "Brought back into …"; the guide stays silent.
    expect(merged).toEqual(
      at('completion', 4, ROOT, COMPLETION, { completed: true, recordEffect: 'mark-completed' }),
    )
  })

  test('the Approve hold ends when the open node changes again', () => {
    const [, held, backOnBranch, elsewhere] = run([
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD },
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: ROOT },
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD },
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD_2 },
    ])

    expect(held.kind).toBe('held')
    expect(backOnBranch).toEqual(at('step', 3, CHILD, HIDE))
    expect(elsewhere).toEqual(at('off-path', 3, CHILD, [on('open-branch'), on('hide-guide')]))
  })

  test('the Approve hold applies only after Approve was the step on screen', () => {
    const [, wandered, mainTopic] = run([
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD },
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: CHILD_2 },
      { nodes: [root, child('needs_approval'), child('open', CHILD_2, 2)], openNodeId: ROOT },
    ])

    expect(wandered.kind).toBe('off-path')
    expect(mainTopic).toEqual(at('off-path', 3, CHILD, [on('open-branch'), on('hide-guide')]))
  })

  test('the holds carry on under the chip, silently', () => {
    const collapsed = { ...ACTIVE, collapsed: true }
    const [, opened, caughtUp] = run(
      [{ openNodeId: ROOT }, { openNodeId: NEW_CHILD }, { nodes: [root, child('open', NEW_CHILD)], openNodeId: NEW_CHILD }],
      collapsed,
    )

    expect(opened).toEqual(at('chip', 1, ROOT, CHIP))
    expect(caughtUp).toEqual(at('chip', 2, NEW_CHILD, CHIP))
  })
})

describe('deriveGuide: what stays on screen', () => {
  test('O6: a refetching node list keeps the current step, silently', () => {
    const [entered, refetching] = run([
      { nodes: [root, child('open')], openNodeId: CHILD, pendingRequestWorkspaceId: WS },
      { nodesState: 'loading', nodes: [], openNodeId: CHILD },
    ])

    expect(entered.announcement).not.toBeNull()
    expect(refetching).toEqual(at('step', 2, CHILD, HIDE))
  })

  test('a finished guide keeps its card until Continue, then shows nothing', () => {
    const completed = { ...ACTIVE, status: 'completed' as const }
    const merged = { nodes: [root, child('merged')], openNodeId: ROOT }
    // The card as first derived, when the record was still active.
    const reached = at('completion', 4, ROOT, COMPLETION, { completed: true, recordEffect: 'mark-completed' })
    const [card, note, after] = run(
      [merged, { ...merged, closingNote: 'Guide finished.' }, merged],
      completed,
      reached,
    )

    expect(card).toEqual(at('completion', 4, ROOT, COMPLETION, { completed: true }))
    expect(note.kind).toBe('closing-note')
    expect(after).toEqual(NOTHING)
  })

  test('the Done chip stays for the session', () => {
    const completed = { ...ACTIVE, status: 'completed' as const, collapsed: true }
    const done = at('chip', 4, ROOT, CHIP, { completed: true })

    expect(deriveGuide(facts({ record: completed, nodes: [root, child('merged')], previous: done }))).toEqual(done)
  })

  test('a held or finished state never carries into another workspace', () => {
    const finishedCard = at('completion', 4, ROOT, COMPLETION, { completed: true })
    const freshRecord: GuidanceRecord = { ...ACTIVE, workspaceId: 'ws-fresh', startingNodeId: 'node-fresh-root' }

    // Start a fresh example: the new copy's nodes are still loading.
    expect(
      deriveGuide(
        facts({
          record: freshRecord,
          activeWorkspaceId: 'ws-fresh',
          workspaceIds: [WS, 'ws-fresh'],
          nodesState: 'loading',
          nodes: [],
          previous: finishedCard,
        }),
      ),
    ).toEqual(NOTHING)
  })

  test('the ready text goes out on the first step text after a reopen, wherever the example stands', () => {
    const reopened = deriveGuide(
      facts({ nodes: [root, child('open')], openNodeId: ROOT, pendingRequestWorkspaceId: WS }),
    )

    expect(reopened).toEqual(
      at('off-path', 2, CHILD, [on('open-branch'), on('hide-guide')], {
        announcement: 'Guided example ready. Step 2 of 4: Explore.',
      }),
    )
  })

  test('a held step never takes the ready text', () => {
    expect(deriveGuide(facts({ openNodeId: NEW_CHILD, pendingRequestWorkspaceId: WS })).announcement).toBeNull()
  })
})
