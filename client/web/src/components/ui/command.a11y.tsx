// A13 — a11y fixtures for ui/command (registry: testing/uiFixtures.ts).
// Command renders inline, but CommandDialog portals through our Dialog, so
// the module lists it as an opened primitive. CommandDialog has no trigger
// slot (its children go inside the palette), so a named harness owns the
// open state and the button that sets it. The title and description are
// sr-only: a palette shows neither, but the dialog still needs a name.
//
// No CommandSeparator here: inside CommandList it renders role="separator"
// as a child of the listbox, which axe reports as serious
// aria-required-children. That is a module finding with no stage-1 fix
// scheduled, so it is reported for a decision rather than pinned (A13 C2
// deviation note).
import { useState } from 'react'

import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from './command'
import { DialogDescription, DialogTitle } from './dialog'

function PaletteItems() {
  return (
    <>
      <CommandInput placeholder="Search commands…" />
      <CommandList>
        <CommandEmpty>No matching command.</CommandEmpty>
        <CommandGroup heading="Workspace">
          <CommandItem>
            New workspace<CommandShortcut>⌘N</CommandShortcut>
          </CommandItem>
          <CommandItem>Rename workspace</CommandItem>
        </CommandGroup>
        <CommandGroup heading="Branch">
          <CommandItem>Branch from selection</CommandItem>
          <CommandItem>Merge into parent</CommandItem>
        </CommandGroup>
      </CommandList>
    </>
  )
}

function CommandDialogHarness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Open command palette
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search for a command to run.</DialogDescription>
        <PaletteItems />
      </CommandDialog>
    </>
  )
}

const fixtures: UiModuleFixtures = {
  module: 'command',
  render: 'direct',
  openPrimitives: ['CommandDialog'],
  fixtures: [
    {
      // cmdk's `label` names the search input through a hidden label.
      name: 'inline palette, labelled',
      audits: 'static',
      render: () => (
        <Command label="Command palette">
          <PaletteItems />
        </Command>
      ),
    },
    {
      name: 'dialog palette, opened',
      audits: 'open',
      primitive: 'CommandDialog',
      where: 'portal',
      render: () => <CommandDialogHarness />,
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Open command palette' }))
      },
      proof: { role: 'dialog', name: 'Command palette' },
    },
  ],
  keyboard: [
    {
      // cmdk keeps DOM focus in the search box and moves aria-selected.
      kind: 'composite',
      fixture: 'inline palette, labelled',
      source: 'cmdk',
      container: { role: 'listbox', name: 'Suggestions' },
      item: { role: 'option' },
      keys: ['ArrowDown', 'ArrowUp', 'Home', 'End'],
    },
    {
      // CommandDialog has no trigger slot, and Radix Dialog returns focus only
      // to its own DialogTrigger, so after Escape focus falls to the body (R14).
      kind: 'overlay',
      fixture: 'dialog palette, opened',
      source: 'radix',
      trigger: { role: 'button', name: 'Open command palette' },
      openWith: 'click',
      initialFocus: 'content',
      escapeCloses: true,
      returnsFocus: false,
      trapsTab: true,
    },
  ],
}

export default fixtures
