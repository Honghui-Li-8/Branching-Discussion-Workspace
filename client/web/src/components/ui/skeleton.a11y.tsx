// A13 — a11y fixtures for ui/skeleton (registry: testing/uiFixtures.ts).
// Skeleton is aria-hidden; Spinner is a named status (default "Loading").
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Skeleton, Spinner } from './skeleton'

const fixtures: UiModuleFixtures = {
  module: 'skeleton',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    { name: 'skeleton', audits: 'static', render: () => <Skeleton className="h-8 w-40" /> },
    { name: 'spinner, default label', audits: 'static', render: () => <Spinner /> },
    {
      name: 'spinner, named',
      audits: 'static',
      render: () => <Spinner label="Loading workspaces" tone="current" />,
    },
  ],
  keyboard: [{ kind: 'none', reason: 'Skeleton is aria-hidden and Spinner is a status; neither is focusable.' }],
}

export default fixtures
