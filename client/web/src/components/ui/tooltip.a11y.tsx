// A13 — a11y fixtures for ui/tooltip (registry: testing/uiFixtures.ts).
// Opened by keyboard focus, the path a keyboard user takes; delayDuration={0}
// removes the provider's hover delay so the open lands in the flush.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import { AppTooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

const fixtures: UiModuleFixtures = {
  module: 'tooltip',
  render: 'portal',
  openPrimitives: ['Tooltip'],
  fixtures: [
    {
      name: 'open on focus',
      audits: 'open',
      primitive: 'Tooltip',
      where: 'portal',
      render: () => (
        <AppTooltipProvider>
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Button variant="ghost" aria-label="Branch">
                <svg aria-hidden="true" focusable="false" width="16" height="16" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Branch this message</TooltipContent>
          </Tooltip>
        </AppTooltipProvider>
      ),
      open: ({ screen, act }) => {
        const trigger = screen.getByRole('button', { name: 'Branch' })
        act(() => trigger.focus())
      },
      proof: { role: 'tooltip', name: 'Branch this message' },
    },
  ],
  keyboard: [
    {
      // Focus opens it and stays on the trigger; Escape hides it.
      kind: 'overlay',
      fixture: 'open on focus',
      source: 'radix',
      trigger: { role: 'button', name: 'Branch' },
      openWith: 'focus',
      initialFocus: 'trigger',
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: false,
    },
  ],
}

export default fixtures
