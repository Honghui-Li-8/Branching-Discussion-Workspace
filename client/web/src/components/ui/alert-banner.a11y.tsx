// A13 — a11y fixtures for ui/alert-banner (registry: testing/uiFixtures.ts).
// One fixture per tone: error renders role="alert", the others role="status".
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { AlertBanner, type AlertTone } from './alert-banner'

const TONES: Array<[AlertTone, string, string]> = [
  ['success', 'Branch merged', 'The conclusion was added to the parent conversation.'],
  ['warning', 'Unsaved draft', 'Your reply has not been sent yet.'],
  ['error', 'Sign-in failed', 'Check your email address and try again.'],
  ['info', 'Read-only workspace', 'You can read this workspace but not reply.'],
]

const fixtures: UiModuleFixtures = {
  module: 'alert-banner',
  render: 'direct',
  openPrimitives: [],
  fixtures: TONES.map(([tone, title, body]) => ({
    name: tone,
    audits: 'static' as const,
    render: () => (
      <AlertBanner tone={tone} title={title}>
        {body}
      </AlertBanner>
    ),
  })),
  keyboard: [{ kind: 'none', reason: 'A static message with nothing to operate; error is role="alert", the other tones role="status".' }],
}

export default fixtures
