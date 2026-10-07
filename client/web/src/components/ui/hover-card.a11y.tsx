// A13 — a11y fixtures for ui/hover-card (registry: testing/uiFixtures.ts).
// Opened by keyboard focus with openDelay={0}. Radix still opens through a
// window.setTimeout(openDelay), so `open` waits one macrotask inside act()
// for it to fire. The card has no role, so the
// proof is its text, which differs from the trigger's. Its content is not
// keyboard-reachable (Radix by design; recorded, R6).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './hover-card'

const fixtures: UiModuleFixtures = {
  module: 'hover-card',
  render: 'portal',
  openPrimitives: ['HoverCard'],
  fixtures: [
    {
      name: 'open on focus',
      audits: 'open',
      primitive: 'HoverCard',
      where: 'portal',
      render: () => (
        <HoverCard openDelay={0}>
          <HoverCardTrigger asChild>
            <a href="/workspaces/db">Database selection</a>
          </HoverCardTrigger>
          <HoverCardContent>
            <p>Last activity 2 days ago</p>
          </HoverCardContent>
        </HoverCard>
      ),
      open: async ({ screen, act }) => {
        const trigger = screen.getByRole('link', { name: 'Database selection' })
        await act(async () => {
          trigger.focus()
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
      },
      proof: { text: 'Last activity 2 days ago' },
    },
  ],
  keyboard: [
    {
      // Focus opens it and stays on the trigger; the card's own content is
      // not reachable by keyboard (Radix by design, R6).
      kind: 'overlay',
      fixture: 'open on focus',
      source: 'radix',
      trigger: { role: 'link', name: 'Database selection' },
      openWith: 'focus',
      initialFocus: 'trigger',
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: false,
    },
  ],
}

export default fixtures
