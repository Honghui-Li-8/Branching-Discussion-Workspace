// A13 — a11y fixtures for ui/popover (registry: testing/uiFixtures.ts).
// PopoverContent is a role="dialog" with no title slot, so the consumer names
// it with aria-label, as CreateWorkspacePopover does; unnamed, it is a
// serious aria-dialog-name hit.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import { Popover, PopoverContent, PopoverTrigger } from './popover'

const fixtures: UiModuleFixtures = {
  module: 'popover',
  render: 'portal',
  openPrimitives: ['Popover'],
  fixtures: [
    {
      name: 'open, content named',
      audits: 'open',
      primitive: 'Popover',
      where: 'portal',
      render: () => (
        <Popover>
          <PopoverTrigger asChild>
            <Button>Create</Button>
          </PopoverTrigger>
          <PopoverContent aria-label="Create workspace">
            <label htmlFor="a13-popover-name">Workspace name</label>
            <input id="a13-popover-name" type="text" />
            <Button>Create workspace</Button>
          </PopoverContent>
        </Popover>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Create' }))
      },
      proof: { role: 'dialog', name: 'Create workspace' },
    },
  ],
  keyboard: [
    {
      // Non-modal, yet Radix's FocusScope loops Tab inside the content, so
      // Tab never leaves it; Escape does (recorded, R15; S1 confirms).
      kind: 'overlay',
      fixture: 'open, content named',
      source: 'radix',
      trigger: { role: 'button', name: 'Create' },
      openWith: 'click',
      // Radix's FocusScope focuses the first tabbable element in the content.
      initialFocus: { role: 'textbox', name: 'Workspace name' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
  ],
}

export default fixtures
