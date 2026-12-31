/**
 * @jest-environment jsdom
 *
 * A10 — the signed-in shell seam. The layout renders through the real provider
 * stack with the tree view replaced by a named stand-in: the tree subtree pulls
 * ESM-only dependencies (@annotorious) this CommonJS jest cannot transform, so
 * the highest seam jest can reach is the layout — sidebar, empty state, create
 * menu, account row — one level above the canvas. Asserts by role, name, text
 * and store-visible outcome only; every state also runs the ADR-0004 axe scan
 * at the serious/critical threshold.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { WorkspaceLayout } from './WorkspaceLayout'
import { TEST_USER, pendingFetch, renderWithProviders } from '../testing/renderWithProviders'
import { trpcFetch } from '../testing/trpcFetch'
import { seriousViolations } from '../testing/axe'
import { tabStops } from '../testing/tabStops'
import { expectPendingKeepsName, injectPendingSheet } from '../testing/pendingName'
import { landmarkNames } from '../testing/landmarks'
import { installMatchMedia, type MatchMediaControl } from '../testing/matchMedia'
import { clearAuthenticatedUser, setAuthState } from '../store/slices/authSlice'
import { setOpenNodeId } from '../store/slices/appShellSlice'

// Every case here renders the full provider stack and runs an axe scan, which
// takes seconds on a CI runner. A case that times out leaves its render behind
// and every later query finds two sidebars, so the budget is suite-wide and the
// cleanup is explicit rather than left to the auto-cleanup hook.
jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
})

// Floating-ui positions every Radix menu, popover and tooltip. Under jsdom
// there is no layout to position against, and its top-layer probes run
// pseudo-selectors that jsdom's selector engine handles pathologically slowly
// (about ten seconds per opened layer, measured by CPU profile). Position is
// not what these tests assert, so the two entry points are stubbed.
jest.mock('@floating-ui/dom', () => ({
  ...jest.requireActual<typeof import('@floating-ui/dom')>('@floating-ui/dom'),
  computePosition: async () => ({ x: 0, y: 0, placement: 'bottom', strategy: 'fixed', middlewareData: {} }),
  autoUpdate: () => () => {},
}))

// The real tree view renders the empty state itself when no workspace is
// active; the stand-in keeps that branch real and mocks only the canvas.
jest.mock('./DiscussionTreeView', () => {
  const { NoActiveWorkspace } = jest.requireActual<typeof import('./NoActiveWorkspace')>('./NoActiveWorkspace')
  const { useAppSelector } = jest.requireActual<typeof import('../store/hooks')>('../store/hooks')
  const { selectActiveWorkspace } =
    jest.requireActual<typeof import('../store/slices/appShellSlice')>('../store/slices/appShellSlice')
  // Mirrors the real view's branches; only the canvas itself is stubbed.
  const DiscussionTreeView = () => {
    const activeWorkspace = useAppSelector(selectActiveWorkspace)
    if (activeWorkspace) return <section aria-label="Discussion tree (mocked)">tree</section>
    return <NoActiveWorkspace />
  }
  return { DiscussionTreeView }
})

/** Holds one procedure's requests in flight forever, for asserting pending states. */
const neverSettling =
  (procedure: string, base: typeof fetch): typeof fetch =>
  (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return url.split('/trpc/')[1]?.split('?')[0].split(',').includes(procedure)
      ? new Promise<Response>(() => {})
      : base(input, init)
  }

/** Holds one procedure's first request until released, to land its response late. */
const heldOnce = (procedure: string, base: typeof fetch) => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  let landed = () => {}
  const hasLanded = new Promise<void>((resolve) => {
    landed = resolve
  })
  let held = false
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (held || !url.split('/trpc/')[1]?.split('?')[0].split(',').includes(procedure)) return base(input, init)
    held = true
    await gate
    const response = await base(input, init)
    landed()
    return response
  }
  /** Lets the held request through; resolves once its response is handed back. */
  const release = () => {
    open()
    return hasLanded
  }
  return { fetchImpl, release }
}

const WORKSPACES = [
  { id: 'w1', title: 'MVP Branching Decisions', summary: 'Should we branch?' },
  { id: 'w2', title: 'Choose a Database', summary: null },
]

/** A row's accessible name starts with its title; the actions button starts with "Actions for". */
const rowName = (workspace: { title: string }) => new RegExp(`^${workspace.title}`)

const sidebar = () => screen.getByRole('navigation', { name: 'Workspace navigation' })
/** The expanded account row is named after the user it shows (WCAG 2.5.3). */
/** The sidebar's polite live region: announces rename/delete failures whichever sidebar state is showing (LR-1). */
const announcer = () => sidebar().querySelector('[aria-live="polite"]')
/** The visible copy of a sidebar message (the live region repeats it for assistive tech). */
const footerMessage = (text: RegExp) =>
  within(sidebar()).queryAllByText(text).find((el) => !el.hasAttribute('aria-live'))
/** The sidebar's live regions whose text matches: an explicit `aria-live`, or a live role. */
const liveRegionsWith = (text: RegExp) =>
  Array.from(sidebar().querySelectorAll<HTMLElement>('[aria-live], [role="alert"], [role="status"], [role="log"]')).filter(
    (region) => text.test(region.textContent ?? ''),
  )
/** A region's politeness: its `aria-live`, else its role's implicit value (alert is assertive). */
const politenessOf = (region: HTMLElement) =>
  region.getAttribute('aria-live') ?? (region.getAttribute('role') === 'alert' ? 'assertive' : 'polite')
const accountRow = () => within(sidebar()).getByRole('button', { name: `${TEST_USER.displayName}, account menu` })

/**
 * A failed sign-out, as the shell reports it: visible text beside the Logout
 * item, which it describes (a menu may own only menu items), and an announcement
 * from the sidebar's live region, which stays exposed while the menu hides the
 * rest of the page.
 */
const expectLogoutError = async (menu: HTMLElement) => {
  const message = await within(menu).findByText(/unable to sign out/i)
  expect(message.getAttribute('aria-live')).toBeNull()
  expect(within(menu).getByRole('menuitem', { name: 'Logout' }).getAttribute('aria-describedby')).toBe(message.id)
  const announcer = sidebar().querySelector('[aria-live="assertive"]')
  expect(announcer?.textContent).toMatch(/unable to sign out/i)
  expect(announcer?.closest('[aria-hidden="true"]')).toBeNull()
}
const mockedTree = () => screen.queryByRole('region', { name: 'Discussion tree (mocked)' })

describe('signed-in shell layout (A10)', () => {
  beforeAll(() => {
    // Radix menus position through Popper, which observes size; jsdom has no
    // ResizeObserver and no layout, so an inert stand-in is enough.
    class InertResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
  })

  it('bootstrap: account row reports the check and create is disabled', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'unknown',
      fetchImpl: pendingFetch,
    })

    expect(within(sidebar()).getByRole('button', { name: 'Create workspace' })).toHaveProperty('disabled', true)
    expect(within(sidebar()).getByRole('button', { name: 'Account menu' })).toHaveProperty('disabled', true)
    expect(within(sidebar()).getByText(/checking/i)).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('loading: the list shows a loading state and no rows', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: pendingFetch,
    })

    expect(within(sidebar()).getByText(/loading workspaces/i)).toBeTruthy()
    expect(within(sidebar()).queryByRole('button', { name: WORKSPACES[0].title })).toBeNull()
    // Unknown list, no create: it could duplicate a workspace that has not shown yet.
    expect(within(sidebar()).getByRole('button', { name: 'Create workspace' })).toHaveProperty('disabled', true)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('no workspaces: the empty state is the main heading and the tree is absent', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => [] }),
    })

    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/opening or creating a workspace/i)
    expect(mockedTree()).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('populated: every workspace is a row in the navigation landmark and the first is active', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })

    await waitFor(() =>
      expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })).toBeTruthy(),
    )
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) })).toBeTruthy()
    expect(mockedTree()).toBeTruthy()
    const first = within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })
    expect(first.getAttribute('aria-current')).toBe('true')
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) }).getAttribute('aria-current')).toBeNull()
    // A13 stage 2: the sidebar is the one navigation landmark; nothing inside it is another.
    expect(within(sidebar()).queryByRole('navigation')).toBeNull()
    expect(store.getState().appShell.activeWorkspaceId).toBe('w1')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('selected: clicking another row makes it the active workspace', async () => {
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })

    const second = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[1]) })
    fireEvent.click(second)

    await waitFor(() => expect(second.getAttribute('aria-current')).toBe('true'))
    expect(store.getState().appShell.activeWorkspaceId).toBe('w2')
    expect(mockedTree()).toBeTruthy()
  })

  it('collapsed: collapse hides the list behind an expand control that restores it', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    expect(within(sidebar()).queryByRole('button', { name: 'Expand sidebar' })).toBeNull()
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Collapse sidebar' }))
    expect(store.getState().appShell.isSidebarCollapsed).toBe(true)
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Expand sidebar' }))
    expect(store.getState().appShell.isSidebarCollapsed).toBe(false)
    expect(within(sidebar()).queryByRole('button', { name: 'Expand sidebar' })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('collapsed: each toggle hands focus to its counterpart, never to the page (KB-02)', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    const collapse = within(sidebar()).getByRole('button', { name: 'Collapse sidebar' })
    act(() => collapse.focus())
    fireEvent.click(collapse)
    // The pressed control is hidden by `lg:hidden` (CSS jsdom does not apply), so focus must move on.
    expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: 'Expand sidebar' }))

    fireEvent.click(document.activeElement as HTMLElement)
    expect(within(sidebar()).queryByRole('button', { name: 'Expand sidebar' })).toBeNull()
    expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: 'Collapse sidebar' }))
  })

  it('row actions: a visible menu offers Rename and Delete, and Delete confirms as immediate', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    const trigger = await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` })

    fireEvent.keyDown(trigger, { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /rename/i })).toBeTruthy()
    // FA-02: no permanently disabled Duplicate — a dead control is hidden, not shown.
    expect(within(menu).queryByRole('menuitem', { name: /duplicate/i })).toBeNull()
    // A13 stage 2: the open menu itself is scanned (it portals into the body).
    expect(await seriousViolations(container)).toHaveLength(0)
    fireEvent.click(within(menu).getByRole('menuitem', { name: /delete/i }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toMatch(/immediately/)
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeTruthy()
    // axe over an open modal (portal + aria-hidden siblings) takes several
    // seconds under jsdom; the budget is for the scan, nothing here is slow.
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('rows: a one-line title over the summary and when it was updated; no summary, no line', async () => {
    const updatedAt = new Date(Date.now() - 2 * 86_400_000).toISOString()
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES.map((w) => ({ ...w, updatedAt })) }),
    })
    const first = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    const second = within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) })

    // Owner pick W3 (2026-09-25): the summary is in the row, not a tooltip.
    expect(first.textContent).toMatch(/should we branch/i)
    expect(first.textContent).toMatch(/updated 2 days ago/i)
    expect(second.textContent).not.toMatch(/no summary/i)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('row actions: right-clicking a row still opens its context menu', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    const row = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.contextMenu(row)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /rename/i })).toBeTruthy()
    expect(within(menu).getByRole('menuitem', { name: /delete/i })).toBeTruthy()
    // FA-02: the context menu matches the overflow menu — no dead Duplicate.
    expect(within(menu).queryByRole('menuitem', { name: /duplicate/i })).toBeNull()
    // A13 stage 2 (Surface row 8): scanned while open.
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('row actions: cancelling the delete confirm returns focus to whichever control opened it', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    const trigger = await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` })
    const row = within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })

    // From the overflow menu: the dialog has no trigger of its own to go back to.
    fireEvent.keyDown(trigger, { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /delete/i }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))

    // From the right-click menu: back to the row itself.
    fireEvent.contextMenu(row)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /delete/i }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(row))
  })

  describe('focus after a confirmed delete (A13 stage 2, 7b)', () => {
    const THIRD = { id: 'w3', title: 'Pricing Research', summary: null }
    /** A list the delete really shortens, so the deleted row unmounts as it would on the server's answer. */
    const renderDeletable = (initial: Array<{ id: string; title: string; summary: string | null }>) => {
      let rows = initial
      return renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({
          workspacesList: () => rows,
          workspaceDelete: (input) => {
            const { id } = input as { id: string }
            rows = rows.filter((row) => row.id !== id)
            return { id }
          },
        }),
      })
    }
    const deleteFrom = async (title: string, via: 'menu' | 'context menu') => {
      if (via === 'menu') {
        const trigger = await within(sidebar()).findByRole('button', { name: `Actions for ${title}` })
        act(() => trigger.focus())
        fireEvent.keyDown(trigger, { key: 'Enter' })
      } else {
        const row = await within(sidebar()).findByRole('button', { name: rowName({ title }) })
        act(() => row.focus())
        fireEvent.contextMenu(row)
      }
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /delete/i }))
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(within(sidebar()).queryByRole('button', { name: rowName({ title }) })).toBeNull())
    }

    it('from the actions menu, the active row: focus goes to the next row', async () => {
      renderDeletable([...WORKSPACES, THIRD])
      await deleteFrom(WORKSPACES[0].title, 'menu')
      await waitFor(() =>
        expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) })),
      )
    })

    it('from the context menu, the last row: focus goes to the previous row', async () => {
      renderDeletable([...WORKSPACES, THIRD])
      await deleteFrom(THIRD.title, 'context menu')
      await waitFor(() =>
        expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) })),
      )
    })

    it('the only row: focus goes to the create control', async () => {
      renderDeletable([WORKSPACES[0]])
      await deleteFrom(WORKSPACES[0].title, 'menu')
      await waitFor(() =>
        expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: 'Create workspace' })),
      )
    })
  })

  it('rename and delete failures: the row keeps its value, the newest failure is shown, a success clears it', async () => {
    let renameFails = true
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => WORKSPACES,
        workspaceUpdate: () => {
          if (renameFails) throw new Error('Failed to fetch')
          return WORKSPACES[0]
        },
        workspaceDelete: () => {
          throw new Error('Failed to fetch')
        },
      }),
    })
    const actions = async () => {
      fireEvent.keyDown(await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` }), {
        key: 'Enter',
      })
      return screen.findByRole('menu')
    }
    const rename = async (title: string) => {
      fireEvent.click(within(await actions()).getByRole('menuitem', { name: /rename/i }))
      const input = await within(sidebar()).findByRole('textbox', { name: 'Workspace name' })
      fireEvent.change(input, { target: { value: title } })
      fireEvent.keyDown(input, { key: 'Enter' })
      fireEvent.blur(input)
    }

    await rename('Renamed')
    await waitFor(() => expect(footerMessage(/couldn’t rename.*unchanged/i)).toBeTruthy())
    expect(announcer()?.textContent).toMatch(/couldn’t rename/i)
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)

    // A newer failure replaces the older message rather than hiding behind it.
    fireEvent.click(within(await actions()).getByRole('menuitem', { name: /delete/i }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(announcer()?.textContent).toMatch(/couldn’t delete.*still here/i))
    expect(footerMessage(/couldn’t delete.*still here/i)).toBeTruthy()
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })).toBeTruthy()

    // A later success clears it.
    renameFails = false
    await rename('Renamed')
    await waitFor(() => expect(footerMessage(/couldn’t/i)).toBeUndefined())
    expect(announcer()?.textContent).toBe('')
  })

  // LR-1 (A13 record; review L6): A-T3e §6 keeps assertive for blocking errors.
  // A failed rename or delete leaves the workspace as it was, and a failed
  // Outline load leaves the canvas, so each is announced politely.
  describe('LR-1: non-blocking failures are announced politely (A-T3e §6)', () => {
    const failingActions = () =>
      trpcFetch({
        workspacesList: () => WORKSPACES,
        workspaceUpdate: () => {
          throw new Error('Failed to fetch')
        },
        workspaceDelete: () => {
          throw new Error('Failed to fetch')
        },
      })
    const openActions = async () => {
      fireEvent.keyDown(await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` }), {
        key: 'Enter',
      })
      return screen.findByRole('menu')
    }

    it('a failed rename', async () => {
      renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl: failingActions() })
      fireEvent.click(within(await openActions()).getByRole('menuitem', { name: /rename/i }))
      const input = await within(sidebar()).findByRole('textbox', { name: 'Workspace name' })
      fireEvent.change(input, { target: { value: 'Renamed' } })
      fireEvent.keyDown(input, { key: 'Enter' })
      fireEvent.blur(input)

      await waitFor(() => expect(liveRegionsWith(/couldn’t rename/i)).not.toHaveLength(0))
      expect(liveRegionsWith(/couldn’t rename/i).map(politenessOf)).toEqual(['polite'])
    })

    it('a failed delete', async () => {
      renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl: failingActions() })
      fireEvent.click(within(await openActions()).getByRole('menuitem', { name: /delete/i }))
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

      await waitFor(() => expect(liveRegionsWith(/couldn’t delete/i)).not.toHaveLength(0))
      expect(liveRegionsWith(/couldn’t delete/i).map(politenessOf)).toEqual(['polite'])
    })

    it('a failed Outline load', async () => {
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({
          workspacesList: () => WORKSPACES,
          nodesByWorkspace: () => {
            throw new Error('Connection reset')
          },
        }),
      })
      await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
      const outlineTab = within(sidebar()).getByRole('tab', { name: 'Outline' })
      fireEvent.mouseDown(outlineTab, { button: 0 })
      fireEvent.click(outlineTab)

      await waitFor(() => expect(liveRegionsWith(/could not load the outline/i)).not.toHaveLength(0))
      expect(liveRegionsWith(/could not load the outline/i).map(politenessOf)).toEqual(['polite'])
    })
  })

  it('rename ended from the keyboard returns focus to the renamed row (A12c, R-04)', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES, workspaceUpdate: () => WORKSPACES[0] }),
    })
    const startRename = async () => {
      fireEvent.keyDown(await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` }), {
        key: 'Enter',
      })
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /rename/i }))
      return within(sidebar()).findByRole('textbox', { name: 'Workspace name' })
    }

    // Escape cancels: the field goes, and focus lands on the row, not the page.
    fireEvent.keyDown(await startRename(), { key: 'Escape' })
    await waitFor(() => expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })))

    // Enter saves: the same.
    const input = await startRename()
    fireEvent.change(input, { target: { value: 'Renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    await waitFor(() => expect(document.activeElement).toBe(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })))
  })

  it('collapsed: a rename that fails after collapsing is still announced', async () => {
    const pendingRename: { settle?: () => void } = {}
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const base = trpcFetch({ workspacesList: () => WORKSPACES, workspaceUpdate: () => { throw new Error('Failed to fetch') } })
        if (!url.includes('workspaceUpdate')) return base(input, init)
        return new Promise<Response>((resolve) => {
          pendingRename.settle = () => void base(input, init).then(resolve)
        })
      },
    })
    fireEvent.keyDown(await within(sidebar()).findByRole('button', { name: `Actions for ${WORKSPACES[0].title}` }), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /rename/i }))
    const input = await within(sidebar()).findByRole('textbox', { name: 'Workspace name' })
    fireEvent.change(input, { target: { value: 'Renamed' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Collapse sidebar' }))
    await waitFor(() => expect(pendingRename.settle).toBeDefined())
    pendingRename.settle?.()
    await waitFor(() => expect(announcer()?.textContent).toMatch(/couldn’t rename/i))
    // The announcer sits outside the subtree the collapsed sidebar hides.
    expect(announcer()?.closest('.lg\\:hidden')).toBeNull()
  })

  it('account menu: identity, Privacy, Terms and Logout live behind the avatar; no standalone legal links', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      // TEST_USER's 100 credits are under one turn; give this one a few.
      user: { ...TEST_USER, creditBalance: 4000 },
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    // Owner decision 2026-09-22: no Privacy/Terms links under the account row.
    expect(within(sidebar()).queryByRole('link', { name: 'Privacy' })).toBeNull()
    expect(within(sidebar()).queryByRole('button', { name: 'Logout' })).toBeNull()
    expect(within(sidebar()).getByRole('link', { name: 'Trellis' }).getAttribute('href')).toBe('/')
    expect(within(sidebar()).getByText(/turns remaining/)).toBeTruthy()

    const trigger = accountRow()
    fireEvent.keyDown(trigger, { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText(TEST_USER.displayName as string)).toBeTruthy()
    expect(within(menu).getByText(TEST_USER.email as string)).toBeTruthy()
    expect(within(menu).getByRole('menuitem', { name: 'Privacy' }).getAttribute('href')).toBe('/privacy')
    expect(within(menu).getByRole('menuitem', { name: 'Terms' }).getAttribute('href')).toBe('/terms')
    expect(within(menu).getByRole('menuitem', { name: 'Logout' })).toBeTruthy()
  })

  it('logout: a chosen sign-out clears cached data, as an expired session does', async () => {
    const base = trpcFetch({ workspacesList: () => WORKSPACES })
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes('/auth/logout')) return base(input, init)
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as unknown as Response)
    }
    const { store, queryClient } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    expect(queryClient.getQueryCache().getAll().filter((query) => query.state.data !== undefined).length).toBeGreaterThan(0)

    fireEvent.keyDown(accountRow(), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Logout' }))

    await waitFor(() => expect(store.getState().auth.status).toBe('unauthenticated'))
    // The next account signed in on this page must not inherit this one's list.
    expect(queryClient.getQueryCache().getAll().filter((query) => query.state.data !== undefined)).toHaveLength(0)
  })

  it('logout then sign-in: the list comes back even when the server returns the same one', async () => {
    const calls: string[] = []
    const base = trpcFetch({ workspacesList: () => WORKSPACES }, calls)
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes('/auth/logout')) return base(input, init)
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as unknown as Response)
    }
    const { store } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.keyDown(accountRow(), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Logout' }))
    await waitFor(() => expect(store.getState().auth.status).toBe('unauthenticated'))
    expect(store.getState().appShell.workspaces).toHaveLength(0)

    // Sign back in as the same user, as a successful sign-in dispatches it.
    const listRequests = () => calls.filter((procedure) => procedure === 'workspacesList').length
    const listRequestsBefore = listRequests()
    act(() => {
      store.dispatch(setAuthState({ status: 'authenticated', user: TEST_USER }))
    })
    await waitFor(() => expect(listRequests()).toBeGreaterThan(listRequestsBefore))
    // A refetch identical to the logged-out cache must still re-sync the shell
    // (trellis-07p, trellis-swj). The real app routes away while signed out;
    // here the shell stays mounted and Radix can leave the closed menu's
    // aria-hidden behind, so this reads the store and text, not roles.
    await waitFor(() => expect(store.getState().appShell.workspaces.map((w) => w.id)).toEqual(['w1', 'w2']))
    expect(store.getState().appShell.activeWorkspaceId).toBe('w1')
    expect(sidebar().textContent).toContain(WORKSPACES[0].title)
    expect(within(sidebar()).queryByText(/no workspaces yet/i)).toBeNull()
  })

  it('sign-in twice: a second sign-in landing after the first keeps the list', async () => {
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'unauthenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    act(() => {
      store.dispatch(setAuthState({ status: 'authenticated', user: TEST_USER }))
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    // An equal user as a new object, as a second sign-in response delivers it.
    act(() => {
      store.dispatch(setAuthState({ status: 'authenticated', user: { ...TEST_USER } }))
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    expect(within(sidebar()).queryByText(/no workspaces yet/i)).toBeNull()
  })

  it('collapsed: a failed logout is reported in the account menu, which stays open', async () => {
    const base = trpcFetch({ workspacesList: () => WORKSPACES })
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes('/auth/logout')) return base(input, init)
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) } as unknown as Response)
    }
    const { store } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Collapse sidebar' }))
    expect(store.getState().appShell.isSidebarCollapsed).toBe(true)

    // The collapsed strip comes first; the expanded subtree is hidden by CSS jsdom does not apply.
    const [collapsedTrigger] = within(sidebar()).getAllByRole('button', { name: 'Account menu' })
    fireEvent.keyDown(collapsedTrigger, { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Logout' }))

    await expectLogoutError(menu)
    expect(screen.getByRole('menu')).toBe(menu)
    // The menu is portalled to <body>, outside the render container.
    expect(await seriousViolations(document.body)).toHaveLength(0)
  })

  it('expanded: a failed logout keeps the signed-in shell and reports it in the menu', async () => {
    const base = trpcFetch({ workspacesList: () => WORKSPACES })
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.includes('/auth/logout')) return base(input, init)
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) } as unknown as Response)
    }
    const { store } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.keyDown(accountRow(), { key: 'Enter' })
    const menu = await screen.findByRole('menu')
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Logout' }))

    // The open menu hides the page from assistive tech, so the message lives in the menu.
    await expectLogoutError(menu)
    // The menu is portalled to <body>, outside the render container.
    expect(await seriousViolations(document.body)).toHaveLength(0)
    expect(store.getState().auth.status).toBe('authenticated')
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[0]) })).toBeTruthy()
  })

  it('zero credit: the credit line says sending will fail', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      user: { ...TEST_USER, creditBalance: 0 },
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    expect(within(sidebar()).getByRole('status').textContent).toMatch(/no credit left/i)
  })

  it('low credit: a positive balance under one turn does not claim sending will fail', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      user: { ...TEST_USER, creditBalance: 100 },
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    expect(within(sidebar()).getByText(/less than one turn remaining/i)).toBeTruthy()
    expect(within(sidebar()).queryByText(/no credit left/i)).toBeNull()
  })

  it('create: the popover opens from New, Escape closes it and focus returns to the trigger', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    const trigger = within(sidebar()).getByRole('button', { name: 'Create workspace' })

    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    expect(within(dialog).getByRole('button', { name: /new blank workspace/i })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /choose a database/i })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
    expect(document.activeElement).toBe(trigger)
  })

  it('create: a blank workspace is created through the hook, listed and selected', async () => {
    const list = [...WORKSPACES]
    const calls: string[] = []
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch(
        {
          workspacesList: () => list,
          workspaceCreate: (input) => {
            const created = { id: 'w3', title: (input as { title: string }).title, summary: null }
            list.push(created)
            return created
          },
        },
        calls,
      ),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    fireEvent.click(within(dialog).getByRole('button', { name: /new blank workspace/i }))

    const created = await within(sidebar()).findByRole('button', { name: /^New Workspace 3/ }, { timeout: 4000 })
    await waitFor(() => expect(created.getAttribute('aria-current')).toBe('true'))
    expect(calls).toContain('workspaceCreate')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
  })

  it('create: a session that expires as a create lands does not restore the old list', async () => {
    let expired = false
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => {
          if (expired) throw Object.assign(new Error('UNAUTHORIZED'), { trpcCode: 'UNAUTHORIZED' })
          return WORKSPACES
        },
        workspaceCreate: () => {
          expired = true
          return { id: 'w3', title: 'New Workspace 3', summary: null }
        },
      }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', { name: /new blank workspace/i }))
    await waitFor(() => expect(store.getState().appShell.createPendingKey).toBeNull())

    // The created workspace was not spliced into the captured list or selected.
    expect(store.getState().appShell.workspaces.map((w) => w.id)).not.toContain('w3')
    expect(store.getState().appShell.activeWorkspaceId).not.toBe('w3')
  })

  it.each([
    [
      'signing out',
      async () => {
        fireEvent.keyDown(accountRow(), { key: 'Enter' })
        const menu = await screen.findByRole('menu')
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Logout' }))
        // This layout is rendered without routes, so nothing unmounts the menu.
        fireEvent.keyDown(menu, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
      },
    ],
    [
      'the session expiring',
      // What the global UNAUTHORIZED handler dispatches (clearClientSessionState).
      async (store: ReturnType<typeof renderWithProviders>['store']) => {
        act(() => {
          store.dispatch(clearAuthenticatedUser({ reason: 'session-expired' }))
        })
      },
    ],
  ])('create: %s mid-create frees create for the next session, and the late result stays out', async (_, signOut) => {
    let listFails = false
    const base = trpcFetch({
      workspacesList: () => {
        if (listFails) throw new Error('list refresh failed')
        return WORKSPACES
      },
      workspaceCreate: () => ({ id: 'w-old', title: 'New Workspace 3', summary: null }),
    })
    const held = heldOnce('workspaceCreate', neverSettling('workspaceCreateFromExample', base))
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/auth/logout')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as unknown as Response)
      }
      return held.fetchImpl(input, init)
    }
    const { store } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    // Session one: a blank create is in flight when the session ends.
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', { name: /new blank workspace/i }))
    await waitFor(() => expect(store.getState().appShell.createPendingKey).toBe('blank'))
    await signOut(store)
    await waitFor(() => expect(store.getState().auth.status).toBe('unauthenticated'))
    await waitFor(() => expect(store.getState().appShell.createPendingKey).toBeNull())

    // Session two: create is available again, and a create of its own is in flight.
    act(() => {
      store.dispatch(setAuthState({ status: 'authenticated', user: TEST_USER }))
    })
    const trigger = within(sidebar()).getByRole('button', { name: 'Create workspace' })
    await waitFor(() => expect(trigger).toHaveProperty('disabled', false))
    // Session one's popover may still be open: nothing here routes away on sign-out.
    if (!screen.queryByRole('dialog', { name: 'Create workspace' })) fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    const example = within(dialog).getByRole('button', { name: /choose a database/i })
    expect(example).toHaveProperty('disabled', false)
    fireEvent.click(example)
    await waitFor(() => expect(store.getState().appShell.createPendingKey).toBe('database-selection'))

    // Session one's create lands late, with a failing refresh (the splice-in path).
    listFails = true
    await act(async () => {
      await held.release()
      // Past the refresh the late result triggers, and its fallback.
      await new Promise((resolve) => setTimeout(resolve, 200))
    })

    expect(store.getState().appShell.createPendingKey).toBe('database-selection')
    expect(store.getState().appShell.workspaces.map((w) => w.id)).not.toContain('w-old')
    expect(store.getState().appShell.activeWorkspaceId).not.toBe('w-old')
  })

  it('create: a failing example create reports the error and leaves the list and selection intact', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => WORKSPACES,
        workspaceCreateFromExample: () => {
          throw new Error('example import failed')
        },
      }),
    })
    const first = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    fireEvent.click(within(dialog).getByRole('button', { name: /choose a database/i }))

    expect((await within(dialog).findByRole('alert', {}, { timeout: 4000 })).textContent).toMatch(/went wrong/i)
    expect(within(sidebar()).getAllByRole('button', { name: /^(MVP|Choose)/ })).toHaveLength(2)
    expect(first.getAttribute('aria-current')).toBe('true')
  })

  it('no workspaces: the empty state offers the create actions and blank creates', async () => {
    const list: typeof WORKSPACES = []
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => list,
        workspaceCreate: (input) => {
          const created = { id: 'w9', title: (input as { title: string }).title, summary: null }
          list.push(created)
          return created
        },
      }),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
    const main = screen.getByRole('main', { name: 'Workspace' })
    expect(within(main).getByRole('button', { name: /museum evening hours/i })).toBeTruthy()

    fireEvent.click(within(main).getByRole('button', { name: /new blank workspace/i }))

    const created = await within(sidebar()).findByRole('button', { name: /^New Workspace 1/ }, { timeout: 4000 })
    await waitFor(() => expect(created.getAttribute('aria-current')).toBe('true'))
    expect(mockedTree()).toBeTruthy()
  })

  it('create: a committed create is listed and selected even when the list refresh fails', async () => {
    let createdAlready = false
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => {
          if (createdAlready) throw new Error('list refresh failed')
          return WORKSPACES
        },
        workspaceCreate: (input) => {
          createdAlready = true
          return { id: 'w3', title: (input as { title: string }).title, summary: null }
        },
      }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    fireEvent.click(within(dialog).getByRole('button', { name: /new blank workspace/i }))

    const created = await within(sidebar()).findByRole('button', { name: /^New Workspace 3/ }, { timeout: 4000 })
    await waitFor(() => expect(created.getAttribute('aria-current')).toBe('true'))
    expect(within(sidebar()).getAllByRole('button', { name: /^(MVP|Choose|New Workspace)/ })).toHaveLength(3)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
    expect(screen.queryByText(/went wrong/i)).toBeNull()
  })

  it('create: a create listed despite a failed refresh still leaves once it is deleted', async () => {
    let rows: Array<{ id: string; title: string; summary: string | null }> = []
    let listFails = false
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => {
          if (listFails) throw new Error('list refresh failed')
          return rows
        },
        workspaceCreate: (input) => {
          listFails = true
          const created = { id: 'w9', title: (input as { title: string }).title, summary: null }
          rows = [...rows, created]
          return created
        },
        workspaceDelete: (input) => {
          listFails = false
          rows = rows.filter((row) => row.id !== (input as { id: string }).id)
          return { id: (input as { id: string }).id }
        },
      }),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())

    // Created from an empty account while the list refresh is failing.
    fireEvent.click(within(screen.getByRole('main', { name: 'Workspace' })).getByRole('button', { name: /new blank workspace/i }))
    await within(sidebar()).findByRole('button', { name: /^New Workspace 1/ }, { timeout: 4000 })

    // Deleting it refetches a list equal to the one cached before the create.
    fireEvent.keyDown(within(sidebar()).getByRole('button', { name: 'Actions for New Workspace 1' }), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /delete/i }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(store.getState().appShell.workspaces).toEqual([]))
    expect(store.getState().appShell.activeWorkspaceId).toBeNull()
    expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy()
  })

  it('create: the popover stays open while its own create is in flight', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: neverSettling('workspaceCreate', trpcFetch({ workspacesList: () => WORKSPACES })),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    fireEvent.click(within(dialog).getByRole('button', { name: /new blank workspace/i }))
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: /new blank workspace/i }).getAttribute('aria-busy')).toBe('true'),
    )

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Create workspace' })).toBeTruthy()
  })

  it('create: a pending create from the empty state holds the sidebar popover to it too', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: neverSettling('workspaceCreate', trpcFetch({ workspacesList: () => [] })),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
    const main = screen.getByRole('main', { name: 'Workspace' })

    fireEvent.click(within(main).getByRole('button', { name: /new blank workspace/i }))
    await waitFor(() =>
      expect(within(main).getByRole('button', { name: /new blank workspace/i }).getAttribute('aria-busy')).toBe('true'),
    )

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    expect(within(dialog).getByRole('button', { name: /new blank workspace/i }).getAttribute('aria-disabled')).toBe('true')
    expect(within(dialog).getByRole('button', { name: /choose a database/i })).toHaveProperty('disabled', true)
  })

  it('outline: the Outline tab lists the live nodes and opens one', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => WORKSPACES,
        nodesByWorkspace: () => [
          { id: 'n1', parentNodeId: null, depth: 0, title: 'Root decision', status: 'open', createdAt: '2026-01-01T00:00:00Z' },
          { id: 'n2', parentNodeId: 'n1', depth: 1, title: 'Child branch', status: 'exploring', createdAt: '2026-01-02T00:00:00Z' },
          { id: 'n3', parentNodeId: 'n1', depth: 1, title: 'Merged branch', status: 'merged', createdAt: '2026-01-03T00:00:00Z' },
        ],
      }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    const outlineTab = within(sidebar()).getByRole('tab', { name: 'Outline' })
    fireEvent.mouseDown(outlineTab, { button: 0 })
    fireEvent.click(outlineTab)

    const child = await within(sidebar()).findByRole('button', { name: /Child branch/ })
    expect(within(sidebar()).getByRole('button', { name: /Root decision/ })).toBeTruthy()
    // Owner pick A2 (2026-09-25): resolved nodes stay out of the outline.
    expect(within(sidebar()).queryByRole('button', { name: /Merged branch/ })).toBeNull()
    expect(within(sidebar()).getByText(/2 of 3 nodes/)).toBeTruthy()
    // ADR-0008: the summary names the state with the card pill's words, not "pending".
    expect(within(sidebar()).getByText(/open, exploring and needs approval/)).toBeTruthy()
    expect(child.getAttribute('aria-current')).toBeNull()

    fireEvent.click(child)
    await waitFor(() => expect(child.getAttribute('aria-current')).toBe('true'))
    expect(store.getState().appShell.openNodeId).toBe('n2')
    expect(await seriousViolations(container)).toHaveLength(0)

    // Switching workspaces closes the open node.
    fireEvent.mouseDown(within(sidebar()).getByRole('tab', { name: 'Workspaces' }), { button: 0 })
    fireEvent.click(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) }))
    await waitFor(() => expect(store.getState().appShell.openNodeId).toBeNull())
  })

  it('load failed: the shell stays, names the failure instead of the empty state, and retries', async () => {
    let failing = true
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => {
          if (failing) throw new Error('Connection reset')
          return WORKSPACES
        },
      }),
    })

    const main = screen.getByRole('main', { name: 'Workspace' })
    expect((await within(main).findByRole('alert')).textContent).toMatch(/couldn’t reach the server/i)
    expect(within(main).getByRole('heading', { level: 1 }).textContent).toMatch(/didn’t load/i)
    expect(within(sidebar()).getByText(/couldn’t load your workspaces/i)).toBeTruthy()
    // Never the empty state: that would invite creating a workspace the user may already have.
    expect(within(sidebar()).queryByText(/no workspaces yet/i)).toBeNull()
    expect(within(main).queryByRole('button', { name: /new blank workspace/i })).toBeNull()
    expect(within(sidebar()).getByRole('button', { name: 'Create workspace' })).toHaveProperty('disabled', true)
    expect(await seriousViolations(container)).toHaveLength(0)

    failing = false
    fireEvent.click(within(main).getByRole('button', { name: 'Try again' }))
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    expect(within(main).queryByRole('alert')).toBeNull()
    expect(mockedTree()).toBeTruthy()
  })

  it('outline: the tab is disabled when no workspace is open', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => [] }),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
    expect(within(sidebar()).getByRole('tab', { name: 'Outline' })).toHaveProperty('disabled', true)
  })

  it('landmarks (A-T3e §4; A13 stage 2): one navigation, one main, no complementary pane', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    expect(landmarkNames('complementary')).toEqual([])
    expect(landmarkNames('navigation')).toEqual(['Workspace navigation'])
    expect(landmarkNames('main')).toEqual(['Workspace'])
  })

  it('skip link (A-T3e §4; A13 stage 2): the first tab stop is "Skip to content", and it lands on main', async () => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(tabStops(document.body)[0]).toBe(skip)
    fireEvent.click(skip)
    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Workspace' }))
  })

  it('seeded: an unnamed icon button inside the shell turns the scan red', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    const rogue = document.createElement('button')
    rogue.innerHTML = '<svg aria-hidden="true" focusable="false" width="16" height="16"></svg>'
    sidebar().appendChild(rogue)

    expect(await seriousViolations(container)).not.toHaveLength(0)
  })
})

describe('pending buttons keep their action name (A13 stage 2; A10 flag)', () => {
  let removeSheet = () => {}
  beforeEach(() => {
    removeSheet = injectPendingSheet()
  })
  afterEach(() => removeSheet())

  it.each([
    ['Try guided example', 'workspaceCreateFromExample'],
    ['New blank workspace', 'workspaceCreate'],
    ['Choose a Database', 'workspaceCreateFromExample'],
  ] as const)('welcome screen: "%s" while its create is in flight', async (label, procedure) => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: neverSettling(procedure, trpcFetch({ workspacesList: () => [] })),
    })
    const main = screen.getByRole('main', { name: 'Workspace' })
    const button = await within(main).findByRole('button', { name: label })
    await waitFor(() => expect(button).toHaveProperty('disabled', false))

    fireEvent.click(button)

    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'))
    expect(expectPendingKeepsName(main, label)).toBe(button)
  })

  it.each([
    ['New blank workspace', /^New blank workspace/, 'workspaceCreate'],
    ['Choose a Database', /^Choose a Database/, 'workspaceCreateFromExample'],
  ] as const)('create popover: "%s" while its create is in flight', async (_, name, procedure) => {
    renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: neverSettling(procedure, trpcFetch({ workspacesList: () => WORKSPACES })),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
    const button = within(dialog).getByRole('button', { name })

    fireEvent.click(button)

    await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'))
    expect(expectPendingKeepsName(dialog, name)).toBe(button)
  })
})

describe('narrow shell: one region at a time (A12a)', () => {
  // Below lg (the shared stub answers the lg query with false). jsdom does not
  // apply `inert`, and role queries ignore it, so what is hidden is read from
  // the attribute — what axe, Tab and assistive tech honour.
  let media: MatchMediaControl
  beforeAll(() => {
    class InertResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
  })
  beforeEach(() => {
    media = installMatchMedia({ wide: false })
  })
  afterEach(() => {
    media.restore()
  })

  const isHidden = (element: Element) => element.closest('[inert]') !== null
  const main = () => screen.getByRole('main', { name: 'Workspace' })
  /** The level-one headings assistive tech is given: exactly one in every state (A12a spec §3). */
  const exposedH1s = () => Array.from(document.querySelectorAll('h1')).filter((heading) => !isHidden(heading))
  const barButton = (name: string | RegExp) => screen.queryByRole('button', { name })
  const tabStopsInSidebar = () => tabStops(document.body).filter((element) => sidebar().contains(element))

  /** What every state holds: `main` is never hidden, and one `h1`. */
  const expectInvariants = () => {
    expect(isHidden(main())).toBe(false)
    expect(exposedH1s()).toHaveLength(1)
  }

  it('landing: the workspace list, with its own Workspaces heading and no region bar', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    expect(store.getState().appShell.layoutMode).toBe('narrow')
    // Auto-selected, but the landing is still the list (R2-7).
    expect(store.getState().appShell.activeWorkspaceId).toBe('w1')
    expect(isHidden(sidebar())).toBe(false)
    expect(exposedH1s()[0].textContent).toBe('Workspaces')
    expect(barButton('Workspaces')).toBeNull()
    expect(barButton('Tree')).toBeNull()
    expectInvariants()
    expect(tabStopsInSidebar().length).toBeGreaterThan(0)
    // Arriving is not a move: the page keeps the browser's own focus.
    expect(document.activeElement).toBe(document.body)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('landing while the list loads: the list region with its skeleton', async () => {
    const { container } = renderWithProviders(<WorkspaceLayout />, { authStatus: 'authenticated', fetchImpl: pendingFetch })

    expect(within(sidebar()).getByText(/loading workspaces/i)).toBeTruthy()
    expect(isHidden(sidebar())).toBe(false)
    expect(exposedH1s()[0].textContent).toBe('Workspaces')
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('no workspaces: the welcome is on screen; ‹ Workspaces shows the list and hides the welcome', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => [] }),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())

    expect(isHidden(sidebar())).toBe(true)
    // The list finishing empty moves the landing to the welcome; nothing takes focus.
    expect(document.activeElement).toBe(document.body)
    expect(exposedH1s()[0].textContent).toMatch(/opening or creating a workspace/i)
    expect(barButton('Workspaces')).toBeTruthy()
    expect(barButton(/^Open conversation: /)).toBeNull()
    expect(tabStopsInSidebar()).toEqual([])
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(barButton('Workspaces') as HTMLElement)
    expect(store.getState().appShell.region).toBe('workspaces')
    expect(isHidden(sidebar())).toBe(false)
    expect(exposedH1s()[0].textContent).toBe('Workspaces')
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('choosing a workspace shows its tree under a bar with its name; ‹ Workspaces goes back', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    fireEvent.click(await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[1]) }))

    expect(store.getState().appShell.activeWorkspaceId).toBe('w2')
    expect(store.getState().appShell.region).toBe('tree')
    expect(isHidden(sidebar())).toBe(true)
    expect(isHidden(mockedTree() as HTMLElement)).toBe(false)
    expect(screen.getByRole('heading', { level: 1, name: WORKSPACES[1].title }).getAttribute('tabindex')).toBe('-1')
    expect(exposedH1s()[0].textContent).toBe(WORKSPACES[1].title)
    expect(barButton('Workspaces')).toBeTruthy()
    // Nothing is open, so there is no conversation to go forward to.
    expect(barButton(/^Open conversation: /)).toBeNull()
    expect(tabStopsInSidebar()).toEqual([])
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(barButton('Workspaces') as HTMLElement)
    expect(store.getState().appShell.region).toBe('workspaces')
    expect(isHidden(sidebar())).toBe(false)
    expect(barButton('Workspaces')).toBeNull()
    expect(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) }).getAttribute('aria-current')).toBe('true')
    expectInvariants()
  })

  it('an Outline open goes to the conversation; ‹ Tree keeps it open and offers it back by name', async () => {
    const { container, store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => WORKSPACES,
        nodesByWorkspace: () => [
          { id: 'n1', parentNodeId: null, depth: 0, title: 'Root decision', status: 'open', createdAt: '2026-01-01T00:00:00Z' },
          { id: 'n2', parentNodeId: 'n1', depth: 1, title: 'Child branch', status: 'exploring', createdAt: '2026-01-02T00:00:00Z' },
        ],
      }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
    const outlineTab = within(sidebar()).getByRole('tab', { name: 'Outline' })
    fireEvent.mouseDown(outlineTab, { button: 0 })
    fireEvent.click(outlineTab)
    fireEvent.click(await within(sidebar()).findByRole('button', { name: /Child branch/ }))

    expect(store.getState().appShell.region).toBe('conversation')
    expect(isHidden(sidebar())).toBe(true)
    expect(barButton('Tree')).toBeTruthy()
    expect(barButton('Workspaces')).toBeNull()
    expect(exposedH1s()[0].textContent).toBe(WORKSPACES[0].title)
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(barButton('Tree') as HTMLElement)
    expect(store.getState().appShell.region).toBe('tree')
    expect(store.getState().appShell.openNodeId).toBe('n2')
    const forward = barButton('Open conversation: Child branch') as HTMLElement
    expect(forward.textContent).toMatch(/conversation/i)
    expectInvariants()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(forward)
    expect(store.getState().appShell.region).toBe('conversation')
    expect(store.getState().appShell.openNodeId).toBe('n2')
  })

  it('a blank create from the popover lands in its tree, through the real create hook', async () => {
    const list = [...WORKSPACES]
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => list,
        workspaceCreate: (input) => {
          const created = { id: 'w3', title: (input as { title: string }).title, summary: null }
          list.push(created)
          return created
        },
      }),
    })
    await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })

    fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', { name: /new blank workspace/i }))

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('w3'), { timeout: 4000 })
    expect(store.getState().appShell.region).toBe('tree')
    expect(isHidden(sidebar())).toBe(true)
    expect(screen.getByRole('heading', { level: 1, name: /^New Workspace 3/ })).toBeTruthy()
    expectInvariants()
  })

  it('a blank create from the welcome lands in its tree, through the real create hook', async () => {
    const list: typeof WORKSPACES = []
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({
        workspacesList: () => list,
        workspaceCreate: (input) => {
          const created = { id: 'w9', title: (input as { title: string }).title, summary: null }
          list.push(created)
          return created
        },
      }),
    })
    await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())

    fireEvent.click(within(main()).getByRole('button', { name: /new blank workspace/i }))

    await waitFor(() => expect(store.getState().appShell.activeWorkspaceId).toBe('w9'), { timeout: 4000 })
    expect(store.getState().appShell.region).toBe('tree')
    expect(isHidden(sidebar())).toBe(true)
    expect(screen.getByRole('heading', { level: 1, name: /^New Workspace 1/ })).toBeTruthy()
    expectInvariants()
  })

  it('resizing: wide shows every region and no bar; back below lg the region the user was in returns', async () => {
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    fireEvent.click(await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) }))
    expect(isHidden(sidebar())).toBe(true)

    act(() => media.setWide(true))
    expect(store.getState().appShell.layoutMode).toBe('wide')
    expect(isHidden(sidebar())).toBe(false)
    expect(barButton('Workspaces')).toBeNull()
    // At wide the tree view's own sr-only heading is the page's h1 (mocked here), so none is exposed.
    expect(exposedH1s()).toHaveLength(0)

    act(() => media.setWide(false))
    expect(store.getState().appShell.region).toBe('tree')
    expect(isHidden(sidebar())).toBe(true)
    expectInvariants()
  })

  describe('focus after every region move (A12a/3)', () => {
    /** jsdom does not refuse focus inside `inert` (review M6), so the target is also checked to be outside it. */
    const expectFocusOn = (element: Element) => {
      expect(document.activeElement).toBe(element)
      expect(element.closest('[inert]')).toBeNull()
    }
    const barHeading = (title: string) => screen.getByRole('heading', { level: 1, name: title })
    /** Lets Radix's deferred close autofocus (a zero-delay timer) run. */
    const flushTimers = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))

    it('choosing a workspace focuses the bar’s heading; ‹ Workspaces focuses the active row', async () => {
      const { container } = renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
      })
      const row = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[1]) })
      act(() => row.focus())

      fireEvent.click(row)

      expectFocusOn(barHeading(WORKSPACES[1].title))
      expect(await seriousViolations(container)).toHaveLength(0)

      const back = barButton('Workspaces') as HTMLElement
      act(() => back.focus())
      fireEvent.click(back)

      expectFocusOn(within(sidebar()).getByRole('button', { name: rowName(WORKSPACES[1]) }))
      expect(document.activeElement?.getAttribute('aria-current')).toBe('true')
    })

    it('skip link (A13 stage 2): it lands on the region on screen — the list’s heading, then the bar’s', async () => {
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
      })
      const row = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[1]) })
      const skip = screen.getByRole('link', { name: 'Skip to content' })
      expect(tabStops(document.body)[0]).toBe(skip)

      fireEvent.click(skip)
      expectFocusOn(within(sidebar()).getByRole('heading', { level: 1, name: 'Workspaces' }))

      fireEvent.click(row)
      act(() => (barButton('Workspaces') as HTMLElement).focus())
      fireEvent.click(skip)
      expectFocusOn(barHeading(WORKSPACES[1].title))
    })

    it('with no workspaces, ‹ Workspaces focuses the create control', async () => {
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => [] }),
      })
      await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
      const back = barButton('Workspaces') as HTMLElement
      act(() => back.focus())

      fireEvent.click(back)

      expectFocusOn(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
    })

    it('a create from the popover focuses the new tree’s heading, and the closing popover leaves it there (M7)', async () => {
      const list = [...WORKSPACES]
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({
          workspacesList: () => list,
          workspaceCreate: (input) => {
            const created = { id: 'w3', title: (input as { title: string }).title, summary: null }
            list.push(created)
            return created
          },
        }),
      })
      await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
      fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
      const blank = within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', {
        name: /new blank workspace/i,
      })
      act(() => blank.focus())
      fireEvent.click(blank)

      const heading = await screen.findByRole('heading', { level: 1, name: /^New Workspace 3/ }, { timeout: 4000 })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
      await flushTimers()

      expectFocusOn(heading)
    })

    it('an example create from the popover also focuses the new tree’s heading (A13 7d)', async () => {
      const list = [...WORKSPACES]
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({
          workspacesList: () => list,
          workspaceCreateFromExample: () => {
            const created = { id: 'w3', title: 'Example: pick a database', summary: null }
            list.push(created)
            return created
          },
        }),
      })
      await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
      fireEvent.click(within(sidebar()).getByRole('button', { name: 'Create workspace' }))
      const example = within(await screen.findByRole('dialog', { name: 'Create workspace' })).getByRole('button', {
        name: /choose a database/i,
      })
      act(() => example.focus())
      fireEvent.click(example)

      const heading = await screen.findByRole('heading', { level: 1, name: 'Example: pick a database' }, { timeout: 4000 })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
      await flushTimers()

      expectFocusOn(heading)
    })

    it('a popover that closes while the list is hidden does not return focus to its hidden trigger (M7)', async () => {
      // The create landing above moves focus to the heading before the popover closes,
      // which Radix reads as an interaction outside, so it never reaches for the trigger.
      // This is the path where nothing else has moved focus: the list is hidden under
      // an open popover (here, an open the shell's stand-in tree does not focus), and
      // the popover then closes from the keyboard.
      const { store } = renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
      })
      await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) })
      const trigger = within(sidebar()).getByRole('button', { name: 'Create workspace' })
      fireEvent.click(trigger)
      const dialog = await screen.findByRole('dialog', { name: 'Create workspace' })
      const blank = within(dialog).getByRole('button', { name: /new blank workspace/i })
      act(() => blank.focus())
      act(() => {
        store.dispatch(setOpenNodeId('n1'))
      })
      expect(isHidden(trigger)).toBe(true)

      fireEvent.keyDown(blank, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create workspace' })).toBeNull())
      await flushTimers()

      expect(document.activeElement).not.toBe(trigger)
      expect(document.activeElement?.closest('[inert]') ?? null).toBeNull()
    })

    it('a create from the welcome focuses the new tree’s heading', async () => {
      const list: typeof WORKSPACES = []
      renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({
          workspacesList: () => list,
          workspaceCreate: (input) => {
            const created = { id: 'w9', title: (input as { title: string }).title, summary: null }
            list.push(created)
            return created
          },
        }),
      })
      await waitFor(() => expect(within(sidebar()).getByText(/no workspaces yet/i)).toBeTruthy())
      const blank = within(main()).getByRole('button', { name: /new blank workspace/i })
      act(() => blank.focus())

      fireEvent.click(blank)

      const heading = await screen.findByRole('heading', { level: 1, name: /^New Workspace 1/ }, { timeout: 4000 })
      await waitFor(() => expectFocusOn(heading))
    })

    it('a resize below lg with focus on the row just chosen moves it to the tree’s heading (§6)', async () => {
      media.setWide(true)
      const { store } = renderWithProviders(<WorkspaceLayout />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
      })
      const row = await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[1]) })
      act(() => row.focus())
      fireEvent.click(row)
      expectFocusOn(row)

      act(() => media.setWide(false))

      expect(store.getState().appShell.region).toBe('tree')
      expectFocusOn(barHeading(WORKSPACES[1].title))
    })
  })

  it('wide → narrow with a sidebar text entry focused lands on the list, not the stored tree', async () => {
    media.setWide(true)
    const { store } = renderWithProviders(<WorkspaceLayout />, {
      authStatus: 'authenticated',
      fetchImpl: trpcFetch({ workspacesList: () => WORKSPACES }),
    })
    fireEvent.click(await within(sidebar()).findByRole('button', { name: rowName(WORKSPACES[0]) }))
    expect(store.getState().appShell.region).toBe('tree')
    fireEvent.keyDown(within(sidebar()).getByRole('button', { name: `Actions for ${WORKSPACES[0].title}` }), { key: 'Enter' })
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /rename/i }))
    const input = await within(sidebar()).findByRole('textbox', { name: 'Workspace name' })
    await waitFor(() => expect(document.activeElement).toBe(input))

    act(() => media.setWide(false))

    expect(store.getState().appShell.region).toBe('workspaces')
    expect(isHidden(input)).toBe(false)
  })
})
