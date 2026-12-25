/**
 * @jest-environment jsdom
 *
 * A11a — keyboard operability of the follow-up menu's Branch button: Enter,
 * Space and a mouse click each branch once. A11e (R-07) replaced the hidden
 * long press on Branch with visible "Save as suggestion" and "Remove
 * highlight" buttons. The integrated flow over the annotation layer is covered
 * in e2e/assistant-markdown-annotation.e2e.ts.
 *
 * A11d sizes the menu from the conversation (a container query, no inline
 * pins); where it lands is a browser fact, checked in that e2e file. Here: the
 * menu's controls as assistive technology meets them, with the axe scan.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { AssistantSelectionMenu } from './AssistantSelectionMenu'
import { noteSelectionInput } from './selectionInputSource'
import { seriousViolations } from '../../testing/axe'

// jsdom has no scrollIntoView; the input is brought into view once focused.
const originalScrollIntoView = Element.prototype.scrollIntoView
beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn()
})
afterAll(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView
})
afterEach(() => {
  cleanup()
  noteSelectionInput(null)
})

const renderMenu = (props: Partial<Parameters<typeof AssistantSelectionMenu>[0]> = {}) => {
  const handlers = {
    onBranch: jest.fn(),
    onSuggest: jest.fn(),
    onRemove: jest.fn(),
    onDismiss: jest.fn(),
  }
  const { container } = render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} {...props} />)
  return { ...handlers, container }
}

const typeFollowup = (text: string) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } })

const branchButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Branch' })

// The browser's event sequence for one mouse click on a button.
const mouseClick = (button: HTMLElement) => {
  fireEvent.mouseDown(button)
  fireEvent.mouseUp(button)
  fireEvent.click(button, { detail: 1 })
}

describe('AssistantSelectionMenu Branch button', () => {
  it('branches once on a keyboard activation (click with detail 0)', () => {
    const { onBranch } = renderMenu()
    typeFollowup('Why?')

    fireEvent.click(branchButton(), { detail: 0 })

    expect(onBranch).toHaveBeenCalledTimes(1)
    expect(onBranch).toHaveBeenCalledWith('Why?')
  })

  it('branches once on a mouse click, and nothing else', () => {
    const { onBranch, onSuggest, onRemove } = renderMenu()
    typeFollowup('Why?')

    mouseClick(branchButton())

    expect(onBranch).toHaveBeenCalledTimes(1)
    expect(onSuggest).not.toHaveBeenCalled()
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('a mouse press on Branch leaves focus in the follow-up box', () => {
    renderMenu()
    typeFollowup('Why?')
    const input = screen.getByRole('textbox')
    input.focus()

    const pressed = fireEvent.mouseDown(branchButton())

    // The default (focusing the button) is prevented, so the box keeps focus.
    expect(pressed).toBe(false)
    expect(document.activeElement).toBe(input)
  })

  it('a long mouse hold on Branch only branches: no long press is left (A11e, R-07)', () => {
    const now = jest.spyOn(performance, 'now')
    try {
      const { onBranch, onSuggest, onRemove } = renderMenu({ canRemove: true })
      typeFollowup('Why?')
      now.mockReturnValue(1_000)
      fireEvent.mouseDown(branchButton())
      now.mockReturnValue(7_000)
      fireEvent.mouseUp(branchButton())
      fireEvent.click(branchButton(), { detail: 1 })

      expect(onBranch).toHaveBeenCalledTimes(1)
      expect(onSuggest).not.toHaveBeenCalled()
      expect(onRemove).not.toHaveBeenCalled()
      expect(branchButton().getAttribute('style') ?? '').toBe('')
    } finally {
      now.mockRestore()
    }
  })

  it('does not branch from keyboard or mouse while the branch is pending', () => {
    const { onBranch } = renderMenu({ isBranchActionPending: true })
    typeFollowup('Why?')

    fireEvent.click(branchButton(), { detail: 0 })
    mouseClick(branchButton())

    expect(onBranch).not.toHaveBeenCalled()
  })
})

const CREATING_BRANCH = 'Creating branch…'

// A13 item 16 / R2-18: a busy Branch must keep focus, so it is never natively
// disabled; it says it is busy (A11d r1-12: the label stays "Branch").
describe('AssistantSelectionMenu busy Branch (A11e, item 16)', () => {
  it('keeps focus and its name: no disabled, aria-disabled and aria-busy, described as creating', async () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const { container, rerender } = render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} />)
    typeFollowup('Why?')
    const branch = branchButton()
    branch.focus()
    expect(document.activeElement).toBe(branch)

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} isBranchActionPending />)

    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Branch', description: CREATING_BRANCH })
    expect(busy).toBe(branch)
    expect(busy.disabled).toBe(false)
    expect(busy.hasAttribute('disabled')).toBe(false)
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(busy.textContent).toBe('Branch')
    expect(document.activeElement).toBe(busy)
    expect(screen.queryByText(EMPTY_FOLLOWUP)).toBeNull()
    expect(await seriousViolations(container)).toEqual([])
  })

  it('a resting Branch carries no aria-busy', () => {
    renderMenu()
    typeFollowup('Why?')
    expect(branchButton().hasAttribute('aria-busy')).toBe(false)
  })

})

const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save as suggestion' })
const removeButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Remove highlight' })

// A11e (R-07): the long press on Branch is gone; its two actions are visible
// buttons, reachable by mouse, keyboard (a native button) and touch (a tap).
describe('AssistantSelectionMenu Save as suggestion and Remove highlight (A11e, R-07)', () => {
  it('Save as suggestion is a visible button that suggests once per press, with or without a follow-up', async () => {
    const { onSuggest, onBranch, onRemove, container } = renderMenu()

    const save = saveButton()
    expect(save.getAttribute('type')).toBe('button')
    expect(save.hasAttribute('aria-disabled')).toBe(false)
    fireEvent.click(save, { detail: 0 })
    expect(onSuggest).toHaveBeenLastCalledWith('')

    typeFollowup('Why?')
    fireEvent.click(save, { detail: 1 })
    expect(onSuggest).toHaveBeenLastCalledWith('Why?')
    expect(onSuggest).toHaveBeenCalledTimes(2)
    expect(onBranch).not.toHaveBeenCalled()
    expect(onRemove).not.toHaveBeenCalled()
    expect(await seriousViolations(container)).toEqual([])
  })

  it('Save as suggestion is not offered where it cannot apply (canSuggest false)', () => {
    renderMenu({ canSuggest: false })
    expect(screen.queryByRole('button', { name: 'Save as suggestion' })).toBeNull()
  })

  it('Remove highlight is offered only with canRemove, and removes once per press', async () => {
    const first = renderMenu()
    expect(screen.queryByRole('button', { name: 'Remove highlight' })).toBeNull()
    expect(first.onRemove).not.toHaveBeenCalled()
    cleanup()

    const { onRemove, onSuggest, onBranch, container } = renderMenu({ canRemove: true, canSuggest: false })
    const remove = removeButton()
    expect(remove.getAttribute('type')).toBe('button')
    fireEvent.click(remove, { detail: 0 })

    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onSuggest).not.toHaveBeenCalled()
    expect(onBranch).not.toHaveBeenCalled()
    expect(await seriousViolations(container)).toEqual([])
  })

  it('while a branch is pending both stay focusable, say they are unavailable, and ignore presses', async () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const { container, rerender } = render(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove />,
    )
    const save = saveButton()
    save.focus()

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove isBranchActionPending />)

    for (const button of [saveButton(), removeButton()]) {
      expect(button.disabled).toBe(false)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button, { detail: 0 })
      fireEvent.click(button, { detail: 1 })
    }
    expect(document.activeElement).toBe(save)
    expect(handlers.onSuggest).not.toHaveBeenCalled()
    expect(handlers.onRemove).not.toHaveBeenCalled()
    expect(await seriousViolations(container)).toEqual([])
  })
})

const SAVE_FAILED = "Couldn't save the suggestion. Try again."

// A11e: a failed Save as suggestion or Remove highlight is said in the menu,
// which stays open until the server answers.
describe('AssistantSelectionMenu Save and Remove failures and requests (A11e)', () => {
  it('a failure shows in the polite region and describes the input and the two buttons', async () => {
    const { container } = renderMenu({ canRemove: true, actionFailure: { text: SAVE_FAILED } })

    expect(screen.getByText(SAVE_FAILED).closest('[aria-live="polite"]')).not.toBeNull()
    expect(screen.getByRole('textbox', { description: SAVE_FAILED })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save as suggestion', description: SAVE_FAILED })).toBe(saveButton())
    expect(screen.getByRole('button', { name: 'Remove highlight', description: SAVE_FAILED })).toBe(removeButton())
    expect(await seriousViolations(container)).toEqual([])
  })

  it('the next keystroke clears it', () => {
    renderMenu({ actionFailure: { text: SAVE_FAILED } })
    typeFollowup('Why?')
    expect(screen.queryByText(SAVE_FAILED)).toBeNull()
  })

  it('the next press clears it, and a new failure shows again', () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const { rerender } = render(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} actionFailure={{ text: SAVE_FAILED }} />,
    )
    fireEvent.click(saveButton())
    expect(handlers.onSuggest).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(SAVE_FAILED)).toBeNull()

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} actionFailure={{ text: SAVE_FAILED }} />)
    expect(screen.getByText(SAVE_FAILED)).toBeTruthy()
  })

  it('while a save or remove is in flight, both are busy, keep focus and ignore presses', async () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const { container, rerender } = render(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove />,
    )
    const remove = removeButton()
    remove.focus()

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove isHighlightActionPending />)

    for (const button of [saveButton(), removeButton()]) {
      expect(button.disabled).toBe(false)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button)
    }
    expect(removeButton().getAttribute('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(remove)
    expect(handlers.onSuggest).not.toHaveBeenCalled()
    expect(handlers.onRemove).not.toHaveBeenCalled()
    expect(await seriousViolations(container)).toEqual([])
  })

  // A11e final review L3: Branch was silently inert while a save or remove ran.
  it('while a save or remove is in flight, Branch is busy as a pending branch is, says why, and ignores presses', async () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const { container, rerender } = render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove />)
    typeFollowup('Why?')
    const branch = branchButton()
    branch.focus()

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove isHighlightActionPending />)

    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Branch', description: UPDATING_HIGHLIGHT })
    expect(busy).toBe(branch)
    expect(busy.disabled).toBe(false)
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(busy)
    fireEvent.click(busy, { detail: 0 })
    mouseClick(busy)
    expect(handlers.onBranch).not.toHaveBeenCalled()
    expect(await seriousViolations(container)).toEqual([])

    rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} canRemove />)
    expect(branchButton().hasAttribute('aria-busy')).toBe(false)
    fireEvent.click(branchButton(), { detail: 0 })
    expect(handlers.onBranch).toHaveBeenCalledTimes(1)
  })
})

const UPDATING_HIGHLIGHT = 'Updating the highlight…'
const EMPTY_FOLLOWUP = 'Type a follow-up first.'
const SUGGESTION_CONFLICT = 'Clear your input first to use a suggestion.'

describe('AssistantSelectionMenu follow-up states (A11d, M1/M2)', () => {
  it('M1: with an empty follow-up, Branch stays focusable, is aria-disabled and says why; a press does not branch', async () => {
    const { onBranch, onSuggest, onRemove, container } = renderMenu()

    const branch = screen.getByRole<HTMLButtonElement>('button', { name: 'Branch', description: EMPTY_FOLLOWUP })
    expect(branch.disabled).toBe(false)
    expect(branch.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByText(EMPTY_FOLLOWUP)).toBeTruthy()
    branch.focus()
    expect(document.activeElement).toBe(branch)
    expect(await seriousViolations(container)).toEqual([])

    fireEvent.click(branch, { detail: 0 })
    mouseClick(branch)
    typeFollowup('   ')
    fireEvent.click(branchButton(), { detail: 0 })

    expect(onBranch).not.toHaveBeenCalled()
    expect(onSuggest).not.toHaveBeenCalled()
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('M2: with a follow-up, Branch is enabled and described by nothing', async () => {
    const { onBranch, container } = renderMenu()
    typeFollowup('Why?')

    const branch = branchButton()
    expect(branch.hasAttribute('aria-disabled')).toBe(false)
    expect(branch.hasAttribute('aria-describedby')).toBe(false)
    expect(screen.getByRole('button', { name: 'Branch', description: '' })).toBe(branch)
    expect(await seriousViolations(container)).toEqual([])

    mouseClick(branch)
    expect(onBranch).toHaveBeenCalledWith('Why?')
  })

  it('M2: a suggestion with text present is refused; the reason describes the input, in a polite region', async () => {
    const { container } = renderMenu()
    typeFollowup('Why?')

    fireEvent.click(screen.getByRole('button', { name: 'Can you give a concrete example?' }))

    const input = screen.getByRole('textbox', { description: SUGGESTION_CONFLICT })
    expect(input).toHaveProperty('value', 'Why?')
    expect(screen.getByText(SUGGESTION_CONFLICT).closest('[aria-live="polite"]')).not.toBeNull()
    expect(await seriousViolations(container)).toEqual([])

    typeFollowup('Why not?')
    expect(screen.queryByText(SUGGESTION_CONFLICT)).toBeNull()
    expect(screen.getByRole('textbox').hasAttribute('aria-describedby')).toBe(false)
  })

  it('listens for no document mouse-up: nothing re-clamps the width after a release (P5.3)', () => {
    const add = jest.spyOn(document, 'addEventListener')
    try {
      renderMenu()
      fireEvent.mouseUp(document)
      expect(add.mock.calls.map(([type]) => type)).not.toContain('mouseup')
    } finally {
      add.mockRestore()
    }
  })
})

describe('AssistantSelectionMenu controls (A11d layout)', () => {
  it('names every control, with the quote, the suggestions and the input, empty and with text', async () => {
    const { container } = renderMenu()

    expect(screen.getByText('Quoted reply')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close selection menu' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Can you give a concrete example?' })).toBeTruthy()
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe(
      'Ask a follow-up question to explore this further…',
    )
    expect(branchButton()).toBeTruthy()
    expect(await seriousViolations(container)).toEqual([])

    typeFollowup('Why?')

    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Why?')
    expect(await seriousViolations(container)).toEqual([])
  })

  it('a suggestion fills an empty input; with text present it says to clear the input first', async () => {
    const { container } = renderMenu()

    fireEvent.click(screen.getByRole('button', { name: 'Can you give a concrete example?' }))
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Can you give a concrete example?')

    fireEvent.click(screen.getByRole('button', { name: 'How does this compare to alternatives?' }))
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Can you give a concrete example?')
    expect(screen.getByText('Clear your input first to use a suggestion.')).toBeTruthy()
    expect(await seriousViolations(container)).toEqual([])
  })

  it('carries no inline width, min or max width, or resize handle (ADR-0003)', () => {
    renderMenu()
    const menu = screen.getByRole('button', { name: 'Close selection menu' }).parentElement as HTMLElement

    expect(menu.style.width).toBe('')
    expect(menu.style.minWidth).toBe('')
    expect(menu.style.maxWidth).toBe('')
    expect(menu.style.resize).toBe('')
    for (const chip of screen.getAllByRole('button', { name: /\?$/ })) {
      expect(chip.style.minWidth).toBe('')
      expect(chip.style.maxWidth).toBe('')
    }
  })
})

describe('AssistantSelectionMenu focus', () => {
  it('moves focus into the follow-up input on open when asked, once the popup is placed', async () => {
    renderMenu({ focusInputOnOpen: true })
    const input = screen.getByRole('textbox')
    // Not at mount: the annotator's popup is still unplaced then (see the tall-reply e2e case).
    expect(document.activeElement).not.toBe(input)

    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(input.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  // A11e final review L1: the focus waits for the selectionchange the collapse causes
  // and the annotator's 10 ms debounce after it, not a fixed time a slow device can beat.
  it('after a drag, focuses only once the collapse has been seen (selectionchange), then past the debounce', async () => {
    const reply = document.createElement('p')
    reply.textContent = 'Dragged words in the reply'
    document.body.appendChild(reply)
    // A slow device: the selectionchange the collapse queues is held back (stopped at
    // window, before the document hears it) until the test lets one through.
    let held = true
    const hold = (event: Event) => {
      if (held) event.stopPropagation()
    }
    window.addEventListener('selectionchange', hold, true)
    try {
      noteSelectionInput('mouse')
      document.getSelection()!.selectAllChildren(reply)
      renderMenu({ focusInputOnOpen: 'after-drag' })
      const input = screen.getByRole('textbox')

      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(document.activeElement).not.toBe(input)

      held = false
      document.dispatchEvent(new Event('selectionchange'))
      await waitFor(() => expect(document.activeElement).toBe(input))
    } finally {
      window.removeEventListener('selectionchange', hold, true)
      reply.remove()
    }
  })

  it('after a drag, focuses anyway if no selectionchange comes (a fallback)', async () => {
    noteSelectionInput('mouse')
    renderMenu({ focusInputOnOpen: 'after-drag' })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')), { timeout: 2000 })
  })

  it('after a drag, moves the document selection off the reply first, then focuses the input (A11e)', async () => {
    const reply = document.createElement('p')
    reply.textContent = 'Dragged words in the reply'
    document.body.appendChild(reply)
    try {
      const selection = document.getSelection()!
      selection.selectAllChildren(reply)
      renderMenu({ focusInputOnOpen: 'after-drag' })
      const input = screen.getByRole('textbox')

      // The annotator forgets its drag only once the selection is off the reply.
      expect(selection.isCollapsed).toBe(true)
      expect(selection.anchorNode).toBe(document.body)
      expect(document.activeElement).not.toBe(input)

      await waitFor(() => expect(document.activeElement).toBe(input))
    } finally {
      reply.remove()
    }
  })

  // A11e final review L2: only a mouse selection on a fine pointer takes focus; a
  // touch or keyboard selection keeps focus and the selection where they are.
  for (const source of ['keyboard', 'touch'] as const) {
    it(`after a ${source} selection, leaves focus and the selection alone`, async () => {
      const reply = document.createElement('p')
      reply.textContent = 'Selected words in the reply'
      document.body.appendChild(reply)
      try {
        noteSelectionInput(source)
        const selection = document.getSelection()!
        selection.selectAllChildren(reply)
        renderMenu({ focusInputOnOpen: 'after-drag' })

        await new Promise((resolve) => setTimeout(resolve, 400))
        expect(document.activeElement).not.toBe(screen.getByRole('textbox'))
        expect(selection.isCollapsed).toBe(false)
        expect(selection.anchorNode).toBe(reply)
      } finally {
        reply.remove()
      }
    })
  }

  it('where the primary pointer is coarse, a drag selection leaves focus and the selection alone', async () => {
    const reply = document.createElement('p')
    reply.textContent = 'Dragged words on a phone'
    document.body.appendChild(reply)
    const originalMatchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: query === '(pointer: coarse)', media: query })) as typeof window.matchMedia
    try {
      noteSelectionInput('mouse')
      const selection = document.getSelection()!
      selection.selectAllChildren(reply)
      renderMenu({ focusInputOnOpen: 'after-drag' })

      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(document.activeElement).not.toBe(screen.getByRole('textbox'))
      expect(selection.isCollapsed).toBe(false)
    } finally {
      window.matchMedia = originalMatchMedia
      reply.remove()
    }
  })

  it('leaves focus alone by default (drag-selection path)', () => {
    renderMenu()
    expect(document.activeElement).not.toBe(screen.getByRole('textbox'))
  })

  it('returns focus to the opener when dismissed with the close button', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    const { onDismiss, onBranch } = renderMenu({ focusInputOnOpen: true, returnFocusTo: opener })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')))

    fireEvent.click(screen.getByRole('button', { name: 'Close selection menu' }))

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onBranch).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})

// A11e (owner d-06 items 2, 3): the draft lives outside the menu, and Escape closes.
describe('AssistantSelectionMenu draft and Escape (A11e)', () => {
  it('seeds the input from initialDraft and reports every change, suggestions included', () => {
    const onDraftChange = jest.fn()
    renderMenu({ initialDraft: 'Kept from before', onDraftChange })
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'Kept from before')

    typeFollowup('')
    expect(onDraftChange).toHaveBeenLastCalledWith('')
    fireEvent.click(screen.getByRole('button', { name: 'Can you give a concrete example?' }))
    expect(onDraftChange).toHaveBeenLastCalledWith('Can you give a concrete example?')
    typeFollowup('Why?')
    expect(onDraftChange).toHaveBeenLastCalledWith('Why?')
  })

  it('Escape in the menu dismisses and returns focus to the opener', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    try {
      const { onDismiss } = renderMenu({ focusInputOnOpen: true, returnFocusTo: opener })
      const input = screen.getByRole('textbox')
      await waitFor(() => expect(document.activeElement).toBe(input))

      fireEvent.keyDown(input, { key: 'Escape' })

      expect(onDismiss).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })

  // A11e final review M1: the opener can unmount while its menu is open (a saved
  // suggestion's control goes when the refetch shows the row became a branch's).
  it('Escape after the opener left the page focuses the fallback, not <body>', async () => {
    const opener = document.createElement('button')
    const fallback = document.createElement('button')
    document.body.append(opener, fallback)
    try {
      const { onDismiss } = renderMenu({ focusInputOnOpen: true, returnFocusTo: opener, fallbackFocus: fallback })
      const input = screen.getByRole('textbox')
      await waitFor(() => expect(document.activeElement).toBe(input))
      opener.remove()

      fireEvent.keyDown(input, { key: 'Escape' })

      expect(onDismiss).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(fallback)
    } finally {
      fallback.remove()
    }
  })

  it('Escape with focus left on the page (a drag selection) dismisses and focuses the fallback (review M2)', () => {
    const fallback = document.createElement('button')
    document.body.appendChild(fallback)
    try {
      const { onDismiss } = renderMenu({ fallbackFocus: fallback })
      expect(document.activeElement).toBe(document.body)

      fireEvent.keyDown(document.body, { key: 'Escape' })

      expect(onDismiss).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(fallback)
    } finally {
      fallback.remove()
    }
  })

  it('Escape with focus on the reply text that holds the menu (where a drag leaves it) dismisses', () => {
    // The annotator makes its element focusable (text-annotator 3.4.9 sets
    // tabindex -1), so a drag focuses it; the popup renders inside it.
    const annotatable = document.createElement('div')
    annotatable.className = 'r6o-annotatable'
    annotatable.tabIndex = -1
    const mount = document.createElement('div')
    annotatable.append(mount)
    const fallback = document.createElement('button')
    document.body.append(annotatable, fallback)
    try {
      const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
      render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} fallbackFocus={fallback} />, {
        container: mount,
      })
      annotatable.focus()

      fireEvent.keyDown(annotatable, { key: 'Escape' })

      expect(handlers.onDismiss).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(fallback)
    } finally {
      cleanup()
      annotatable.remove()
      fallback.remove()
    }
  })

  it('Escape while composing text (IME) does nothing', () => {
    const { onDismiss } = renderMenu()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', isComposing: true })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('Escape that Safari sends while composing (keyCode 229) does nothing (review L)', () => {
    const { onDismiss } = renderMenu()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', keyCode: 229 })
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it("Escape on the annotator popup's own close button (Tab from Branch) dismisses (review L)", () => {
    // The library mounts its screen-reader close button beside our menu, inside
    // its popup root (react-text-annotator 3.4.9, `.r6o-popup > .r6o-popup-sr-only`).
    const popup = document.createElement('div')
    popup.className = 'r6o-popup'
    const libraryClose = document.createElement('button')
    libraryClose.className = 'r6o-popup-sr-only'
    const mount = document.createElement('div')
    popup.append(mount, libraryClose)
    document.body.appendChild(popup)
    try {
      const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
      render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} />, { container: mount })
      libraryClose.focus()

      fireEvent.keyDown(libraryClose, { key: 'Escape' })

      expect(handlers.onDismiss).toHaveBeenCalledTimes(1)
    } finally {
      cleanup()
      popup.remove()
    }
  })

  it('Escape meant for another control outside the menu is left alone', () => {
    const elsewhere = document.createElement('input')
    document.body.appendChild(elsewhere)
    try {
      const { onDismiss } = renderMenu()
      elsewhere.focus()

      fireEvent.keyDown(elsewhere, { key: 'Escape' })

      expect(onDismiss).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(elsewhere)
    } finally {
      elsewhere.remove()
    }
  })

  it('the close button falls back to the fallback control when no opener is known', () => {
    const fallback = document.createElement('button')
    document.body.appendChild(fallback)
    try {
      const { onDismiss } = renderMenu({ fallbackFocus: fallback })
      fireEvent.click(screen.getByRole('button', { name: 'Close selection menu' }))

      expect(onDismiss).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(fallback)
    } finally {
      fallback.remove()
    }
  })

  it('stops listening for Escape once closed', () => {
    const { onDismiss } = renderMenu()
    cleanup()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onDismiss).not.toHaveBeenCalled()
  })
})

const REFUSED = "Couldn't branch. You've used your token allowance. Contact us to request more."

// A11e (owner d-06 item 1): a refused branch keeps the menu and says why.
describe('AssistantSelectionMenu branch failure (A11e)', () => {
  it('shows the failure in the polite region, describing the input and Branch', async () => {
    const { container } = renderMenu({ initialDraft: 'Why?', failure: { text: REFUSED } })

    const line = screen.getByText(REFUSED)
    expect(line.closest('[aria-live="polite"]')).not.toBeNull()
    expect(screen.getByRole('textbox', { description: REFUSED })).toHaveProperty('value', 'Why?')
    expect(screen.getByRole('button', { name: 'Branch', description: REFUSED })).toBe(branchButton())
    expect(await seriousViolations(container)).toEqual([])
  })

  it('the next keystroke clears it', () => {
    const onDraftChange = jest.fn()
    renderMenu({ initialDraft: 'Why?', failure: { text: REFUSED }, onDraftChange })

    typeFollowup('Why not?')

    expect(screen.queryByText(REFUSED)).toBeNull()
    expect(screen.getByRole('textbox').hasAttribute('aria-describedby')).toBe(false)
    expect(onDraftChange).toHaveBeenLastCalledWith('Why not?')
  })

  it('a Branch press clears it, and a new failure shows again', () => {
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const first = { text: REFUSED }
    const { rerender } = render(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} initialDraft="Why?" failure={first} />,
    )

    fireEvent.click(branchButton(), { detail: 0 })
    expect(handlers.onBranch).toHaveBeenCalledWith('Why?')
    expect(screen.queryByText(REFUSED)).toBeNull()

    rerender(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} initialDraft="Why?" failure={{ text: REFUSED }} />,
    )
    expect(screen.getByText(REFUSED)).toBeTruthy()
  })
})

// A11e (A13 B-09): focus that settles outside the popup closes the menu. The
// floating-ui focus guards sit outside the popup but pass focus on: a guard is
// not a landing, and only the element focus settles on decides.
describe('AssistantSelectionMenu focus leaving the popup (A11e, B-09)', () => {
  const GUARD = 'data-floating-ui-focus-guard'

  const renderInPortal = () => {
    const before = document.createElement('button')
    before.textContent = 'Previous control'
    const portal = document.createElement('div')
    portal.setAttribute('data-floating-ui-portal', '')
    const guard = document.createElement('span')
    guard.setAttribute(GUARD, '')
    guard.tabIndex = 0
    const mount = document.createElement('div')
    portal.append(guard, mount)
    document.body.append(before, portal)
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onRemove: jest.fn(), onDismiss: jest.fn() }
    const onFocusLeave = jest.fn()
    render(
      <AssistantSelectionMenu selectedText="Quoted reply" {...handlers} onFocusLeave={onFocusLeave} />,
      { container: mount },
    )
    const remove = () => {
      cleanup()
      before.remove()
      portal.remove()
    }
    return { before, guard, onFocusLeave, handlers, remove }
  }

  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('closes once focus settles on a control outside the popup, and leaves focus there', () => {
    const { before, onFocusLeave, handlers, remove } = renderInPortal()
    try {
      screen.getByRole('textbox').focus()
      before.focus()
      expect(onFocusLeave).not.toHaveBeenCalled()

      jest.runOnlyPendingTimers()

      expect(onFocusLeave).toHaveBeenCalledTimes(1)
      expect(handlers.onDismiss).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(before)
    } finally {
      remove()
    }
  })

  it('does not close while focus is on a focus guard, or back inside the popup', () => {
    const { guard, onFocusLeave, remove } = renderInPortal()
    try {
      screen.getByRole('textbox').focus()
      guard.focus()
      jest.runOnlyPendingTimers()
      screen.getByRole('button', { name: 'Branch' }).focus()
      jest.runOnlyPendingTimers()

      expect(onFocusLeave).not.toHaveBeenCalled()
    } finally {
      remove()
    }
  })

  it('does not close when focus passes outside and comes back before it settles', () => {
    const { before, onFocusLeave, remove } = renderInPortal()
    try {
      screen.getByRole('textbox').focus()
      before.focus()
      screen.getByRole('textbox').focus()
      jest.runOnlyPendingTimers()

      expect(onFocusLeave).not.toHaveBeenCalled()
    } finally {
      remove()
    }
  })

  it('stops listening once closed', () => {
    const { before, onFocusLeave, remove } = renderInPortal()
    try {
      screen.getByRole('textbox').focus()
      before.focus()
      cleanup()
      jest.runOnlyPendingTimers()

      expect(onFocusLeave).not.toHaveBeenCalled()
    } finally {
      remove()
    }
  })
})

// A13f (gate 6): the menu follows the A13 overlay pattern as far as the
// annotator's popup allows — a named non-modal dialog, its suggestions a named
// group the arrow keys walk, axe-clean over the whole document. Where it
// renders (the annotator's popup, inside the reply) is unchanged: see the
// component's note on portalling.
describe('AssistantSelectionMenu overlay pattern (A13f)', () => {
  const SUGGESTIONS = [
    'What are the implications of this?',
    'Can you give a concrete example?',
    'How does this compare to alternatives?',
  ]
  const chip = (name: string) => screen.getByRole('button', { name })

  it('is a non-modal dialog with a name', () => {
    renderMenu()

    const dialog = screen.getByRole('dialog', { name: 'Follow-up on the selection' })
    expect(dialog.hasAttribute('aria-modal')).toBe(false)
    expect(dialog.contains(screen.getByRole('textbox'))).toBe(true)
  })

  it('groups the suggestions under a name, each one still a Tab stop', () => {
    renderMenu()

    const group = screen.getByRole('group', { name: 'Suggested follow-ups' })
    for (const name of SUGGESTIONS) {
      expect(group.contains(chip(name))).toBe(true)
      expect(chip(name).tabIndex).toBe(0)
    }
  })

  it('Right and Left arrows move between the suggestions, wrapping at the ends', () => {
    renderMenu()

    chip(SUGGESTIONS[0]).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(chip(SUGGESTIONS[1]))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(chip(SUGGESTIONS[0]))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(chip(SUGGESTIONS[2]))
  })

  it('Home and End go to the first and the last suggestion', () => {
    renderMenu()

    chip(SUGGESTIONS[1]).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement).toBe(chip(SUGGESTIONS[2]))
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(document.activeElement).toBe(chip(SUGGESTIONS[0]))
  })

  it('an arrow key does not change the suggestion or the input', () => {
    const { onBranch } = renderMenu()

    chip(SUGGESTIONS[0]).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    expect(screen.getByRole('textbox')).toHaveProperty('value', '')
    expect(onBranch).not.toHaveBeenCalled()
  })

  it('arrow keys in the follow-up box stay with the text', () => {
    renderMenu({ initialDraft: 'Why?' })

    const input = screen.getByRole('textbox')
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowLeft' })
    fireEvent.keyDown(input, { key: 'Home' })
    expect(document.activeElement).toBe(input)
  })

  it('has no serious or critical axe violation over the document, open and busy', async () => {
    renderMenu({ initialDraft: 'Why?' })
    expect(await seriousViolations(document.body)).toEqual([])
    cleanup()
    renderMenu({ initialDraft: 'Why?', isBranchActionPending: true, canRemove: true })
    expect(await seriousViolations(document.body)).toEqual([])
  })
})
