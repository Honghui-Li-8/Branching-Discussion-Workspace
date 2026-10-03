// A13 — a11y fixtures for ui/sheet (registry: testing/uiFixtures.ts).
// Renders closed; `open` clicks the trigger, and the guard proves the sheet's
// dialog is portalled out of the render container.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from './sheet'

const fixtures: UiModuleFixtures = {
  module: 'sheet',
  render: 'portal',
  openPrimitives: ['Sheet'],
  fixtures: [
    {
      name: 'open, titled and described',
      audits: 'open',
      primitive: 'Sheet',
      where: 'portal',
      render: () => (
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="secondary">Open navigation</Button>
          </SheetTrigger>
          <SheetContent>
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Jump to a section of the site.</SheetDescription>
            <nav aria-label="Site">
              <ul>
                <li>
                  <a href="/#features">Features</a>
                </li>
                <li>
                  <a href="/changelog">Changelog</a>
                </li>
              </ul>
            </nav>
            <SheetClose asChild>
              <Button variant="secondary">Close</Button>
            </SheetClose>
          </SheetContent>
        </Sheet>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
      },
      proof: { role: 'dialog', name: 'Navigation' },
    },
  ],
  keyboard: [
    {
      // Radix skips links when it picks initial focus, so focus starts on
      // Close, the first non-link stop, not on the Features link above it.
      kind: 'overlay',
      fixture: 'open, titled and described',
      source: 'radix',
      trigger: { role: 'button', name: 'Open navigation' },
      openWith: 'click',
      initialFocus: { role: 'button', name: 'Close' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
  ],
}

export default fixtures
