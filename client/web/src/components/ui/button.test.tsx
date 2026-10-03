/**
 * @jest-environment jsdom
 *
 * A13 — Button's own pending state. Enter and Space are the native button's.
 */
import { render, screen } from '@testing-library/react'

import { Button } from './button'

describe('Button (A13)', () => {
  it('a pending button is disabled and busy', () => {
    render(<Button pending>Create workspace</Button>)
    const button = screen.getByRole('button') as HTMLButtonElement

    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
  })

  it('an idle button is enabled and not busy', () => {
    render(<Button>Create workspace</Button>)
    const button = screen.getByRole('button', { name: 'Create workspace' }) as HTMLButtonElement

    expect(button.disabled).toBe(false)
    expect(button.hasAttribute('aria-busy')).toBe(false)
  })
})
