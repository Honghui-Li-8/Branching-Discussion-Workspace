// A13 — the runtime half of the ui/ keyboard contracts (types in ./uiFixtures).
//
// A contract names one of its module's fixtures and is driven from that
// fixture's render, which is always the closed state. The runner sends the
// keys and reports what it OBSERVED; ui/ui-keyboard.test.tsx compares that
// with what the contract declares, so a surprise shows as a diff instead of
// being quietly edited into the expectation.
//
// What jsdom can and cannot show:
//   - It never moves focus on Tab. A Tab keydown still reaches Radix's
//     FocusScope, which wraps focus itself when trapped, so "traps Tab" is
//     observable; "Tab leaves a non-modal overlay" is not (step S1).
//   - Enter on a native button does not synthesize a click, so each overlay's
//     `openWith` names the event that really opens it.
//   - Radix returns focus on a macrotask, and HoverCard opens through a
//     setTimeout even at openDelay 0, so every step settles one macrotask.

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ARIARole } from 'aria-query'

import { findProof } from './auditFixture'
import { tabStops } from './tabStops'
import type { KeyboardContract, UiFixture, UiModuleFixtures } from './uiFixtures'

type OverlayContract = Extract<KeyboardContract, { kind: 'overlay' }>
type CompositeContract = Extract<KeyboardContract, { kind: 'composite' }>
type CompositeKey = CompositeContract['keys'][number]

/** Let pending effects, focus moves and zero-delay timers land. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const fixtureFor = (mod: UiModuleFixtures, name: string): UiFixture => {
  const fixture = mod.fixtures.find((f) => f.name === name)
  if (!fixture) throw new Error(`${mod.module}: keyboard contract names unknown fixture '${name}'`)
  return fixture
}

const hasRole = (element: Element | null, role: ARIARole, name?: string | RegExp): boolean =>
  element !== null && screen.queryAllByRole(role, name === undefined ? {} : { name }).includes(element as HTMLElement)

const describeElement = (element: Element | null): string => {
  if (!element || element === document.body) return 'document.body'
  const role = element.getAttribute('role') ?? element.tagName.toLowerCase()
  const label = element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? ''
  return `${role} "${label}"`
}

const focus = (element: HTMLElement) => act(() => element.focus())

export type OverlayObservation = {
  /** 'as declared', or a description of where focus actually landed. */
  initialFocus: string
  trapsTab: boolean
  escapeCloses: boolean
  returnsFocus: boolean
}

/** The values a contract declares, in the shape `observeOverlay` reports. */
export const declaredOverlay = (contract: OverlayContract): OverlayObservation => ({
  initialFocus: 'as declared',
  trapsTab: contract.trapsTab,
  escapeCloses: contract.escapeCloses,
  returnsFocus: contract.returnsFocus,
})

/**
 * Open an overlay from its closed fixture with the contract's `openWith`,
 * then report initial focus, whether Tab is held inside it, whether Escape
 * closes it, and whether focus is back on the trigger afterwards.
 */
export const observeOverlay = async (
  mod: UiModuleFixtures,
  contract: OverlayContract,
): Promise<OverlayObservation> => {
  const label = `${mod.module}/${contract.fixture}`
  const fixture = fixtureFor(mod, contract.fixture)
  if (fixture.audits !== 'open') throw new Error(`${label}: an overlay contract must name an 'open' fixture`)

  render(fixture.render())
  await settle()
  // Captured before opening: a modal overlay hides everything outside it.
  const trigger = screen.getByRole(contract.trigger.role, { name: contract.trigger.name })
  if (findProof(fixture.proof)) throw new Error(`${label}: open before the keyboard opened it`)

  focus(trigger)
  switch (contract.openWith) {
    case 'click':
      fireEvent.click(trigger)
      break
    case 'Enter':
    case 'ArrowDown':
      fireEvent.keyDown(trigger, { key: contract.openWith })
      break
    case 'focus':
      // Focus already moved above; settling lets a delayed open fire.
      break
    case 'contextmenu':
      // What Shift+F10 (or the Menu key) does in a browser: a keydown, then
      // the contextmenu event. The keydown is what tells Radix the menu was
      // opened from the keyboard.
      fireEvent.keyDown(trigger, { key: 'F10', shiftKey: true })
      fireEvent.contextMenu(trigger)
      break
  }
  await settle()

  const content = findProof(fixture.proof)
  if (!content) throw new Error(`${label}: ${contract.openWith} did not open it`)

  const active = document.activeElement
  const expected = contract.initialFocus
  // 'content' means focus moved into the opened layer: the portal root the
  // proof sits in (a Popover's search box need not be inside its listbox).
  const layer = content.closest('body > *') ?? content
  const initialFocusMatches =
    expected === 'trigger'
      ? active === trigger
      : expected === 'content'
        ? active !== null && active !== trigger && layer.contains(active)
        : hasRole(active, expected.role, expected.name)

  // "Traps Tab": at both edges of the layer's Tab stops, Tab (forward from
  // the last, backward from the first) has its default prevented — so the
  // browser cannot move focus out — and focus is still inside the layer.
  // With two or more stops it must also wrap to the opposite edge. The key
  // goes to whatever holds focus after focusing the edge, because a Radix
  // menu forwards focus from its own Tab stop to an item.
  const stops = tabStops(layer)
  const held = (edge: HTMLElement, shiftKey: boolean, wrapsTo?: HTMLElement): boolean => {
    focus(edge)
    const prevented = !fireEvent.keyDown(document.activeElement ?? edge, { key: 'Tab', shiftKey })
    const now = document.activeElement
    return prevented && layer.contains(now) && (wrapsTo === undefined || now === wrapsTo)
  }
  const first = stops[0]
  const last = stops[stops.length - 1]
  const wraps = stops.length >= 2
  const trapsTab =
    stops.length > 0 && held(last, false, wraps ? first : undefined) && held(first, true, wraps ? last : undefined)

  // Escape is pressed from where opening put focus, and sent to the focused
  // element as a real key press would be.
  if (active instanceof HTMLElement && active !== document.body) focus(active)
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await settle()
  const escapeCloses = findProof(fixture.proof) === null

  return {
    initialFocus: initialFocusMatches ? 'as declared' : describeElement(active),
    trapsTab,
    escapeCloses,
    returnsFocus: escapeCloses && document.activeElement === trigger,
  }
}

/** Where each key must land, by item index, starting from a fixed item. */
const keyPlan = (key: CompositeKey, last: number): { from: number; to: number } => {
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return { from: 0, to: 1 }
    case 'ArrowUp':
    case 'ArrowLeft':
      return { from: 1, to: 0 }
    case 'Home':
      return { from: last, to: 0 }
    case 'End':
      return { from: 0, to: last }
  }
}

const itemLabel = (element: Element | undefined): string => element?.textContent?.trim() ?? '(none)'

/** The item each declared key should land on, in the shape `observeComposite` reports. */
export const declaredComposite = (contract: CompositeContract, itemNames: string[]): Record<string, string> =>
  Object.fromEntries(contract.keys.map((key) => [key, itemNames[keyPlan(key, itemNames.length - 1).to]]))

/**
 * Render the contract's fixture (opening it first when it is an opened
 * state), then press each key from a fixed starting item and report which
 * item became current: the focused one, or for cmdk — which keeps DOM focus
 * in its input — the `aria-selected` one.
 */
export const observeComposite = async (
  mod: UiModuleFixtures,
  contract: CompositeContract,
): Promise<{ itemNames: string[]; landed: Record<string, string> }> => {
  const label = `${mod.module}/${contract.fixture}`
  const fixture = fixtureFor(mod, contract.fixture)

  render(fixture.render())
  await settle()
  if (fixture.audits === 'open') {
    await fixture.open({ screen, fireEvent, act })
    await settle()
  }

  const { role, name } = contract.container
  const container = screen.getByRole(role, name === undefined ? {} : { name })
  const items = () => within(container).getAllByRole(contract.item.role)
  const itemNames = items().map((item) => itemLabel(item))
  if (itemNames.length < 2) throw new Error(`${label}: a composite needs at least two ${contract.item.role} items`)
  const last = itemNames.length - 1
  const bySelection = contract.source === 'cmdk'

  const current = (): Element | undefined =>
    bySelection
      ? items().find((item) => item.getAttribute('aria-selected') === 'true')
      : items().find((item) => item === document.activeElement)

  const moveTo = async (index: number) => {
    const item = items()[index]
    if (bySelection) {
      // cmdk selects the item under the pointer; DOM focus stays in its input.
      fireEvent.pointerMove(item)
    } else {
      focus(item)
    }
    await settle()
    if (current() !== item) throw new Error(`${label}: could not start from item ${index} (${itemLabel(item)})`)
  }

  const landed: Record<string, string> = {}
  for (const key of contract.keys) {
    await moveTo(keyPlan(key, last).from)
    // cmdk listens on its root; anything else receives the key on the focused item.
    fireEvent.keyDown(bySelection ? container : (document.activeElement ?? container), { key })
    await settle()
    landed[key] = itemLabel(current())
  }
  return { itemNames, landed }
}
