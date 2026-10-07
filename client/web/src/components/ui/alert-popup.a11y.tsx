// A13 — a11y fixtures for ui/alert-popup (registry: testing/uiFixtures.ts).
// AlertPopup has no trigger of its own: a consumer control calls show(). A
// named harness button stands in for that control. `duration: null` keeps
// the card up for the scan instead of auto-dismissing. The card portals into
// document.body; alert/status take no name from content, so the proof is the
// live region that contains the Dismiss button.
import { useAlertPopup, AlertPopupProvider, type AlertPopupOptions } from './alert-popup'
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'

function ShowNotificationButton({ options }: { options: AlertPopupOptions }) {
  const { show } = useAlertPopup()
  return (
    <Button variant="secondary" onClick={() => show(options)}>
      Show notification
    </Button>
  )
}

function Harness({ options }: { options: AlertPopupOptions }) {
  return (
    <AlertPopupProvider>
      <ShowNotificationButton options={options} />
    </AlertPopupProvider>
  )
}

const fixtures: UiModuleFixtures = {
  module: 'alert-popup',
  render: 'portal',
  openPrimitives: ['AlertPopup'],
  fixtures: [
    {
      name: 'error, shown',
      audits: 'open',
      primitive: 'AlertPopup',
      where: 'portal',
      render: () => (
        <Harness
          options={{
            tone: 'error',
            title: 'Merge failed',
            description: 'The parent changed while you were away. Try again.',
            duration: null,
          }}
        />
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Show notification' }))
      },
      proof: { role: 'alert', containing: { role: 'button', name: 'Dismiss' } },
    },
    {
      name: 'info, shown',
      audits: 'open',
      primitive: 'AlertPopup',
      where: 'portal',
      render: () => (
        <Harness options={{ tone: 'info', description: 'Branch copied to the clipboard.', duration: null }} />
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Show notification' }))
      },
      proof: { role: 'status', containing: { role: 'button', name: 'Dismiss' } },
    },
  ],
  keyboard: [
    {
      // Our own code: show() moves no focus, Escape does nothing, and nothing
      // returns focus (R3). Dismiss is covered in alert-popup.test.tsx.
      kind: 'overlay',
      fixture: 'error, shown',
      source: 'custom',
      trigger: { role: 'button', name: 'Show notification' },
      openWith: 'click',
      initialFocus: 'trigger',
      escapeCloses: false,
      returnsFocus: false,
      trapsTab: false,
    },
  ],
}

export default fixtures
