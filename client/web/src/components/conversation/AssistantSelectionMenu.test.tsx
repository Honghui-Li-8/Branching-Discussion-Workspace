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
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Branching…' })
    expect(button.disabled).toBe(true)

    fireEvent.click(button, { detail: 0 })
    mouseClick(button)

    expect(onBranch).not.toHaveBeenCalled()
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
