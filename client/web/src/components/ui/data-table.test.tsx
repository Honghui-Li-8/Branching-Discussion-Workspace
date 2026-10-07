/**
 * @jest-environment jsdom
 *
 * A13 — the keyboard and state code DataTable owns (the Columns menu itself is
 * Radix; its contract is in data-table.a11y.tsx). Sorting is driven by click:
 * Enter on a native button is the browser's job, checked in the real-browser
 * pass (S1), not simulated here.
 */
import type { ColumnDef } from '@tanstack/react-table'
import { act, fireEvent, render, screen, within } from '@testing-library/react'

import { installModalMatchShim } from '../../testing/modalMatchShim'
import { DataTable } from './data-table'

type Workspace = { name: string; branches: number }

const COLUMNS: ColumnDef<Workspace, unknown>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'branches', header: 'Branches' },
]

const DATA: Workspace[] = [
  { name: 'Launch plan', branches: 2 },
  { name: 'Database selection', branches: 4 },
  { name: 'Hiring loop', branches: 7 },
]

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

/** The first cell of every body row, in display order. */
const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent)

const openColumnsMenu = async () => {
  const trigger = screen.getByRole('button', { name: 'Columns' })
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'Enter' })
  await settle()
  return trigger
}

const originalResizeObserver = globalThis.ResizeObserver
let restoreModalMatch: () => void

beforeAll(() => {
  // jsdom has no layout engine; the Columns menu is a Radix Popper.
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  restoreModalMatch = installModalMatchShim()
})

afterAll(() => {
  globalThis.ResizeObserver = originalResizeObserver
  restoreModalMatch()
})

describe('DataTable (A13)', () => {
  it('a sort header button orders the rows, then reverses them', () => {
    render(<DataTable columns={COLUMNS} data={DATA} />)
    expect(names()).toEqual(['Launch plan', 'Database selection', 'Hiring loop'])

    fireEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(names()).toEqual(['Database selection', 'Hiring loop', 'Launch plan'])

    fireEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(names()).toEqual(['Launch plan', 'Hiring loop', 'Database selection'])
  })

  it('the Columns menu stays open after a keyboard choice, and Escape returns focus to Columns', async () => {
    render(<DataTable columns={COLUMNS} data={DATA} />)
    const trigger = await openColumnsMenu()
    const item = screen.getByRole('menuitem', { name: 'name' })
    expect(document.activeElement).toBe(item)

    fireEvent.keyDown(item, { key: 'Enter' })
    await settle()

    // The column is hidden and the menu is still open, so several columns
    // can be toggled in one visit.
    expect(screen.getByRole('menu', { name: 'Columns' })).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'Name' })).toBeNull()

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('Previous and Next disable at the ends of the pages', () => {
    render(<DataTable columns={COLUMNS} data={DATA} pageSize={2} />)
    const previous = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect([previous.disabled, next.disabled]).toEqual([true, false])

    fireEvent.click(next)
    expect([previous.disabled, next.disabled]).toEqual([false, true])
  })

  it('pins: a sorted header carries no aria-sort', () => {
    // Recorded: R4. Sorting is announced to nobody; the first adopter adds
    // aria-sort to the sorted columnheader.
    render(<DataTable columns={COLUMNS} data={DATA} />)
    fireEvent.click(screen.getByRole('button', { name: 'Name' }))

    expect(screen.getByRole('columnheader', { name: 'Name' }).hasAttribute('aria-sort')).toBe(false)
  })

  it('pins: column visibility is shown visually only', async () => {
    // Recorded: R4. The items are plain menuitems and the check box is
    // aria-hidden, so "is this column shown?" is not exposed (WCAG 4.1.2).
    render(<DataTable columns={COLUMNS} data={DATA} />)
    await openColumnsMenu()
    const menu = screen.getByRole('menu', { name: 'Columns' })

    expect(within(menu).queryAllByRole('menuitemcheckbox')).toHaveLength(0)
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['name', 'branches'])
    expect(items.some((item) => item.hasAttribute('aria-checked'))).toBe(false)
    expect(items.every((item) => item.querySelector('[aria-hidden="true"]') !== null)).toBe(true)
  })
})
