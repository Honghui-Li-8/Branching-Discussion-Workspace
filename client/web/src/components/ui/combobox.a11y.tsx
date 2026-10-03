// A13 — a11y fixtures for ui/combobox (registry: testing/uiFixtures.ts).
// The Combobox has no name route yet, so these two fixtures carry the
// module's known violations, pinned exactly and compared order-insensitively:
// the trigger is an unnamed role="combobox" (critical button-name), and once
// open its popup is an unnamed dialog (serious aria-dialog-name). C5 adds
// the label route and removes both pins. The open proof is cmdk's listbox,
// which cmdk labels "Suggestions" by default.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Combobox } from './combobox'

const OPTIONS = [
  { value: 'db', label: 'Database selection' },
  { value: 'launch', label: 'Launch plan' },
  { value: 'hiring', label: 'Hiring loop' },
]

const combobox = () => <Combobox options={OPTIONS} placeholder="Select a workspace…" searchPlaceholder="Search workspaces…" />

const fixtures: UiModuleFixtures = {
  module: 'combobox',
  render: 'trigger',
  openPrimitives: ['Combobox'],
  fixtures: [
    {
      name: 'closed',
      audits: 'static',
      render: combobox,
      known: [{ rule: 'button-name', removedBy: 'C5' }],
    },
    {
      name: 'opened',
      audits: 'open',
      primitive: 'Combobox',
      where: 'portal',
      render: combobox,
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('combobox'))
      },
      proof: { role: 'listbox', name: 'Suggestions' },
      known: [
        { rule: 'aria-dialog-name', removedBy: 'C5' },
        { rule: 'button-name', removedBy: 'C5' },
      ],
    },
  ],
  keyboard: [
    {
      // The trigger is unnamed until C5 (hence name ''); focus moves into the
      // popup's search box, and Escape returns it to the trigger. Radix
      // Popover loops Tab inside the popup; Escape leaves (recorded, R15).
      kind: 'overlay',
      fixture: 'opened',
      source: 'radix',
      trigger: { role: 'combobox', name: '' },
      openWith: 'click',
      initialFocus: 'content',
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
    {
      // cmdk keeps DOM focus in the search box and moves aria-selected.
      kind: 'composite',
      fixture: 'opened',
      source: 'cmdk',
      container: { role: 'listbox', name: 'Suggestions' },
      item: { role: 'option' },
      keys: ['ArrowDown', 'ArrowUp', 'Home', 'End'],
    },
  ],
}

export default fixtures
