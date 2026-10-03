// A13 — a11y fixtures for ui/dialog (registry: testing/uiFixtures.ts).
// Renders closed; `open` clicks the trigger, so the guard proves the dialog
// was absent before and is portalled out of the render container after.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog'

const fixtures: UiModuleFixtures = {
  module: 'dialog',
  render: 'portal',
  openPrimitives: ['Dialog'],
  fixtures: [
    {
      name: 'open, titled and described',
      audits: 'open',
      primitive: 'Dialog',
      where: 'portal',
      render: () => (
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Rename workspace</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Rename workspace</DialogTitle>
            <DialogDescription>Choose a name you will recognise in the sidebar.</DialogDescription>
            <label htmlFor="a13-dialog-name">Workspace name</label>
            <input id="a13-dialog-name" type="text" />
            <DialogClose asChild>
              <Button variant="secondary">Cancel</Button>
            </DialogClose>
            <Button>Save</Button>
          </DialogContent>
        </Dialog>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Rename workspace' }))
      },
      proof: { role: 'dialog', name: 'Rename workspace' },
    },
  ],
  keyboard: [
    {
      kind: 'overlay',
      fixture: 'open, titled and described',
      source: 'radix',
      trigger: { role: 'button', name: 'Rename workspace' },
      openWith: 'click',
      initialFocus: { role: 'textbox', name: 'Workspace name' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
  ],
}

export default fixtures
