// A13 — a11y fixtures for ui/button (registry: testing/uiFixtures.ts).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'

const fixtures: UiModuleFixtures = {
  module: 'button',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    { name: 'primary', audits: 'static', render: () => <Button>Approve and merge</Button> },
    { name: 'secondary', audits: 'static', render: () => <Button variant="secondary">Cancel</Button> },
    { name: 'ghost', audits: 'static', render: () => <Button variant="ghost">Show details</Button> },
    {
      name: 'destructive',
      audits: 'static',
      render: () => <Button variant="destructive">Delete workspace</Button>,
    },
    {
      // Icon-only controls take their name from aria-label (A-T3e, Q11).
      name: 'icon-only, named',
      audits: 'static',
      render: () => (
        <Button variant="ghost" aria-label="Add workspace">
          <svg aria-hidden="true" focusable="false" width="16" height="16" />
        </Button>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'native',
      note: 'A native <button>: Enter and Space activate it. Pending sets disabled and aria-busy (button.test.tsx); where focus goes then is R12.',
    },
  ],
}

export default fixtures
