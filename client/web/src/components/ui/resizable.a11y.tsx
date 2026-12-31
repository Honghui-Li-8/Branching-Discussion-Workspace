// A13 — a11y fixtures for ui/resizable (registry: testing/uiFixtures.ts).
// The group needs a height to lay out; h-40 is a spacing-scale step, never
// px (ADR-0003). The separator has no accessible name (recorded, R5); that
// is not a serious/critical axe rule, so the scan stays clean.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './resizable'

const fixtures: UiModuleFixtures = {
  module: 'resizable',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'two panels with a handle',
      audits: 'static',
      render: () => (
        <div className="h-40">
          <ResizablePanelGroup orientation="horizontal">
            <ResizablePanel defaultSize={40}>
              <p>Tree</p>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel>
              <p>Conversation</p>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      ),
    },
  ],
  keyboard: [
    {
      // react-resizable-panels moves the separator with the arrow keys, but it
      // reads the panels' rendered sizes first. jsdom has no geometry, so the
      // library throws "Previous layout not found" on any arrow key; the keys
      // are checked in the real browser instead.
      kind: 'none',
      reason:
        'Library keyboard (react-resizable-panels): arrows on the focusable separator resize the panels. jsdom has no geometry, so this is checked at S1; the separator has no name (R5).',
    },
  ],
}

export default fixtures
