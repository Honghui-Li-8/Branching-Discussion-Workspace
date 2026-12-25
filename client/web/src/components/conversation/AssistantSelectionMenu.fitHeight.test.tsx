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
const mockVisibleBox = jest.fn(() => ({ left: 0, top: 40, right: 844, bottom: 40 + clip.height }))
jest.mock('../../lib/visibleBox', () => ({
  ...jest.requireActual('../../lib/visibleBox'),
  visibleBox: () => mockVisibleBox(),
}))

afterEach(cleanup)

/** A re-measure after a scroll waits for the next frame (A12c review L5). */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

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

  test('follows the clip box when an ancestor scrolls (capture phase)', async () => {
    renderInPopup()
    clip.height = 120
    act(() => {
      document.body.dispatchEvent(new Event('scroll'))
    })
    await nextFrame()
    expect(menuBox().style.maxHeight).toBe('110px')
  })

  test('follows the clip box when the window resizes, at once', () => {
    renderInPopup()
    clip.height = 90
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(menuBox().style.maxHeight).toBe('80px')
  })

  test('a burst of scrolls in one frame measures once (A12c review L5)', async () => {
    renderInPopup()
    await nextFrame()
    mockVisibleBox.mockClear()
    clip.height = 100
    act(() => {
      for (let i = 0; i < 10; i += 1) document.body.dispatchEvent(new Event('scroll'))
    })
    await nextFrame()
    expect(mockVisibleBox).toHaveBeenCalledTimes(1)
    expect(menuBox().style.maxHeight).toBe('90px')
  })

  test('a scroll inside the capped menu does not chain to what is behind it', () => {
    renderInPopup()
    expect(menuBox().className).toMatch(/\boverscroll-contain\b/)
  })

  /**
   * The menu's scrollport is 0..clientHeight in viewport terms and the
   * follow-up row (box and Branch) sits 120px down it, 32px tall, moving up
   * as the menu scrolls; a resize shrinks the cap from 150 to 60.
   */
  const shrinkWith = (focus: () => void) => {
    renderInPopup()
    const menu = menuBox()
    const row = screen.getByRole('button', { name: 'Branch' }).parentElement!
    Object.defineProperty(menu, 'clientHeight', { configurable: true, get: () => parseFloat(menu.style.maxHeight) })
    menu.getBoundingClientRect = () => new DOMRect(0, 0, 400, menu.clientHeight)
    row.getBoundingClientRect = () => new DOMRect(0, 120 - menu.scrollTop, 400, 32)
    act(focus)
    clip.height = 70
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(menu.style.maxHeight).toBe('60px')
    return menu
  }

  test('a shrinking cap keeps the focused Branch inside the menu, with its row (A12c)', () => {
    const menu = shrinkWith(() => screen.getByRole('button', { name: 'Branch' }).focus())
    // The row's bottom (152) comes to the scrollport's (60): the least scroll.
    expect(menu.scrollTop).toBe(92)
  })

  test('a shrinking cap keeps the focused follow-up box inside the menu, with Branch (A12c)', () => {
    const menu = shrinkWith(() => screen.getByRole('textbox', { name: 'Follow-up question' }).focus())
    expect(menu.scrollTop).toBe(92)
  })

  test('a shrinking cap does not scroll the menu while focus is elsewhere', () => {
    const menu = shrinkWith(() => undefined)
    expect(menu.scrollTop).toBe(0)
  })

  test('with no room to measure, the menu is not clamped', () => {
    clip.height = 0
    renderInPopup()
    expect(menuBox().style.maxHeight).toBe('')
  })
})
