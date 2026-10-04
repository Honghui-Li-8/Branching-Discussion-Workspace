/**
 * @jest-environment jsdom
 *
 * A12c (R-05/R-06; A12a integration review M1): the follow-up menu's height cap
 * follows the box that clips its popup — every clipping ancestor within the
 * viewport (`visibleBox`) — less the popup's 10px shift padding, and is
 * re-measured when that box moves: on any scroll (the panel scrolling as one
 * column) and on a visual-viewport resize or scroll (the soft keyboard).
 * jsdom lays nothing out, so the box is stubbed; where the menu lands is
 * checked in the browser (`responsive-sweep.e2e.ts`, the soft-keyboard cases).
 */
import { act, cleanup, render, screen } from '@testing-library/react'

import { AssistantSelectionMenu } from './AssistantSelectionMenu'

const clip = { height: 160 }
jest.mock('../../lib/visibleBox', () => ({
  ...jest.requireActual('../../lib/visibleBox'),
  visibleBox: () => ({ left: 0, top: 40, right: 844, bottom: 40 + clip.height }),
}))

afterEach(cleanup)

const menuBox = () => screen.getByRole('button', { name: 'Close selection menu' }).parentElement!

const renderInPopup = () =>
  render(
    <div className="r6o-popup">
      <AssistantSelectionMenu selectedText="Quoted reply" onBranch={jest.fn()} onSuggest={jest.fn()} onDelete={jest.fn()} onDismiss={jest.fn()} />
    </div>,
  )

describe('follow-up menu height cap', () => {
  beforeEach(() => {
    clip.height = 160
  })

  test('is the clip box’s height less the shift padding', () => {
    renderInPopup()
    expect(menuBox().style.maxHeight).toBe('150px')
  })

  test('follows the clip box when an ancestor scrolls (capture phase)', () => {
    renderInPopup()
    clip.height = 120
    act(() => {
      document.body.dispatchEvent(new Event('scroll'))
    })
    expect(menuBox().style.maxHeight).toBe('110px')
  })

  test('follows the clip box when the window resizes', () => {
    renderInPopup()
    clip.height = 90
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(menuBox().style.maxHeight).toBe('80px')
  })

  test('a scroll inside the capped menu does not chain to what is behind it', () => {
    renderInPopup()
    expect(menuBox().className).toMatch(/\boverscroll-contain\b/)
  })

  test('with no room to measure, the menu is not clamped', () => {
    clip.height = 0
    renderInPopup()
    expect(menuBox().style.maxHeight).toBe('')
  })
})
