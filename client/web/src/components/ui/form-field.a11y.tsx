// A13 — a11y fixtures for ui/form-field (registry: testing/uiFixtures.ts).
// FormField wires aria-invalid and aria-describedby itself when given an
// error, so the error fixture checks that wiring passes the scan too.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { FormField, Input, Textarea } from './form-field'

const fixtures: UiModuleFixtures = {
  module: 'form-field',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'input',
      audits: 'static',
      render: () => (
        <FormField id="a13-ff-name" label="Workspace name">
          <Input id="a13-ff-name" placeholder="Database selection" />
        </FormField>
      ),
    },
    {
      name: 'input with an error',
      audits: 'static',
      render: () => (
        <FormField id="a13-ff-email" label="Email" error="Enter an email address.">
          <Input id="a13-ff-email" type="email" />
        </FormField>
      ),
    },
    {
      name: 'textarea',
      audits: 'static',
      render: () => (
        <FormField id="a13-ff-notes" label="Notes">
          <Textarea id="a13-ff-notes" />
        </FormField>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'native',
      note: 'Native input and textarea. Our own code wires aria-invalid and aria-describedby, with no key handling (form-field.test.tsx).',
    },
  ],
}

export default fixtures
