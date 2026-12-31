// A13 — a11y fixtures for ui/separator (registry: testing/uiFixtures.ts).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Separator } from './separator'

const fixtures: UiModuleFixtures = {
  module: 'separator',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'horizontal',
      audits: 'static',
      render: () => (
        <div>
          <p>Above</p>
          <Separator />
          <p>Below</p>
        </div>
      ),
    },
    {
      name: 'vertical',
      audits: 'static',
      render: () => (
        <div className="flex h-10 gap-4">
          <span>Left</span>
          <Separator orientation="vertical" />
          <span>Right</span>
        </div>
      ),
    },
  ],
  keyboard: [{ kind: 'none', reason: 'A decorative rule; not focusable.' }],
}

export default fixtures
