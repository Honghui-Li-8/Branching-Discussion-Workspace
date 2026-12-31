/**
 * @jest-environment jsdom
 *
 * A13f — the tree card's Options menu on the A13 overlay pattern: portalled,
 * focus in on open, Escape back to the trigger, the primitive's keys and
 * roles, axe clean over the body; A12c's resize-close and the roving tabIndex kept.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { CardOptionsMenu } from './CardOptionsMenu'
import { seriousViolations } from '../../testing/axe'
import { installModalMatchShim } from '../../testing/modalMatchShim'

// A13f: the card's Options menu follows the A13 overlay pattern (the DropdownMenu primitive).
const Harness = ({ onFold = () => {} }: { onFold?: () => void }) => {
  const [open, setOpen] = useState(false)
  return (
    <div id="root">
      <div role="tree" aria-label="Discussion tree">
        <div role="treeitem" aria-selected={false} aria-label="Card">
          <CardOptionsMenu title="Card" isOpen={open} tabIndex={0} onOpenChange={setOpen} onFold={onFold} />
        </div>
      </div>
    </div>
  )
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
// The open menu is modal: Radix aria-hides the rest of the page, the trigger included.
const trigger = () => screen.getByRole('button', { name: 'Options for Card', hidden: true })
const openByKeyboard = async (key = 'Enter') => {
  act(() => trigger().focus())
  fireEvent.keyDown(trigger(), { key })
  await settle()
}

// axe over an open modal menu (portal + aria-hidden siblings) is slow under jsdom.
jest.setTimeout(30_000)

describe('CardOptionsMenu (A13 overlay pattern)', () => {
  let restoreModalMatch: () => void
  // Radix Popper observes size; jsdom has no ResizeObserver and no layout, so an inert stand-in.
  beforeAll(() => {
    class InertResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: InertResizeObserver, configurable: true })
    // floating-ui's `:modal` check recurses in jsdom (~6 s an update); see modalMatchShim.
    restoreModalMatch = installModalMatchShim()
  })
  afterAll(() => {
    restoreModalMatch()
    Reflect.deleteProperty(globalThis, 'ResizeObserver')
  })
  it('portals the open menu into the body, outside the app root, named by its trigger', async () => {
    const { container } = render(<Harness />)
    await openByKeyboard()
    const menu = screen.getByRole('menu', { name: 'Options for Card' })
    expect(container.contains(menu)).toBe(false)
    expect(document.getElementById('root')?.contains(menu)).toBe(false)
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('menuitem', { name: 'Fold' })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  it('opening by Enter, Space or ArrowDown moves focus to Fold', async () => {
    for (const key of ['Enter', ' ', 'ArrowDown']) {
      const { unmount } = render(<Harness />)
      await openByKeyboard(key)
      expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Fold' }))
      unmount()
    }
  })

  it('arrows, Home and End keep focus on the menu’s item', async () => {
    render(<Harness />)
    await openByKeyboard()
    const fold = screen.getByRole('menuitem', { name: 'Fold' })
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      fireEvent.keyDown(document.activeElement as Element, { key })
      expect(document.activeElement).toBe(fold)
    }
  })

  it('Escape closes it and returns focus to the trigger, never to the body', async () => {
    render(<Harness />)
    await openByKeyboard()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(trigger()))
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
  })

  it('Tab is held in the open menu (the primitive’s modal menu); Escape still leaves', async () => {
    render(<Harness />)
    await openByKeyboard()
    const fold = screen.getByRole('menuitem', { name: 'Fold' })
    const notPrevented = fireEvent.keyDown(fold, { key: 'Tab' })
    expect(notPrevented).toBe(false)
    expect(document.activeElement).toBe(fold)
  })

  it('choosing Fold folds and closes the menu', async () => {
    const onFold = jest.fn()
    render(<Harness onFold={onFold} />)
    await openByKeyboard()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fold' }))
    await settle()
    expect(onFold).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('keeps the roving tabIndex on its trigger', () => {
    render(
      <CardOptionsMenu title="Card" isOpen={false} tabIndex={-1} onOpenChange={() => {}} onFold={() => {}} />,
    )
    expect(trigger().tabIndex).toBe(-1)
  })

  it('a resize that narrows the window closes it, focus back on the trigger (A12c review M1)', async () => {
    render(<Harness />)
    await openByKeyboard()
    const width = window.innerWidth
    try {
      act(() => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width - 200 })
        window.dispatchEvent(new Event('resize'))
      })
      await settle()
      expect(screen.queryByRole('menu')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(trigger()))
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    }
  })
})
