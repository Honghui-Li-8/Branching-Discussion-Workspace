/**
 * @jest-environment jsdom
 *
 * A13 — menu and command items carry ADR-0005's focus ring recipe.
 *
 * A named class-assertion exception (plan invariant 6): `:focus-visible` and
 * box-shadow rings are not observable in jsdom, so this asserts the recipe on
 * the rendered items instead. Whether the ring shows for keyboard movement and
 * not for pointer hover, and is not clipped, is checked in a real browser (S1).
 * The ring's contrast is in the ledger (contrast.test.ts).
 *
 * Items are rendered from the registry's own fixtures, opened the way the
 * registry opens them, so the classes checked are the ones a consumer gets.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'

import { installModalMatchShim } from '../../testing/modalMatchShim'
import type { UiFixture, UiModuleFixtures } from '../../testing/uiFixtures'
import comboboxFixtures from './combobox.a11y'
import commandFixtures from './command.a11y'
import contextMenuFixtures from './context-menu.a11y'
import dropdownMenuFixtures from './dropdown-menu.a11y'

/** ADR-0005: ring-2 + ring-offset-2, colour still accent-default (R8). */
const KEYBOARD_RING = ['focus-visible:ring-2', 'focus-visible:ring-accent-default', 'focus-visible:ring-offset-2']
/** cmdk keeps DOM focus in its input, so the ring follows `data-selected`. */
const SELECTED_RING = ['data-[selected=true]:ring-2', 'data-[selected=true]:ring-accent-default', 'data-[selected=true]:ring-offset-2']

/** The recipe classes an element lacks. */
const missingRecipe = (el: Element, recipe: string[]): string[] => recipe.filter((cls) => !el.classList.contains(cls))

const fixture = (mod: UiModuleFixtures, name: string): UiFixture => {
  const found = mod.fixtures.find((f) => f.name === name)
  if (!found) throw new Error(`${mod.module}: no fixture "${name}"`)
  return found
}

/** Renders a fixture and, for an opened one, opens it, settling each step. */
const renderOpen = async (f: UiFixture) => {
  render(f.render())
  await act(async () => {})
  if (f.audits === 'open') {
    await f.open({ screen, fireEvent, act })
    await act(async () => {})
  }
}

const itemsMissing = (role: 'menuitem' | 'option', recipe: string[]) =>
  screen
    .getAllByRole(role)
    .map((el) => ({ item: el.textContent?.trim(), missing: missingRecipe(el, recipe) }))
    .filter((r) => r.missing.length > 0)

const originalResizeObserver = globalThis.ResizeObserver
const originalScrollIntoView = Element.prototype.scrollIntoView
let restoreModalMatch: () => void

beforeAll(() => {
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

describe('menu and command focus ring (A13, ADR-0005)', () => {
  it('every dropdown menu item, destructive included, carries the keyboard ring', async () => {
    await renderOpen(fixture(dropdownMenuFixtures, 'open, with a destructive item'))

    expect(screen.getAllByRole('menuitem')).toHaveLength(3)
    expect(itemsMissing('menuitem', KEYBOARD_RING)).toEqual([])
  })

  it('every context menu item, destructive included, carries the keyboard ring', async () => {
    await renderOpen(fixture(contextMenuFixtures, 'open, with a destructive item'))

    expect(screen.getAllByRole('menuitem').length).toBeGreaterThanOrEqual(2)
    expect(itemsMissing('menuitem', KEYBOARD_RING)).toEqual([])
  })

  it('every command option carries the selected ring, and no group clips it', async () => {
    await renderOpen(fixture(commandFixtures, 'inline palette, labelled'))

    expect(itemsMissing('option', SELECTED_RING)).toEqual([])
    // CommandGroup's className lands on cmdk's outer group element, not on the
    // inner role="group" one, so this looks it up by cmdk's attribute.
    const groups = [...document.querySelectorAll('[cmdk-group]')]
    expect(groups.length).toBeGreaterThan(0)
    expect(groups.filter((g) => g.classList.contains('overflow-hidden'))).toEqual([])
  })

  it('the Combobox options inherit the selected ring from Command', async () => {
    await renderOpen(fixture(comboboxFixtures, 'opened'))

    expect(itemsMissing('option', SELECTED_RING)).toEqual([])
  })
})

describe('the ring check can fail', () => {
  it('names each recipe class an item lacks', () => {
    const bare = document.createElement('div')
    bare.className = 'outline-none data-[highlighted]:bg-bg-subtle focus-visible:ring-2'

    expect(missingRecipe(bare, KEYBOARD_RING)).toEqual(['focus-visible:ring-accent-default', 'focus-visible:ring-offset-2'])
  })
})
