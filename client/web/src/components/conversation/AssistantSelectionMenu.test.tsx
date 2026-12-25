/**
 * @jest-environment jsdom
 *
 * A11a — keyboard operability of the follow-up menu's Branch button. A keyboard
 * activation (Enter / Space) reaches the button as a click with `detail === 0`;
 * a mouse press is decided on release by the long-press hook and its trailing
 * click (`detail >= 1`) must not branch a second time. The integrated flow over
 * the annotation layer is covered in e2e/assistant-markdown-annotation.e2e.ts.
 *
 * A11d sizes the menu from the conversation (a container query, no inline
 * pins); where it lands is a browser fact, checked in that e2e file. Here: the
 * menu's controls as assistive technology meets them, with the axe scan.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { AssistantSelectionMenu } from './AssistantSelectionMenu'
import { seriousViolations } from '../../testing/axe'

// jsdom has no scrollIntoView; the input is brought into view once focused.
const originalScrollIntoView = Element.prototype.scrollIntoView
beforeAll(() => {
  Element.prototype.scrollIntoView = jest.fn()
})
afterAll(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView
})
afterEach(cleanup)

const renderMenu = (props: Partial<Parameters<typeof AssistantSelectionMenu>[0]> = {}) => {
  const handlers = {
    onBranch: jest.fn(),
    onSuggest: jest.fn(),
    onDelete: jest.fn(),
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

  it('branches once on a mouse short press, ignoring the trailing click', () => {
    const { onBranch, onSuggest, onDelete } = renderMenu()
    typeFollowup('Why?')

    mouseClick(branchButton())

    expect(onBranch).toHaveBeenCalledTimes(1)
    expect(onSuggest).not.toHaveBeenCalled()
    expect(onDelete).not.toHaveBeenCalled()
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
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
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

  it('ignores a long press while pending: no suggest, no delete (A11d review M8)', () => {
    const now = jest.spyOn(performance, 'now')
    try {
      const { onBranch, onSuggest, onDelete } = renderMenu({ isBranchActionPending: true })
      typeFollowup('Why?')
      for (const [down, up] of [
        [1_000, 4_000],
        [10_000, 16_000],
      ]) {
        now.mockReturnValue(down)
        fireEvent.mouseDown(branchButton())
        now.mockReturnValue(up)
        fireEvent.mouseUp(branchButton())
      }

      expect(onSuggest).not.toHaveBeenCalled()
      expect(onDelete).not.toHaveBeenCalled()
      expect(onBranch).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })

  it('a hold that started before the branch went pending does not delete on release', () => {
    const now = jest.spyOn(performance, 'now')
    try {
      const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
      const { rerender } = render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} />)
      now.mockReturnValue(1_000)
      fireEvent.mouseDown(branchButton())
      rerender(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} isBranchActionPending />)
      now.mockReturnValue(7_000)
      fireEvent.mouseUp(branchButton())

      expect(handlers.onDelete).not.toHaveBeenCalled()
      expect(handlers.onSuggest).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })
})

const EMPTY_FOLLOWUP = 'Type a follow-up first.'
const SUGGESTION_CONFLICT = 'Clear your input first to use a suggestion.'

describe('AssistantSelectionMenu follow-up states (A11d, M1/M2)', () => {
  it('M1: with an empty follow-up, Branch stays focusable, is aria-disabled and says why; a press does not branch', async () => {
    const { onBranch, onSuggest, onDelete, container } = renderMenu()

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
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('M1: the long press still suggests with an empty follow-up (A11e owns the long press)', () => {
    const now = jest.spyOn(performance, 'now')
    try {
      const { onBranch, onSuggest } = renderMenu()
      now.mockReturnValue(1_000)
      fireEvent.mouseDown(branchButton())
      now.mockReturnValue(4_000)
      fireEvent.mouseUp(branchButton())

      expect(onSuggest).toHaveBeenCalledTimes(1)
      expect(onSuggest).toHaveBeenCalledWith('')
      expect(onBranch).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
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
      const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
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
      const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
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
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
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
    const handlers = { onBranch: jest.fn(), onSuggest: jest.fn(), onDelete: jest.fn(), onDismiss: jest.fn() }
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
