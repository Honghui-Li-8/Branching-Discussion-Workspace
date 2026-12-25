/**
 * @jest-environment jsdom
 *
 * A13f — the "N+" folded-nodes menu follows the A13 overlay pattern
 * (ui/dropdown-menu): portalled outside the render root, focus in on open,
 * arrows/Home/End between items, Escape closes and returns focus to the chip,
 * menu/menuitem roles with names, and an axe scan over the body clean at
 * serious/critical.
 */
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FoldedNodesMenu } from './FoldedNodesMenu'
import { seriousViolations } from '../../testing/axe'
import { installModalMatchShim } from '../../testing/modalMatchShim'

jest.setTimeout(30_000)
afterEach(() => cleanup())
// floating-ui's `:modal` check recurses in jsdom (~6 s an update); see modalMatchShim.
let restoreModalMatch: () => void
beforeAll(() => {
  restoreModalMatch = installModalMatchShim()
})
afterAll(() => restoreModalMatch())

/** Radix's roving focus moves on a zero-delay timer: let it land. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const NODES = [
  { id: 'a', title: 'Closed child' },
  { id: 'b', title: 'Deferred child' },
  { id: 'c', title: 'Parked child' },
] as Parameters<typeof FoldedNodesMenu>[0]['nodes']

const onOpenNode = jest.fn()

const Harness = () => {
  const [open, setOpen] = useState(false)
  return (
    <div id="tree-root">
      <FoldedNodesMenu
        count={NODES.length}
        isOpen={open}
        nodes={NODES}
        tabIndex={0}
        onOpenChange={setOpen}
        onOpenNode={onOpenNode}
      />
    </div>
  )
}

// hidden: the open (modal) menu hides the rest of the page from the a11y tree, chip included.
const chip = () => screen.getByRole('button', { name: '3 folded nodes', hidden: true })
const openMenu = () => {
  fireEvent.keyDown(chip(), { key: 'Enter' })
  return screen.getByRole('menu')
}

describe('FoldedNodesMenu (A13 overlay pattern)', () => {
  it('the chip announces a menu popup and its expanded state', () => {
    render(<Harness />)
    expect(chip().getAttribute('aria-haspopup')).toBe('menu')
    expect(chip().getAttribute('aria-expanded')).toBe('false')
    openMenu()
    expect(chip().getAttribute('aria-expanded')).toBe('true')
  })

  it('portals the menu outside the render root, named, with Unfold menuitems', () => {
    const { container } = render(<Harness />)
    const menu = openMenu()
    expect(container.contains(menu)).toBe(false)
    expect(document.body.contains(menu)).toBe(true)
    expect(menu.getAttribute('aria-labelledby')).toBe(chip().id)
    expect(screen.getAllByRole('menuitem').map((item) => item.getAttribute('aria-label'))).toEqual([
      'Unfold Closed child',
      'Unfold Deferred child',
      'Unfold Parked child',
    ])
    expect(menu.textContent).toContain('Folded nodes')
  })

  it('moves focus to the first item on open; arrows, Home and End move between items', async () => {
    render(<Harness />)
    openMenu()
    const items = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' })
    await settle()
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' })
    await settle()
    expect(document.activeElement).toBe(items[2])
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' })
    await settle()
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' })
    await settle()
    expect(document.activeElement).toBe(items[0])
  })

  it('Escape closes the menu and returns focus to the chip, never to <body>', async () => {
    render(<Harness />)
    openMenu()
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(chip()))
    expect(chip().getAttribute('aria-expanded')).toBe('false')
  })

  it('choosing an item unfolds that node and closes the menu without pulling focus back to the chip', async () => {
    onOpenNode.mockClear()
    render(
      <>
        <Harness />
        <button type="button">Restored card</button>
      </>,
    )
    openMenu()
    const restored = screen.getByRole('button', { name: 'Restored card', hidden: true })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unfold Deferred child' }))
    // Review M2: the unfold runs once the menu has closed, not on the click.
    await waitFor(() => expect(onOpenNode).toHaveBeenCalledWith('b'))
    expect(screen.queryByRole('menu')).toBeNull()
    // The tree moves focus to the restored card; the menu's close leaves it there.
    act(() => restored.focus())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(document.activeElement).toBe(restored)
  })

  it('a narrower window closes the open menu and returns focus to the chip (A12c review M1)', async () => {
    render(<Harness />)
    openMenu()
    const width = window.innerWidth
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width - 200 })
      window.dispatchEvent(new Event('resize'))
    })
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(chip()))
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    })
  })

  it('is axe-clean at serious/critical over the body, closed and open', async () => {
    const { container } = render(<Harness />)
    expect(await seriousViolations(container)).toHaveLength(0)
    openMenu()
    expect(await seriousViolations(container)).toHaveLength(0)
  })
})
