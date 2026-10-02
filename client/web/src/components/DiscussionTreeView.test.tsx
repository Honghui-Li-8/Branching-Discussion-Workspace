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
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { DiscussionTreeView } from './DiscussionTreeView'
import { renderWithProviders } from '../testing/renderWithProviders'
import { trpcFetch } from '../testing/trpcFetch'
import { seriousViolations } from '../testing/axe'
import { BRANCH_PENDING_TIMEOUT_MS } from './discussion-tree/hooks/useDiscussionTreeUiState'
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
// prints the parent the view hands the panel for its provenance bar (A11a/8).
const mockPanelProps = jest.fn()
jest.mock('./NodeConversationPanel', () => {
  const { useBranchRequest } = jest.requireActual<typeof import('./discussion-tree/branchRequestContext')>(
    './discussion-tree/branchRequestContext',
  )
  return {
    NodeConversationPanel: (props: {
      node: { title: string }
      onOpenBranchConversation: (nodeId: string, bootstrap: unknown) => void
      parentNode?: { id: string; title: string } | null
    }) => {
      mockPanelProps(props)
      const { branchRequestStarted, branchRequestFailed } = useBranchRequest()
      return (
        <>
          <aside aria-label="Conversation (stub)">{props.node.title}</aside>
          <div role="group" aria-label="Conversation stub controls">
            <p>Parent: {props.parentNode?.title ?? 'no parent'}</p>
            <button type="button" onClick={branchRequestStarted}>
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
            <button type="button" onClick={branchRequestFailed}>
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

const treeRegion = () => screen.getByRole('region', { name: 'Discussion tree view' })
/** Every rendered card: each is a treeitem named by its title. */
const cards = () => within(treeRegion()).queryAllByRole('treeitem')
/** The card whose title is `title`. */
const card = (title: string) => within(treeRegion()).getByRole('treeitem', { name: title })
const findCard = async (title: string) =>
  within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole('treeitem', { name: title })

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

  beforeAll(() => {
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
    Element.prototype.scrollIntoView = originalScrollIntoView
    if (originalResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalResizeObserver)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  })

  beforeEach(() => {
    mockPanelProps.mockClear()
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

    fireEvent.click(within(root).getByRole('button', { name: '2 folded nodes' }))

    expect(within(root).getByRole('button', { name: 'Unfold Closed child' })).toBeTruthy()
    expect(within(root).getByRole('button', { name: 'Unfold Deferred child' })).toBeTruthy()
    expect(within(root).queryByRole('button', { name: 'Unfold Live child' })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('default fold: a Merged child shows without unfolding', async () => {
    const { container } = renderTree(MERGED_CHILD)
    const root = await findCard('Merge root')

    expect(within(treeRegion()).getByRole('treeitem', { name: 'Merged child', description: 'Merged' })).toBeTruthy()
    expect(cards()).toHaveLength(3)
    expect(within(root).queryByRole('button', { name: /folded nodes/ })).toBeNull()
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

    const panel = await screen.findByRole('complementary', { name: 'Conversation (stub)' })
    expect(panel.textContent).toBe('Wide child 3')
    expect(store.getState().appShell.openNodeId).toBe('w3')
    expect(card('Wide child 3').getAttribute('aria-selected')).toBe('true')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('open: double-click stays a shortcut for the Open button', async () => {
    const { container, store } = renderTree(WIDE)
    const child = await findCard('Wide child 3')

    fireEvent.doubleClick(child)

    const panel = await screen.findByRole('complementary', { name: 'Conversation (stub)' })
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
      'Options for Folded root',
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

    fireEvent.click(trigger)

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = within(child).getByRole('menu', { name: 'Options for Wide child 1' })
    const fold = within(menu).getByRole('menuitem', { name: 'Fold' })
    expect((fold as HTMLButtonElement).disabled).toBe(false)
    expect(within(menu).queryByRole('menuitem', { name: 'Collapse' })).toBeNull()
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(fold)

    await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())
    expect(within(card('Wide root')).getByRole('button', { name: '1 folded nodes' })).toBeTruthy()
    expect(cards()).toHaveLength(14)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('fold: the root cannot fold, so its Fold item is disabled', async () => {
    const { container } = renderTree(WIDE)
    const root = await findCard('Wide root')

    fireEvent.click(within(root).getByRole('button', { name: 'Options for Wide root' }))
    const fold = within(root).getByRole('menuitem', { name: 'Fold' })
    expect((fold as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(fold)
    expect(card('Wide root')).toBeTruthy()
    expect(cards()).toHaveLength(15)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('unfold: the folded-children menu names Unfold for the child and choosing it restores the card', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 1')
    fireEvent.click(within(child).getByRole('button', { name: 'Options for Wide child 1' }))
    fireEvent.click(within(child).getByRole('menuitem', { name: 'Fold' }))
    await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: 'Wide child 1' })).toBeNull())

    fireEvent.click(within(card('Wide root')).getByRole('button', { name: '1 folded nodes' }))
    const listed = within(card('Wide root')).getByRole('button', { name: 'Unfold Wide child 1' })
    expect(listed.textContent).toBe('Wide child 1')
    expect(await seriousViolations(container)).toHaveLength(0)

    fireEvent.click(listed)
    expect(await findCard('Wide child 1')).toBeTruthy()
    expect(within(card('Wide root')).queryByRole('button', { name: '1 folded nodes' })).toBeNull()
    expect(cards()).toHaveLength(15)
  })

  it('escape: the Options menu closes and focus returns to its trigger', async () => {
    const { container } = renderTree(WIDE)
    const child = await findCard('Wide child 2')
    const trigger = within(child).getByRole('button', { name: 'Options for Wide child 2' })

    fireEvent.click(trigger)
    // Opening moves focus to the menu's item.
    expect(document.activeElement).toBe(within(child).getByRole('menuitem', { name: 'Fold' }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })

    expect(within(child).queryByRole('menu')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    expect(card('Wide child 2')).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('escape: the folded-children menu closes and focus returns to the folded count', async () => {
    const { container } = renderTree(FOLDED)
    const root = await findCard('Folded root')
    const chip = within(root).getByRole('button', { name: '2 folded nodes' })

    fireEvent.click(chip)
    expect(document.activeElement).toBe(within(root).getByRole('button', { name: 'Unfold Closed child' }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })

    expect(within(root).queryByRole('button', { name: 'Unfold Closed child' })).toBeNull()
    expect(document.activeElement).toBe(chip)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('close: the folded-children menu’s close button also returns focus to the folded count', async () => {
    renderTree(FOLDED)
    const root = await findCard('Folded root')
    const chip = within(root).getByRole('button', { name: '2 folded nodes' })

    fireEvent.click(chip)
    fireEvent.click(within(root).getByRole('button', { name: 'Close folded nodes menu' }))

    expect(within(root).queryByRole('button', { name: 'Unfold Closed child' })).toBeNull()
    expect(document.activeElement).toBe(chip)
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
      expect(screen.queryByRole('complementary', { name: 'Conversation (stub)' })).toBeNull()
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
      expect(await screen.findByRole('complementary', { name: 'Conversation (stub)' })).toBeTruthy()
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

  it('seeded: an unnamed icon button inside the tree turns the scan red', async () => {
    const { container } = renderTree(WIDE)
    await findCard('Wide root')

    const rogue = document.createElement('button')
    rogue.innerHTML = '<svg aria-hidden="true" focusable="false" width="16" height="16"></svg>'
    treeRegion().appendChild(rogue)

    expect(await seriousViolations(container)).not.toHaveLength(0)
  })
})
