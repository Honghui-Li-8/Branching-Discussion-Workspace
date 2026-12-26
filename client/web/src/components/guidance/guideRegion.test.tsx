/**
 * @jest-environment jsdom
 *
 * A09 — the guide seam. The signed-in shell renders through the real provider
 * stack, the real tree and the real guide; only the conversation panel is a
 * named stand-in (the tree seam's approach: the panel brings the ESM-only
 * annotation and Markdown layers, and the guide does not need it). A
 * stateful fake backend serves the workspace list, the node list and the
 * example create, and can hold a response; the test adds the branch and moves
 * its status, standing in for the product's own branch, merge and approve —
 * including the moments where the open node moves before the list catches up.
 *
 * Asserts what a user and assistive technology observe: roles, names, text,
 * `aria-current`, focus, the guide's live-region text, the store's open node,
 * the stored record and the tRPC calls. Every rendered state runs the
 * serious/critical axe scan.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { WorkspaceLayout } from '../WorkspaceLayout'
import { GUIDE_LIVE_CLEAR_MS } from './guidanceState'
import { TEST_USER, renderWithProviders } from '../../testing/renderWithProviders'
import { seriousViolations } from '../../testing/axe'
import { expectPendingKeepsName, injectPendingSheet } from '../../testing/pendingName'
import { setActiveWorkspaceId, setOpenNodeId } from '../../store/slices/appShellSlice'
import { readGuidance, writeGuidance, type GuidanceRecord } from '../../lib/guidancePreference'
import { getGuidanceSession } from './guidanceSession'
import { CLOSING_NOTES, OFFER_TEXT, OFF_PATH_COPY } from './guidanceCopy'
import {
  INTRO_WORKSPACE,
  OWN_WORKSPACE,
  createGuidanceBackend,
  guidedExampleRows,
  introWorkspaceRoot,
  ownWorkspaceRoot,
  type GuidanceBackend,
} from './guidanceFixtures'
import type { NodeRowStatus } from '../../testing/treeFixtures'

jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
})

jest.mock('@floating-ui/dom', () => ({
  ...jest.requireActual<typeof import('@floating-ui/dom')>('@floating-ui/dom'),
  computePosition: async () => ({ x: 0, y: 0, placement: 'bottom', strategy: 'fixed', middlewareData: {} }),
  autoUpdate: () => () => {},
}))

jest.mock('../NodeConversationPanel', () => ({
  NodeConversationPanel: ({ node }: { node: { id: string; title: string } }) => (
    <section aria-label="Conversation (stub)">{node.title}</section>
  ),
}))

beforeAll(() => {
  class InertResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
  Element.prototype.scrollIntoView = jest.fn()
})

/**
 * The guide strip, named or not: it is a `region` named "Guide" only while it
 * shows something (A13 stage 2), and mounted, unnamed, while empty (O4).
 */
const guide = () => {
  const strip = document.querySelector<HTMLElement>('section[data-guide]')
  if (strip === null) throw new Error('the guide strip is not mounted')
  return strip
}
const live = () => screen.getByRole('status', { name: 'Guide updates' })
const guideButton = (name: string) => within(guide()).queryByRole('button', { name })
const guideButtons = () => within(guide()).queryAllByRole('button').map((button) => button.textContent)
/** The step indicator's current item. */
const currentStep = () => within(guide()).getByRole('list', { name: 'Guide steps' }).querySelector('[aria-current="step"]')
/** The focusable text the guide moves focus to: the step's own instruction. */
const stepText = (text: RegExp) => within(guide()).getByText(text, { selector: 'p' })

const STEP_1 = /The last reply raises a question worth its own conversation/
const STEP_2 = /You’re in a branch/
const STEP_3 = /Read the proposed conclusion/
const STEP_4 = /Brought back\. The conclusion is in the main topic/
const READY_1 = 'Guided example ready. Step 1 of 4: Branch.'

/** The shell with no seeded record, or with `record` already in this browser. */
const renderGuide = (backend: GuidanceBackend, record?: GuidanceRecord) => {
  if (record) writeGuidance(TEST_USER.id, record)
  return renderWithProviders(<WorkspaceLayout />, {
    authStatus: 'authenticated',
    guidance: 'fresh',
    fetchImpl: backend.fetchImpl,
  })
}

/** Re-fetches every query, as the product's own invalidation after a branch, merge or approve does. */
const refetch = async (queryClient: ReturnType<typeof renderGuide>['queryClient']) => {
  await act(async () => {
    await queryClient.invalidateQueries()
  })
}

/** Opens a node once its workspace is selected: selecting a workspace closes any open node. */
const openWhenSelected = async (
  store: ReturnType<typeof renderGuide>['store'],
  workspaceId: string,
  nodeId: string,
) => {
  await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe(workspaceId))
  act(() => {
    store.dispatch(setOpenNodeId(nodeId))
  })
}

/** The intro workspace's main topic in the tree. */
const INTRO_ROOT = /Should we open the beta before billing is built/

/** A backend holding only the login-seeded intro workspace: the offer's one home (R1 item 3). */
const introBackend = () => createGuidanceBackend({ workspaces: [INTRO_WORKSPACE], nodes: [introWorkspaceRoot()] })

/** The offer, once the intro workspace and its tree have loaded and create is available. */
const offerReady = async () => {
  const tryButton = await within(await screen.findByRole('region', { name: 'Guide' })).findByRole('button', {
    name: 'Try guided example',
  })
  await waitFor(() => expect(tryButton).toHaveProperty('disabled', false))
  await screen.findByRole('treeitem', { name: INTRO_ROOT })
  return tryButton
}

describe('guide region: offer, steps and completion (A09)', () => {
  it('offer: the populated intro workspace with no record offers the guided example first; the live region is empty', async () => {
    const backend = introBackend()
    const { container } = renderGuide(backend)
    await offerReady()

    expect(within(guide()).getByText(OFFER_TEXT)).toBeTruthy()
    expect(guideButtons()).toEqual(['Try guided example', 'New blank workspace', 'Not now'])
    // In flow at the top of the main region, before the tree; no heading of its own.
    const main = screen.getByRole('main', { name: 'Workspace' })
    expect(main.firstElementChild).toBe(guide())
    expect(within(guide()).queryByRole('heading')).toBeNull()
    expect(live().textContent).toBe('')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('offer: only on the login-seeded intro workspace; any other workspace shows nothing and writes no record', async () => {
    // The own workspace is listed first, so it is the one auto-selected.
    const backend = createGuidanceBackend({
      workspaces: [OWN_WORKSPACE, INTRO_WORKSPACE],
      nodes: [ownWorkspaceRoot(), introWorkspaceRoot()],
    })
    const { store } = renderGuide(backend)
    await screen.findByRole('treeitem', { name: /My root/ })

    expect(store.getState().appShell.activeWorkspaceId).toBe(OWN_WORKSPACE.id)
    expect(guide().textContent).toBe('')
    expect(guideButtons()).toEqual([])
    expect(readGuidance(TEST_USER.id)).toBeNull()

    act(() => {
      store.dispatch(setActiveWorkspaceId(INTRO_WORKSPACE.id))
    })
    await offerReady()
    expect(within(guide()).getByText(OFFER_TEXT)).toBeTruthy()

    act(() => {
      store.dispatch(setActiveWorkspaceId(OWN_WORKSPACE.id))
    })
    await screen.findByRole('treeitem', { name: /My root/ })
    expect(guide().textContent).toBe('')
    expect(live().textContent).toBe('')
  })

  it('journey: steps follow the workspace, focus lands once after the create and never on a derived change', async () => {
    const backend = introBackend()
    const { store, queryClient, container } = renderGuide(backend)
    const tryButton = await offerReady()

    // M1: the new example's node list is slow; nothing moves until the step renders.
    const heldNodes = backend.hold('nodesByWorkspace')
    const nodeCallsBefore = backend.count('nodesByWorkspace')
    fireEvent.click(tryButton)
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(store.getState().appShell.openNodeId).toBe('guided-1-root')
    expect(getGuidanceSession().pendingRequest).toEqual({ workspaceId: 'guided-1' })
    expect(within(guide()).queryByText(STEP_1)).toBeNull()
    expect(live().textContent).toBe('')
    expect(document.activeElement).toBe(document.body)
    expect(await seriousViolations(container)).toHaveLength(0)

    await act(async () => {
      await heldNodes.release()
    })
    const step1 = await waitFor(() => stepText(STEP_1))
    await waitFor(() => expect(document.activeElement).toBe(step1))
    // A11d r1-20: the control is hidden until hover or focus, so step 1 says how to reveal it.
    expect(step1.textContent).toContain('Hover over it, or Tab to it, to show Branch from this reply; choose it,')
    expect(live().textContent).toBe(READY_1)
    expect(getGuidanceSession().pendingRequest).toBeNull()
    expect(currentStep()?.textContent).toBe('1. Branch')
    // The tree and the guide share one node-list query: one request, not two.
    expect(backend.count('nodesByWorkspace') - nodeCallsBefore).toBe(1)
    expect(await seriousViolations(container)).toHaveLength(0)

    // Branch: the product opens the new child before its list refetch lands.
    act(() => {
      store.dispatch(setOpenNodeId('child-1'))
    })
    expect(stepText(STEP_1)).toBe(step1)
    backend.addChild('guided-1-root', 'child-1')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    expect(currentStep()?.textContent).toBe('2. Explore')
    expect(within(guide()).getByText(/Branch \(done\)/)).toBeTruthy()
    expect(live().textContent).toBe('Step 2 of 4: Explore.')
    expect(document.activeElement).toBe(step1)
    expect(await seriousViolations(container)).toHaveLength(0)

    // Approve: the proposal exists; the product announces it, the guide stays quiet.
    backend.setStatus('child-1', 'needs_approval')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_3)).toBeTruthy())
    expect(currentStep()?.textContent).toBe('3. Approve')
    expect(live().textContent).toBe('')
    expect(document.activeElement).toBe(step1)
    expect(await seriousViolations(container)).toHaveLength(0)

    // Resume: approve opens the main topic before the list shows the branch merged.
    act(() => {
      store.dispatch(setOpenNodeId('guided-1-root'))
    })
    expect(within(guide()).getByText(STEP_3)).toBeTruthy()
    backend.setStatus('child-1', 'merged')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_4)).toBeTruthy())
    expect(currentStep()?.textContent).toBe('4. Resume')
    expect(guideButtons()).toEqual(['Hide guide', 'Continue on your own', 'Start a fresh example'])
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
    expect(live().textContent).toBe('')
    expect(document.activeElement).toBe(step1)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('completion: Continue on your own leaves a focused closing note that goes on the next open', async () => {
    const example = guidedExampleRows('guided-0')
    const backend = createGuidanceBackend({ workspaces: [example.workspace], nodes: [example.root] })
    backend.addChild('guided-0-root', 'child-0', { status: 'merged' })
    const { store, container } = renderGuide(backend, {
      v: 1,
      status: 'active',
      workspaceId: 'guided-0',
      startingNodeId: 'guided-0-root',
      collapsed: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    await openWhenSelected(store, 'guided-0', 'guided-0-root')
    await waitFor(() => expect(within(guide()).getByText(STEP_4)).toBeTruthy())
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
    // Reached without a create: no focus move, no guide announcement (the product announces arrival).
    expect(document.activeElement).toBe(document.body)
    expect(live().textContent).toBe('')
    const callsBefore = backend.calls.length

    fireEvent.click(guideButton('Continue on your own') as HTMLElement)
    const note = within(guide()).getByText(CLOSING_NOTES.finished)
    expect(document.activeElement).toBe(note)
    expect(guideButtons()).toEqual([])
    expect(readGuidance(TEST_USER.id)?.status).toBe('completed')
    expect(backend.calls.length).toBe(callsBefore)
    expect(await seriousViolations(container)).toHaveLength(0)

    act(() => {
      store.dispatch(setOpenNodeId('child-0'))
    })
    await waitFor(() => expect(within(guide()).queryByText(CLOSING_NOTES.finished)).toBeNull())
    expect(within(guide()).queryByText(STEP_4)).toBeNull()
    expect(guideButtons()).toEqual([])
  })

  it('completion: Start a fresh example makes one copy and the guide starts again on it', async () => {
    const example = guidedExampleRows('guided-0')
    const backend = createGuidanceBackend({ workspaces: [example.workspace], nodes: [example.root] })
    backend.addChild('guided-0-root', 'child-0', { status: 'merged' })
    const { store } = renderGuide(backend, {
      v: 1,
      status: 'active',
      workspaceId: 'guided-0',
      startingNodeId: 'guided-0-root',
      collapsed: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    await openWhenSelected(store, 'guided-0', 'guided-0-root')
    const fresh = await within(guide()).findByRole('button', { name: 'Start a fresh example' })
    await waitFor(() => expect(fresh).toHaveProperty('disabled', false))
    const callsBefore = backend.calls.length

    fireEvent.click(fresh)
    // G1: the asked control is busy, the others wait.
    expect(fresh.getAttribute('aria-busy')).toBe('true')
    expect(guideButton('Continue on your own')).toHaveProperty('disabled', true)

    const step1 = await waitFor(() => stepText(STEP_1))
    await waitFor(() => expect(document.activeElement).toBe(step1))
    expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1')
    expect(live().textContent).toBe(READY_1)
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'active', workspaceId: 'guided-1' })
    const newCalls = backend.calls.slice(callsBefore)
    expect(newCalls.filter((call) => call === 'workspaceCreateFromExample')).toHaveLength(1)
    // Nothing but the create and the reads it causes.
    expect(new Set(newCalls)).toEqual(new Set(['workspaceCreateFromExample', 'workspacesList', 'nodesByWorkspace']))
  })

  it('offer: Not now records declined and leaves a focused note, with no tRPC call', async () => {
    const backend = introBackend()
    const { container } = renderGuide(backend)
    await offerReady()
    const callsBefore = backend.calls.length

    fireEvent.click(guideButton('Not now') as HTMLElement)

    const note = within(guide()).getByText(CLOSING_NOTES.declined)
    expect(document.activeElement).toBe(note)
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'declined', workspaceId: null, startingNodeId: null })
    expect(backend.calls.length).toBe(callsBefore)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('offer: New blank workspace creates a blank workspace and the offer does not follow it', async () => {
    const backend = introBackend()
    const { store } = renderGuide(backend)
    await offerReady()

    fireEvent.click(guideButton('New blank workspace') as HTMLElement)

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('blank-1'))
    expect(readGuidance(TEST_USER.id)?.status).toBe('declined')
    expect(guideButtons()).toEqual([])
    expect(backend.count('workspaceCreate')).toBe(1)
    expect(backend.count('workspaceCreateFromExample')).toBe(0)
  })

  it('offer: a failed create says so in the guide and the same button retries', async () => {
    const backend = introBackend()
    backend.failNext('workspaceCreateFromExample')
    const { store, container } = renderGuide(backend)
    const tryButton = await offerReady()

    fireEvent.click(tryButton)
    expect((await within(guide()).findByRole('alert')).textContent).toMatch(/went wrong/i)
    expect(store.getState().appShell.activeWorkspaceId).toBe(INTRO_WORKSPACE.id)
    expect(readGuidance(TEST_USER.id)).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(guideButton('Try guided example') as HTMLElement)
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    await waitFor(() => expect(document.activeElement).toBe(stepText(STEP_1)))
    expect(backend.count('workspaceCreateFromExample')).toBe(2)
  })

  it('existing suites: the shared harness seeds declined by default, so a signed-in shell shows no offer', async () => {
    const backend = introBackend()
    // No `guidance` option: what WorkspaceLayout.test.tsx and every other signed-in suite get (H2).
    renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl: backend.fetchImpl })
    await screen.findByRole('treeitem', { name: INTRO_ROOT })

    expect(within(guide()).queryByText(OFFER_TEXT)).toBeNull()
    expect(guideButtons()).toEqual([])
  })

  it('a declined record shows nothing; the region and its live region stay mounted, empty', async () => {
    const backend = introBackend()
    renderGuide(backend, {
      v: 1,
      status: 'declined',
      workspaceId: null,
      startingNodeId: null,
      collapsed: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    await screen.findByRole('treeitem', { name: INTRO_ROOT })

    expect(guide().textContent).toBe('')
    expect(live().textContent).toBe('')
  })

  it('completion: the busy "Start a fresh example" keeps its action name (A13 stage 2; A10 flag)', async () => {
    const removeSheet = injectPendingSheet()
    try {
      const example = guidedExampleRows('guided-0')
      const backend = createGuidanceBackend({ workspaces: [example.workspace], nodes: [example.root] })
      backend.addChild('guided-0-root', 'child-0', { status: 'merged' })
      const { store } = renderGuide(backend, startedRecord())
      await openWhenSelected(store, 'guided-0', 'guided-0-root')
      const fresh = await within(guide()).findByRole('button', { name: 'Start a fresh example' })
      await waitFor(() => expect(fresh).toHaveProperty('disabled', false))
      // Held and never released: the create never lands, so no record or guide
      // focus request is written for a later case to inherit.
      backend.hold('workspaceCreateFromExample')

      fireEvent.click(fresh)

      expect(fresh.getAttribute('aria-busy')).toBe('true')
      expect(expectPendingKeepsName(guide(), 'Start a fresh example')).toBe(fresh)
    } finally {
      removeSheet()
    }
  })
})

const startedRecord = (overrides: Partial<GuidanceRecord> = {}): GuidanceRecord => ({
  v: 1,
  status: 'active',
  workspaceId: 'guided-0',
  startingNodeId: 'guided-0-root',
  collapsed: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

/**
 * A guided example already under way in this browser: `guided-0` with the
 * given children of its main topic, and `open` opened once it is selected.
 */
const startedGuide = async ({
  children = [],
  open = 'guided-0-root',
  record = startedRecord(),
  others = [],
}: {
  children?: Array<[string, NodeRowStatus]>
  open?: string | null
  record?: GuidanceRecord
  others?: Array<{ workspace: typeof OWN_WORKSPACE; root: ReturnType<typeof ownWorkspaceRoot> }>
} = {}) => {
  const example = guidedExampleRows('guided-0')
  const backend = createGuidanceBackend({
    workspaces: [example.workspace, ...others.map((other) => other.workspace)],
    nodes: [example.root, ...others.map((other) => other.root)],
  })
  children.forEach(([id, status]) => backend.addChild('guided-0-root', id, { status }))
  const rendered = renderGuide(backend, record)
  if (open !== null) await openWhenSelected(rendered.store, 'guided-0', open)
  return { backend, ...rendered }
}

const storageEventFromAnotherTab = (record: GuidanceRecord) => {
  const key = `trellis.guidance.v1:${TEST_USER.id}`
  act(() => {
    window.localStorage.setItem(key, JSON.stringify(record))
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
}

describe('guide region: holds, off-path, hide and end, cross-tab reads (A09)', () => {
  it('H1, branch: the new child opens before the list has it; step 1 holds with no off-path state at any point', async () => {
    const { store, queryClient, backend, container } = await startedGuide()
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
    const noOffPath = () => {
      expect(within(guide()).queryByText(OFF_PATH_COPY[1])).toBeNull()
      expect(guideButton('Open main topic')).toBeNull()
      expect(within(guide()).getByText(STEP_1)).toBeTruthy()
      expect(currentStep()?.textContent).toBe('1. Branch')
    }

    act(() => {
      store.dispatch(setOpenNodeId('child-1'))
    })
    noOffPath()
    expect(guideButtons()).toEqual(['Hide guide'])
    expect(await seriousViolations(container)).toHaveLength(0)
    // A refetch that does not carry the child yet changes nothing.
    await refetch(queryClient)
    noOffPath()
    expect(live().textContent).toBe('')

    backend.addChild('guided-0-root', 'child-1')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    expect(live().textContent).toBe('Step 2 of 4: Explore.')
    expect(guideButton('Open main topic')).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  /** Every non-empty text the guide's live region takes, in order, until `stop()`. */
  const recordLive = () => {
    const said: string[] = []
    const observer = new MutationObserver(() => {
      if (live().textContent) said.push(live().textContent as string)
    })
    observer.observe(live(), { childList: true, characterData: true, subtree: true })
    return { said, stop: () => observer.disconnect() }
  }

  it('L1: each step change is said once; the next state with nothing to say empties the live region', async () => {
    const { store, queryClient, backend } = await startedGuide()
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
    // Reached without a create: mounted and idle, so empty.
    expect(live().textContent).toBe('')
    const live$ = recordLive()

    act(() => {
      store.dispatch(setOpenNodeId('child-1'))
    })
    backend.addChild('guided-0-root', 'child-1')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    expect(live().textContent).toBe('Step 2 of 4: Explore.')
    // An unrelated re-render (a refetch with nothing new) does not say it again.
    await refetch(queryClient)

    // Approve and Resume are the product's to announce: the stale step goes at once.
    backend.setStatus('child-1', 'needs_approval')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_3)).toBeTruthy())
    expect(live().textContent).toBe('')
    act(() => {
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    backend.setStatus('child-1', 'merged')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_4)).toBeTruthy())
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
    expect(live().textContent).toBe('')
    fireEvent.click(guideButton('Continue on your own') as HTMLElement)
    expect(within(guide()).getByText(CLOSING_NOTES.finished)).toBeTruthy()
    expect(live().textContent).toBe('')

    live$.stop()
    expect(live$.said).toEqual(['Step 2 of 4: Explore.'])
  })

  it('L1: idle on an announced step, the live region empties after GUIDE_LIVE_CLEAR_MS and stays empty', async () => {
    // Fake time that still moves with the clock, so the fake server answers as usual.
    jest.useFakeTimers({ advanceTimers: true })
    try {
      const { store, queryClient, backend } = await startedGuide()
      await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
      const live$ = recordLive()
      act(() => {
        store.dispatch(setOpenNodeId('child-1'))
      })
      backend.addChild('guided-0-root', 'child-1')
      await refetch(queryClient)
      await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
      expect(live().textContent).toBe('Step 2 of 4: Explore.')

      act(() => {
        jest.advanceTimersByTime(GUIDE_LIVE_CLEAR_MS)
      })
      expect(live().textContent).toBe('')
      expect(within(guide()).getByText(STEP_2)).toBeTruthy()
      await refetch(queryClient)
      expect(live().textContent).toBe('')
      live$.stop()
      expect(live$.said).toEqual(['Step 2 of 4: Explore.'])
    } finally {
      jest.useRealTimers()
    }
  })

  it('H1, approve: the main topic opens before the list shows the branch merged; Approve holds with no Open branch', async () => {
    const { store, queryClient, backend, container } = await startedGuide({
      children: [['child-1', 'needs_approval']],
      open: 'child-1',
    })
    await waitFor(() => expect(within(guide()).getByText(STEP_3)).toBeTruthy())
    const noOffPath = () => {
      expect(within(guide()).queryByText(OFF_PATH_COPY[3])).toBeNull()
      expect(guideButton('Open branch')).toBeNull()
      expect(within(guide()).getByText(STEP_3)).toBeTruthy()
    }

    act(() => {
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    noOffPath()
    expect(await seriousViolations(container)).toHaveLength(0)
    await refetch(queryClient)
    noOffPath()

    backend.setStatus('child-1', 'merged')
    await refetch(queryClient)
    await waitFor(() => expect(within(guide()).getByText(STEP_4)).toBeTruthy())
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
    // The product announces the arrival; the guide does not.
    expect(live().textContent).toBe('')
    expect(document.activeElement).toBe(document.body)
  })

  it('O1: with the main topic closed, Open main topic opens it and focuses the step', async () => {
    const { store, backend, container } = await startedGuide({ open: null })
    const openMain = await within(await screen.findByRole('region', { name: 'Guide' })).findByRole('button', {
      name: 'Open main topic',
    })
    expect(within(guide()).getByText(OFF_PATH_COPY[1])).toBeTruthy()
    expect(guideButtons()).toEqual(['Open main topic', 'Hide guide'])
    expect(await seriousViolations(container)).toHaveLength(0)
    const callsBefore = backend.calls.length

    fireEvent.click(openMain)

    expect(store.getState().appShell.openNodeId).toBe('guided-0-root')
    const step1 = await waitFor(() => stepText(STEP_1))
    await waitFor(() => expect(document.activeElement).toBe(step1))
    expect(live().textContent).toBe('')
    expect(backend.calls.length).toBe(callsBefore)
  })

  it('O2: away from the branch, Open branch opens it and focuses the step', async () => {
    const { store, backend, container } = await startedGuide({ children: [['child-1', 'open']], open: 'child-1' })
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())

    act(() => {
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    expect(within(guide()).getByText(OFF_PATH_COPY[2])).toBeTruthy()
    expect(guideButtons()).toEqual(['Open branch', 'Hide guide'])
    expect(document.activeElement).toBe(document.body)
    expect(await seriousViolations(container)).toHaveLength(0)
    const callsBefore = backend.calls.length

    fireEvent.click(guideButton('Open branch') as HTMLElement)

    expect(store.getState().appShell.openNodeId).toBe('child-1')
    const step2 = await waitFor(() => stepText(STEP_2))
    await waitFor(() => expect(document.activeElement).toBe(step2))
    expect(backend.calls.length).toBe(callsBefore)
  })

  it('O3: merged while away, Open main topic brings the user to the completion', async () => {
    const { store, container } = await startedGuide({ children: [['child-1', 'merged']], open: 'child-1' })
    await waitFor(() => expect(within(guide()).getByText(OFF_PATH_COPY[4])).toBeTruthy())
    // O3 shows the outcome but does not finish the guide.
    expect(readGuidance(TEST_USER.id)?.status).toBe('active')
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(guideButton('Open main topic') as HTMLElement)

    expect(store.getState().appShell.openNodeId).toBe('guided-0-root')
    const step4 = await waitFor(() => stepText(STEP_4))
    await waitFor(() => expect(document.activeElement).toBe(step4))
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
  })

  it('hide, show and end: a chip with the step, focus to Show guide and back, then a closing note', async () => {
    const { store, backend, container } = await startedGuide({ children: [['child-1', 'open']], open: 'child-1' })
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    const callsBefore = backend.calls.length

    fireEvent.click(guideButton('Hide guide') as HTMLElement)
    expect(within(guide()).getByText('Guide · Explore (2 of 4)')).toBeTruthy()
    expect(guideButtons()).toEqual(['Show guide', 'End guide'])
    expect(document.activeElement).toBe(guideButton('Show guide'))
    expect(readGuidance(TEST_USER.id)?.collapsed).toBe(true)
    expect(within(guide()).queryByText(STEP_2)).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(guideButton('Show guide') as HTMLElement)
    expect(document.activeElement).toBe(stepText(STEP_2))
    expect(readGuidance(TEST_USER.id)?.collapsed).toBe(false)

    fireEvent.click(guideButton('Hide guide') as HTMLElement)
    fireEvent.click(guideButton('End guide') as HTMLElement)
    const note = within(guide()).getByText(CLOSING_NOTES.ended)
    expect(document.activeElement).toBe(note)
    expect(readGuidance(TEST_USER.id)?.status).toBe('ended')
    expect(guideButtons()).toEqual([])
    expect(await seriousViolations(container)).toHaveLength(0)
    // Hiding, showing and ending are the browser's record only: no tRPC call.
    expect(backend.calls.length).toBe(callsBefore)

    act(() => {
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    await waitFor(() => expect(within(guide()).queryByText(CLOSING_NOTES.ended)).toBeNull())
    expect(guide().textContent).toBe('')
  })

  it('reload: a hidden guide comes back as its chip; an ended one stays gone', async () => {
    const { backend } = await startedGuide({ children: [['child-1', 'open']], open: 'child-1' })
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    fireEvent.click(guideButton('Hide guide') as HTMLElement)
    cleanup()

    renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', guidance: 'fresh', fetchImpl: backend.fetchImpl })
    await waitFor(() => expect(within(guide()).getByText('Guide · Explore (2 of 4)')).toBeTruthy())
    // Restoring is not the user's action: focus stays where it was.
    expect(document.activeElement).toBe(document.body)

    fireEvent.click(guideButton('End guide') as HTMLElement)
    cleanup()
    renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', guidance: 'fresh', fetchImpl: backend.fetchImpl })
    await screen.findByRole('treeitem', { name: /Should I start my side project now/ })
    expect(guide().textContent).toBe('')
    expect(readGuidance(TEST_USER.id)?.status).toBe('ended')
  })

  it('reaching the end while hidden: the chip reads Done and Show guide shows the completion', async () => {
    const { container } = await startedGuide({
      children: [['child-1', 'merged']],
      record: startedRecord({ collapsed: true }),
    })
    await waitFor(() => expect(within(guide()).getByText('Guide · Done')).toBeTruthy())
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('completed'))
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(guideButton('Show guide') as HTMLElement)
    expect(document.activeElement).toBe(stepText(STEP_4))
    expect(guideButtons()).toEqual(['Hide guide', 'Continue on your own', 'Start a fresh example'])
  })

  it('O4: the guide steps aside in another workspace and comes back, without moving focus', async () => {
    const { store } = await startedGuide({ others: [{ workspace: OWN_WORKSPACE, root: ownWorkspaceRoot() }] })
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())

    act(() => {
      store.dispatch(setActiveWorkspaceId(OWN_WORKSPACE.id))
    })
    await screen.findByRole('treeitem', { name: /My root/ })
    expect(guide().textContent).toBe('')
    expect(live().textContent).toBe('')

    act(() => {
      store.dispatch(setActiveWorkspaceId('guided-0'))
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
    expect(document.activeElement).toBe(document.body)
    expect(readGuidance(TEST_USER.id)?.status).toBe('active')
  })

  it('landmark (A13): the guide is a named region only while it shows something; its live region stays mounted', async () => {
    const { store } = await startedGuide({ others: [{ workspace: OWN_WORKSPACE, root: ownWorkspaceRoot() }] })
    const namedGuide = () => screen.queryByRole('region', { name: 'Guide' })
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
    expect(namedGuide()).toBe(guide())

    // O4: another workspace, nothing shown: no empty landmark, and the live region still in the strip.
    act(() => {
      store.dispatch(setActiveWorkspaceId(OWN_WORKSPACE.id))
    })
    await screen.findByRole('treeitem', { name: /My root/ })
    expect(guide().textContent).toBe('')
    expect(namedGuide()).toBeNull()
    expect(guide().contains(live())).toBe(true)

    act(() => {
      store.dispatch(setActiveWorkspaceId('guided-0'))
      store.dispatch(setOpenNodeId('guided-0-root'))
    })
    await waitFor(() => expect(within(guide()).getByText(STEP_1)).toBeTruthy())
    expect(namedGuide()).toBe(guide())
  })

  it('M2: a slow workspace list never ends the guide; a returned list without the example ends it silently', async () => {
    const backend = createGuidanceBackend({ workspaces: [OWN_WORKSPACE], nodes: [ownWorkspaceRoot()] })
    const heldList = backend.hold('workspacesList')
    renderGuide(backend, startedRecord())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(readGuidance(TEST_USER.id)?.status).toBe('active')

    await act(async () => {
      await heldList.release()
    })
    await waitFor(() => expect(readGuidance(TEST_USER.id)?.status).toBe('ended'))
    expect(guide().textContent).toBe('')
    expect(live().textContent).toBe('')
  })

  it('M3: another tab declining removes the offer here', async () => {
    const backend = introBackend()
    renderGuide(backend)
    await offerReady()

    storageEventFromAnotherTab({ ...startedRecord(), status: 'declined', workspaceId: null, startingNodeId: null })

    await waitFor(() => expect(guideButton('Try guided example')).toBeNull())
    expect(guide().textContent).toBe('')
  })

  it('M3: another tab’s new example is not ended by this tab’s older list', async () => {
    const backend = introBackend()
    const { queryClient } = renderGuide(backend)
    await offerReady()

    // Another tab created guided-9 just now; this tab's list predates it.
    const created = guidedExampleRows('guided-9')
    backend.workspaces.push(created.workspace)
    backend.nodes.push(created.root)
    storageEventFromAnotherTab(
      startedRecord({ workspaceId: 'guided-9', startingNodeId: 'guided-9-root', updatedAt: new Date().toISOString() }),
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(readGuidance(TEST_USER.id)?.status).toBe('active')

    // Once this tab's list is refetched it lists the example, which stays.
    await refetch(queryClient)
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'active', workspaceId: 'guided-9' })
  })

  it('M3: an action re-reads the record first; a guide another tab ended is not written back', async () => {
    const { backend } = await startedGuide({ children: [['child-1', 'open']], open: 'child-1' })
    await waitFor(() => expect(within(guide()).getByText(STEP_2)).toBeTruthy())
    // Written without an event reaching this tab.
    writeGuidance(TEST_USER.id, startedRecord({ status: 'ended' }))
    const callsBefore = backend.calls.length

    fireEvent.click(guideButton('Hide guide') as HTMLElement)

    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'ended', collapsed: false })
    await waitFor(() => expect(guide().textContent).toBe(''))
    expect(backend.calls.length).toBe(callsBefore)
  })

  it('storage that throws: the guide still starts, hides and ends for the session, and nothing throws', async () => {
    const blocked = () => {
      throw new Error('storage blocked')
    }
    const getItem = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    try {
      const backend = introBackend()
      const { container } = renderGuide(backend)
      fireEvent.click(await offerReady())

      const step1 = await waitFor(() => stepText(STEP_1))
      await waitFor(() => expect(document.activeElement).toBe(step1))
      fireEvent.click(guideButton('Hide guide') as HTMLElement)
      expect(within(guide()).getByText('Guide · Branch (1 of 4)')).toBeTruthy()
      fireEvent.click(guideButton('End guide') as HTMLElement)
      expect(document.activeElement).toBe(within(guide()).getByText(CLOSING_NOTES.ended))
      expect(readGuidance(TEST_USER.id)?.status).toBe('ended')
      expect(await seriousViolations(container)).toHaveLength(0)
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })
})
