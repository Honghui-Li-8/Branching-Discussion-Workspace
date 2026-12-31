// A13 — a11y fixtures for ui/link (registry: testing/uiFixtures.ts).
// Internal and hash links render a router Link, so they need a router; the
// future flags match main.tsx and keep v6's deprecation warnings quiet.
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'

import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Link } from './link'

function Router({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{children}</MemoryRouter>
  )
}

const fixtures: UiModuleFixtures = {
  module: 'link',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'internal route',
      audits: 'static',
      render: () => (
        <Router>
          <Link to="/login">Sign in</Link>
        </Router>
      ),
    },
    {
      name: 'section anchor',
      audits: 'static',
      render: () => (
        <Router>
          <Link to="/#features">See the features</Link>
          <section id="features" aria-label="Features">
            <p>Branch a conversation instead of scrolling it.</p>
          </section>
        </Router>
      ),
    },
    {
      name: 'external, new tab',
      audits: 'static',
      render: () => (
        <Link href="https://github.com/" target="_blank" underline="always">
          Source on GitHub
        </Link>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'native',
      note: 'A native <a href>: Enter follows it. Our own code moves focus to a section-anchor target (link.test.tsx).',
    },
  ],
}

export default fixtures
