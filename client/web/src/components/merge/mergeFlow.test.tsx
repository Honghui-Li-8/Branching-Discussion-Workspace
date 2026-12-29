/**
 * @jest-environment jsdom
 *
 * A11c — the merge-loop seam. The real tree view and the real conversation
 * panel render together through the real provider stack, so a merge started
 * in the panel is seen where the user sees it: the branch's tree pill, the
 * proposal in the thread, the composer. Only the two layers that pull
 * ESM-only packages are stubbed, with the same factories as the
 * conversation-message seam: the annotation layer (@annotorious, @recogito)
 * and the Markdown renderer (react-markdown). `ResizeObserver` and
 * `scrollIntoView` are stubbed as in the tree seam. The server is the
 * stateful fake in `testing/mergeFixtures.ts`, answering through
 * `trpcFetch`, so any procedure can be held or failed. Asserts by role, name,
 * description, text and tRPC calls only; every case ends with the ADR-0004
 * axe scan at the serious/critical threshold.
 */
import type { ReactNode, Ref } from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { DiscussionTreeView } from '../DiscussionTreeView'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { trpcFetch } from '../../testing/trpcFetch'
import { seriousViolations } from '../../testing/axe'
import { PRODUCT_LABELS } from '../guidance/guidanceCopy'
import { setLayoutMode, showRegion } from '../../store/slices/appShellSlice'
import {
  APP_BRANCH,
  BRANCH_ID,
  BRANCH_REPLY_TEXT,
  BRANCH_TITLE,
  INHERITED_PENDING_TEXT,
  INHERITED_PROPOSAL_BRANCH,
  MERGED_BRANCH,
  MERGED_PARENT_BRANCH,
  NESTED_BRANCH,
  ROOT_REPLY_TEXT,
  ROOT_TITLE,
  SEEDED_BRANCH,
  SUB_BRANCH_ID,
  SUB_BRANCH_REPLY_TEXT,
  SUB_BRANCH_TITLE,
  createMergeBackend,
  deterministicConclusion,
  type MergeFixture,
} from '../../testing/mergeFixtures'

jest.setTimeout(30_000)
afterEach(() => {
  cleanup()
})

jest.mock('../conversation/AssistantMessageAnnotations', () => {
  const { useImperativeHandle } = jest.requireActual<typeof import('react')>('react')
  return {
    AssistantMessageAnnotationWrapper: ({
      children,
      wholeReplyRef,
    }: {
      children: ReactNode
      wholeReplyRef?: Ref<{ selectWholeReply: () => void }>
    }) => {
      useImperativeHandle(wholeReplyRef, () => ({ selectWholeReply: () => {} }))
      return <>{children}</>
    },
  }
})

jest.mock('../conversation/ModelMarkdown', () => ({
  ModelMarkdown: ({ content }: { content: string }) => <p>{content}</p>,
}))

// q-a: Approve's consequence is a Radix tooltip. As in the workspace seam,
// floating-ui's two entry points are stubbed: jsdom has no layout to position
// against, and its top-layer probes are pathologically slow there.
jest.mock('@floating-ui/dom', () => ({
  ...jest.requireActual<typeof import('@floating-ui/dom')>('@floating-ui/dom'),
  computePosition: async () => ({ x: 0, y: 0, placement: 'bottom', strategy: 'fixed', middlewareData: {} }),
  autoUpdate: () => () => {},
}))

const MERGE = 'Merge branch back to parent'
const CANCEL_MERGE = 'Cancel merge proposal'
const CONCLUSION = deterministicConclusion(BRANCH_TITLE, BRANCH_REPLY_TEXT)

const treeRegion = () => screen.getByRole('region', { name: 'Discussion tree view' })
const branchCard = () => within(treeRegion()).getByRole('treeitem', { name: BRANCH_TITLE })
/** The branch's treeitem once its description (the status the tree shows) reads `status`. */
const findBranchWithStatus = (status: string) =>
  within(treeRegion()).findByRole('treeitem', { name: BRANCH_TITLE, description: status })
const panel = () => screen.getByRole('region', { name: 'Conversation' })
const callsTo = (calls: string[], procedure: string) => calls.filter((call) => call === procedure).length
/** The pending proposal card: a group the panel focuses when a proposal is ready (S8). */
const proposalCard = () => within(panel()).queryByRole('group', { name: 'Merge proposal' })
const findProposalCard = () => within(panel()).findByRole('group', { name: 'Merge proposal' })
/** The panel's two merge live regions, mounted with it. */
const politeRegion = () => within(panel()).getByRole('status', { name: 'Merge updates' })
const alertRegion = () => within(panel()).getByRole('alert', { name: 'Merge alerts' })
/** The visible status line's text; it is not itself a live region while it shows a merge entry. */
const expectStatusLine = (text: string | RegExp) => {
  const regions = [politeRegion(), alertRegion()]
  const lines = within(panel())
    .getAllByText(text)
    .filter((element) => !regions.includes(element))
  expect(lines).toHaveLength(1)
  expect(lines[0].closest('[role="status"], [role="alert"], [aria-live]')).toBeNull()
}
const sendMessage = (text: string) => {
  const composer = within(panel()).getByRole('textbox', { name: 'Message' })
  fireEvent.change(composer, { target: { value: text } })
  fireEvent.keyDown(composer, { key: 'Enter' })
}
/** Marks the branch merged on the server only, as if it was merged from another tab. */
const mergeElsewhere = (backend: ReturnType<typeof createMergeBackend>) => {
  const branch = backend.state.nodes.find((node) => node.id === BRANCH_ID)
  if (branch) branch.status = 'merged'
}

const APPROVE = 'Approve and bring back'
/** The merged branch's status line (VP-01): what is blocked and what is not. */
const MERGED_BANNER = 'This branch has been merged. No new messages here; you can still branch from a reply.'
const CONSEQUENCE = `Approving adds this conclusion to "${ROOT_TITLE}". This branch then takes no new messages; you can still branch from its replies.`

/** The branch's pending proposal on the fake server, for a test to change behind the client's back. */
const pendingOnServer = (backend: ReturnType<typeof createMergeBackend>) => {
  const row = backend.state.messagesByNode[BRANCH_ID].find((message) => message.metadata?.mergeStatus === 'pending')
  if (!row?.metadata) throw new Error('no pending proposal on the fake server')
  return row.metadata
}
const setBranchStatus = (backend: ReturnType<typeof createMergeBackend>, status: 'needs_approval' | 'exploring' | 'merged') => {
  const branch = backend.state.nodes.find((node) => node.id === BRANCH_ID)
  if (branch) branch.status = status
}

const COPY = {
  proposalChanged: 'This proposal changed. Showing the current state.',
  noBranchOrigin: "This branch has no recorded branch point, so it can't be merged.",
  approveFailed: "Couldn't approve. Try again.",
  reviseFailed: "Couldn't revise. Try again.",
  emptyConclusion: 'Conclusion cannot be empty.',
  emptyRevision: 'Write what should be changed first.',
  generationFailed: "Couldn't generate a proposal. Try again.",
  cancelFailed: "Couldn't cancel the merge. Try again.",
  alreadyMerged: 'This branch was already merged.',
  sendBlockedGenerating: 'A merge proposal is being generated. Wait for it to finish.',
}


/** `prepare` edits the fake server's data before anything is fetched. */
const renderLoop = (fixture: MergeFixture, prepare?: (backend: ReturnType<typeof createMergeBackend>) => void) => {
  const backend = createMergeBackend(fixture)
  prepare?.(backend)
  const calls: string[] = []
  const rendered = renderWithProviders(<DiscussionTreeView />, {
    authStatus: 'authenticated',
    fetchImpl: trpcFetch(backend.handlers, calls),
  })
  /** Activates a node's Open control in the tree. */
  const clickOpen = async (title: string) => {
    const card = await within(await screen.findByRole('region', { name: 'Discussion tree view' })).findByRole(
      'treeitem',
      { name: title },
    )
    fireEvent.click(within(card).getByRole('button', { name: `Open ${title}` }))
  }
  /** Waits for every query to settle, so no late answer lands after the case ends. */
  const settled = () => waitFor(() => expect(rendered.queryClient.isFetching()).toBe(0))
  /**
   * Opens a node with its Open control and waits for the real panel to show
   * its reply, then for every query to settle.
   */
  const openNode = async (title: string, replyText: string) => {
    await clickOpen(title)
    // The reply shows in the thread and, quoted, in the header.
    expect(await within(panel()).findAllByText(replyText)).not.toHaveLength(0)
    await settled()
  }
  /**
   * Opens the branch. On the mergeable fixture it also waits for Merge to be
   * enabled, so a case that clicks it next fails here, naming the cause,
   * rather than as a timeout on what the click should have done (A11c review L2).
   */
  const openBranch = async () => {
    await openNode(BRANCH_TITLE, BRANCH_REPLY_TEXT)
    if (fixture === APP_BRANCH) {
      await waitFor(() => expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false))
    }
  }
  /** Opens the branch and starts a merge, returning the pending proposal card once the flow settles. */
  const proposeMerge = async () => {
    await openBranch()
    fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
    const card = await findProposalCard()
    await waitFor(() => expect(document.activeElement).toBe(card))
    await settled()
    return card
  }
  return { backend, calls, clickOpen, settled, openNode, openBranch, proposeMerge, ...rendered }
}

/** Merge is rendered but refuses activation, stays focusable and says why. */
const expectMergeDisabled = (reason: string) => {
  const merge = within(panel()).getByRole('button', { name: MERGE, description: reason })
  expect(merge.getAttribute('aria-disabled')).toBe('true')
  expect(merge.hasAttribute('disabled')).toBe(false)
  return merge
}

describe('merge-loop seam (A11c)', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView
  const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')

  beforeAll(() => {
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

  it('opens the real panel for an app-created branch, with Merge offered', async () => {
    const { container, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()

    expect(within(panel()).getByRole('button', { name: MERGE })).toBeTruthy()
    expect(within(panel()).getByRole('textbox', { name: 'Message' })).toBeTruthy()
    expect(await findBranchWithStatus('Open')).toBe(branchCard())
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('Merge: the branch reads Needs Approval in the tree and the proposal appears', async () => {
    const { container, calls, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()

    fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

    expect(await findBranchWithStatus('Needs Approval')).toBe(branchCard())
    expect((await findProposalCard())?.textContent).toContain(CONCLUSION)
    expect(within(panel()).getByRole('button', { name: CANCEL_MERGE })).toBeTruthy()
    expect(callsTo(calls, 'initiateNodeMerge')).toBe(1)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('Cancel merge: the branch reads Exploring and the proposal goes', async () => {
    const { container, calls, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()
    fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
    await findBranchWithStatus('Needs Approval')

    fireEvent.click(await within(panel()).findByRole('button', { name: CANCEL_MERGE }))

    expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
    await waitFor(() => expect(proposalCard()).toBeNull())
    // S13 -> S5: focus returns to Merge, and the outcome is announced politely.
    await waitFor(() => expect(document.activeElement).toBe(within(panel()).getByRole('button', { name: MERGE })))
    await waitFor(() => expect(politeRegion().textContent).toBe('Merge cancelled'))
    expectStatusLine('Merge cancelled')
    expect(callsTo(calls, 'cancelMerge')).toBe(1)
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('S7 failed generation: no Needs Approval, no proposal, the composer stays', async () => {
    const { container, backend, calls, openBranch, settled } = renderLoop(APP_BRANCH)
    await openBranch()
    backend.failNext('initiateNodeMerge', 'Assistant generation failed.')
    const messageReads = callsTo(calls, 'messagesByNode')

    fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

    await waitFor(() => expect(politeRegion().textContent).toBe(COPY.generationFailed))
    expectStatusLine(COPY.generationFailed)
    expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false)
    // L5: any initiate error refreshes the conversation, in case the proposal exists.
    await waitFor(() => expect(callsTo(calls, 'messagesByNode')).toBeGreaterThan(messageReads))
    await settled()
    expect(callsTo(calls, 'initiateNodeMerge')).toBe(1)
    expect(within(treeRegion()).queryByRole('treeitem', { description: 'Needs Approval' })).toBeNull()
    expect(branchCard()).toBe(await findBranchWithStatus('Open'))
    expect(proposalCard()).toBeNull()
    expect(within(panel()).getByRole('textbox', { name: 'Message' })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('held initiate: nothing changes until the response is released', async () => {
    const { container, backend, calls, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()
    const held = backend.hold('initiateNodeMerge')

    fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

    expect(await within(panel()).findByText(/^Generating merge proposal/)).toBeTruthy()
    await waitFor(() => expect(callsTo(calls, 'initiateNodeMerge')).toBe(1))
    // S6: busy, readable and still focusable.
    const merge = await within(panel()).findByRole('button', { name: MERGE, busy: true })
    expect(merge.getAttribute('aria-disabled')).toBe('true')
    expect(merge.hasAttribute('disabled')).toBe(false)
    expect(merge.textContent).toBe('Generating…')
    expect(branchCard()).toBe(await findBranchWithStatus('Open'))
    expect(proposalCard()).toBeNull()
    // The start and its counter are visible, never announced.
    expectStatusLine(/^Generating merge proposal/)
    expect(politeRegion().textContent).toBe('')
    expect(alertRegion().textContent).toBe('')
    expect(await seriousViolations(container)).toHaveLength(0)

    held.resolve()

    expect(await findBranchWithStatus('Needs Approval')).toBe(branchCard())
    const card = await findProposalCard()
    expect(card.textContent).toContain(CONCLUSION)
    // S8: focus moves to the card, and "Proposal ready" is announced politely.
    await waitFor(() => expect(document.activeElement).toBe(card))
    await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
    expectStatusLine('Proposal ready')
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('merged branch: the tree reads Merged and the panel is read-only', async () => {
    const { container, openBranch } = renderLoop(MERGED_BRANCH)
    await openBranch()

    expect(await findBranchWithStatus('Merged')).toBe(branchCard())
    expect(within(panel()).queryByRole('button', { name: MERGE })).toBeNull()
    expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
    // VP-01 (D7, A11b item 8): branching from a merged branch stays allowed,
    // so the banner names only what is blocked, new messages, and says so.
    expect(within(panel()).getByText(MERGED_BANNER)).toBeTruthy()
    expect(within(panel()).queryByText(/read-only/)).toBeNull()
    expect(within(panel()).getByText(BRANCH_REPLY_TEXT)).toBeTruthy()
    expect(within(panel()).getByRole('button', { name: 'Branch from this reply' })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  describe('generation and cancel states', () => {
    it('S7 -> S6: activating Merge clears the failure at once', async () => {
      const { container, backend, openBranch } = renderLoop(APP_BRANCH)
      await openBranch()
      backend.failNext('initiateNodeMerge', 'Assistant generation failed.')
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.generationFailed))

      const held = backend.hold('initiateNodeMerge')
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

      expect(within(panel()).queryByText(COPY.generationFailed)).toBeNull()
      expectStatusLine(/^Generating merge proposal/)
      expect(politeRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
      expect(within(panel()).queryByText(COPY.generationFailed)).toBeNull()
    })

    it('S6: a send while generating is refused, assertively', async () => {
      const { container, backend, calls, openBranch } = renderLoop(APP_BRANCH)
      await openBranch()
      const held = backend.hold('initiateNodeMerge')
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await within(panel()).findByRole('button', { name: MERGE, busy: true })

      sendMessage('One more thing')

      await waitFor(() => expect(alertRegion().textContent).toBe(COPY.sendBlockedGenerating))
      expectStatusLine(COPY.sendBlockedGenerating)
      expect(politeRegion().textContent).toBe('')
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      // Once the card shows, the refusal no longer applies, so it leaves the status line.
      await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
      const shown = within(panel()).queryAllByText(COPY.sendBlockedGenerating)
      expect(shown.filter((element) => element !== alertRegion())).toHaveLength(0)
    })

    it('S13: a held cancel is busy and refuses a second activation', async () => {
      const { container, backend, calls, openBranch } = renderLoop(APP_BRANCH)
      await openBranch()
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await findProposalCard()
      const held = backend.hold('cancelMerge')

      const cancel = within(panel()).getByRole('button', { name: CANCEL_MERGE })
      fireEvent.click(cancel)
      fireEvent.click(cancel)

      const busyCancel = await within(panel()).findByRole('button', { name: CANCEL_MERGE, busy: true })
      expect(busyCancel.getAttribute('aria-disabled')).toBe('true')
      expect(busyCancel.hasAttribute('disabled')).toBe(false)
      expect(busyCancel.textContent).toBe('Cancelling…')
      expectStatusLine(/^Cancelling merge/)
      fireEvent.click(busyCancel)
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
      expect(callsTo(calls, 'cancelMerge')).toBe(1)
    })

    it('S14: a failed cancel keeps the proposal, says so, and keeps focus on Cancel merge', async () => {
      const { container, backend, calls, openBranch } = renderLoop(APP_BRANCH)
      await openBranch()
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await findProposalCard()
      backend.failNext('cancelMerge', 'Network error')

      const cancel = within(panel()).getByRole('button', { name: CANCEL_MERGE })
      cancel.focus()
      fireEvent.click(cancel)

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.cancelFailed))
      expectStatusLine(COPY.cancelFailed)
      expect(document.activeElement).toBe(cancel)
      expect(cancel.hasAttribute('aria-disabled')).toBe(false)
      expect(proposalCard()).not.toBeNull()
      expect(branchCard()).toBe(await findBranchWithStatus('Needs Approval'))
      expect(callsTo(calls, 'cancelMerge')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S16 from initiate: merged elsewhere turns the panel read-only', async () => {
      const { container, backend, openBranch, settled } = renderLoop(APP_BRANCH)
      await openBranch()
      mergeElsewhere(backend)

      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.alreadyMerged))
      expect(document.activeElement).toBe(panel())
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(within(panel()).queryByRole('button', { name: MERGE })).toBeNull()
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S16 from cancel: merged elsewhere turns the panel read-only', async () => {
      const { container, backend, openBranch, settled } = renderLoop(APP_BRANCH)
      await openBranch()
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await findProposalCard()
      mergeElsewhere(backend)

      fireEvent.click(within(panel()).getByRole('button', { name: CANCEL_MERGE }))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.alreadyMerged))
      expect(document.activeElement).toBe(panel())
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(within(panel()).queryByRole('button', { name: CANCEL_MERGE })).toBeNull()
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('leaving during a held initiate: nothing pulls focus back or speaks', async () => {
      const { container, backend, openBranch, settled } = renderLoop(APP_BRANCH)
      await openBranch()
      const held = backend.hold('initiateNodeMerge')
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      await within(panel()).findByRole('button', { name: MERGE, busy: true })

      fireEvent.click(within(panel()).getByRole('button', { name: 'Back to parent' }))
      expect(await within(panel()).findAllByText(ROOT_REPLY_TEXT)).not.toHaveLength(0)
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      const rootPanel = panel()

      held.resolve()

      // The proposal still lands: the tree shows it.
      expect(await findBranchWithStatus('Needs Approval')).toBe(branchCard())
      await settled()
      expect(panel()).toBe(rootPanel)
      expect(document.activeElement).toBe(rootPanel)
      expect(proposalCard()).toBeNull()
      expect(politeRegion().textContent).toBe('')
      expect(within(panel()).queryByText('Proposal ready')).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('entry criteria: Merge says when it cannot run, and why', () => {
    it('S1: the root offers no merge controls', async () => {
      const { container, openNode } = renderLoop(APP_BRANCH)
      await openNode(ROOT_TITLE, ROOT_REPLY_TEXT)

      expect(within(panel()).queryByRole('button', { name: MERGE })).toBeNull()
      expect(within(panel()).queryByRole('button', { name: CANCEL_MERGE })).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S2: a branch with no branch point has Merge disabled with the reason', async () => {
      const { container, calls, openBranch } = renderLoop(SEEDED_BRANCH)
      await openBranch()

      const merge = expectMergeDisabled("This branch has no recorded branch point, so it can't be merged.")
      expect(within(panel()).getByText("This branch has no recorded branch point, so it can't be merged.")).toBeTruthy()
      fireEvent.click(merge)
      expect(callsTo(calls, 'initiateNodeMerge')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S3: while the conversation loads, Merge is disabled with "Loading conversation…"', async () => {
      const { container, backend, calls, clickOpen, settled } = renderLoop(APP_BRANCH)
      const held = backend.hold('messagesByNode')
      await clickOpen(BRANCH_TITLE)

      await waitFor(() => expectMergeDisabled('Loading conversation…'))
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      expect(callsTo(calls, 'initiateNodeMerge')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      await waitFor(() => expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false))
      await settled()
    })

    it('S4: while a reply is in flight, Merge waits for it', async () => {
      const { container, backend, calls, openBranch } = renderLoop(APP_BRANCH)
      await openBranch()
      const held = backend.hold('conversationSend')

      sendMessage('What about churn?')

      await waitFor(() => expectMergeDisabled('Available when the reply finishes.'))
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      expect(callsTo(calls, 'initiateNodeMerge')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      held.reject('Send failed.')
      await waitFor(() => expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false))
    })
  })

  describe('proposal card (A11b)', () => {
    const cardButton = (card: HTMLElement, name: string) => within(card).getByRole('button', { name })
    /** Rendered and focusable, but refusing activation: `aria-disabled`, never native `disabled`. */
    const expectWaiting = (element: HTMLElement) => {
      expect(element.getAttribute('aria-disabled')).toBe('true')
      expect(element.hasAttribute('disabled')).toBe(false)
    }
    const cancelMerge = () => within(panel()).getByRole('button', { name: CANCEL_MERGE })

    it('S8: leads with Approve and bring back and states what approving does', async () => {
      const { container, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()

      const actions = within(card).getAllByRole('button')
      expect(actions.map((button) => button.textContent)).toEqual([APPROVE, 'Edit', 'Request revision'])
      // FA-09: the guide names these controls by the same words the card shows.
      expect(actions.map((button) => button.textContent)).toEqual([
        PRODUCT_LABELS.APPROVE,
        PRODUCT_LABELS.EDIT,
        PRODUCT_LABELS.REQUEST_REVISION,
      ])
      for (const button of actions) expect(button.hasAttribute('aria-disabled')).toBe(false)
      expect(within(card).getByRole('button', { name: APPROVE, description: CONSEQUENCE })).toBe(actions[0])
      expect(card.textContent).toContain(CONCLUSION)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    describe('q-a: the consequence is a tooltip on Approve, and a visible line on touch screens', () => {
      /** jsdom has no matchMedia; each case says whether the screen can hover. */
      const screenCanHover = (canHover: boolean) => {
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          writable: true,
          value: (query: string) => ({
            matches: !canHover && query === '(hover: none)',
            media: query,
            onchange: null,
            addListener() {},
            removeListener() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent: () => false,
          }),
        })
      }
      afterEach(() => {
        Reflect.deleteProperty(window, 'matchMedia')
      })
      /** The consequence as text in the card, outside any tooltip. */
      const consequenceLine = (card: HTMLElement) => within(card).getByText(CONSEQUENCE)
      const isShown = (element: HTMLElement) => element.closest('[hidden]') === null

      it('with hover: the line is not shown in the card; Approve is described by it', async () => {
        screenCanHover(true)
        const { container, proposeMerge } = renderLoop(APP_BRANCH)
        const card = await proposeMerge()

        expect(isShown(consequenceLine(card))).toBe(false)
        expect(within(card).getByRole('button', { name: APPROVE, description: CONSEQUENCE })).toBeTruthy()
        expect(screen.queryByRole('tooltip')).toBeNull()
        expect(await seriousViolations(container)).toHaveLength(0)
      })

      it('with hover: hovering Approve shows the consequence as a tooltip', async () => {
        screenCanHover(true)
        const { proposeMerge } = renderLoop(APP_BRANCH)
        const card = await proposeMerge()

        fireEvent.pointerMove(cardButton(card, APPROVE), { pointerType: 'mouse' })

        expect((await screen.findByRole('tooltip')).textContent).toBe(CONSEQUENCE)
      })

      it('with hover: keyboard focus on Approve shows the tooltip, still described by the line', async () => {
        screenCanHover(true)
        const { proposeMerge } = renderLoop(APP_BRANCH)
        const card = await proposeMerge()
        const approve = cardButton(card, APPROVE)

        act(() => approve.focus())

        expect((await screen.findByRole('tooltip')).textContent).toBe(CONSEQUENCE)
        expect(within(card).getByRole('button', { name: APPROVE, description: CONSEQUENCE })).toBe(approve)
      })

      it('touch only (hover: none): the line stays shown in the card, as the description, with no tooltip', async () => {
        screenCanHover(false)
        const { container, proposeMerge } = renderLoop(APP_BRANCH)
        const card = await proposeMerge()
        const approve = cardButton(card, APPROVE)

        expect(isShown(consequenceLine(card))).toBe(true)
        expect(within(card).getByRole('button', { name: APPROVE, description: CONSEQUENCE })).toBe(approve)
        act(() => approve.focus())
        fireEvent.pointerMove(approve, { pointerType: 'mouse' })
        await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
        expect(screen.queryByRole('tooltip')).toBeNull()
        expect(await seriousViolations(container)).toHaveLength(0)
      })
    })

    it('S9: Edit opens a labelled field; empty is invalid and Confirm edit waits; Discard returns to Edit', async () => {
      const { container, calls, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()

      fireEvent.click(cardButton(card, 'Edit'))
      const field = within(card).getByRole<HTMLTextAreaElement>('textbox', { name: 'Edit conclusion' })
      await waitFor(() => expect(document.activeElement).toBe(field))
      expect(field.value).toBe(CONCLUSION)
      expect(field.hasAttribute('aria-invalid')).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.change(field, { target: { value: '   ' } })
      expect(field.getAttribute('aria-invalid')).toBe('true')
      expect(within(card).getByRole('textbox', { name: 'Edit conclusion', description: COPY.emptyConclusion })).toBe(field)
      const confirm = within(card).getByRole('button', { name: 'Confirm edit', description: COPY.emptyConclusion })
      expectWaiting(confirm)
      fireEvent.click(confirm)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(cardButton(card, 'Discard edit'))
      await waitFor(() => expect(document.activeElement).toBe(cardButton(card, 'Edit')))
      expect(card.textContent).toContain(CONCLUSION)
      expect(callsTo(calls, 'reviseMergeProposal')).toBe(0)
    })

    it('S9 -> S11 -> S8: a saved edit is busy meanwhile, then the new proposal takes focus', async () => {
      const { container, backend, calls, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      fireEvent.click(cardButton(card, 'Edit'))
      fireEvent.change(within(card).getByRole('textbox', { name: 'Edit conclusion' }), {
        target: { value: 'Annual plans win on retention.' },
      })
      const held = backend.hold('reviseMergeProposal')

      fireEvent.click(cardButton(card, 'Confirm edit'))

      const saving = await within(card).findByRole('button', { name: 'Saving…', busy: true })
      expectWaiting(saving)
      expectWaiting(cardButton(card, 'Discard edit'))
      // S11: Cancel merge waits too, with no reason of its own.
      expectWaiting(cancelMerge())
      expect(cancelMerge().hasAttribute('aria-describedby')).toBe(false)
      expectStatusLine(/^Saving edit/)
      expect(politeRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()

      await waitFor(() => expect(proposalCard()?.textContent).toContain('Annual plans win on retention.'))
      await waitFor(() => expect(document.activeElement).toBe(proposalCard()))
      await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
      expect(callsTo(calls, 'reviseMergeProposal')).toBe(1)
      expect(cancelMerge().hasAttribute('aria-disabled')).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S10: Request revision opens a labelled field; Submit waits until it says something; Cancel returns to it', async () => {
      const { container, calls, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()

      fireEvent.click(cardButton(card, 'Request revision'))
      const field = within(card).getByRole('textbox', { name: 'What should be changed?' })
      await waitFor(() => expect(document.activeElement).toBe(field))
      expectWaiting(within(card).getByRole('button', { name: 'Submit', description: COPY.emptyRevision }))
      // Enter in the empty field submits the form, which refuses it.
      fireEvent.submit(field)
      expect(callsTo(calls, 'reviseMergeProposal')).toBe(0)
      expect(await seriousViolations(container)).toHaveLength(0)

      fireEvent.click(cardButton(card, 'Cancel'))
      await waitFor(() => expect(document.activeElement).toBe(cardButton(card, 'Request revision')))
      expect(callsTo(calls, 'reviseMergeProposal')).toBe(0)
    })

    it('S10 -> S8: Enter submits the revision, and the revised proposal takes focus', async () => {
      const { container, calls, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      fireEvent.click(cardButton(card, 'Request revision'))
      const field = within(card).getByRole('textbox', { name: 'What should be changed?' })

      fireEvent.change(field, { target: { value: 'Mention churn' } })
      expect(cardButton(card, 'Submit').hasAttribute('aria-disabled')).toBe(false)
      fireEvent.submit(field)

      const revised = deterministicConclusion(BRANCH_TITLE, BRANCH_REPLY_TEXT, 'Mention churn')
      await waitFor(() => expect(proposalCard()?.textContent).toContain(revised))
      await waitFor(() => expect(document.activeElement).toBe(proposalCard()))
      await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
      expect(callsTo(calls, 'reviseMergeProposal')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S11: a held approve is busy, and every other action waits, Cancel merge included', async () => {
      const { container, backend, calls, proposeMerge, settled } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      const held = backend.hold('approveMerge')
      const approve = cardButton(card, APPROVE)
      approve.focus()

      fireEvent.click(approve)

      const approving = await within(card).findByRole('button', { name: 'Approving…', busy: true })
      expect(approving).toBe(approve)
      expect(document.activeElement).toBe(approve)
      expectWaiting(approving)
      expectWaiting(cardButton(card, 'Edit'))
      expectWaiting(cardButton(card, 'Request revision'))
      expectWaiting(cancelMerge())
      fireEvent.click(approving)
      fireEvent.click(cardButton(card, 'Edit'))
      fireEvent.click(cancelMerge())
      expect(within(card).queryByRole('textbox')).toBeNull()
      expectStatusLine(/^Approving merge/)
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()

      // S17: approved, so the parent opens with focus ("resume (A11b)" below looks closer).
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await waitFor(() => expect(within(panel()).getByText('Just brought back')).toBeTruthy())
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      expect(callsTo(calls, 'approveMerge')).toBe(1)
      expect(callsTo(calls, 'cancelMerge')).toBe(0)
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S12: a failed approve says so on the card, politely, and focus is back on Approve', async () => {
      const { container, backend, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      backend.failNext('approveMerge', 'Network error')
      const approve = cardButton(card, APPROVE)
      approve.focus()

      fireEvent.click(approve)

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.approveFailed))
      expect(within(card).getByText(COPY.approveFailed)).toBeTruthy()
      await waitFor(() => expect(document.activeElement).toBe(cardButton(card, APPROVE)))
      expect(cardButton(card, APPROVE).hasAttribute('aria-disabled')).toBe(false)
      expect(branchCard()).toBe(await findBranchWithStatus('Needs Approval'))
      expect(await seriousViolations(container)).toHaveLength(0)

      // A retry clears the failure at once.
      backend.hold('approveMerge')
      fireEvent.click(cardButton(card, APPROVE))
      expect(within(card).queryByText(COPY.approveFailed)).toBeNull()
    })

    it('S12: a failed revision keeps the form and the instruction, and focus is back on Submit', async () => {
      const { container, backend, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      fireEvent.click(cardButton(card, 'Request revision'))
      const field = within(card).getByRole<HTMLInputElement>('textbox', { name: 'What should be changed?' })
      fireEvent.change(field, { target: { value: 'Mention churn' } })
      backend.failNext('reviseMergeProposal', 'Network error')

      fireEvent.submit(field)

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.reviseFailed))
      expect(within(card).getByText(COPY.reviseFailed)).toBeTruthy()
      await waitFor(() => expect(document.activeElement).toBe(cardButton(card, 'Submit')))
      expect(field.value).toBe('Mention churn')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S13: while a cancel is held, Approve, Edit and Request revision wait (A11c review M1)', async () => {
      const { container, backend, calls, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      const held = backend.hold('cancelMerge')

      fireEvent.click(cancelMerge())

      await within(panel()).findByRole('button', { name: CANCEL_MERGE, busy: true })
      for (const name of [APPROVE, 'Edit', 'Request revision']) expectWaiting(cardButton(card, name))
      fireEvent.click(cardButton(card, APPROVE))
      fireEvent.click(cardButton(card, 'Edit'))
      expect(within(card).queryByRole('textbox')).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
      expect(callsTo(calls, 'approveMerge')).toBe(0)
    })

    it('L3: a proposal that turns up after a failed generation drops "Try again"', async () => {
      const { container, backend, openBranch, settled } = renderLoop(APP_BRANCH)
      await openBranch()
      // The proposal was written, but initiate still failed (its status step, say).
      backend.propose(BRANCH_ID, CONCLUSION)
      backend.failNext('initiateNodeMerge', 'Assistant generation failed.')

      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.generationFailed))
      await findProposalCard()
      await settled()
      expect(within(panel()).queryAllByText(COPY.generationFailed).filter((element) => element !== politeRegion())).toHaveLength(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('L4: a focus target that renders only after the wait has ended does not pull focus', async () => {
      const { backend, openBranch, settled, queryClient } = renderLoop(APP_BRANCH)
      await openBranch()
      const merge = within(panel()).getByRole('button', { name: MERGE })
      merge.focus()
      // Initiate succeeds, but the refresh that would show its card fails.
      backend.failNext('messagesByNode', 'Network error')
      fireEvent.click(merge)
      await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
      await settled()
      expect(proposalCard()).toBeNull()

      const now = Date.now()
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 10_000)
      try {
        await queryClient.invalidateQueries()
        await findProposalCard()
        await settled()
        expect(document.activeElement).not.toBe(proposalCard())
      } finally {
        clock.mockRestore()
      }
    })
  })

  describe('conflicts refresh to the server state (A11b)', () => {
    const cardButton = (name: string) => within(panel()).getByRole('button', { name })

    it('S16 from revise: merged elsewhere turns the panel read-only, with no resume', async () => {
      const { container, backend, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      fireEvent.click(cardButton('Request revision'))
      const field = within(panel()).getByRole('textbox', { name: 'What should be changed?' })
      fireEvent.change(field, { target: { value: 'Mention churn' } })
      mergeElsewhere(backend)

      fireEvent.submit(field)

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.alreadyMerged))
      expect(document.activeElement).toBe(panel())
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await settled()
      expect(within(panel()).getAllByText(BRANCH_REPLY_TEXT)).not.toHaveLength(0)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S16 from approve: merged elsewhere turns the panel read-only, with no resume', async () => {
      const { container, backend, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      mergeElsewhere(backend)

      fireEvent.click(cardButton(APPROVE))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.alreadyMerged))
      expect(document.activeElement).toBe(panel())
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await settled()
      // Still the branch's panel: approve's merge event id is unknown, so nothing opens the parent.
      expect(within(panel()).getAllByText(BRANCH_REPLY_TEXT)).not.toHaveLength(0)
      expect(screen.getByRole('status', { name: 'Workspace updates' }).textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('L1: a pending card on a read-only panel shows its content and no actions, during and after the refresh', async () => {
      const { container, backend, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      mergeElsewhere(backend)
      const held = backend.hold('messagesByNode')

      fireEvent.click(cardButton(APPROVE))

      const expectContentOnly = () => {
        expect(proposalCard()).toBeNull()
        for (const name of [APPROVE, 'Edit', 'Request revision']) {
          expect(within(panel()).queryByRole('button', { name })).toBeNull()
        }
        expect(within(panel()).getByText('Proposed conclusion')).toBeTruthy()
      }
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.alreadyMerged))
      expectContentOnly()
      expect(document.activeElement).toBe(panel())
      expect(await seriousViolations(container)).toHaveLength(0)

      held.resolve()
      await settled()
      // The server still holds the stale pending proposal (A11c review L7.2).
      expectContentOnly()
    })

    it('S15 from approve: a proposal superseded elsewhere refreshes to the newer one, which takes focus', async () => {
      const { container, backend, calls, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      backend.propose(BRANCH_ID, 'Annual plans, revised in another tab.')

      fireEvent.click(cardButton(APPROVE))

      await waitFor(() => expect(proposalCard()?.textContent).toContain('Annual plans, revised in another tab.'))
      await waitFor(() => expect(document.activeElement).toBe(proposalCard()))
      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.proposalChanged))
      expectStatusLine(COPY.proposalChanged)
      expect(branchCard()).toBe(await findBranchWithStatus('Needs Approval'))
      await settled()
      expect(callsTo(calls, 'approveMerge')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S15 from approve: approved elsewhere refetches the node list, so Merge does not come back', async () => {
      const { container, backend, calls, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      // Another tab's approve won the proposal lock: this one finds it no longer pending.
      pendingOnServer(backend).mergeStatus = 'approved'
      setBranchStatus(backend, 'merged')
      backend.failNext('approveMerge', 'INVALID_PROPOSAL')
      const nodeReads = callsTo(calls, 'nodesByWorkspace')

      fireEvent.click(cardButton(APPROVE))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.proposalChanged))
      expect(callsTo(calls, 'nodesByWorkspace')).toBeGreaterThan(nodeReads)
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await settled()
      expect(within(panel()).queryByRole('button', { name: MERGE })).toBeNull()
      expect(within(panel()).getByText('Merged — conclusion approved')).toBeTruthy()
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(document.activeElement).toBe(panel())
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S15 from revise: a proposal cancelled elsewhere refreshes to none, and focus goes to Merge', async () => {
      const { container, backend, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      fireEvent.click(cardButton('Request revision'))
      const field = within(panel()).getByRole('textbox', { name: 'What should be changed?' })
      fireEvent.change(field, { target: { value: 'Mention churn' } })
      pendingOnServer(backend).mergeStatus = 'cancelled'
      setBranchStatus(backend, 'exploring')

      fireEvent.submit(field)

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.proposalChanged))
      await waitFor(() => expect(document.activeElement).toBe(within(panel()).getByRole('button', { name: MERGE })))
      expect(proposalCard()).toBeNull()
      expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('L5: a cancel that finds nothing to cancel refreshes instead of reporting success', async () => {
      const { container, backend, calls, proposeMerge, settled } = renderLoop(APP_BRANCH)
      await proposeMerge()
      // Cancelled in another tab: the server answers cancelledCount 0.
      pendingOnServer(backend).mergeStatus = 'cancelled'
      setBranchStatus(backend, 'exploring')

      fireEvent.click(within(panel()).getByRole('button', { name: CANCEL_MERGE }))

      await waitFor(() => expect(politeRegion().textContent).toBe(COPY.proposalChanged))
      expect(within(panel()).queryByText('Merge cancelled')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(within(panel()).getByRole('button', { name: MERGE })))
      expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
      await settled()
      expect(callsTo(calls, 'cancelMerge')).toBe(1)
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S8b: a pending proposal with no branch point offers only Cancel merge', async () => {
      const { container, calls, openBranch, settled } = renderLoop(SEEDED_BRANCH, (backend) => {
        backend.propose(BRANCH_ID, CONCLUSION)
        setBranchStatus(backend, 'needs_approval')
      })
      await openBranch()

      const card = await findProposalCard()
      for (const name of [APPROVE, 'Edit', 'Request revision']) {
        // Approve's description adds its consequence after the reason (q-a).
        const description = name === APPROVE ? `${COPY.noBranchOrigin} ${CONSEQUENCE}` : COPY.noBranchOrigin
        const action = within(card).getByRole('button', { name, description })
        expect(action.getAttribute('aria-disabled')).toBe('true')
        expect(action.hasAttribute('disabled')).toBe(false)
        fireEvent.click(action)
      }
      expect(within(card).getByText(COPY.noBranchOrigin)).toBeTruthy()
      expect(within(card).queryByRole('textbox')).toBeNull()
      expect(callsTo(calls, 'approveMerge')).toBe(0)
      const cancel = within(panel()).getByRole('button', { name: CANCEL_MERGE })
      expect(cancel.hasAttribute('aria-disabled')).toBe(false)
      expect(await seriousViolations(container)).toHaveLength(0)

      // S8b -> S5 -> S2: the way out leaves an unmergeable branch that says why.
      fireEvent.click(cancel)
      expect(await findBranchWithStatus('Exploring')).toBe(branchCard())
      await waitFor(() => expectMergeDisabled(COPY.noBranchOrigin))
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('S19: proposals in inherited history render without actions', async () => {
      const { container, openBranch } = renderLoop(INHERITED_PROPOSAL_BRANCH)
      await openBranch()

      const toggle = within(panel()).getByRole('button', { name: /Inherited history/ })
      const history = document.getElementById(toggle.getAttribute('aria-controls')!)
      if (!history) throw new Error('no inherited history section')
      expect(await within(history).findByText(INHERITED_PENDING_TEXT)).toBeTruthy()
      expect(within(history).getByText('Merged — conclusion approved')).toBeTruthy()
      expect(within(history).queryByRole('button')).toBeNull()
      expect(within(history).queryByRole('group', { name: 'Merge proposal' })).toBeNull()
      expect(within(panel()).queryByRole('button', { name: APPROVE })).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)
    })
  })

  describe('resume (A11b)', () => {
    const ARRIVAL = 'Just brought back'
    const workspaceRegion = () => screen.getByRole('status', { name: 'Workspace updates' })
    const treeItem = (title: string) => within(treeRegion()).getByRole('treeitem', { name: title })
    const conversationPanels = () => screen.queryAllByRole('region', { name: 'Conversation' })
    const scrollIntoView = () => Element.prototype.scrollIntoView as jest.Mock
    /** Lets every animation frame already asked for run: the panel's re-pin, then the arrival scroll. */
    const flushFrames = () =>
      act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    /** The element the thread was last scrolled to, and how. */
    const lastScroll = () => {
      const { contexts, calls } = scrollIntoView().mock
      return { target: contexts[contexts.length - 1], options: calls[calls.length - 1]?.[0] }
    }
    /** The marked merge event: the block that holds the arrival label. */
    const arrivalEvent = () => within(panel()).getByText(ARRIVAL).parentElement
    /** Waits for the mark in whichever panel is open by then (the branch's panel goes on resume). */
    const findArrival = () => waitFor(() => within(panel()).getByText(ARRIVAL))

    // Resize callbacks are kept, so a case can fire them the way a browser does after a layout change.
    let resizeCallbacks: Array<() => void> = []
    const originalObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
    beforeEach(() => {
      resizeCallbacks = []
      class RecordingResizeObserver {
        constructor(callback: () => void) {
          resizeCallbacks.push(callback)
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
      Object.defineProperty(globalThis, 'ResizeObserver', { value: RecordingResizeObserver, configurable: true })
      scrollIntoView().mockClear()
    })
    afterEach(() => {
      if (originalObserver) Object.defineProperty(globalThis, 'ResizeObserver', originalObserver)
    })

    /** Opens the branch of the branch and proposes its merge; returns the card. */
    const proposeSubBranch = async (loop: ReturnType<typeof renderLoop>) => {
      await loop.openNode(SUB_BRANCH_TITLE, SUB_BRANCH_REPLY_TEXT)
      await waitFor(() => expect(within(panel()).getByRole('button', { name: MERGE }).hasAttribute('aria-disabled')).toBe(false))
      fireEvent.click(within(panel()).getByRole('button', { name: MERGE }))
      const card = await findProposalCard()
      await loop.settled()
      return card
    }

    it('S17: approving opens the parent, focused, with the merge event marked and in view', async () => {
      const { container, calls, proposeMerge, settled } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      expect(workspaceRegion().textContent).toBe('')

      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))

      // The parent's panel opens and the branch's closes.
      await waitFor(() => expect(treeItem(ROOT_TITLE).getAttribute('aria-selected')).toBe('true'))
      expect(treeItem(BRANCH_TITLE).getAttribute('aria-selected')).not.toBe('true')
      expect(conversationPanels()).toHaveLength(1)
      expect(within(panel()).getByRole('heading', { name: ROOT_TITLE })).toBeTruthy()
      expect(within(panel()).queryByRole('button', { name: APPROVE })).toBeNull()
      // Focus is in the parent's panel.
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      // The merge event is marked as the arrival point: label text, not colour alone.
      expect(await findArrival()).toBeTruthy()
      expect(arrivalEvent()?.textContent).toContain(`Merged from: ${BRANCH_TITLE}`)
      expect(arrivalEvent()?.textContent).toContain(CONCLUSION)
      // It is the last thing scrolled to, after the re-pin frame, and the jump is instant.
      await flushFrames()
      expect(lastScroll()).toEqual({ target: arrivalEvent(), options: { block: 'start', behavior: 'auto' } })
      // The tree shows the branch Merged.
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      // The arrival is announced from the tree-level region, outside both the tree and the panel.
      await waitFor(() => expect(workspaceRegion().textContent).toBe(`Brought back into ${ROOT_TITLE}`))
      expect(panel().contains(workspaceRegion())).toBe(false)
      expect(screen.getByRole('tree').contains(workspaceRegion())).toBe(false)
      // Resume sends nothing and fills nothing in.
      expect(callsTo(calls, 'conversationSend')).toBe(0)
      expect(within(panel()).getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' }).value).toBe('')
      await settled()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    /**
     * jsdom has no layout and fires no scroll events, so a case states the
     * browser's: the list reports it rests at its bottom, and the `scroll`
     * event a programmatic scroll queues is dispatched (review H1).
     */
    const scrollEventAtBottom = () => {
      const list = arrivalEvent()!.closest<HTMLElement>('.overflow-y-auto')!
      Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 })
      Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 })
      Object.defineProperty(list, 'scrollTop', { configurable: true, writable: true, value: 600 })
      act(() => {
        list.dispatchEvent(new Event('scroll'))
      })
      return list
    }
    const fireResize = () =>
      act(() => {
        for (const callback of resizeCallbacks) callback()
      })
    const arriveInParent = async () => {
      const loop = renderLoop(APP_BRANCH)
      const card = await loop.proposeMerge()
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await findArrival()
      await loop.settled()
      await flushFrames()
      return loop
    }

    // The browser order is proved by the harness's tall-conclusion case; these
    // cases model its parts: a resize, and a scroll event nobody caused.
    it('S17: a resize does not pull the thread back to the bottom after the arrival scroll', async () => {
      await arriveInParent()

      fireResize()
      await flushFrames()

      expect(lastScroll().target).toBe(arrivalEvent())
    })

    it('S17: a scroll event the user did not cause does not re-pin the thread over the arrival (H1)', async () => {
      await arriveInParent()

      // The pin's own scroll queues an event that reads the bottom; frames and a resize follow.
      scrollEventAtBottom()
      await flushFrames()
      fireResize()
      await flushFrames()

      expect(lastScroll().target).toBe(arrivalEvent())
    })

    it('S17: after the user scrolls to the bottom themselves, the thread follows new content again', async () => {
      await arriveInParent()

      const list = arrivalEvent()!.closest<HTMLElement>('.overflow-y-auto')!
      fireEvent.wheel(list)
      scrollEventAtBottom()
      fireResize()

      expect(lastScroll().options).toEqual({ block: 'end' })
    })

    it('S17: the user sending after the arrival pins the thread to the bottom (L4)', async () => {
      const { backend, settled } = await arriveInParent()
      const held = backend.hold('conversationSend')

      sendMessage('What does this change for annual plans?')

      await waitFor(() => expect(lastScroll().options).toEqual({ block: 'end' }))
      expect(lastScroll().target).not.toBe(arrivalEvent())
      held.reject('Send failed.')
      await settled()
    })

    it('S17: the mark lasts while the parent is open and goes once another node opens', async () => {
      const { openNode, proposeMerge } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await findArrival()

      await openNode(BRANCH_TITLE, BRANCH_REPLY_TEXT)
      await openNode(ROOT_TITLE, ROOT_REPLY_TEXT)

      expect(within(panel()).getByText(`↩ Merged from: ${BRANCH_TITLE}`)).toBeTruthy()
      expect(within(panel()).queryByText(ARRIVAL)).toBeNull()
    })

    it('M4: approving a branch of a merged node arrives in the read-only parent, with no composer', async () => {
      const loop = renderLoop(MERGED_PARENT_BRANCH)
      const card = await proposeSubBranch(loop)

      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))

      await waitFor(() => expect(treeItem(BRANCH_TITLE).getAttribute('aria-selected')).toBe('true'))
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      expect(await findArrival()).toBeTruthy()
      expect(arrivalEvent()?.textContent).toContain(`Merged from: ${SUB_BRANCH_TITLE}`)
      await flushFrames()
      expect(lastScroll().target).toBe(arrivalEvent())
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      expect(await within(treeRegion()).findByRole('treeitem', { name: SUB_BRANCH_TITLE, description: 'Merged' })).toBeTruthy()
      await waitFor(() => expect(workspaceRegion().textContent).toBe(`Brought back into ${BRANCH_TITLE}`))
      await loop.settled()
      expect(await seriousViolations(loop.container)).toHaveLength(0)
    })

    it('M3: a held approve that lands after the user went Back to parent pulls nothing, and is announced', async () => {
      const { container, backend, proposeMerge, settled } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      const held = backend.hold('approveMerge')
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await within(card).findByRole('button', { name: 'Approving…', busy: true })

      fireEvent.click(within(panel()).getByRole('button', { name: 'Back to parent' }))
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      const rootPanel = panel()
      const composer = within(rootPanel).getByRole('textbox', { name: 'Message' })
      composer.focus()

      held.resolve()

      // The approval still lands: the tree, and the parent's thread on refresh.
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      expect(await within(rootPanel).findByText(`↩ Merged from: ${BRANCH_TITLE}`)).toBeTruthy()
      await waitFor(() => expect(workspaceRegion().textContent).toBe(`Brought back into ${ROOT_TITLE}`))
      await settled()
      expect(panel()).toBe(rootPanel)
      expect(document.activeElement).toBe(composer)
      expect(within(panel()).queryByText(ARRIVAL)).toBeNull()
      expect(politeRegion().textContent).toBe('')
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('M3: a held approve that lands after the panel was closed does not reopen it', async () => {
      const { container, backend, proposeMerge, settled, store } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      const held = backend.hold('approveMerge')
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await within(card).findByRole('button', { name: 'Approving…', busy: true })

      const close = within(panel()).getByRole('button', { name: 'Close conversation' })
      act(() => close.focus())
      fireEvent.click(close)
      expect(conversationPanels()).toHaveLength(0)
      // KB-01: the real Close, at wide, hands focus back to the closed branch's card.
      expect(document.activeElement).toBe(branchCard())

      held.resolve()

      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await waitFor(() => expect(workspaceRegion().textContent).toBe(`Brought back into ${ROOT_TITLE}`))
      await settled()
      expect(conversationPanels()).toHaveLength(0)
      expect(store.getState().appShell.openNodeId).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('C2 (A12a): at narrow, a held approve that lands after the user went back to the tree pulls nothing, and is announced', async () => {
      const { container, backend, proposeMerge, settled, store } = renderLoop(APP_BRANCH)
      const card = await proposeMerge()
      // Below lg the conversation is the one region on screen.
      act(() => {
        store.dispatch(setLayoutMode({ mode: 'narrow' }))
      })
      expect(store.getState().appShell.region).toBe('conversation')
      const held = backend.hold('approveMerge')
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await within(card).findByRole('button', { name: 'Approving…', busy: true })

      // ‹ Tree: the panel stays mounted, hidden, and focus goes to the branch's card.
      act(() => {
        store.dispatch(showRegion('tree'))
      })
      const branchPanel = panel()
      expect(branchPanel.closest('[inert]')).not.toBeNull()
      expect(document.activeElement).toBe(branchCard())

      held.resolve()

      // The approval lands: the tree reads Merged and the arrival is spoken from the tree-level region.
      expect(await findBranchWithStatus('Merged')).toBe(branchCard())
      await waitFor(() => expect(workspaceRegion().textContent).toBe(`Brought back into ${ROOT_TITLE}`))
      await settled()
      // Nothing moved: the branch is still the open node, the tree still the region, focus where it was.
      expect(store.getState().appShell.openNodeId).toBe(BRANCH_ID)
      expect(store.getState().appShell.region).toBe('tree')
      expect(panel()).toBe(branchPanel)
      expect(document.activeElement).toBe(branchCard())
      // No status line or panel announcement for an outcome the user was not there for (R2-15).
      expect(politeRegion().textContent).toBe('')
      expect(alertRegion().textContent).toBe('')
      expect(within(panel()).queryByText(ARRIVAL)).toBeNull()

      // Back in the conversation, the branch reads merged: read-only, no composer.
      act(() => {
        store.dispatch(showRegion('conversation'))
      })
      await waitFor(() => expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull())
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('the merged marker goes to the parent, at the conclusion this branch brought it', async () => {
      const { container, openNode, settled } = await arriveInParent()
      await openNode(BRANCH_TITLE, BRANCH_REPLY_TEXT)
      const link = within(panel()).getByRole('button', { name: `Go to parent: ${ROOT_TITLE}` })
      expect(link.textContent).toBe('Go to parent')
      expect(await seriousViolations(container)).toHaveLength(0)
      scrollIntoView().mockClear()

      fireEvent.click(link)

      await waitFor(() => expect(treeItem(ROOT_TITLE).getAttribute('aria-selected')).toBe('true'))
      await waitFor(() => expect(document.activeElement).toBe(panel()))
      const event = (await within(panel()).findByText(`↩ Merged from: ${BRANCH_TITLE}`)).parentElement
      await settled()
      await flushFrames()
      // The thread's own last scroll; the tree also scrolls, to its card.
      expect(scrollIntoView().mock.contexts.filter((element) => panel().contains(element)).pop()).toBe(event)
      // Gone back to, not just approved: it does not claim to be new.
      expect(within(panel()).queryByText(ARRIVAL)).toBeNull()
      expect(await seriousViolations(container)).toHaveLength(0)
    })

    it('the merged marker says so when the parent is gone from the tree', async () => {
      const loop = renderLoop(NESTED_BRANCH, (backend) => {
        backend.propose(SUB_BRANCH_ID, 'A conclusion for a parent that is gone.')
        for (const row of backend.state.messagesByNode[SUB_BRANCH_ID]) {
          if (row.metadata?.mergeStatus === 'pending') row.metadata.mergeStatus = 'approved'
        }
        const child = backend.state.nodes.find((node) => node.id === SUB_BRANCH_ID)
        if (child) child.status = 'merged'
        backend.state.nodes = backend.state.nodes.filter((node) => node.id !== BRANCH_ID)
      })
      await loop.openNode(SUB_BRANCH_TITLE, SUB_BRANCH_REPLY_TEXT)

      fireEvent.click(within(panel()).getByRole('button', { name: /^Go to parent/ }))

      await waitFor(() => expect(politeRegion().textContent).toBe("Merged. The parent couldn't be opened from here."))
      expect(treeItem(SUB_BRANCH_TITLE).getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(panel())
    })

    it('S17 fallback: with the parent gone from the tree, the merged branch stays open and says so', async () => {
      const loop = renderLoop(NESTED_BRANCH)
      const card = await proposeSubBranch(loop)
      const held = loop.backend.hold('approveMerge')
      fireEvent.click(within(card).getByRole('button', { name: APPROVE }))
      await within(card).findByRole('button', { name: 'Approving…', busy: true })
      // The branch it came from is deleted elsewhere: the tree now draws the sub-branch under the root.
      loop.backend.state.nodes = loop.backend.state.nodes.filter((node) => node.id !== BRANCH_ID)
      await act(() => loop.queryClient.invalidateQueries())
      await waitFor(() => expect(within(treeRegion()).queryByRole('treeitem', { name: BRANCH_TITLE })).toBeNull())
      const subPanel = panel()

      held.resolve()

      await waitFor(() => expect(politeRegion().textContent).toBe("Merged. The parent couldn't be opened from here."))
      expectStatusLine("Merged. The parent couldn't be opened from here.")
      expect(panel()).toBe(subPanel)
      expect(document.activeElement).toBe(subPanel)
      expect(treeItem(SUB_BRANCH_TITLE).getAttribute('aria-selected')).toBe('true')
      expect(await within(treeRegion()).findByRole('treeitem', { name: SUB_BRANCH_TITLE, description: 'Merged' })).toBeTruthy()
      expect(within(panel()).queryByRole('textbox', { name: 'Message' })).toBeNull()
      await loop.settled()
      expect(within(panel()).getByText('Merged — conclusion approved')).toBeTruthy()
      expect(workspaceRegion().textContent).toBe('')
      expect(await seriousViolations(loop.container)).toHaveLength(0)
    })
  })

  describe('a panel per node (A11b)', () => {
    afterEach(() => {
      jest.useRealTimers()
    })

    it('"Proposal ready" stays with its panel: another node opens clean, and its timeout is gone', async () => {
      // Fake time that still moves with the clock, so the fake server answers as usual.
      jest.useFakeTimers({ advanceTimers: true })
      const consoleError = jest.spyOn(console, 'error')
      try {
        const { container, openNode, proposeMerge } = renderLoop(APP_BRANCH)
        await proposeMerge()
        await waitFor(() => expect(politeRegion().textContent).toBe('Proposal ready'))
        const branchPanel = panel()

        await openNode(ROOT_TITLE, ROOT_REPLY_TEXT)

        expect(panel()).not.toBe(branchPanel)
        expect(within(panel()).queryByText('Proposal ready')).toBeNull()
        expect(politeRegion().textContent).toBe('')
        act(() => {
          jest.advanceTimersByTime(5000)
        })
        expect(within(panel()).queryByText('Proposal ready')).toBeNull()
        expect(consoleError).not.toHaveBeenCalled()
        expect(await seriousViolations(container)).toHaveLength(0)
      } finally {
        consoleError.mockRestore()
      }
    })
  })

  it('seeded: an unnamed icon button inside the panel turns the scan red', async () => {
    const { container, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()

    const rogue = document.createElement('button')
    rogue.innerHTML = '<svg aria-hidden="true" focusable="false" width="16" height="16"></svg>'
    panel().appendChild(rogue)

    expect(await seriousViolations(container)).not.toHaveLength(0)
  })
})
