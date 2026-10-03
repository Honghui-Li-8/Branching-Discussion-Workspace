// A13 — a11y fixtures for ui/alert-dialog (registry: testing/uiFixtures.ts).
// Renders closed; `open` clicks the trigger, and the guard proves the
// alertdialog is portalled out of the render container.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from './alert-dialog'
import { Button } from './button'

const fixtures: UiModuleFixtures = {
  module: 'alert-dialog',
  render: 'portal',
  openPrimitives: ['AlertDialog'],
  fixtures: [
    {
      name: 'open, destructive confirmation',
      audits: 'open',
      primitive: 'AlertDialog',
      where: 'portal',
      render: () => (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive">Delete workspace…</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>Delete this workspace?</AlertDialogTitle>
            <AlertDialogDescription>Its branches and messages are removed for good.</AlertDialogDescription>
            <div className="flex justify-end gap-2">
              <AlertDialogCancel asChild>
                <Button variant="secondary">Cancel</Button>
              </AlertDialogCancel>
              <AlertDialogAction asChild>
                <Button variant="destructive">Delete</Button>
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Delete workspace…' }))
      },
      proof: { role: 'alertdialog', name: 'Delete this workspace?' },
    },
  ],
  keyboard: [
    {
      // Focus starts on Cancel, not the destructive action; Escape closes it.
      kind: 'overlay',
      fixture: 'open, destructive confirmation',
      source: 'radix',
      trigger: { role: 'button', name: 'Delete workspace…' },
      openWith: 'click',
      initialFocus: { role: 'button', name: 'Cancel' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
  ],
}

export default fixtures
