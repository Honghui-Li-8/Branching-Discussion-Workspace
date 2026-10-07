// A13 — a11y fixtures for ui/layout (registry: testing/uiFixtures.ts).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Cluster, Container, Stack } from './layout'

const fixtures: UiModuleFixtures = {
  module: 'layout',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      // A06: registration, not evidence — inert containers pass axe by
      // construction. Listed so the shell's building blocks are on record
      // as scanned, and so an `as` misuse (a Stack rendered as an unlabeled
      // region, say) would surface here.
      name: 'landmark composition',
      audits: 'static',
      render: () => (
        <Container as="main">
          <Stack as="section" aria-label="Facts" gap="6">
            <h1>Trellis</h1>
            <Cluster as="ul" gap="2">
              <li>one</li>
              <li>two</li>
            </Cluster>
          </Stack>
        </Container>
      ),
    },
  ],
  keyboard: [{ kind: 'none', reason: 'Inert containers; Tab order is the DOM order of what they hold.' }],
}

export default fixtures
