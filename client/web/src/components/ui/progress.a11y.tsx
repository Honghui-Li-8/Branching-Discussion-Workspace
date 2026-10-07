// A13 — a11y fixtures for ui/progress (registry: testing/uiFixtures.ts).
// A progressbar needs a name; unlabelled, the scan reports
// aria-progressbar-name (the consumer's job, so the fixture names it).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Progress } from './progress'

const fixtures: UiModuleFixtures = {
  module: 'progress',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'determinate, labelled',
      audits: 'static',
      render: () => <Progress value={70} aria-label="Merge progress" />,
    },
  ],
  keyboard: [{ kind: 'none', reason: 'A read-only value; not focusable.' }],
}

export default fixtures
