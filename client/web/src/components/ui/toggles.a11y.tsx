// A13 — a11y fixtures for ui/toggles (registry: testing/uiFixtures.ts).
// Each control in its labelled consumer use: unlabelled, Checkbox, Switch and
// RadioGroupItem are critical button-name hits, and naming them is the
// consumer's job. The unchecked-boundary contrast is recorded (R2).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import {
  Checkbox,
  RadioGroup,
  RadioGroupItem,
  Switch,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
} from './toggles'

const fixtures: UiModuleFixtures = {
  module: 'toggles',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'checkbox, labelled',
      audits: 'static',
      render: () => (
        <div className="flex items-center gap-2">
          <Checkbox id="a13-tg-checkbox" defaultChecked />
          <label htmlFor="a13-tg-checkbox">Show folded branches</label>
        </div>
      ),
    },
    {
      name: 'switch, labelled',
      audits: 'static',
      render: () => (
        <div className="flex items-center gap-2">
          <Switch id="a13-tg-switch" />
          <label htmlFor="a13-tg-switch">Compact tree</label>
        </div>
      ),
    },
    {
      name: 'radio group, named',
      audits: 'static',
      render: () => (
        <RadioGroup aria-label="Default view" defaultValue="tree">
          <div className="flex items-center gap-2">
            <RadioGroupItem id="a13-tg-radio-tree" value="tree" />
            <label htmlFor="a13-tg-radio-tree">Tree</label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem id="a13-tg-radio-outline" value="outline" />
            <label htmlFor="a13-tg-radio-outline">Outline</label>
          </div>
        </RadioGroup>
      ),
    },
    {
      name: 'toggle, text label',
      audits: 'static',
      render: () => <Toggle>Pin branch</Toggle>,
    },
    {
      name: 'toggle group, named',
      audits: 'static',
      render: () => (
        <ToggleGroup type="single" defaultValue="tree" aria-label="Sidebar view">
          <ToggleGroupItem value="tree">Tree</ToggleGroupItem>
          <ToggleGroupItem value="outline">Outline</ToggleGroupItem>
        </ToggleGroup>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'composite',
      fixture: 'radio group, named',
      source: 'radix',
      container: { role: 'radiogroup', name: 'Default view' },
      item: { role: 'radio' },
      keys: ['ArrowDown', 'ArrowUp'],
    },
    {
      // A single-choice ToggleGroup is a radiogroup of radios in Radix.
      kind: 'composite',
      fixture: 'toggle group, named',
      source: 'radix',
      container: { role: 'radiogroup', name: 'Sidebar view' },
      item: { role: 'radio' },
      keys: ['ArrowRight', 'ArrowLeft'],
    },
    {
      kind: 'native',
      note: 'Checkbox, Switch and Toggle are buttons: Space toggles them (Radix Checkbox ignores Enter, per WAI-ARIA).',
    },
  ],
}

export default fixtures
