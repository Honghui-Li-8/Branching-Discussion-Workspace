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
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'

import { DiscussionTreeView } from '../DiscussionTreeView'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { trpcFetch } from '../../testing/trpcFetch'
import { seriousViolations } from '../../testing/axe'
import {
  APP_BRANCH,
  BRANCH_ID,
  BRANCH_REPLY_TEXT,
  BRANCH_TITLE,
  MERGED_BRANCH,
  ROOT_REPLY_TEXT,
  ROOT_TITLE,
  SEEDED_BRANCH,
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

const MERGE = 'Merge branch back to parent'
const CANCEL_MERGE = 'Cancel merge proposal'
const CONCLUSION = deterministicConclusion(BRANCH_TITLE, BRANCH_REPLY_TEXT)

const treeRegion = () => screen.getByRole('region', { name: 'Discussion tree view' })
const branchCard = () => within(treeRegion()).getByRole('treeitem', { name: BRANCH_TITLE })
/** The branch's treeitem once its description (the status the tree shows) reads `status`. */
const findBranchWithStatus = (status: string) =>
  within(treeRegion()).findByRole('treeitem', { name: BRANCH_TITLE, description: status })
const panel = () => screen.getByRole('complementary', { name: 'Conversation' })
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

const COPY = {
  generationFailed: "Couldn't generate a proposal. Try again.",
  cancelFailed: "Couldn't cancel the merge. Try again.",
  alreadyMerged: 'This branch was already merged.',
  sendBlockedGenerating: 'A merge proposal is being generated. Wait for it to finish.',
}


const renderLoop = (fixture: MergeFixture) => {
  const backend = createMergeBackend(fixture)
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
  const openBranch = () => openNode(BRANCH_TITLE, BRANCH_REPLY_TEXT)
  return { backend, calls, clickOpen, settled, openNode, openBranch, ...rendered }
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

  it('seeded: an unnamed icon button inside the panel turns the scan red', async () => {
    const { container, openBranch } = renderLoop(APP_BRANCH)
    await openBranch()

    const rogue = document.createElement('button')
    rogue.innerHTML = '<svg aria-hidden="true" focusable="false" width="16" height="16"></svg>'
    panel().appendChild(rogue)

    expect(await seriousViolations(container)).not.toHaveLength(0)
  })
})
