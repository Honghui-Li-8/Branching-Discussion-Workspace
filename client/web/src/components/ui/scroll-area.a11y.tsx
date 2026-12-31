// A13 — a11y fixtures for ui/scroll-area (registry: testing/uiFixtures.ts).
// h-28 is a spacing-scale step (ADR-0003). Whether the viewport is reachable
// by keyboard is a real-browser check (S1, R11); jsdom has no overflow.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { ScrollArea } from './scroll-area'

const fixtures: UiModuleFixtures = {
  module: 'scroll-area',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'vertical list',
      audits: 'static',
      render: () => (
        <ScrollArea className="h-28 w-64">
          {Array.from({ length: 12 }, (_, i) => (
            <p key={i}>Folded node {i + 1}</p>
          ))}
        </ScrollArea>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'none',
      reason:
        'Radix ScrollArea adds no key handling. Whether its viewport is a Tab stop when it overflows is a real-browser check (S1, R11).',
    },
  ],
}

export default fixtures
