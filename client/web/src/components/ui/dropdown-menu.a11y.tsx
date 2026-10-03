// A13 — a11y fixtures for ui/dropdown-menu (registry: testing/uiFixtures.ts).
// The Popper case: the menu positions through floating-ui, so this fixture is
// what proves the audit's act() flush lets that update land before the scan.
// Radix labels the menu by its trigger, hence the named proof.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu'

const fixtures: UiModuleFixtures = {
  module: 'dropdown-menu',
  render: 'portal',
  openPrimitives: ['DropdownMenu'],
  fixtures: [
    {
      name: 'open, with a destructive item',
      audits: 'open',
      primitive: 'DropdownMenu',
      where: 'portal',
      render: () => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">Workspace actions</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>Rename</DropdownMenuItem>
            <DropdownMenuItem>Duplicate</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
      // Radix opens the menu on its own keydown; Enter does not synthesize a click in jsdom.
      open: ({ screen, fireEvent }) => {
        fireEvent.keyDown(screen.getByRole('button', { name: 'Workspace actions' }), { key: 'Enter' })
      },
      proof: { role: 'menu', name: 'Workspace actions' },
    },
  ],
  keyboard: [
    {
      // Radix menus swallow Tab (their content prevents it), so Tab does not
      // leave an open menu; Escape does (recorded, R15).
      kind: 'overlay',
      fixture: 'open, with a destructive item',
      source: 'radix',
      trigger: { role: 'button', name: 'Workspace actions' },
      openWith: 'Enter',
      initialFocus: { role: 'menuitem', name: 'Rename' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
    {
      kind: 'composite',
      fixture: 'open, with a destructive item',
      source: 'radix',
      container: { role: 'menu', name: 'Workspace actions' },
      item: { role: 'menuitem' },
      keys: ['ArrowDown', 'ArrowUp', 'Home', 'End'],
    },
  ],
}

export default fixtures
