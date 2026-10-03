/**
 * @jest-environment jsdom
 *
 * A13 — FormField's own aria wiring: an error marks the control invalid and
 * describes it by the error, without dropping a description the consumer set.
 */
import { render, screen } from '@testing-library/react'

import { FormField, Input } from './form-field'

describe('FormField (A13)', () => {
  it('without an error the control is neither invalid nor described', () => {
    render(
      <FormField id="ff-name" label="Workspace name">
        <Input id="ff-name" />
      </FormField>,
    )
    const input = screen.getByRole('textbox', { name: 'Workspace name' })

    expect(input.hasAttribute('aria-invalid')).toBe(false)
    expect(input.hasAttribute('aria-describedby')).toBe(false)
  })

  it('an error sets aria-invalid and describes the control by the error, then the consumer hint', () => {
    render(
      <>
        <FormField id="ff-email" label="Email" error="Enter an email address.">
          <Input id="ff-email" type="email" aria-describedby="ff-email-hint" />
        </FormField>
        <p id="ff-email-hint">We never share it.</p>
      </>,
    )
    const input = screen.getByRole('textbox', { name: 'Email' })

    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toBe('ff-email-error ff-email-hint')
    expect(screen.getByRole('textbox', { description: 'Enter an email address. We never share it.' })).toBe(input)
  })
})
