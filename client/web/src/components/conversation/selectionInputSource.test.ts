/**
 * @jest-environment jsdom
 *
 * A11e final review L2: what made the selection decides whether the follow-up
 * box takes focus when the menu opens. Only a mouse drag on a fine pointer
 * does: a touch would open the soft keyboard and drop the native selection
 * handles, and a keyboard selection (caret browsing, Shift+Arrow) would be cut
 * off mid-extension.
 */
import {
  lastSelectionInput,
  noteSelectionInput,
  shouldFocusAfterSelection,
  trackSelectionInput,
} from './selectionInputSource'

afterEach(() => noteSelectionInput(null))

const pointerDown = (pointerType: string) => {
  const event = new Event('pointerdown', { bubbles: true })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  document.body.dispatchEvent(event)
}

describe('shouldFocusAfterSelection', () => {
  it('focuses after a mouse selection on a fine pointer', () => {
    expect(shouldFocusAfterSelection({ source: 'mouse', coarsePointer: false })).toBe(true)
  })

  it('does not focus after a touch or pen selection', () => {
    expect(shouldFocusAfterSelection({ source: 'touch', coarsePointer: false })).toBe(false)
    expect(shouldFocusAfterSelection({ source: 'touch', coarsePointer: true })).toBe(false)
  })

  it('does not focus after a keyboard selection', () => {
    expect(shouldFocusAfterSelection({ source: 'keyboard', coarsePointer: false })).toBe(false)
  })

  it('does not focus where the primary pointer is coarse', () => {
    expect(shouldFocusAfterSelection({ source: 'mouse', coarsePointer: true })).toBe(false)
    expect(shouldFocusAfterSelection({ source: null, coarsePointer: true })).toBe(false)
  })

  it('focuses when nothing is known on a fine pointer (the drag path as before)', () => {
    expect(shouldFocusAfterSelection({ source: null, coarsePointer: false })).toBe(true)
  })
})

describe('trackSelectionInput', () => {
  it('records the last pointer or key press on the document, once installed', () => {
    trackSelectionInput(document)
    trackSelectionInput(document)

    pointerDown('mouse')
    expect(lastSelectionInput()).toBe('mouse')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))
    expect(lastSelectionInput()).toBe('keyboard')
    pointerDown('touch')
    expect(lastSelectionInput()).toBe('touch')
    pointerDown('pen')
    expect(lastSelectionInput()).toBe('touch')
    pointerDown('mouse')
    expect(lastSelectionInput()).toBe('mouse')
  })
})
