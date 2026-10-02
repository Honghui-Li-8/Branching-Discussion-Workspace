/**
 * @jest-environment jsdom
 *
 * A11a — keyboard operability of the follow-up menu's Branch button. A keyboard
 * activation (Enter / Space) reaches the button as a click with `detail === 0`;
 * a mouse press is decided on release by the long-press hook and its trailing
 * click (`detail >= 1`) must not branch a second time. The integrated flow over
 * the annotation layer is covered in e2e/assistant-markdown-annotation.e2e.ts.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { AssistantSelectionMenu } from './AssistantSelectionMenu'

// jsdom has no ResizeObserver; the menu only uses it to size suggestion chips.
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom has no scrollIntoView either; the input is brought into view once focused.
const originalScrollIntoView = Element.prototype.scrollIntoView
beforeAll(() => {
  globalThis.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver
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
  render(<AssistantSelectionMenu selectedText="Quoted reply" {...handlers} {...props} />)
  return handlers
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
