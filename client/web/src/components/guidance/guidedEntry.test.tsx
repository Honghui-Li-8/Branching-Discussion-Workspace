/**
 * @jest-environment jsdom
 *
 * A09 — the guided example's entry points: the welcome's hierarchy, the
 * create menu's guided item, open-or-create against fresh-create, and what a
 * guided create leaves behind (the workspace selected, its main topic open,
 * the record written, the guide's pending focus request set). Rendered
 * through the shell's providers with the tree stubbed, as the A10 layout
 * suite does, over a stateful fake backend. Asserts by role, name, text, the
 * store's open node, the stored record and the tRPC calls; every rendered
 * state runs the serious/critical axe scan.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { WorkspaceLayout } from '../WorkspaceLayout'
import { TEST_USER, renderWithProviders } from '../../testing/renderWithProviders'
import { seriousViolations } from '../../testing/axe'
import { readGuidance, writeGuidance } from '../../lib/guidancePreference'
import { getGuidanceSession } from './guidanceSession'
import { useGuidedExampleEntry } from './useGuidedExampleEntry'
import { OWN_WORKSPACE, createGuidanceBackend, guidedExampleRows } from './guidanceFixtures'

jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
})

// As in the A10 layout suite: Radix positions its popover through
// floating-ui, whose top-layer probes are pathologically slow under jsdom.
jest.mock('@floating-ui/dom', () => ({
  ...jest.requireActual<typeof import('@floating-ui/dom')>('@floating-ui/dom'),
  computePosition: async () => ({ x: 0, y: 0, placement: 'bottom', strategy: 'fixed', middlewareData: {} }),
  autoUpdate: () => () => {},
}))

// The welcome is the real one; only the canvas is stubbed (the A10 layout
// suite's stand-in), and the guide region is not this file's subject.
jest.mock('../DiscussionTreeView', () => {
  const { IntroScreen } = jest.requireActual<typeof import('../IntroScreen')>('../IntroScreen')
  const { useAppSelector } = jest.requireActual<typeof import('../../store/hooks')>('../../store/hooks')
  const { selectActiveWorkspace } =
    jest.requireActual<typeof import('../../store/slices/appShellSlice')>('../../store/slices/appShellSlice')
  const DiscussionTreeView = () => {
    const activeWorkspace = useAppSelector(selectActiveWorkspace)
    return activeWorkspace ? <section aria-label="Discussion tree (mocked)">tree</section> : <IntroScreen />
  }
  return { DiscussionTreeView }
})

beforeAll(() => {
  class InertResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
})

const main = () => screen.getByRole('main', { name: 'Workspace' })
const sidebar = () => screen.getByRole('navigation', { name: 'Workspace navigation' })

const renderShell = (backend: ReturnType<typeof createGuidanceBackend>) =>
  renderWithProviders(<WorkspaceLayout />, {
    authStatus: 'authenticated',
    guidance: 'fresh',
    fetchImpl: backend.fetchImpl,
  })

/** A welcome button once the list has loaded: before that, create is unavailable. */
const welcomeButton = async (name: string) => {
  const button = await within(main()).findByRole('button', { name })
  await waitFor(() => expect(button).toHaveProperty('disabled', false))
  return button
}

const activeRecord = (workspaceId: string, startingNodeId: string) => ({
  v: 1 as const,
  status: 'active' as const,
  workspaceId,
  startingNodeId,
  collapsed: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('guided example entry points (A09)', () => {
  it('welcome: Try guided example leads, blank is secondary, the other examples sit quieter below', async () => {
    const backend = createGuidanceBackend()
    const { container } = renderShell(backend)
    await within(main()).findByRole('button', { name: 'Try guided example' })

    const names = within(main())
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(names).toEqual([
      'Try guided example',
      'New blank workspace',
      'Project Decision',
      'Choose a Database',
      'Project Walkthrough',
      'Project Walkthrough Script',
      'Slow Monthly Reports',
      'Four-Day Week Evidence',
      'Food Waste Talk',
      'Museum Evening Hours',
      'Renovate or Move',
      'Supplier Contract Review',
    ])
    // The h1 anchors the reflow harness and the shell suite; it is unchanged.
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Start by opening or creating a workspace')
    expect(within(main()).getByText('Or start from another example')).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('welcome: a double activation makes one copy; it is selected, its main topic opens and the guide is primed', async () => {
    const backend = createGuidanceBackend()
    const { store, container } = renderShell(backend)
    const tryButton = await welcomeButton('Try guided example')

    act(() => {
      fireEvent.click(tryButton)
      fireEvent.click(tryButton)
    })
    expect(tryButton.getAttribute('aria-busy')).toBe('true')
    expect(within(main()).getByRole('button', { name: 'New blank workspace' })).toHaveProperty('disabled', true)
    expect(await seriousViolations(container)).toHaveLength(0)

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(backend.count('workspaceCreateFromExample')).toBe(1)
    expect(store.getState().appShell.openNodeId).toBe('guided-1-root')
    expect(readGuidance(TEST_USER.id)).toMatchObject({
      status: 'active',
      workspaceId: 'guided-1',
      startingNodeId: 'guided-1-root',
      collapsed: false,
    })
    expect(getGuidanceSession().pendingRequest).toEqual({ workspaceId: 'guided-1' })
    expect(within(sidebar()).getByRole('button', { name: /^Guided example/ }).getAttribute('aria-current')).toBe('true')
  })

  it('welcome: a failed create says so, selects nothing and the same button retries', async () => {
    const backend = createGuidanceBackend()
    backend.failNext('workspaceCreateFromExample')
    const { store, container } = renderShell(backend)
    const tryButton = await welcomeButton('Try guided example')

    fireEvent.click(tryButton)
    expect((await within(main()).findByRole('alert')).textContent).toMatch(/went wrong/i)
    expect(store.getState().appShell.activeWorkspaceId).toBeNull()
    expect(readGuidance(TEST_USER.id)).toBeNull()
    expect(getGuidanceSession().pendingRequest).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(tryButton)
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(backend.count('workspaceCreateFromExample')).toBe(2)
    expect(store.getState().appShell.openNodeId).toBe('guided-1-root')
  })

  it('welcome: another example still creates without starting the guide', async () => {
    const backend = createGuidanceBackend()
    const { store } = renderShell(backend)

    fireEvent.click(await welcomeButton('Choose a Database'))
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('example-1'))
    expect(readGuidance(TEST_USER.id)).toBeNull()
    expect(store.getState().appShell.openNodeId).toBeNull()
    expect(getGuidanceSession().pendingRequest).toBeNull()
  })

  it('create menu: Guided example is first and always makes a fresh copy, leaving focus to the guide', async () => {
    const existing = guidedExampleRows('guided-0')
    const backend = createGuidanceBackend({ workspaces: [existing.workspace], nodes: [existing.root] })
    const { store, container } = renderShell(backend)
    writeGuidance(TEST_USER.id, activeRecord('guided-0', 'guided-0-root'))
    const trigger = within(sidebar()).getByRole('button', { name: 'Create workspace' })
    await waitFor(() => expect(trigger).toHaveProperty('disabled', false))

    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    const examples = within(dialog).getAllByRole('button').slice(1)
    expect(examples[0].textContent).toMatch(/^Guided example.*Branch, Explore, Approve and Resume/)
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(examples[0])
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(backend.count('workspaceCreateFromExample')).toBe(1)
    expect(within(sidebar()).getByRole('button', { name: /^Guided example \(2\)/ })).toBeTruthy()
    expect(store.getState().appShell.openNodeId).toBe('guided-1-root')
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'active', workspaceId: 'guided-1' })
    expect(getGuidanceSession().pendingRequest).toEqual({ workspaceId: 'guided-1' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
    // Radix's return to the trigger is prevented: the guide's request moves focus instead.
    expect(document.activeElement).not.toBe(trigger)
  })

  it('create menu: any other create still returns focus to the trigger', async () => {
    const backend = createGuidanceBackend({ workspaces: [OWN_WORKSPACE] })
    const { store } = renderShell(backend)
    const trigger = within(sidebar()).getByRole('button', { name: 'Create workspace' })
    await waitFor(() => expect(trigger).toHaveProperty('disabled', false))

    fireEvent.click(trigger)
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', { name: /choose a database/i }))
    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('example-1'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(readGuidance(TEST_USER.id)).toBeNull()
  })
})

/**
 * The first-run offer (A09/5) renders these controls inside the guide; until
 * then a probe exercises the same hook the offer uses, with its options.
 */
const OfferProbe = () => {
  const { tryGuidedExample, createBlank, pendingKey, isAvailable } = useGuidedExampleEntry({ declineOnBlankCreate: true })
  return (
    <div role="group" aria-label="Offer probe">
      <button type="button" disabled={!isAvailable || pendingKey !== null} onClick={tryGuidedExample}>
        Try guided example
      </button>
      <button type="button" disabled={!isAvailable || pendingKey !== null} onClick={createBlank}>
        New blank workspace
      </button>
    </div>
  )
}

const renderProbe = (backend: ReturnType<typeof createGuidanceBackend>) =>
  renderWithProviders(<OfferProbe />, { authStatus: 'authenticated', guidance: 'fresh', fetchImpl: backend.fetchImpl })

const ready = async (name: string) => {
  const button = await screen.findByRole('button', { name })
  await waitFor(() => expect(button).toHaveProperty('disabled', false))
  return button
}

describe('open-or-create and the offer’s blank create (A09)', () => {
  it('an active example that is still listed is reopened, not copied', async () => {
    const existing = guidedExampleRows('guided-0')
    const backend = createGuidanceBackend({ workspaces: [OWN_WORKSPACE, existing.workspace], nodes: [existing.root] })
    const { store } = renderProbe(backend)
    const tryButton = await ready('Try guided example')
    // Written after the render, as another tab would: the action re-reads storage.
    writeGuidance(TEST_USER.id, { ...activeRecord('guided-0', 'guided-0-root'), collapsed: true })

    fireEvent.click(tryButton)

    expect(store.getState().appShell.activeWorkspaceId).toBe('guided-0')
    expect(store.getState().appShell.openNodeId).toBe('guided-0-root')
    expect(getGuidanceSession().pendingRequest).toEqual({ workspaceId: 'guided-0' })
    // Asking for the guide shows it again.
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'active', collapsed: false })
    expect(backend.count('workspaceCreateFromExample')).toBe(0)
  })

  it('an active example that is no longer listed is created afresh', async () => {
    const backend = createGuidanceBackend({ workspaces: [OWN_WORKSPACE] })
    const { store } = renderProbe(backend)
    const tryButton = await ready('Try guided example')
    writeGuidance(TEST_USER.id, activeRecord('guided-gone', 'guided-gone-root'))

    fireEvent.click(tryButton)

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(backend.count('workspaceCreateFromExample')).toBe(1)
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'active', workspaceId: 'guided-1' })
  })

  it.each(['completed', 'ended'] as const)('a %s example is not reopened: Try guided example creates', async (status) => {
    const existing = guidedExampleRows('guided-0')
    const backend = createGuidanceBackend({ workspaces: [existing.workspace], nodes: [existing.root] })
    const { store } = renderProbe(backend)
    const tryButton = await ready('Try guided example')
    writeGuidance(TEST_USER.id, { ...activeRecord('guided-0', 'guided-0-root'), status })

    fireEvent.click(tryButton)

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('guided-1'))
    expect(backend.count('workspaceCreateFromExample')).toBe(1)
  })

  it('a blank create from the offer records declined, with no example ids', async () => {
    const backend = createGuidanceBackend({ workspaces: [OWN_WORKSPACE] })
    const { store } = renderProbe(backend)

    fireEvent.click(await ready('New blank workspace'))

    await waitFor(() => expect(store.getState().appShell.createPendingKey).toBeNull())
    expect(backend.count('workspaceCreate')).toBe(1)
    expect(readGuidance(TEST_USER.id)).toMatchObject({ status: 'declined', workspaceId: null, startingNodeId: null })
  })
})
