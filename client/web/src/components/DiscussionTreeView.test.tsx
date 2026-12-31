/**
 * @jest-environment jsdom
 *
 * A11a — the tree seam. The tree view renders through the real provider stack
 * and the real canvas — cards, folding, menus, the open-node store — with only
 * the conversation panel replaced by a named stand-in. The panel is where the
 * ESM-only dependencies enter (@annotorious, @recogito, react-markdown), which
 * this CommonJS jest cannot transform; the canvas has none, so it is tested
 * for real here rather than mocked as the A10 layout suite has to. Asserts by
 * role, name, text, aria state and store-visible outcome only; every state
 * also runs the ADR-0004 axe scan at the serious/critical threshold.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { DiscussionTreeView } from './DiscussionTreeView'
import { renderWithProviders } from '../testing/renderWithProviders'
import { trpcFetch } from '../testing/trpcFetch'
import { seriousViolations } from '../testing/axe'
import { BARS, colourClasses, pairRatio, parseTheme } from '../testing/contrast'
import { tabStops } from '../testing/tabStops'
import { installMatchMedia, type MatchMediaControl } from '../testing/matchMedia'
import { useLayoutMode } from './shell/useLayoutMode'
import { useIsNarrow } from './shell/useRegionVisibility'
import { WorkspaceOutline } from './WorkspaceOutline'
import { BRANCH_PENDING_TIMEOUT_MS } from './discussion-tree/hooks/useDiscussionTreeUiState'
import { installModalMatchShim } from '../testing/modalMatchShim'
import { setLayoutMode, setOpenNodeId, showRegion } from '../store/slices/appShellSlice'
import {
  DEEP,
  EMPTY,
  FOLDED,
  LONG_TITLE,
  LONG_TITLE_TEXT,
  MERGED_CHILD,
  POPULATED,
  ROOT_WITH_STATUS,
  WIDE,
  WORKSPACE,
  nodeRow,
  type NodeRow,
  type NodeRowStatus,
} from '../testing/treeFixtures'

// Same budget and explicit cleanup as the A10 layout suite: each case renders
// the full provider stack and runs an axe scan over every card.
jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
})

// The panel stand-in names itself and shows the open node's title; the props
// it was given are recorded for the cases that need them. Beside it, three
// controls stand in for the follow-up menu's branch request (A11a/7): confirm
// signals the start through the real context, created opens the new child the
// way a successful request does, and failed signals the error path. It also
// prints the parent the view hands the panel for its provenance bar (A11a/8),
// and renders the real provenance bar. Its root takes focus the way the real
// panel's does — the same hook, the same programmatic focus target — so the
// focus request is tested end to end here (A11a review, finding 1).
const mockPanelProps = jest.fn()
/** Called once per stub mount, so a case can tell a remount from a re-render (A12a). */
const mockPanelMounts = jest.fn()
jest.mock('./NodeConversationPanel', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  const { useBranchRequest, usePanelFocusRequest } = jest.requireActual<
    typeof import('./discussion-tree/branchRequestContext')
  >('./discussion-tree/branchRequestContext')
  const { BranchProvenanceBar } = jest.requireActual<typeof import('./conversation/BranchProvenanceBar')>(
    './conversation/BranchProvenanceBar',
  )
  return {
    NodeConversationPanel: (props: {
      node: { id: string; title: string }
      onOpenBranchConversation: (nodeId: string, bootstrap: unknown) => void
      parentNode?: { id: string; title: string } | null
    }) => {
      mockPanelProps(props)
      useEffect(() => {
        mockPanelMounts()
      }, [])
      const { branchRequestStarted, branchRequestFailed } = useBranchRequest()
      const requestTokenRef = useRef<number | null>(null)
      const panelRef = useRef<HTMLElement | null>(null)
      usePanelFocusRequest(props.node.id, panelRef)
      return (
        <>
          <section ref={panelRef} tabIndex={-1} aria-label="Conversation (stub)">
            {props.node.title}
          </section>
          <div role="group" aria-label="Conversation stub controls">
            {props.parentNode ? (
              <BranchProvenanceBar parentId={props.parentNode.id} parentTitle={props.parentNode.title} sourceLabel={null} />
            ) : null}
            <p>Parent: {props.parentNode?.title ?? 'no parent'}</p>
            <button
              type="button"
              onClick={() => {
                requestTokenRef.current = branchRequestStarted()
              }}
            >
              Stub: confirm branch
            </button>
            <button
              type="button"
              onClick={() =>
                // NEW_CHILD_ID; a jest.mock factory may not reference it.
                props.onOpenBranchConversation('child-new', {
                  turnId: 'turn-1',
                  userFollowupMessageId: null,
                  text: 'Why?',
                  status: 'pending',
                })
              }
            >
              Stub: branch created
            </button>
            <button type="button" onClick={() => branchRequestFailed(requestTokenRef.current)}>
              Stub: branch failed
            </button>
          </div>
        </>
      )
    },
  }
})

/** The id the stub's "branch created" opens; not in any fixture until a test adds it. */
const NEW_CHILD_ID = 'child-new'
const CREATING_BRANCH = 'Creating branch…'

/** Holds every `nodesByWorkspace` request in flight, for the loading state. */
const holdingNodes =
  (base: typeof fetch): typeof fetch =>
  (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return url.includes('nodesByWorkspace') ? new Promise<Response>(() => {}) : base(input, init)
  }

const renderTree = (rows: NodeRow[], fetchImpl?: typeof fetch) =>
  renderWithProviders(<DiscussionTreeView />, {
    authStatus: 'authenticated',
    fetchImpl: fetchImpl ?? trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
  })

/**
 * The tree view's section, found by its data hook: it is never a landmark
 * itself. The tree region inside it is named only while it is shown, so at
 * narrow in the list or conversation state a role query cannot find it
 * (asserted below, in "never under inert, in any region").
 */
const treeRegion = () => {
  const section = document.querySelector<HTMLElement>('section[data-tree-view]')
  if (!section) throw new Error('the tree view is not rendered')
  return section
}
/** The app's colour tokens, resolved to hex (as `ui/contrast.test.ts` reads them). */
const theme = parseTheme(
  readFileSync(join(__dirname, '../index.css'), 'utf8'),
  readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8'),
)

/**
 * The theme colours painted behind `element`: the nearest ancestor-or-self
 * with an opaque background colour class, plus every `var(--color-*)` a
 * background image between them paints (the canvas's grid lines), which a
 * glyph can sit on wherever the text lands.
 */
const surfacesBehind = (element: HTMLElement): string[] => {
  const images: string[] = []
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = node.getAttribute('style') ?? ''
    if (style.includes('background-image')) {
      images.push(...[...style.matchAll(/var\(--color-([a-z0-9-]+)\)/g)].map((m) => m[1]))
    }
    const backgrounds = colourClasses(node.getAttribute('class') ?? '', theme)
      .filter((c) => c.kind === 'bg' && c.variant === '' && !c.token.includes('/'))
      .map((c) => c.token)
    if (backgrounds.length > 0) return [...new Set([...backgrounds, ...images])]
  }
  return [...new Set(['bg-default', ...images])]
}

/** Every rendered card: each is a treeitem named by its title. */
const cards = () => within(treeRegion()).queryAllByRole('treeitem')
/** The card whose title is `title`. */
const card = (title: string) => within(treeRegion()).getByRole('treeitem', { name: title })
const findCard = async (title: string) => within(await waitFor(treeRegion)).findByRole('treeitem', { name: title })
/**
 * Opens a card's Options menu (A13f: the Radix DropdownMenu, which opens on
 * pointerdown or a key, not on a jsdom click). The menu portals into the body.
 */
const openOptions = (title: string) =>
  fireEvent.keyDown(within(card(title)).getByRole('button', { name: `Options for ${title}` }), { key: 'Enter' })
const optionsMenu = (title: string) => screen.getByRole('menu', { name: `Options for ${title}` })
/** A card's accessible name: the title it is labelled by. */
const titleOf = (item: Element) => document.getElementById(item.getAttribute('aria-labelledby') ?? '')?.textContent

/**
 * The nodes a fresh render shows: the root, and every node with no Closed or
 * Deferred node between it and the root (itself included), which fold away by
 * default. Merged shows by default.
 */
const visibleCount = (rows: NodeRow[]) => {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const hidden = (row: NodeRow): boolean => {
    if (row.parentNodeId === row.id) return false
    if (row.status === 'closed' || row.status === 'deferred') return true
    const parent = byId.get(row.parentNodeId)
    return parent ? hidden(parent) : false
  }
  return rows.filter((row) => !hidden(row)).length
}

describe('discussion tree seam (A11a)', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView
  const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  let restoreModalMatch: () => void

  beforeAll(() => {
    // A13f: the tree menus are Radix Poppers; floating-ui's `:modal` check recurses in jsdom (see modalMatchShim).
    restoreModalMatch = installModalMatchShim()
    // jsdom has neither; the canvas measures its width and later slices scroll.
    class InertResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
    Element.prototype.scrollIntoView = jest.fn()
  })

  afterAll(() => {
    restoreModalMatch()
    Element.prototype.scrollIntoView = originalScrollIntoView
    if (originalResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  })

  beforeEach(() => {
    mockPanelProps.mockClear()
    mockPanelMounts.mockClear()
    ;(Element.prototype.scrollIntoView as jest.Mock).mockClear()
  })

  it('empty: a workspace with no nodes says so', async () => {
    const { container } = renderTree(EMPTY)

    expect(await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByText(/no nodes in this workspace yet/i)).toBeTruthy()
    expect(cards()).toHaveLength(0)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('loading: the canvas reports loading and shows no cards', async () => {
    const { container } = renderTree(
      POPULATED,
      holdingNodes(trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED })),
    )

    expect(await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByText(/loading workspace tree/i)).toBeTruthy()
    expect(cards()).toHaveLength(0)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('failed load: the canvas names the failure', async () => {
    const { container } = renderTree(
      [],
      trpcFetch({
        workspacesList: () => [WORKSPACE],
        nodesByWorkspace: () => {
          throw new Error('Connection reset')
        },
      }),
    )

    expect(await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByText(/failed to load workspace tree/i)).toBeTruthy()
    expect(cards()).toHaveLength(0)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  // CR-1 (A13 record; review L5): the line was 4.83:1 on the canvas but 4.27:1
  // where a 1 px grid line crosses a glyph. Token arithmetic, as the ui/ ledger
  // does it: the text colour against every theme colour painted behind it.
  it('failed load: the failure line clears 4.5:1 on everything the canvas paints behind it, grid lines included (CR-1)', async () => {
    renderTree(
      [],
      trpcFetch({
        workspacesList: () => [WORKSPACE],
        nodesByWorkspace: () => {
          throw new Error('Connection reset')
        },
      }),
    )

    const line = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByText(
      /failed to load workspace tree/i,
    )
    const [text] = colourClasses(line.getAttribute('class') ?? '', theme).filter((c) => c.kind === 'text')
    expect(text?.token).toBe('error-default')
    const behind = surfacesBehind(line)
    expect(behind.length).toBeGreaterThan(0)
    const below = behind
      .map((surface) => ({ surface, ratio: Math.round(pairRatio(theme, text.token, surface) * 100) / 100 }))
      .filter(({ surface }) => pairRatio(theme, text.token, surface) < BARS.text)
    expect(below).toEqual([])
  })

  it('populated: one card per visible node of the intro-shaped workspace', async () => {
    const { container } = renderTree(POPULATED)
    await findCard('Intro root')

    expect(cards()).toHaveLength(visibleCount(POPULATED))
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('default fold: Merged shows; Closed and Deferred fold away with their subtrees', async () => {
    const { container } = renderTree(POPULATED)
    await findCard('Intro root')

    // 35 nodes: the 6 Closed and 4 Deferred fold, taking 9 descendants with
    // them, so 16 show. Of the six Merged nodes, three show; the other three
    // sit under a Closed or Deferred ancestor and go with it.
    expect(cards()).toHaveLength(16)
    expect(cards()).toHaveLength(visibleCount(POPULATED))
    expect(within(treeRegion()).getAllByRole('treeitem', { description: 'Merged' })).toHaveLength(3)
    for (const title of ['Intro node 3', 'Intro node 9', 'Intro node 21']) {
      expect(within(treeRegion()).getByRole('treeitem', { name: title, description: 'Merged' })).toBeTruthy()
    }
    for (const title of ['Intro node 15', 'Intro node 27', 'Intro node 32']) {
      expect(within(treeRegion()).queryByRole('treeitem', { name: title })).toBeNull()
    }
    expect(within(treeRegion()).queryAllByRole('treeitem', { description: /^(Closed|Deferred)$/ })).toHaveLength(0)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('default fold: a Closed and a Deferred child are listed in the parent’s folded menu', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')

    // A13f: the menu is ui/dropdown-menu, portalled to the body (Radix opens it on its own keydown in jsdom).
    fireEvent.keyDown(within(root).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })

    const menu = screen.getByRole('menu', { name: '2 folded nodes' })
    expect(root.contains(menu)).toBe(false)
    expect(within(menu).getByRole('menuitem', { name: 'Unfold Closed child' })).toBeTruthy()
    expect(within(menu).getByRole('menuitem', { name: 'Unfold Deferred child' })).toBeTruthy()
    expect(within(menu).queryByRole('menuitem', { name: 'Unfold Live child' })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('default fold: a Merged child shows without unfolding', async () => {
    const { container } = renderTree(MERGED_CHILD)
    const root = await findCard('Merge root')

    expect(within(treeRegion()).getByRole('treeitem', { name: 'Merged child', description: 'Merged' })).toBeTruthy()
    expect(cards()).toHaveLength(3)
    expect(within(root).queryByRole('button', { name: /^\d+ folded nodes?$/ })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('edges: the connection lines are one named image that counts them', async () => {
    const { container } = renderTree(MERGED_CHILD)
    await findCard('Merged child')

    const edges = within(treeRegion()).getByRole('img', { name: 'Branch connections' })
    expect(within(treeRegion()).getByRole('img', { description: '2 connections, 1 to a merged branch drawn dashed' })).toBe(edges)
    // The image is a sibling of the tree, never one of its children.
    expect(within(treeRegion()).getByRole('tree', { name: 'Discussion tree' }).contains(edges)).toBe(false)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('edges: the intro-shaped tree reports every visible line and its merged ones', async () => {
    const { container } = renderTree(POPULATED)
    await findCard('Intro root')

    expect(
      within(treeRegion()).getByRole('img', {
        name: 'Branch connections',
        description: '15 connections, 3 to merged branches drawn dashed',
      }),
    ).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('open: every card has a named Open button, and activating it opens the conversation', async () => {
    const { container, store } = renderTree(WIDE)
    await findCard('Wide child 14')

    const titles = ['Wide root', ...Array.from({ length: 14 }, (_, i) => `Wide child ${i + 1}`)]
    expect(cards()).toHaveLength(titles.length)
    for (const title of titles) {
      expect(within(card(title)).getAllByRole('button', { name: /^Open / })).toHaveLength(1)
      expect(within(card(title)).getByRole('button', { name: `Open ${title}` })).toBeTruthy()
    }
    const open = within(card('Wide child 3')).getByRole('button', { name: 'Open Wide child 3' })
    // Visible text is the verb; the accessible name adds the card it acts on.
    expect(open.textContent).toBe('Open')

    fireEvent.click(open)

    const panel = await screen.findByRole('region', { name: 'Conversation (stub)' })
    expect(panel.textContent).toBe('Wide child 3')
    expect(store.getState().appShell.openNodeId).toBe('w3')
    expect(card('Wide child 3').getAttribute('aria-selected')).toBe('true')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('open: a double-click inside a portalled tree menu does not open the card (A13f review M1)', async () => {
    const { store } = renderTree(FOLDED)
    await findCard('Folded root')

    fireEvent.keyDown(within(card('Folded root')).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })
    const menu = screen.getByRole('menu', { name: '2 folded nodes' })
    // React bubbles a portal's events to the card that renders it; the card must ignore them.
    fireEvent.doubleClick(menu)
    fireEvent.doubleClick(within(menu).getByRole('menuitem', { name: 'Unfold Closed child' }))

    expect(store.getState().appShell.openNodeId).toBeNull()
    expect(screen.queryByRole('region', { name: 'Conversation (stub)' })).toBeNull()
  })

  it('open: double-click stays a shortcut for the Open button', async () => {
    const { container, store } = renderTree(WIDE)
    const child = await findCard('Wide child 3')

    fireEvent.doubleClick(child)

    const panel = await screen.findByRole('region', { name: 'Conversation (stub)' })
    expect(panel.textContent).toBe('Wide child 3')
    expect(store.getState().appShell.openNodeId).toBe('w3')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('controls: a card offers Open, then Options, then its folded count — and no fold button of its own', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')

    // DOM order is Tab order: Open, Options, "N+".
    expect(within(root).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open Folded root',
      // KB-05: the root cannot fold, so it has no Options menu.
      '2 folded nodes',
    ])
    expect(within(card('Live child')).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Open Live child',
      'Options for Live child',
    ])
    expect(within(treeRegion()).queryByRole('button', { name: /^(Fold|Collapse)\b/ })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('fold: Options → Fold folds a child into its parent’s folded count', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 1')
    const trigger = within(child).getByRole('button', { name: 'Options for Wide child 1' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    openOptions('Wide child 1')

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = optionsMenu('Wide child 1')
    const fold = within(menu).getByRole('menuitem', { name: 'Fold' })
    expect(fold.hasAttribute('aria-disabled')).toBe(false)
    expect(within(menu).queryByRole('menuitem', { name: 'Collapse' })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(fold)

    await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())
    expect(within(card('Wide root')).getByRole('button', { name: '1 folded node' })).toBeTruthy()
    expect(cards()).toHaveLength(14)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('fold: the root cannot fold, so it has no Options menu (KB-05)', async () => {
    const { container } = renderTree(WIDE)
    await findCard('Wide root')

    // KB-05: a menu whose only item is disabled offers nothing, so the root renders none.
    expect(within(card('Wide root')).queryByRole('button', { name: 'Options for Wide root' })).toBeNull()
    expect(within(card('Wide child 1')).getByRole('button', { name: 'Options for Wide child 1' })).toBeTruthy()
    expect(cards()).toHaveLength(15)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('unfold: the folded-children menu names Unfold for the child and choosing it restores the card', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 1')
    expect(child).toBeTruthy()
    openOptions('Wide child 1')
    fireEvent.click(within(optionsMenu('Wide child 1')).getByRole('menuitem', { name: 'Fold' }))
    await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())

    fireEvent.keyDown(within(card('Wide root')).getByRole('button', { name: '1 folded node' }), { key: 'Enter' })
    const listed = screen.getByRole('menuitem', { name: 'Unfold Wide child 1' })
    expect(listed.textContent).toBe('Wide child 1')
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(listed)
    expect(await findCard('Wide child 1')).toBeTruthy()
    expect(within(card('Wide root')).queryByRole('button', { name: '1 folded node' })).toBeNull()
    expect(cards()).toHaveLength(15)
  })

  it('escape: the Options menu closes and focus returns to its trigger', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 2')
    const trigger = within(child).getByRole('button', { name: 'Options for Wide child 2' })

    openOptions('Wide child 2')
    // Opening moves focus to the menu's item.
    expect(document.activeElement).toBe(within(optionsMenu('Wide child 2')).getByRole('menuitem', { name: 'Fold' }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })

    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    expect(card('Wide child 2')).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('escape: the folded-children menu closes and focus returns to the folded count', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')
    const chip = within(root).getByRole('button', { name: '2 folded nodes' })

    fireEvent.keyDown(chip, { key: 'Enter' })
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Unfold Closed child' }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })

    expect(screen.queryByRole('menuitem', { name: 'Unfold Closed child' })).toBeNull()
    // Radix returns focus to the trigger as its focus scope unmounts (a task later).
    await waitFor(() => expect(document.activeElement).toBe(chip))
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('arrows: the folded-children menu moves between its items with the arrow keys, Home and End', async () => {
    renderTree(FOLDED)
    const root = await findCard('Folded root')
    fireEvent.keyDown(within(root).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })
    const [closed, deferred] = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(closed)

    // Radix's roving focus moves on a zero-delay timer: each step waits for it.
    const step = async (from: HTMLElement, key: string) => {
      fireEvent.keyDown(from, { key })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }
    await step(closed, 'ArrowDown')
    expect(document.activeElement).toBe(deferred)
    await step(deferred, 'Home')
    expect(document.activeElement).toBe(closed)
    await step(closed, 'End')
    expect(document.activeElement).toBe(deferred)
  })

  it('the folded count is a menu button, named in the singular for one folded node', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')
    const chip = within(root).getByRole('button', { name: '2 folded nodes' })
    // A13f: its popup is a role="menu" (ui/dropdown-menu), so it claims one, with its expanded state.
    expect(chip.getAttribute('aria-haspopup')).toBe('menu')
    expect(chip.getAttribute('aria-expanded')).toBe('false')

    fireEvent.keyDown(chip, { key: 'Enter' })
    expect(chip.getAttribute('aria-expanded')).toBe('true')
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(chip.getAttribute('aria-expanded')).toBe('false')

    // Unfold one of the two: the count reads in the singular.
    fireEvent.keyDown(chip, { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unfold Closed child' }))
    // The unfold runs once the menu has closed (review M2).
    expect(await within(treeRegion()).findByRole('button', { name: '1 folded node' })).toBeTruthy()
    expect(within(treeRegion()).queryByRole('button', { name: /^1 folded nodes$/ })).toBeNull()
  })

  it('focus out: Tab stays in the Options menu (the A13 menu pattern, R15); Escape leaves it', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 2')
    const trigger = within(child).getByRole('button', { name: 'Options for Wide child 2' })
    openOptions('Wide child 2')
    const fold = within(optionsMenu('Wide child 2')).getByRole('menuitem', { name: 'Fold' })
    expect(document.activeElement).toBe(fold)

    // A13f: a Radix menu swallows Tab, as AccountMenu's and the row actions' do (recorded R15).
    expect(fireEvent.keyDown(fold, { key: 'Tab' })).toBe(false)
    expect(optionsMenu('Wide child 2')).toBeTruthy()
    expect(document.activeElement).toBe(fold)
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.keyDown(fold, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('focus out: Tab stays in the folded-children menu (the A13 menu pattern, R15); Escape leaves it', async () => {
    renderTree(FOLDED)
    const root = await findCard('Folded root')
    const chip = within(root).getByRole('button', { name: '2 folded nodes' })
    fireEvent.keyDown(chip, { key: 'Enter' })
    const first = screen.getByRole('menuitem', { name: 'Unfold Closed child' })
    expect(document.activeElement).toBe(first)

    // A13f: a Radix menu swallows Tab, as AccountMenu's and the row actions' do (recorded R15).
    fireEvent.keyDown(first, { key: 'Tab' })
    expect(screen.getByRole('menu', { name: '2 folded nodes' })).toBeTruthy()
    expect(document.activeElement).toBe(first)

    fireEvent.keyDown(first, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(chip.getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(document.activeElement).toBe(chip))
  })

  describe('a resize while a tree menu is open (A12c review M1)', () => {
    // The menus are placed once, at open: a resize closes them, focus back on the trigger as Escape does.
    const resizeWindow = (width: number, height: number) =>
      act(() => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
        window.dispatchEvent(new Event('resize'))
      })
    const initial = { width: window.innerWidth, height: window.innerHeight }
    afterEach(() => resizeWindow(initial.width, initial.height))

    it('a narrower window closes the Options menu and returns focus to its trigger', async () => {
      renderTree(WIDE)
      const child = await findCard('Wide child 2')
      const trigger = within(child).getByRole('button', { name: 'Options for Wide child 2' })
      openOptions('Wide child 2')
      expect(document.activeElement).toBe(within(optionsMenu('Wide child 2')).getByRole('menuitem', { name: 'Fold' }))

      resizeWindow(initial.width - 200, initial.height)

      expect(screen.queryByRole('menu')).toBeNull()
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
      await waitFor(() => expect(document.activeElement).toBe(trigger))
    })

    it('a rotation closes the folded-children menu and returns focus to the folded count', async () => {
      renderTree(FOLDED)
      const root = await findCard('Folded root')
      const chip = within(root).getByRole('button', { name: '2 folded nodes' })
      fireEvent.keyDown(chip, { key: 'Enter' })
      expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Unfold Closed child' }))

      resizeWindow(initial.height, initial.width)

      expect(screen.queryByRole('menuitem', { name: 'Unfold Closed child' })).toBeNull()
      expect(chip.getAttribute('aria-expanded')).toBe('false')
      await waitFor(() => expect(document.activeElement).toBe(chip))
    })

    it('a taller window alone (the soft keyboard leaving) leaves the menu open where it was', async () => {
      renderTree(FOLDED)
      const root = await findCard('Folded root')
      fireEvent.keyDown(within(root).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })
      const first = screen.getByRole('menuitem', { name: 'Unfold Closed child' })

      resizeWindow(initial.width, initial.height + 300)

      expect(screen.getByRole('menu', { name: '2 folded nodes' })).toBeTruthy()
      expect(document.activeElement).toBe(first)
    })
  })

  it('deep: a chain of eight renders every card', async () => {
    const { container } = renderTree(DEEP)
    await findCard('Deep level 7')

    expect(cards()).toHaveLength(8)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('wide: a root with fourteen children renders every card', async () => {
    const { container } = renderTree(WIDE)
    await findCard('Wide child 14')

    expect(cards()).toHaveLength(15)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('long title: the card renders and carries the whole title', async () => {
    const { container } = renderTree(LONG_TITLE)
    const long = await findCard(LONG_TITLE_TEXT)

    expect(cards()).toHaveLength(2)
    expect(long.textContent).toContain(LONG_TITLE_TEXT)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('tree: the cards are treeitems of one named tree, each at its level', async () => {
    const { container } = renderTree(DEEP)
    await findCard('Deep level 7')

    const tree = within(treeRegion()).getByRole('tree', { name: 'Discussion tree' })
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(8)
    expect(card('Deep level 0').getAttribute('aria-level')).toBe('1')
    expect(card('Deep level 7').getAttribute('aria-level')).toBe('8')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  // ADR-0008: the six non-default statuses carry a pill with the glossary label.
  it.each<[NodeRowStatus, string]>([
    ['exploring', 'Exploring'],
    ['needs_approval', 'Needs Approval'],
    ['approved', 'Approved'],
    ['deferred', 'Deferred'],
    ['closed', 'Closed'],
    ['merged', 'Merged'],
  ])('pill: a %s root shows "%s" and is described by it', async (status, label) => {
    const { container } = renderTree(ROOT_WITH_STATUS(status))
    const item = await findCard(`Root that is ${status}`)

    expect(within(item).getByText(label)).toBeTruthy()
    expect(within(treeRegion()).getByRole('treeitem', { description: label })).toBe(item)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('pill: an Open root shows no pill but is still described as Open', async () => {
    const { container } = renderTree(ROOT_WITH_STATUS('open'))
    const item = await findCard('Root that is open')

    // Nothing visible names a status; the description is the only place it lives.
    // The Open button's verb is a control, not a status, so button text is skipped.
    for (const label of ['Open', 'Exploring', 'Needs Approval', 'Approved', 'Deferred', 'Closed', 'Merged']) {
      expect(within(item).queryByText(label, { ignore: '[hidden], script, style, button, button *' })).toBeNull()
    }
    expect(within(item).getByRole('button', { name: 'Open Root that is open' })).toBeTruthy()
    expect(within(treeRegion()).getByRole('treeitem', { description: 'Open' })).toBe(item)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('open: the open card is the selected treeitem and no other is', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 3')
    expect(cards().every((item) => item.getAttribute('aria-selected') === 'false')).toBe(true)

    fireEvent.click(within(child).getByRole('button', { name: 'Open Wide child 3' }))

    await waitFor(() => expect(card('Wide child 3').getAttribute('aria-selected')).toBe('true'))
    const others = cards().filter((item) => item !== card('Wide child 3'))
    expect(others).toHaveLength(14)
    expect(others.every((item) => item.getAttribute('aria-selected') === 'false')).toBe(true)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('branches: a parent counts every child, folded ones too', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')

    // Closed and Deferred are folded, so one child card shows and three are counted.
    expect(cards()).toHaveLength(2)
    expect(within(root).getByText('3 branches')).toBeTruthy()
    expect(within(card('Live child')).queryByText(/\bbranch(es)?\b/)).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('branches: one child reads "1 branch" and a leaf has no count', async () => {
    const { container } = renderTree(DEEP)
    await findCard('Deep level 7')

    expect(within(card('Deep level 0')).getByText('1 branch')).toBeTruthy()
    expect(within(card('Deep level 7')).queryByText(/\bbranch(es)?\b/)).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('long title: the accessible name is the whole 220-character title', async () => {
    const { container } = renderTree(LONG_TITLE)
    await findCard('Long title root')

    expect(LONG_TITLE_TEXT).toHaveLength(220)
    expect(within(treeRegion()).getByRole('treeitem', { name: LONG_TITLE_TEXT })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('provenance: the root has no parent; a child and a grandchild get theirs', async () => {
    const { container } = renderTree(DEEP)

    const open = (title: string) => within(card(title)).getByRole('button', { name: `Open ${title}` })
    await findCard('Deep level 0')

    fireEvent.click(open('Deep level 0'))
    expect(await screen.findByText('Parent: no parent')).toBeTruthy()

    fireEvent.click(open('Deep level 1'))
    expect(await screen.findByText('Parent: Deep level 0')).toBeTruthy()

    fireEvent.click(open('Deep level 5'))
    expect(await screen.findByText('Parent: Deep level 4')).toBeTruthy()
    expect(mockPanelProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ parentNode: { id: 'd4', title: 'Deep level 4' } }),
    )
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  describe('branch being created (A11a/7)', () => {
    const STATUS_LABELS = ['Open', 'Exploring', 'Needs Approval', 'Approved', 'Deferred', 'Closed', 'Merged']
    const marks = () => within(treeRegion()).queryAllByText(CREATING_BRANCH)

    afterEach(() => {
      jest.useRealTimers()
    })

    /** Opens the card's conversation and confirms a branch from it, as the follow-up menu would. */
    const openAndConfirm = async (title: string) => {
      fireEvent.click(within(await findCard(title)).getByRole('button', { name: `Open ${title}` }))
      fireEvent.click(await screen.findByRole('button', { name: 'Stub: confirm branch' }))
    }

    it('confirming marks the parent card with text beside its status, not as a status', async () => {
      const { container } = renderTree(WIDE)
      await findCard('Wide root')
      expect(marks()).toHaveLength(0)

      await openAndConfirm('Wide root')

      const parent = card('Wide root')
      expect(within(parent).getByText(CREATING_BRANCH)).toBeTruthy()
      expect(within(parent).getByText('14 branches')).toBeTruthy()
      expect(marks()).toHaveLength(1)
      // Described by its status and then the mark; the status itself is unchanged.
      expect(within(treeRegion()).getByRole('treeitem', { description: `Open ${CREATING_BRANCH}` })).toBe(parent)
      expect(STATUS_LABELS).not.toContain(CREATING_BRANCH)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a created branch keeps the mark until a refetch brings the child into the tree', async () => {
      let rows = WIDE
      const { container, queryClient, store } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await openAndConfirm('Wide child 3')

      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch created' }))

      // The child is open but not in the tree yet, so the panel is gone — and with
      // it any settle callback — while the parent keeps its mark.
      expect(store.getState().appShell.openNodeId).toBe(NEW_CHILD_ID)
      expect(screen.queryByRole('region', { name: 'Conversation (stub)' })).toBeNull()
      expect(within(card('Wide child 3')).getByText(CREATING_BRANCH)).toBeTruthy()

      // A refetch that still lacks the child leaves the mark in place.
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      expect(within(card('Wide child 3')).getByText(CREATING_BRANCH)).toBeTruthy()

      rows = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      await findCard('New branch')
      expect(marks()).toHaveLength(0)
      expect(within(card('Wide child 3')).getByText('1 branch')).toBeTruthy()
      expect(card('New branch').getAttribute('aria-selected')).toBe('true')
      expect(await screen.findByRole('region', { name: 'Conversation (stub)' })).toBeTruthy()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a failed branch request clears the mark', async () => {
      const { container } = renderTree(WIDE)
      await openAndConfirm('Wide child 3')
      expect(marks()).toHaveLength(1)

      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch failed' }))

      expect(marks()).toHaveLength(0)
      expect(within(treeRegion()).getByRole('treeitem', { name: 'Wide child 3', description: 'Open' })).toBeTruthy()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it(`the mark clears after the ${BRANCH_PENDING_TIMEOUT_MS / 1000} s fallback when nothing else ends it`, async () => {
      renderTree(WIDE)
      const child = await findCard('Wide child 3')
      jest.useFakeTimers()

      fireEvent.click(within(child).getByRole('button', { name: 'Open Wide child 3' }))
      fireEvent.click(screen.getByRole('button', { name: 'Stub: confirm branch' }))
      expect(marks()).toHaveLength(1)

      act(() => {
        jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS - 1)
      })
      expect(marks()).toHaveLength(1)

      act(() => {
        jest.advanceTimersByTime(1)
      })
      expect(marks()).toHaveLength(0)
    })
  })

  describe('focus after a node change from inside the panel (A11a review)', () => {
    const panel = () => screen.getByRole('region', { name: 'Conversation (stub)' })
    const openFromTree = (title: string) =>
      fireEvent.click(within(card(title)).getByRole('button', { name: `Open ${title}` }))

    it('"Back to parent" moves focus into the parent’s conversation as it opens', async () => {
      const { container, store } = renderTree(DEEP)
      await findCard('Deep level 2')
      openFromTree('Deep level 2')
      const back = await screen.findByRole('button', { name: 'Back to parent' })
      act(() => back.focus())

      fireEvent.click(back)

      expect(store.getState().appShell.openNodeId).toBe('d1')
      await waitFor(() => expect(panel().textContent).toBe('Deep level 1'))
      expect(document.activeElement).toBe(panel())
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a created branch moves focus into the child’s conversation once the child is in the tree', async () => {
      let rows = WIDE
      const { queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromTree('Wide child 3')
      const created = await screen.findByRole('button', { name: 'Stub: branch created' })
      act(() => created.focus())

      fireEvent.click(created)
      rows = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      await waitFor(() => expect(panel().textContent).toBe('New branch'))
      expect(document.activeElement).toBe(panel())
    })

    it('while the created branch is awaited, focus holds on the parent’s card, the tree’s one tab stop (A13 7a)', async () => {
      let rows = WIDE
      const { queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromTree('Wide child 3')
      // Confirmed from the follow-up menu, then created: the parent is marked and the child awaited.
      fireEvent.click(await screen.findByRole('button', { name: 'Stub: confirm branch' }))
      const created = screen.getByRole('button', { name: 'Stub: branch created' })
      act(() => created.focus())

      fireEvent.click(created)

      // The gap: the child is open but not in the tree, so the panel is gone.
      expect(screen.queryByRole('region', { name: 'Conversation (stub)' })).toBeNull()
      const parent = card('Wide child 3')
      expect(document.activeElement).toBe(parent)
      const cardStops = () => tabStops(document.body).filter((stop) => stop.getAttribute('role') === 'treeitem')
      expect(cardStops()).toEqual([parent])

      rows = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      await waitFor(() => expect(panel().textContent).toBe('New branch'))
      expect(document.activeElement).toBe(panel())
      // The parent held the tab stop for the wait only: it follows the open node again (A11a).
      expect(cardStops()).toEqual([card('New branch')])
    })

    it('the request is one-shot: later opens from the tree leave focus where it is', async () => {
      renderTree(DEEP)
      await findCard('Deep level 2')
      openFromTree('Deep level 2')
      fireEvent.click(await screen.findByRole('button', { name: 'Back to parent' }))
      await waitFor(() => expect(document.activeElement).toBe(panel()))

      const target = card('Deep level 3')
      act(() => target.focus())
      fireEvent.keyDown(target, { key: 'Enter' })

      await waitFor(() => expect(panel().textContent).toBe('Deep level 3'))
      expect(document.activeElement).toBe(target)
    })

    it('an open of another node drops a pending request', async () => {
      let rows = WIDE
      const { queryClient, store } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromTree('Wide child 3')
      fireEvent.click(await screen.findByRole('button', { name: 'Stub: branch created' }))

      // Before the child arrives, the Outline opens another node.
      act(() => {
        store.dispatch(setOpenNodeId('w5'))
      })
      rows = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      const child = await findCard('New branch')
      act(() => child.focus())
      fireEvent.keyDown(child, { key: 'Enter' })

      await waitFor(() => expect(panel().textContent).toBe('New branch'))
      expect(document.activeElement).toBe(child)
    })
  })

  describe('Close at wide (KB-01)', () => {
    const panel = () => screen.getByRole('region', { name: 'Conversation (stub)' })
    const openFromTree = (title: string) =>
      fireEvent.click(within(card(title)).getByRole('button', { name: `Open ${title}` }))
    /** The header's Close: the panel goes, and with it the control that had focus. */
    const closeFromPanel = (store: { dispatch: (action: ReturnType<typeof setOpenNodeId>) => unknown }) => {
      act(() => panel().focus())
      act(() => {
        store.dispatch(setOpenNodeId(null))
      })
      expect(screen.queryByRole('region', { name: 'Conversation (stub)' })).toBeNull()
    }

    it('focus returns to the closed node’s card, which keeps the tree’s one tab stop', async () => {
      const { container, store } = renderTree(WIDE)
      await findCard('Wide child 3')
      openFromTree('Wide child 3')

      closeFromPanel(store)

      expect(document.activeElement).toBe(card('Wide child 3'))
      expect(cards().filter((item) => item.tabIndex === 0)).toEqual([card('Wide child 3')])
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('the card focus returns to is scrolled into view, as every other card focus is', async () => {
      const { store } = renderTree(WIDE)
      await findCard('Wide child 3')
      openFromTree('Wide child 3')
      const scrollIntoView = Element.prototype.scrollIntoView as jest.Mock
      // The open's own follow, then the user scrolls the canvas away.
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
      scrollIntoView.mockClear()

      closeFromPanel(store)

      await waitFor(() => expect(scrollIntoView.mock.contexts).toEqual([card('Wide child 3')]))
      expect(document.activeElement).toBe(card('Wide child 3'))
    })

    it('when the closed node’s card has gone, focus goes to the tree’s tab stop instead', async () => {
      const { store } = renderTree(WIDE)
      await findCard('Wide child 1')
      openFromTree('Wide child 1')
      // The open node is folded away while its conversation stays open.
      openOptions('Wide child 1')
      fireEvent.click(within(optionsMenu('Wide child 1')).getByRole('menuitem', { name: 'Fold' }))
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())

      closeFromPanel(store)

      expect(document.activeElement).toBe(card('Wide root'))
      expect(card('Wide root').tabIndex).toBe(0)
    })

    it('focus the user moved elsewhere stays where it is', async () => {
      const { store } = renderTree(WIDE)
      await findCard('Wide child 3')
      openFromTree('Wide child 3')
      const elsewhere = card('Wide child 5')
      act(() => elsewhere.focus())

      act(() => {
        store.dispatch(setOpenNodeId(null))
      })

      expect(document.activeElement).toBe(elsewhere)
    })
  })

  describe('keyboard (A11a/5)', () => {
    const tree = () => within(treeRegion()).getByRole('tree', { name: 'Discussion tree' })
    /** The treeitems that sit in the tab sequence; roving focus keeps it to one. */
    const tabStopItems = () => cards().filter((item) => item.tabIndex === 0)
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key })
    /** The title of the focused element, which must be a card. */
    const focusedTitle = () => {
      const active = document.activeElement as HTMLElement
      expect(cards()).toContain(active)
      return titleOf(active)
    }

    it('the tree is one tab stop: the root card, then its own Open and folded count (no Options: KB-05)', async () => {
      const { container } = renderTree(POPULATED)
      const root = await findCard('Intro root')

      expect(tabStopItems()).toEqual([root])
      expect(tabStops(tree())).toEqual([
        root,
        within(root).getByRole('button', { name: 'Open Intro root' }),
        // KB-05: no Options on the root.
        within(root).getByRole('button', { name: '1 folded node' }),
      ])
      // No other card's controls are in the tab order.
      for (const item of cards().filter((other) => other !== root)) {
        expect(item.tabIndex).toBe(-1)
        expect(within(item).getAllByRole('button').every((button) => button.tabIndex === -1)).toBe(true)
      }
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('arrows, Home and End move focus across the visible cards in reading order', async () => {
      const { container, store } = renderTree(POPULATED)
      const start = await findCard('Intro root')
      act(() => start.focus())
      expect(focusedTitle()).toBe('Intro root')

      // Reading order is the Outline's pre-order, and the cards sit in it in the DOM,
      // so each item's level nests under the item before it.
      const order = [0, 1, 6, 19, 20, 7, 21, 2, 8, 24, 9, 25, 3, 12, 13, 29]
      expect(cards().map(titleOf)).toEqual(order.map((n) => (n === 0 ? 'Intro root' : `Intro node ${n}`)))

      press('ArrowDown')
      expect(focusedTitle()).toBe('Intro node 1')
      // → skips the folded Intro node 5 to the first visible child.
      press('ArrowRight')
      expect(focusedTitle()).toBe('Intro node 6')
      press('ArrowDown')
      expect(focusedTitle()).toBe('Intro node 19')
      press('ArrowRight')
      expect(focusedTitle()).toBe('Intro node 19')
      press('ArrowLeft')
      expect(focusedTitle()).toBe('Intro node 6')
      press('ArrowUp')
      expect(focusedTitle()).toBe('Intro node 1')
      press('End')
      expect(focusedTitle()).toBe('Intro node 29')
      press('ArrowDown')
      expect(focusedTitle()).toBe('Intro node 29')
      press('ArrowUp')
      expect(focusedTitle()).toBe('Intro node 13')
      press('Home')
      expect(focusedTitle()).toBe('Intro root')
      press('ArrowLeft')
      press('ArrowUp')
      expect(focusedTitle()).toBe('Intro root')

      // The tab stop moves with focus; focusing never opens.
      press('ArrowDown')
      expect(tabStopItems()).toEqual([card('Intro node 1')])
      expect(store.getState().appShell.openNodeId).toBeNull()
      expect(cards().every((item) => item.getAttribute('aria-selected') === 'false')).toBe(true)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Tab from the focused card reaches its own controls and then leaves the tree', async () => {
      const { container } = renderTree(POPULATED)
      const start = await findCard('Intro root')
      act(() => start.focus())
      press('ArrowDown')
      const focused = card('Intro node 1')

      const stops = tabStops(document.body)
      const at = stops.indexOf(focused)
      expect(stops.slice(at, at + 4)).toEqual([
        focused,
        within(focused).getByRole('button', { name: 'Open Intro node 1' }),
        within(focused).getByRole('button', { name: 'Options for Intro node 1' }),
        within(focused).getByRole('button', { name: '1 folded node' }),
      ])
      // Nothing after the card's last control is in the tree, so the next Tab leaves it;
      // nothing before the card is either, so Shift+Tab from the card leaves it too.
      expect(stops.slice(at + 4).some((stop) => tree().contains(stop))).toBe(false)
      expect(stops.slice(0, at).some((stop) => tree().contains(stop))).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Enter opens the focused card; arrows on a card’s own buttons do not move between cards', async () => {
      const { container, store } = renderTree(POPULATED)
      const start = await findCard('Intro root')
      act(() => start.focus())
      press('ArrowDown')
      press('ArrowDown')
      expect(focusedTitle()).toBe('Intro node 6')
      expect(store.getState().appShell.openNodeId).toBeNull()

      press('Enter')

      expect(store.getState().appShell.openNodeId).toBe('p6')
      expect((await screen.findByRole('region', { name: 'Conversation (stub)' })).textContent).toBe('Intro node 6')
      expect(document.activeElement).toBe(card('Intro node 6'))
      expect(cards().filter((item) => item.getAttribute('aria-selected') === 'true')).toEqual([card('Intro node 6')])

      const open = within(card('Intro node 6')).getByRole('button', { name: 'Open Intro node 6' })
      act(() => open.focus())
      press('ArrowDown')
      press('Enter')
      expect(document.activeElement).toBe(open)
      expect(store.getState().appShell.openNodeId).toBe('p6')

      // A13f: Options is a menu button, so ArrowDown opens its own menu (focus on Fold), not another card.
      const options = within(card('Intro node 6')).getByRole('button', { name: 'Options for Intro node 6' })
      act(() => options.focus())
      press('ArrowDown')
      expect(document.activeElement).toBe(within(optionsMenu('Intro node 6')).getByRole('menuitem', { name: 'Fold' }))
      press('Escape')
      await waitFor(() => expect(document.activeElement).toBe(options))
      expect(store.getState().appShell.openNodeId).toBe('p6')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('treeitems carry level and selection but never aria-expanded: fold is not collapse', async () => {
      const { container } = renderTree(POPULATED)
      await findCard('Intro root')

      expect(cards().every((item) => !item.hasAttribute('aria-expanded'))).toBe(true)
      expect(cards().every((item) => item.hasAttribute('aria-level') && item.hasAttribute('aria-selected'))).toBe(true)
      // The only aria-expanded in the tree is a button's own popup state: Options and the folded count.
      const expandable = Array.from(tree().querySelectorAll('[aria-expanded]'))
      expect(expandable.length).toBeGreaterThan(0)
      expect(expandable.every((element) => element.tagName === 'BUTTON')).toBe(true)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('no expand or collapse keys: Right, Left, *, + and - fold, unfold and open nothing (A13 7d)', async () => {
      const { store } = renderTree(POPULATED)
      const root = await findCard('Intro root')
      const before = cards().map(titleOf)
      for (const key of ['ArrowRight', 'ArrowLeft', '*', '+', '-']) {
        act(() => root.focus())
        press(key)
        expect(cards().map(titleOf)).toEqual(before)
        expect(within(card('Intro root')).getByRole('button', { name: '1 folded node' })).toBeTruthy()
        expect(store.getState().appShell.openNodeId).toBeNull()
      }
    })

    it('an open from the Outline moves the tab stop without taking focus; a canvas open marks the Outline row', async () => {
      const { container, store } = renderWithProviders(
        <>
          <nav aria-label="Outline">
            <WorkspaceOutline />
          </nav>
          <DiscussionTreeView />
        </>,
        {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED }),
        },
      )
      await findCard('Intro root')
      const outline = screen.getByRole('navigation', { name: 'Outline' })
      const row = await within(outline).findByRole('button', { name: /^Intro node 6\b/ })

      // Focus a card first, so the tab stop has somewhere else to move from.
      act(() => card('Intro node 1').focus())
      expect(tabStopItems()).toEqual([card('Intro node 1')])
      act(() => row.focus())
      fireEvent.click(row)

      expect(store.getState().appShell.openNodeId).toBe('p6')
      expect(card('Intro node 6').getAttribute('aria-selected')).toBe('true')
      expect(tabStopItems()).toEqual([card('Intro node 6')])
      expect(document.activeElement).toBe(row)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(within(card('Intro node 2')).getByRole('button', { name: 'Open Intro node 2' }))

      expect(within(outline).getByRole('button', { name: /^Intro node 2\b/ }).getAttribute('aria-current')).toBe('true')
      expect(row.hasAttribute('aria-current')).toBe(false)
      expect(tabStopItems()).toEqual([card('Intro node 2')])
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Fold sends focus to the parent card; Unfold sends it to the restored card', async () => {
      const { container } = renderTree(WIDE)
      const start = await findCard('Wide root')
      act(() => start.focus())
      press('ArrowDown')
      expect(focusedTitle()).toBe('Wide child 1')

      openOptions('Wide child 1')
      fireEvent.click(within(optionsMenu('Wide child 1')).getByRole('menuitem', { name: 'Fold' }))

      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())
      expect(document.activeElement).toBe(card('Wide root'))
      expect(tabStopItems()).toEqual([card('Wide root')])
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.keyDown(within(card('Wide root')).getByRole('button', { name: '1 folded node' }), { key: 'Enter' })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Unfold Wide child 1' }))

      // The unfold runs once the menu has closed (review M2).
      await waitFor(() => expect(document.activeElement).toBe(card('Wide child 1')))
      // The menu's close leaves focus on the restored card (the chip is gone).
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(document.activeElement).toBe(card('Wide child 1'))
      expect(tabStopItems()).toEqual([card('Wide child 1')])
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Unfold with other nodes still folded sends focus to the restored card, never the body (A13f)', async () => {
      const { container } = renderTree(FOLDED)
      await findCard('Folded root')

      fireEvent.keyDown(within(card('Folded root')).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })
      // Review M2: focus must never land inside the tree while the modal menu still aria-hides it.
      const hiddenFocus: string[] = []
      const onFocusIn = (event: FocusEvent) => {
        const target = event.target as Element
        if (target.closest('[aria-hidden="true"]')) hiddenFocus.push(target.getAttribute('aria-label') ?? target.tagName)
      }
      document.addEventListener('focusin', onFocusIn)
      fireEvent.click(screen.getByRole('menuitem', { name: 'Unfold Closed child' }))

      // The chip stays (one node is still folded), so the menu's close must not take focus back.
      await waitFor(() => expect(document.activeElement).toBe(card('Closed child')))
      await new Promise((resolve) => setTimeout(resolve, 10))
      document.removeEventListener('focusin', onFocusIn)
      expect(document.activeElement).toBe(card('Closed child'))
      expect(hiddenFocus).toEqual([])
      expect(screen.queryByRole('menu')).toBeNull()
      expect(within(card('Folded root')).getByRole('button', { name: '1 folded node' })).toBeTruthy()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('when the focused card leaves the tree on a refetch, the tab stop falls back to the root', async () => {
      let rows = WIDE
      const { container, queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      const start = await findCard('Wide root')
      act(() => start.focus())
      press('End')
      expect(focusedTitle()).toBe('Wide child 14')

      rows = WIDE.filter((row) => row.id !== 'w14')
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 14' })).toBeNull())
      expect(tabStopItems()).toEqual([card('Wide root')])
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('auto-follow and recenter (A11a/6)', () => {
    const SMOOTH = { block: 'nearest', inline: 'nearest', behavior: 'smooth' }
    const INSTANT = { block: 'nearest', inline: 'nearest', behavior: 'auto' }
    const scrollIntoView = () => Element.prototype.scrollIntoView as jest.Mock
    /** Every scroll request so far: the card it was made on, by title, and its options. */
    const scrollRequests = () =>
      scrollIntoView().mock.contexts.map((element, index) => ({
        title: titleOf(element as Element),
        options: scrollIntoView().mock.calls[index][0] as unknown,
      }))
    const tree = () => within(treeRegion()).getByRole('tree', { name: 'Discussion tree' })
    const recenter = () => within(treeRegion()).queryByRole('button', { name: 'Recenter on open node' })
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key })
    const openFromCanvas = (title: string) =>
      fireEvent.click(within(card(title)).getByRole('button', { name: `Open ${title}` }))
    const foldFromCanvas = (title: string) => {
      openOptions(title)
      fireEvent.click(within(optionsMenu(title)).getByRole('menuitem', { name: 'Fold' }))
    }

    // jsdom has no matchMedia. The shared stub answers wide, so every case here
    // keeps the desktop shell (A12a review, M1); each case says which motion
    // preference the user has.
    let media: MatchMediaControl
    const prefersReducedMotion = (reduce: boolean) => media.setReducedMotion(reduce)

    beforeEach(() => {
      media = installMatchMedia({ wide: true, reducedMotion: false })
    })

    afterEach(() => {
      media.restore()
      jest.restoreAllMocks()
    })

    const renderWithOutline = (rows: NodeRow[]) =>
      renderWithProviders(
        <>
          <nav aria-label="Outline">
            <WorkspaceOutline />
          </nav>
          <DiscussionTreeView />
        </>,
        {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
        },
      )
    const outlineRow = (title: string) =>
      within(screen.getByRole('navigation', { name: 'Outline' })).findByRole('button', {
        name: new RegExp(`^${title}\\b`),
      })

    it('opening from the canvas scrolls the opened card into view at its nearest edge, smoothly', async () => {
      const { container } = renderTree(WIDE)
      await findCard('Wide child 14')
      expect(scrollRequests()).toEqual([])

      openFromCanvas('Wide child 12')

      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Wide child 12', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('with reduced motion preferred the scroll is instant', async () => {
      prefersReducedMotion(true)
      const { container } = renderTree(WIDE)
      await findCard('Wide child 14')

      openFromCanvas('Wide child 12')

      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Wide child 12', options: INSTANT }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('opening from the Outline scrolls the card into view', async () => {
      const { container, store } = renderWithOutline(POPULATED)
      await findCard('Intro root')

      fireEvent.click(await outlineRow('Intro node 19'))

      expect(store.getState().appShell.openNodeId).toBe('p19')
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Intro node 19', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('arrow keys scroll each newly focused card into view, and focus itself does not scroll', async () => {
      const { container } = renderTree(POPULATED)
      const start = await findCard('Intro root')
      act(() => start.focus())
      const focus = jest.spyOn(HTMLElement.prototype, 'focus')

      press('ArrowDown')
      press('End')

      expect(scrollRequests()).toEqual([
        { title: 'Intro node 1', options: SMOOTH },
        { title: 'Intro node 29', options: SMOOTH },
      ])
      // The scroll owns the movement, so moving focus asks the browser not to jump first.
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
      expect(document.activeElement).toBe(card('Intro node 29'))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Enter on the focused card opens it and scrolls it into view', async () => {
      const { container, store } = renderTree(POPULATED)
      const start = await findCard('Intro root')
      act(() => start.focus())
      press('ArrowDown')
      scrollIntoView().mockClear()

      press('Enter')

      expect(store.getState().appShell.openNodeId).toBe('p1')
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Intro node 1', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('nothing new to follow makes no scroll request: refetches, a menu, the same open again', async () => {
      let rows = WIDE
      const { container, queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromCanvas('Wide child 3')
      await waitFor(() => expect(scrollRequests()).toHaveLength(1))

      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      // Even a card that leaves and comes back is not followed twice for one open.
      rows = WIDE.filter((row) => row.id !== 'w3')
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 3' })).toBeNull())
      rows = WIDE
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      await findCard('Wide child 3')
      openOptions('Wide child 5')
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
      openFromCanvas('Wide child 3')

      expect(scrollRequests()).toHaveLength(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    // The Outline lists only live nodes and ignores the canvas's folds, so what it
    // opens can be hidden only by the user's own fold; other sources (Back to
    // parent, a new branch) can also open a node that is folded by default.
    it('an Outline open of a node the user folded unfolds it, then scrolls to it; the unfold stays', async () => {
      const { container } = renderWithOutline(WIDE)
      await findCard('Wide child 12')
      foldFromCanvas('Wide child 12')
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 12' })).toBeNull())
      scrollIntoView().mockClear()

      fireEvent.click(await outlineRow('Wide child 12'))

      expect(await findCard('Wide child 12')).toBeTruthy()
      expect(within(card('Wide root')).queryByRole('button', { name: /^\d+ folded nodes?$/ })).toBeNull()
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Wide child 12', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)

      // The unfold is an explicit one, as if chosen from the folded menu: it outlives the open.
      fireEvent.click(await outlineRow('Wide child 2'))
      await waitFor(() => expect(scrollRequests()).toHaveLength(2))
      expect(card('Wide child 12')).toBeTruthy()
    })

    it('an Outline open of a node under a folded ancestor unfolds only that ancestor, then scrolls', async () => {
      const { container } = renderWithOutline(POPULATED)
      await findCard('Intro node 19')
      foldFromCanvas('Intro node 1')
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Intro node 19' })).toBeNull())
      scrollIntoView().mockClear()

      // Intro node 19 sits under node 6, under the folded node 1.
      fireEvent.click(await outlineRow('Intro node 19'))

      expect(await findCard('Intro node 19')).toBeTruthy()
      expect(card('Intro node 1')).toBeTruthy()
      expect(card('Intro node 6')).toBeTruthy()
      // Only the path opens: node 1's Deferred child keeps its default fold.
      expect(within(treeRegion()).queryByRole('treeitem', { name: 'Intro node 5' })).toBeNull()
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Intro node 19', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('an open of a node folded by default — Closed — unfolds it, then scrolls to it', async () => {
      const { container, store } = renderTree(FOLDED)
      const root = await findCard('Folded root')
      expect(within(treeRegion()).queryByRole('treeitem', { name: 'Closed child' })).toBeNull()

      // Any source writes the open node to the store; this one stands for them all.
      act(() => {
        store.dispatch(setOpenNodeId('f2'))
      })

      expect(await findCard('Closed child')).toBeTruthy()
      expect(within(root).getByRole('button', { name: '1 folded node' })).toBeTruthy()
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Closed child', options: SMOOTH }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a new branch the tree does not hold yet scrolls only once a refetch delivers it', async () => {
      let rows = WIDE
      const { container, queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromCanvas('Wide child 3')
      fireEvent.click(await screen.findByRole('button', { name: 'Stub: branch created' }))
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Wide child 3', options: SMOOTH }]))

      // Opened, but not in the tree: nothing to scroll to, and nowhere else is scrolled.
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      expect(scrollRequests()).toHaveLength(1)

      rows = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      await findCard('New branch')
      await waitFor(() => expect(scrollRequests()).toHaveLength(2))
      expect(scrollRequests()[1]).toEqual({ title: 'New branch', options: SMOOTH })
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('a new branch that arrives folded is unfolded when it arrives, then scrolled to', async () => {
      let rows = WIDE
      const { queryClient } = renderTree(
        WIDE,
        trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }),
      )
      await findCard('Wide child 3')
      openFromCanvas('Wide child 3')
      fireEvent.click(await screen.findByRole('button', { name: 'Stub: branch created' }))

      rows = [
        ...WIDE,
        nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'Closed branch', status: 'closed', at: 99 }),
      ]
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))

      expect(await findCard('Closed branch')).toBeTruthy()
      await waitFor(() => expect(scrollRequests().slice(-1)).toEqual([{ title: 'Closed branch', options: SMOOTH }]))
    })

    it('Recenter: absent with nothing open; a named control outside the tree that scrolls to the open card', async () => {
      const { container, store } = renderTree(WIDE)
      await findCard('Wide child 14')
      expect(recenter()).toBeNull()

      openFromCanvas('Wide child 12')
      await waitFor(() => expect(scrollRequests()).toHaveLength(1))

      const button = recenter() as HTMLButtonElement
      expect(button).toBeTruthy()
      expect(button.textContent).toBe('Recenter')
      expect(button.disabled).toBe(false)
      // In the tree region, but its own tab stop: not one of the tree's children.
      expect(tree().contains(button)).toBe(false)
      expect(tabStops(document.body)).toContain(button)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(button)

      await waitFor(() => expect(scrollRequests()).toHaveLength(2))
      expect(scrollRequests()[1]).toEqual({ title: 'Wide child 12', options: SMOOTH })

      act(() => {
        store.dispatch(setOpenNodeId(null))
      })
      expect(recenter()).toBeNull()
    })

    it('Recenter brings back an open card the user has since folded away', async () => {
      prefersReducedMotion(true)
      const { container } = renderTree(WIDE)
      await findCard('Wide child 12')
      openFromCanvas('Wide child 12')
      foldFromCanvas('Wide child 12')
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 12' })).toBeNull())
      scrollIntoView().mockClear()

      fireEvent.click(recenter() as HTMLButtonElement)

      expect(await findCard('Wide child 12')).toBeTruthy()
      await waitFor(() => expect(scrollRequests()).toEqual([{ title: 'Wide child 12', options: INSTANT }]))
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('zoom (FA-05)', () => {
    const zoomGroup = () => within(treeRegion()).getByRole('group', { name: 'Tree zoom' })
    const zoomButton = (name: string) => within(zoomGroup()).getByRole('button', { name })
    const zoomLevel = () => within(zoomGroup()).getByRole('status').textContent
    const zoomLayer = () => within(treeRegion()).getByTestId('tree-zoom-layer')
    const scrollArea = () =>
      screen.getByRole('region', { name: 'Discussion tree view' }).querySelector<HTMLElement>('.overflow-auto')!
    const sizeCanvas = (width: number, height: number) => {
      Object.defineProperty(scrollArea(), 'clientWidth', { value: width, configurable: true })
      Object.defineProperty(scrollArea(), 'clientHeight', { value: height, configurable: true })
    }

    it('labelled controls outside the tree step the canvas scale, and say the level', async () => {
      const { container } = renderTree(POPULATED)
      await findCard('Intro root')
      const tree = within(treeRegion()).getByRole('tree', { name: 'Discussion tree' })

      expect(zoomLevel()).toBe('100%')
      expect(zoomLayer().style.transform).toBe('')
      for (const name of ['Zoom out', 'Zoom in', 'Fit tree to view']) {
        const button = zoomButton(name)
        // Its own tab stops, not part of the tree's one.
        expect(tree.contains(button)).toBe(false)
        expect(tabStops(document.body)).toContain(button)
      }

      fireEvent.click(zoomButton('Zoom out'))
      expect(zoomLevel()).toBe('80%')
      expect(zoomLayer().style.transform).toBe('scale(0.8)')
      // The scrolled box takes the scaled size, so the scroll range matches what is drawn.
      const box = zoomLayer().parentElement!
      expect(parseFloat(box.style.width)).toBeCloseTo(parseFloat(zoomLayer().style.width) * 0.8)

      fireEvent.click(zoomButton('Zoom in'))
      expect(zoomLevel()).toBe('100%')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('at the last step the button stays focused and says it is unavailable', async () => {
      renderTree(POPULATED)
      await findCard('Intro root')
      const zoomOut = zoomButton('Zoom out')
      act(() => zoomOut.focus())

      for (let press = 0; press < 10; press += 1) fireEvent.click(zoomOut)

      expect(zoomLevel()).toBe('40%')
      expect(zoomOut.getAttribute('aria-disabled')).toBe('true')
      expect(document.activeElement).toBe(zoomOut)
      expect(zoomButton('Zoom in').getAttribute('aria-disabled')).toBeNull()
    })

    it('Fit scales a tree wider than the canvas down until all of it shows', async () => {
      renderTree(POPULATED)
      await findCard('Intro root')
      const layoutWidth = parseFloat(zoomLayer().style.width)
      const layoutHeight = parseFloat(zoomLayer().style.height)
      // Narrower than the intro-shaped tree's four columns.
      sizeCanvas(700, 3000)

      fireEvent.click(zoomButton('Fit tree to view'))

      const fitted = parseFloat(zoomLayer().style.transform.replace(/[^\d.]/g, ''))
      expect(fitted).toBeLessThan(1)
      expect(layoutWidth * fitted).toBeLessThanOrEqual(700)
      expect(layoutHeight * fitted).toBeLessThanOrEqual(3000)
      expect(zoomLevel()).toBe(`${Math.round(fitted * 100)}%`)
    })

    it('Fit leaves a tree that already fits at 100%', async () => {
      renderTree(POPULATED)
      await findCard('Intro root')
      fireEvent.click(zoomButton('Zoom out'))
      sizeCanvas(5000, 5000)

      fireEvent.click(zoomButton('Fit tree to view'))

      expect(zoomLevel()).toBe('100%')
    })

    it('Fit brings the tree back after panning when the zoom is already the fitted one', async () => {
      renderTree(POPULATED)
      await findCard('Intro root')
      sizeCanvas(700, 3000)
      fireEvent.click(zoomButton('Fit tree to view'))
      const fitted = zoomLevel()
      scrollArea().scrollLeft = 120
      scrollArea().scrollTop = 80

      fireEvent.click(zoomButton('Fit tree to view'))

      expect(zoomLevel()).toBe(fitted)
      expect(scrollArea().scrollLeft).toBe(0)
      expect(scrollArea().scrollTop).toBe(0)
    })
  })

  describe('status key (FA-10)', () => {
    const keyButton = () => within(treeRegion()).getByRole('button', { name: 'Status key' })
    const keyTerms = () =>
      within(screen.getByRole('dialog', { name: 'Status key' }))
        .getAllByRole('term')
        .map((term) => term.textContent)

    it('a named button outside the tree opens a key to every chip, and Escape returns to it', async () => {
      const { container } = renderTree(POPULATED)
      await findCard('Intro root')
      const button = keyButton()
      expect(within(treeRegion()).getByRole('tree', { name: 'Discussion tree' }).contains(button)).toBe(false)
      expect(tabStops(document.body)).toContain(button)
      expect(screen.queryByRole('dialog', { name: 'Status key' })).toBeNull()

      fireEvent.click(button)

      // The four chips of the branch loop, and the bare card. Deferred and Closed
      // topics start folded away, so no visible card carries those chips.
      expect(keyTerms()).toEqual(['Exploring', 'Needs Approval', 'Approved', 'Merged', 'No chip'])
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.keyDown(screen.getByRole('dialog', { name: 'Status key' }), { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Status key' })).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(button))
    })

    it('explains a rarer chip once a card on screen carries it', async () => {
      renderTree(FOLDED)
      await findCard('Folded root')
      fireEvent.keyDown(within(card('Folded root')).getByRole('button', { name: '2 folded nodes' }), { key: 'Enter' })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Unfold Closed child' }))
      await findCard('Closed child')

      fireEvent.click(keyButton())

      expect(keyTerms()).toEqual(['Exploring', 'Needs Approval', 'Approved', 'Merged', 'Closed', 'No chip'])
    })
  })

  describe('narrow: one region at a time (A12a)', () => {
    // The shell mirrors the layout mode into the store; this seam has no shell,
    // so each case writes it. jsdom does not apply `inert`, and role queries
    // ignore it, so hiding is read from the attribute: what axe and Tab honour.
    const isHidden = (element: Element) => element.closest('[inert]') !== null
    const panelStub = () => screen.getByRole('region', { name: 'Conversation (stub)' })
    const statusRegion = () => screen.getByRole('status', { name: 'Workspace updates' })
    const recenterButton = () => within(treeRegion()).getByRole('button', { name: 'Recenter on open node' })
    const tabStopsInTree = () => tabStops(document.body).filter((element) => treeRegion().contains(element))
    /** Renders populated, waits for the canvas, then goes narrow: landing with a workspace is the tree. */
    const renderNarrow = async () => {
      const rendered = renderTree(POPULATED)
      await findCard('Intro root')
      act(() => {
        rendered.store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      return rendered
    }
    const openIntroRoot = () => fireEvent.click(within(card('Intro root')).getByRole('button', { name: 'Open Intro root' }))

    it('opening a node shows the conversation; the tree region is inert, the tree view and status are not', async () => {
      const { container, store } = await renderNarrow()
      expect(isHidden(card('Intro root'))).toBe(false)
      expect(store.getState().appShell.region).toBe('tree')

      openIntroRoot()

      expect(await screen.findByRole('region', { name: 'Conversation (stub)' })).toBeTruthy()
      expect(isHidden(panelStub())).toBe(false)
      expect(isHidden(card('Intro root'))).toBe(true)
      expect(isHidden(treeRegion())).toBe(false)
      expect(isHidden(statusRegion())).toBe(false)
      // Tab reaches the conversation and nothing in the hidden tree region.
      expect(tabStopsInTree().filter((element) => element.closest('[role="tree"]'))).toEqual([])
      expect(tabStopsInTree()).toContain(within(screen.getByRole('group', { name: 'Conversation stub controls' })).getByRole('button', { name: 'Stub: confirm branch' }))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('back to the tree keeps the node selected and Recenter in the tree region; the panel is never remounted', async () => {
      const { container, store } = await renderNarrow()
      openIntroRoot()
      await screen.findByRole('region', { name: 'Conversation (stub)' })
      expect(mockPanelMounts).toHaveBeenCalledTimes(1)

      act(() => {
        store.dispatch(showRegion('tree'))
      })
      expect(card('Intro root').getAttribute('aria-selected')).toBe('true')
      expect(isHidden(card('Intro root'))).toBe(false)
      expect(isHidden(recenterButton())).toBe(false)
      expect(isHidden(panelStub())).toBe(true)
      expect(await seriousViolations(container)).toHaveLength(0)

      // Back into the conversation, out to wide and narrow again: still the first mount.
      act(() => {
        store.dispatch(showRegion('conversation'))
      })
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'wide' }))
      })
      expect(isHidden(panelStub())).toBe(false)
      expect(isHidden(card('Intro root'))).toBe(false)
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      expect(isHidden(card('Intro root'))).toBe(true)
      expect(mockPanelMounts).toHaveBeenCalledTimes(1)
    })

    it('the tree-level status region and the tree view are never under inert, in any region', async () => {
      const { store } = await renderNarrow()
      openIntroRoot()
      await screen.findByRole('region', { name: 'Conversation (stub)' })

      for (const region of ['workspaces', 'tree', 'conversation'] as const) {
        act(() => {
          store.dispatch(showRegion(region))
        })
        expect(store.getState().appShell.region).toBe(region)
        expect(isHidden(statusRegion())).toBe(false)
        expect(isHidden(treeRegion())).toBe(false)
        // A13 stage 2: a named landmark only while the tree is on screen, and
        // it is the tree region's own box, not the view that also holds the
        // conversation (review M1).
        expect(screen.queryAllByRole('region', { name: 'Discussion tree view' })).toEqual(
          region === 'tree' ? [treeRegion().querySelector('[data-region="tree"]')] : [],
        )
      }
      // While the list is on screen, both of the view's own regions are hidden.
      act(() => {
        store.dispatch(showRegion('workspaces'))
      })
      expect(isHidden(card('Intro root'))).toBe(true)
      expect(isHidden(panelStub())).toBe(true)
      expect(tabStopsInTree()).toEqual([])
    })

    it('a conversation the tree does not have shows a way back instead of a blank region', async () => {
      const { container, store } = await renderNarrow()

      act(() => {
        store.dispatch(setOpenNodeId('not-in-this-tree'))
      })

      const body = await screen.findByText('This conversation isn’t available.')
      expect(isHidden(body)).toBe(false)
      expect(isHidden(card('Intro root'))).toBe(true)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(within(body.parentElement as HTMLElement).getByRole('button', { name: 'Tree' }))
      expect(store.getState().appShell.region).toBe('tree')
      expect(isHidden(card('Intro root'))).toBe(false)
      expect(isHidden(body)).toBe(true)
    })

    it('at wide the same missing conversation renders nothing in its place', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro root')
      act(() => {
        store.dispatch(setOpenNodeId('not-in-this-tree'))
      })
      expect(screen.queryByText('This conversation isn’t available.')).toBeNull()
    })

    it('the tree view’s own h1 is the workspace name at wide only', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro root')
      expect(within(treeRegion()).getByRole('heading', { level: 1, name: WORKSPACE.title })).toBeTruthy()
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      // The region bar holds it at narrow (WorkspaceLayout's suite).
      expect(within(treeRegion()).queryByRole('heading', { level: 1 })).toBeNull()
    })

    it('with no workspaces the welcome is the tree region, hidden while the list is on screen', async () => {
      const { container, store } = renderWithProviders(<DiscussionTreeView />, {
        authStatus: 'authenticated',
        fetchImpl: trpcFetch({ workspacesList: () => [] }),
      })
      const heading = await screen.findByRole('heading', { level: 1 })
      // Landing while the list loads is the list (its skeleton); once it is empty, the welcome.
      await waitFor(() => expect(store.getState().appShell.isWorkspacesLoading).toBe(false))
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      expect(isHidden(heading)).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)

      act(() => {
        store.dispatch(showRegion('workspaces'))
      })
      expect(isHidden(heading)).toBe(true)
      expect(tabStops(container)).toEqual([])
    })
  })

  describe('narrow: focus after every region move (A12a/3)', () => {
    // jsdom does not refuse focus inside `inert` (review M6), so each case also
    // checks the focused element is outside every inert container; Playwright
    // proves the browser's ordering against `inert`.
    const panelStub = () => screen.getByRole('region', { name: 'Conversation (stub)' })
    const scrollIntoView = () => Element.prototype.scrollIntoView as jest.Mock
    const scrolledTitles = () => scrollIntoView().mock.contexts.map((element) => titleOf(element as Element))
    const expectFocusOn = (element: Element) => {
      expect(document.activeElement).toBe(element)
      expect(element.closest('[inert]')).toBeNull()
    }
    const goNarrow = (store: { dispatch: (action: ReturnType<typeof setLayoutMode>) => unknown }) =>
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
    const show = (store: { dispatch: (action: ReturnType<typeof showRegion>) => unknown }, region: 'workspaces' | 'tree' | 'conversation') =>
      act(() => {
        store.dispatch(showRegion(region))
      })
    const renderNarrowWithOutline = async () => {
      const rendered = renderWithProviders(
        <>
          <nav aria-label="Outline">
            <WorkspaceOutline />
          </nav>
          <DiscussionTreeView />
        </>,
        {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED }),
        },
      )
      await findCard('Intro root')
      goNarrow(rendered.store)
      return rendered
    }
    const outlineRow = (title: string) =>
      within(screen.getByRole('navigation', { name: 'Outline' })).findByRole('button', {
        name: new RegExp(`^${title}\\b`),
      })

    it('an open from the tree focuses the conversation; ‹ Tree focuses the open card and follows it', async () => {
      const { container, store } = renderTree(POPULATED)
      await findCard('Intro node 2')
      goNarrow(store)
      const open = within(card('Intro node 2')).getByRole('button', { name: 'Open Intro node 2' })
      act(() => open.focus())

      fireEvent.click(open)

      await waitFor(() => expectFocusOn(panelStub()))
      expect(await seriousViolations(container)).toHaveLength(0)

      scrollIntoView().mockClear()
      show(store, 'tree')

      expectFocusOn(card('Intro node 2'))
      expect(card('Intro node 2').getAttribute('aria-selected')).toBe('true')
      await waitFor(() => expect(scrolledTitles()).toEqual(['Intro node 2']))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Conversation › for the node already open moves focus back into it (M2)', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro root')
      goNarrow(store)
      fireEvent.click(within(card('Intro root')).getByRole('button', { name: 'Open Intro root' }))
      await waitFor(() => expectFocusOn(panelStub()))
      show(store, 'tree')
      expectFocusOn(card('Intro root'))

      show(store, 'conversation')

      await waitFor(() => expectFocusOn(panelStub()))
      expect(mockPanelMounts).toHaveBeenCalledTimes(1)
    })

    it('an Outline re-open of the node already open moves focus into its conversation (M2)', async () => {
      const { container, store } = await renderNarrowWithOutline()
      const row = await outlineRow('Intro node 6')
      act(() => row.focus())
      fireEvent.click(row)
      await waitFor(() => expectFocusOn(panelStub()))

      // The user goes to the list, where the Outline is, and opens the same node again.
      show(store, 'workspaces')
      act(() => row.focus())
      fireEvent.click(row)

      expect(store.getState().appShell.openNodeId).toBe('p6')
      expect(store.getState().appShell.region).toBe('conversation')
      await waitFor(() => expectFocusOn(panelStub()))
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('Close returns focus to the tree’s tab stop', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro node 3')
      goNarrow(store)
      fireEvent.click(within(card('Intro node 3')).getByRole('button', { name: 'Open Intro node 3' }))
      await waitFor(() => expectFocusOn(panelStub()))

      // The header's Close: the panel goes, and with it the control that had focus.
      act(() => {
        store.dispatch(setOpenNodeId(null))
      })

      expect(store.getState().appShell.region).toBe('tree')
      expectFocusOn(card('Intro node 3'))
      expect(card('Intro node 3').tabIndex).toBe(0)
    })

    it('a conversation the tree does not have focuses its way back', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro root')
      goNarrow(store)

      act(() => {
        store.dispatch(setOpenNodeId('not-in-this-tree'))
      })

      const body = await screen.findByText('This conversation isn’t available.')
      expectFocusOn(within(body.parentElement as HTMLElement).getByRole('button', { name: 'Tree' }))
    })

    it('a resize below lg that hides the focused control moves focus into the region on screen', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro node 1')
      fireEvent.click(within(card('Intro node 1')).getByRole('button', { name: 'Open Intro node 1' }))
      await screen.findByRole('region', { name: 'Conversation (stub)' })
      // At wide an open from the tree leaves focus where it was (A11a).
      const open = within(card('Intro node 1')).getByRole('button', { name: 'Open Intro node 1' })
      act(() => open.focus())

      goNarrow(store)

      // A button is not a text entry, so the stored region (the conversation) stands.
      expect(store.getState().appShell.region).toBe('conversation')
      await waitFor(() => expectFocusOn(panelStub()))
    })

    it('a resize below lg leaves focus alone when it is still on screen', async () => {
      const { store } = renderTree(POPULATED)
      await findCard('Intro node 1')
      fireEvent.click(within(card('Intro node 1')).getByRole('button', { name: 'Open Intro node 1' }))
      const control = within(await screen.findByRole('group', { name: 'Conversation stub controls' })).getByRole('button', {
        name: 'Stub: confirm branch',
      })
      act(() => control.focus())

      goNarrow(store)

      expect(store.getState().appShell.region).toBe('conversation')
      expectFocusOn(control)
    })

    it('a move into the conversation from the guide strip leaves focus with the guide (C12)', async () => {
      // The shell's two rows: the strip (A09's guide) and the region row, as WorkspaceLayout mounts them.
      const rendered = renderWithProviders(
        <main aria-label="Workspace">
          <section aria-label="Guide">
            <button type="button" onClick={() => rendered.store.dispatch(setOpenNodeId('p2'))}>
              Open main topic
            </button>
          </section>
          <div data-region-row="">
            <DiscussionTreeView />
          </div>
        </main>,
        {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED }),
        },
      )
      await findCard('Intro node 2')
      goNarrow(rendered.store)
      const guideAction = screen.getByRole('button', { name: 'Open main topic' })
      act(() => guideAction.focus())

      fireEvent.click(guideAction)

      expect(rendered.store.getState().appShell.region).toBe('conversation')
      await screen.findByRole('region', { name: 'Conversation (stub)' })
      // The panel's request would land on the next commit; give it the chance.
      await act(async () => {})
      expectFocusOn(guideAction)
    })

    it('a resize below lg that removes the focused control moves focus into the conversation (slice 6 defect)', async () => {
      // Through the real layout-mode hook and its query, as the shell mounts it. The
      // control stands in for the panel's resize separator and C1's fullscreen
      // toggle: rendered at wide only, so the change into narrow removes it and focus
      // falls to `body` without ever being inside an `inert` region.
      const media = installMatchMedia({ wide: true })
      const WideOnlyControl = () => (useIsNarrow() ? null : <button type="button">Resize conversation panel</button>)
      const Shell = () => {
        useLayoutMode()
        return (
          <>
            <WideOnlyControl />
            <DiscussionTreeView />
          </>
        )
      }
      try {
        const { store } = renderWithProviders(<Shell />, {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED }),
        })
        await findCard('Intro node 1')
        fireEvent.click(within(card('Intro node 1')).getByRole('button', { name: 'Open Intro node 1' }))
        await screen.findByRole('region', { name: 'Conversation (stub)' })
        const control = screen.getByRole('button', { name: 'Resize conversation panel' })
        act(() => control.focus())

        act(() => media.setWide(false))

        expect(screen.queryByRole('button', { name: 'Resize conversation panel' })).toBeNull()
        expect(store.getState().appShell.region).toBe('conversation')
        await waitFor(() => expectFocusOn(panelStub()))
      } finally {
        media.restore()
      }
    })

    it('a resize below lg from a page with nothing focused leaves focus on body', async () => {
      const media = installMatchMedia({ wide: true })
      const Shell = () => {
        useLayoutMode()
        return <DiscussionTreeView />
      }
      try {
        const { store } = renderWithProviders(<Shell />, {
          authStatus: 'authenticated',
          fetchImpl: trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => POPULATED }),
        })
        await findCard('Intro node 1')
        fireEvent.click(within(card('Intro node 1')).getByRole('button', { name: 'Open Intro node 1' }))
        await screen.findByRole('region', { name: 'Conversation (stub)' })
        act(() => (document.activeElement as HTMLElement | null)?.blur())
        expect(document.activeElement).toBe(document.body)

        act(() => media.setWide(false))

        expect(store.getState().appShell.region).toBe('conversation')
        await act(async () => {})
        expect(document.activeElement).toBe(document.body)
      } finally {
        media.restore()
      }
    })

    it('a change of layout mode closes the tree’s menus', async () => {
      const { store } = renderTree(POPULATED)
      // KB-05: the root has no Options menu, so a child's is used.
      const child = await findCard('Intro node 1')
      const trigger = within(child).getByRole('button', { name: 'Options for Intro node 1' })
      openOptions('Intro node 1')
      expect(optionsMenu('Intro node 1')).toBeTruthy()

      goNarrow(store)

      expect(screen.queryByRole('menu', { name: 'Options for Intro node 1' })).toBeNull()
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    })
  })

  describe('narrow: a branch that lands after the user left (A12a/3, H1)', () => {
    const UNAVAILABLE = 'This conversation isn’t available.'
    afterEach(() => {
      jest.useRealTimers()
    })
    const marks = () => within(treeRegion()).queryAllByText(CREATING_BRANCH)
    const panelStub = () => screen.getByRole('region', { name: 'Conversation (stub)' })
    const withChild = [...WIDE, nodeRow({ id: NEW_CHILD_ID, parent: 'w3', depth: 2, title: 'New branch', at: 99 })]
    /** Renders WIDE, goes narrow, opens Wide child 3 and confirms a branch from it. */
    const confirmFromChild3 = async () => {
      let rows = WIDE
      const rendered = renderTree(WIDE, trpcFetch({ workspacesList: () => [WORKSPACE], nodesByWorkspace: () => rows }))
      await findCard('Wide child 3')
      act(() => {
        rendered.store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      fireEvent.click(within(card('Wide child 3')).getByRole('button', { name: 'Open Wide child 3' }))
      await waitFor(() => expect(document.activeElement).toBe(panelStub()))
      fireEvent.click(screen.getByRole('button', { name: 'Stub: confirm branch' }))
      expect(marks()).toHaveLength(1)
      const childArrives = () => {
        rows = withChild
        return act(() => rendered.queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      }
      return { ...rendered, childArrives }
    }

    it('back in the tree: the branch does not open or take focus, and the mark clears when the child arrives', async () => {
      const { container, store, childArrives } = await confirmFromChild3()
      act(() => {
        store.dispatch(showRegion('tree'))
      })
      const focused = card('Wide child 3')
      expect(document.activeElement).toBe(focused)

      // The success lands, through the hidden panel's callback (R2-14).
      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch created' }))

      expect(store.getState().appShell.openNodeId).toBe('w3')
      expect(store.getState().appShell.region).toBe('tree')
      expect(document.activeElement).toBe(focused)
      expect(within(card('Wide child 3')).getByText(CREATING_BRANCH)).toBeTruthy()

      await childArrives()

      await findCard('New branch')
      expect(marks()).toHaveLength(0)
      expect(card('New branch').getAttribute('aria-selected')).toBe('false')
      expect(store.getState().appShell.openNodeId).toBe('w3')
      expect(document.activeElement).toBe(focused)
      expect(await seriousViolations(container)).toHaveLength(0)

      // Opened later, the child shows its persisted conversation, not the turn's bootstrap overlay.
      fireEvent.click(within(card('New branch')).getByRole('button', { name: 'Open New branch' }))
      expect(mockPanelProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ node: expect.objectContaining({ id: NEW_CHILD_ID }), branchFollowupBootstrap: null }),
      )
    })

    it('in another node’s conversation: the branch does not open', async () => {
      const { store, childArrives } = await confirmFromChild3()
      // The parent's panel callback, as the request captured it.
      const parentProps = mockPanelProps.mock.calls[mockPanelProps.mock.calls.length - 1][0] as {
        onOpenBranchConversation: (nodeId: string, bootstrap: unknown) => void
      }
      act(() => {
        store.dispatch(setOpenNodeId('w5'))
      })
      await waitFor(() => expect(panelStub().textContent).toBe('Wide child 5'))

      act(() =>
        parentProps.onOpenBranchConversation(NEW_CHILD_ID, { turnId: 'turn-1', userFollowupMessageId: null, text: 'Why?', status: 'pending' }),
      )

      expect(store.getState().appShell.openNodeId).toBe('w5')
      expect(store.getState().appShell.region).toBe('conversation')
      await childArrives()
      await findCard('New branch')
      expect(marks()).toHaveLength(0)
      expect(store.getState().appShell.openNodeId).toBe('w5')
    })

    // The branch opens before the refetch brings the child into the tree (A11a). The
    // child is on its way, not missing: no §9 body for those seconds (commit-6 finding).
    it('still in the parent’s conversation: no “isn’t available” body while the child is on its way', async () => {
      const { queryClient, store, childArrives } = await confirmFromChild3()

      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch created' }))

      expect(store.getState().appShell.openNodeId).toBe(NEW_CHILD_ID)
      expect(store.getState().appShell.region).toBe('conversation')
      expect(screen.queryByText(UNAVAILABLE)).toBeNull()
      // A refetch that still lacks the child: the tree is loaded, the child is still awaited.
      await act(() => queryClient.invalidateQueries({ queryKey: [['nodesByWorkspace']] }))
      expect(screen.queryByText(UNAVAILABLE)).toBeNull()

      await childArrives()
      await waitFor(() => expect(panelStub().textContent).toBe('New branch'))
      expect(screen.queryByText(UNAVAILABLE)).toBeNull()
    })

    it(`a branch child that never arrives gets the body once the mark gives up (${BRANCH_PENDING_TIMEOUT_MS / 1000} s)`, async () => {
      const { store } = renderTree(WIDE)
      await findCard('Wide child 3')
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      jest.useFakeTimers()

      fireEvent.click(within(card('Wide child 3')).getByRole('button', { name: 'Open Wide child 3' }))
      fireEvent.click(screen.getByRole('button', { name: 'Stub: confirm branch' }))
      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch created' }))
      expect(store.getState().appShell.openNodeId).toBe(NEW_CHILD_ID)
      expect(screen.queryByText(UNAVAILABLE)).toBeNull()

      act(() => {
        jest.advanceTimersByTime(BRANCH_PENDING_TIMEOUT_MS)
      })
      expect(screen.getByText(UNAVAILABLE)).toBeTruthy()
    })

    it('still in the parent’s conversation: the branch opens and takes focus, as at wide', async () => {
      const { store, childArrives } = await confirmFromChild3()

      fireEvent.click(screen.getByRole('button', { name: 'Stub: branch created' }))

      expect(store.getState().appShell.openNodeId).toBe(NEW_CHILD_ID)
      expect(store.getState().appShell.region).toBe('conversation')
      await childArrives()
      await waitFor(() => expect(panelStub().textContent).toBe('New branch'))
      expect(document.activeElement).toBe(panelStub())
      expect(marks()).toHaveLength(0)
    })
  })

  it('seeded: an unnamed icon button inside the tree turns the scan red', async () => {
    const { container } = renderTree(WIDE)
    await findCard('Wide root')

    const rogue = document.createElement('button')
    rogue.innerHTML = '<svg aria-hidden="true" focusable="false" width="16" height="16"></svg>'
    treeRegion().appendChild(rogue)

    expect(await seriousViolations(container)).not.toHaveLength(0)
  })
})
