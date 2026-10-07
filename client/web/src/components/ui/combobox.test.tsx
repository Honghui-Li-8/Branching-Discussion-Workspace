/**
 * @jest-environment jsdom
 *
 * A13 — the Combobox's names, in both label forms. The trigger, the popup and
 * the search box each have a name, and the search box is never "Search
 * undefined" (the aria-labelledby form must pass its own searchLabel).
 */
import { act, fireEvent, render, screen } from '@testing-library/react'

import { installModalMatchShim } from '../../testing/modalMatchShim'
import fixtures from './combobox.a11y'

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const originalResizeObserver = globalThis.ResizeObserver
const originalScrollIntoView = Element.prototype.scrollIntoView
let restoreModalMatch: () => void

beforeAll(() => {
  // jsdom has no layout engine; the popup is a Radix Popper and cmdk scrolls.
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = jest.fn()
  restoreModalMatch = installModalMatchShim()
})

afterAll(() => {
  globalThis.ResizeObserver = originalResizeObserver
  Element.prototype.scrollIntoView = originalScrollIntoView
  restoreModalMatch()
})

const fixture = (name: string) => {
  const found = fixtures.fixtures.find((f) => f.name === name)
  if (!found) throw new Error(`combobox fixture '${name}' not found`)
  return found
}

describe.each([
  ['aria-label', 'opened', 'Workspace', 'Search Workspace'],
  ['aria-labelledby', 'opened, labelled by a visible label', 'Merge target', 'Search merge targets'],
])('Combobox named by %s (A13)', (_form, fixtureName, name, searchLabel) => {
  it('names the trigger', () => {
    render(fixture(fixtureName).render())

    expect(screen.getByRole('combobox', { name })).toBeTruthy()
  })

  it('names the popup and its search box once open', async () => {
    render(fixture(fixtureName).render())
    fireEvent.click(screen.getByRole('combobox', { name }))
    await settle()

    expect(screen.getByRole('dialog', { name })).toBeTruthy()
    const search = screen.getByRole('combobox', { name: searchLabel })
    expect(document.activeElement).toBe(search)
    expect(screen.queryByText(/undefined/)).toBeNull()
  })
})

it('a visible <label htmlFor> labels the trigger through its id (A13, review L6)', () => {
  render(fixture('opened, labelled by a visible label').render())
  const label = screen.getByText('Merge target').closest('label') as HTMLLabelElement

  expect(label.control).toBe(screen.getByRole('combobox', { name: 'Merge target' }))
})
