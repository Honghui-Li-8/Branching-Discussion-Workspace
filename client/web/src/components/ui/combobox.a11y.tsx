// A13 — a11y fixtures for ui/combobox (registry: testing/uiFixtures.ts).
// The Combobox requires a name, in one of two forms: `aria-label` (the search
// box then defaults to "Search <label>"), or `aria-labelledby` pointing at a
// visible label, plus an explicit `searchLabel`. Both forms are audited open.
// The open proof is cmdk's listbox, which cmdk labels "Suggestions" by default.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Combobox } from './combobox'

const OPTIONS = [
  { value: 'db', label: 'Database selection' },
  { value: 'launch', label: 'Launch plan' },
  { value: 'hiring', label: 'Hiring loop' },
]

const labelled = () => (
  <Combobox
    aria-label="Workspace"
    options={OPTIONS}
    placeholder="Select a workspace…"
    searchPlaceholder="Search workspaces…"
  />
)

const labelledByVisibleLabel = () => (
  <div>
    <label id="a13-cb-merge-target" htmlFor="a13-cb-merge-target-trigger">
      Merge target
    </label>
    <Combobox
      id="a13-cb-merge-target-trigger"
      aria-labelledby="a13-cb-merge-target"
      searchLabel="Search merge targets"
      options={OPTIONS}
      placeholder="Pick a branch…"
    />
  </div>
)

const fixtures: UiModuleFixtures = {
  module: 'combobox',
  render: 'trigger',
  openPrimitives: ['Combobox'],
  fixtures: [
    { name: 'closed', audits: 'static', render: labelled },
    {
      name: 'opened',
      audits: 'open',
      primitive: 'Combobox',
      where: 'portal',
      render: labelled,
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('combobox', { name: 'Workspace' }))
      },
      proof: { role: 'listbox', name: 'Suggestions' },
    },
    {
      name: 'opened, labelled by a visible label',
      audits: 'open',
      primitive: 'Combobox',
      where: 'portal',
      render: labelledByVisibleLabel,
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('combobox', { name: 'Merge target' }))
      },
      proof: { role: 'listbox', name: 'Suggestions' },
    },
  ],
  keyboard: [
    {
      // Focus moves into the popup's search box, and Escape returns it to the
      // trigger. Radix Popover loops Tab inside the popup; Escape leaves
      // (recorded, R15).
      kind: 'overlay',
      fixture: 'opened',
      source: 'radix',
      trigger: { role: 'combobox', name: 'Workspace' },
      openWith: 'click',
      initialFocus: { role: 'combobox', name: 'Search Workspace' },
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
