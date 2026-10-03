// A13 — a11y fixtures for ui/context-menu (registry: testing/uiFixtures.ts).
// Radix ContextMenu gives its menu no accessible name (unlike DropdownMenu,
// which labels the menu by its trigger), so the proof is the menu that
// contains a named item. An unnamed menu is not an axe violation.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './context-menu'

const fixtures: UiModuleFixtures = {
  module: 'context-menu',
  render: 'portal',
  openPrimitives: ['ContextMenu'],
  fixtures: [
    {
      name: 'open, with a destructive item',
      audits: 'open',
      primitive: 'ContextMenu',
      where: 'portal',
      render: () => (
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <Button variant="ghost">Database selection</Button>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuLabel>Workspace</ContextMenuLabel>
            <ContextMenuItem>Rename</ContextMenuItem>
            <ContextMenuItem>Duplicate</ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem destructive>Delete</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.contextMenu(screen.getByRole('button', { name: 'Database selection' }))
      },
      proof: { role: 'menu', containing: { role: 'menuitem', name: 'Rename' } },
    },
  ],
  keyboard: [
    {
      // openWith 'contextmenu' is the browser's Shift+F10 / Menu key: a
      // keydown, then the contextmenu event. Radix menus swallow Tab, so Tab
      // does not leave an open menu; Escape does (recorded, R15).
      kind: 'overlay',
      fixture: 'open, with a destructive item',
      source: 'radix',
      trigger: { role: 'button', name: 'Database selection' },
      openWith: 'contextmenu',
      initialFocus: { role: 'menuitem', name: 'Rename' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
    {
      kind: 'composite',
      fixture: 'open, with a destructive item',
      source: 'radix',
      container: { role: 'menu' },
      item: { role: 'menuitem' },
      keys: ['ArrowDown', 'ArrowUp', 'Home', 'End'],
    },
  ],
}

export default fixtures
