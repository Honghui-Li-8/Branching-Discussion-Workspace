// A13 — a11y fixtures for ui/badge (registry: testing/uiFixtures.ts).
// One fixture per status. Colour contrast is off in jsdom (ADR-0004); the
// badge pairs are checked by arithmetic in the contrast ledger instead.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Badge, type BadgeStatus } from './badge'

const STATUSES: BadgeStatus[] = [
  'success',
  'warning',
  'info',
  'exploring',
  'merged',
  'pending',
  'folded',
  'selected',
  'read-only',
  'error',
]

const fixtures: UiModuleFixtures = {
  module: 'badge',
  render: 'direct',
  openPrimitives: [],
  fixtures: STATUSES.map((status) => ({
    name: status,
    audits: 'static' as const,
    render: () => <Badge status={status}>{status}</Badge>,
  })),
  keyboard: [{ kind: 'none', reason: 'A static label; not focusable.' }],
}

export default fixtures
