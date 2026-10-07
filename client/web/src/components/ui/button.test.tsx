/**
 * @jest-environment jsdom
 *
 * A13 — Button's own pending state. Enter and Space are the native button's.
 *
 * Pending is aria-disabled plus a click guard, not native `disabled`, so a
 * keyboard user who pressed the button keeps focus on it (R12, fixed in C9).
 * jsdom does no focus fix-up when an element becomes disabled, so "keeps
 * focus" is asserted as what decides it in a browser: the button is not
 * `disabled` and stays in the tab order.
 */
import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'

import { tabStops } from '../../testing/tabStops'
import { Button } from './button'

/** Goes pending on its first activation and never settles, like a request in flight. */
function SubmitOnceHarness({ onAction }: { onAction: () => void }) {
  const [pending, setPending] = useState(false)
  return (
    <Button
      pending={pending}
      onClick={() => {
        onAction()
        setPending(true)
      }}
    >
      Create workspace
    </Button>
  )
}

/**
 * What a browser does on Enter in a form field (HTML, implicit submission):
 * it fires a synthetic click at the form's default button, the first submit
 * button in tree order, unless that button is disabled. jsdom does not
 * implement implicit submission, so the test performs that step itself.
 */
const pressEnterIn = (field: HTMLElement) => {
  const defaultButton = field
    .closest('form')
    ?.querySelector<HTMLButtonElement>('button:not([type="button"]):not([type="reset"])')
  if (defaultButton && !defaultButton.disabled) defaultButton.click()
}

describe('Button (A13)', () => {
  it('a pending button is aria-disabled and busy, not natively disabled', () => {
    render(<Button pending>Create workspace</Button>)
    const button = screen.getByRole('button') as HTMLButtonElement

    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-busy')).toBe('true')
  })

  it('an idle button is enabled and not busy', () => {
    render(<Button>Create workspace</Button>)
    const button = screen.getByRole('button', { name: 'Create workspace' }) as HTMLButtonElement

    expect(button.disabled).toBe(false)
    expect(button.hasAttribute('aria-disabled')).toBe(false)
    expect(button.hasAttribute('aria-busy')).toBe(false)
  })

  it('a pending button stays in the tab order and keeps focus (R12)', () => {
    const { container } = render(<SubmitOnceHarness onAction={() => {}} />)
    const button = screen.getByRole('button', { name: 'Create workspace' })

    button.focus()
    fireEvent.click(button)

    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(tabStops(container)).toEqual([button])
    expect(document.activeElement).toBe(button)
  })

  it('a consumer `disabled` is still native disabled', () => {
    render(<Button disabled>Create workspace</Button>)

    expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true)
  })

  // Review L1: the pointer no longer passes through a pending button, so the
  // variant's hover and active fills would show at 50% opacity beside the wait
  // cursor. Read from the class list: jsdom applies no hover styles.
  it.each(['primary', 'secondary', 'ghost', 'destructive'] as const)(
    'a pending %s button keeps its resting fill on hover and press',
    (variant) => {
      const fills = (pending: boolean) => {
        const { unmount } = render(
          <Button variant={variant} pending={pending}>
            Create workspace
          </Button>,
        )
        const tokens = screen.getByRole('button').className.split(/\s+/)
        unmount()
        const rest = tokens.find((token) => /^bg-/.test(token))?.slice('bg-'.length) ?? 'transparent'
        const of = (state: string) => tokens.find((token) => token.startsWith(`${state}:bg-`))?.slice(`${state}:bg-`.length)
        return { rest, hover: of('hover'), active: of('active') }
      }
      // Not vacuous: idle, hover changes the fill.
      const idle = fills(false)
      expect(idle.hover).not.toBe(idle.rest)

      const pending = fills(true)
      expect(pending.hover).toBe(pending.rest)
      expect(pending.active).toBe(pending.rest)
    },
  )

  describe('a pending button cannot be activated again', () => {
    it('a second click is a no-op: the action runs once', () => {
      const onAction = jest.fn()
      render(<SubmitOnceHarness onAction={onAction} />)
      const button = screen.getByRole('button', { name: 'Create workspace' })

      fireEvent.click(button)
      fireEvent.click(button)
      // Enter and Space on a native button dispatch a click, as this does.
      button.click()

      expect(onAction).toHaveBeenCalledTimes(1)
    })

    it('a pending submit button does not submit its form, by click or by Enter in a field', () => {
      const onSubmit = jest.fn((event: { preventDefault: () => void }) => event.preventDefault())
      const form = (pending: boolean) => (
        <form onSubmit={onSubmit}>
          <input aria-label="Workspace name" />
          <Button type="submit" pending={pending}>
            Create workspace
          </Button>
        </form>
      )
      const { rerender } = render(form(false))
      const field = screen.getByRole('textbox', { name: 'Workspace name' })
      const button = screen.getByRole('button', { name: 'Create workspace' })

      // Not vacuous: idle, both paths submit.
      button.click()
      pressEnterIn(field)
      expect(onSubmit).toHaveBeenCalledTimes(2)

      rerender(form(true))
      fireEvent.click(button)
      button.click()
      pressEnterIn(field)

      expect(onSubmit).toHaveBeenCalledTimes(2)
    })
  })

  describe('a pending button stays hit-testable (A13 stage 2, Step 0)', () => {
    // The pending variant's own utilities, injected for real: jsdom loads no
    // stylesheet, so without them `pointer-events: none` could never be seen
    // and the case could not go red. A pointer hit test (the reflow harness's
    // `isHitAtCentre`) skips an element whose pointer-events is none.
    let style: HTMLStyleElement
    beforeEach(() => {
      style = document.createElement('style')
      style.textContent = '.pointer-events-none{pointer-events:none}.cursor-wait{cursor:wait}'
      document.head.appendChild(style)
    })
    afterEach(() => style.remove())

    it('takes the pointer and shows the wait cursor', () => {
      render(<Button pending>Create workspace</Button>)
      const button = screen.getByRole('button', { name: 'Create workspace' })

      expect(getComputedStyle(button).pointerEvents).not.toBe('none')
      expect(getComputedStyle(button).cursor).toBe('wait')
    })

    it('a click, Enter and Space do not run its handler', () => {
      const onClick = jest.fn()
      render(
        <Button pending onClick={onClick}>
          Create workspace
        </Button>,
      )
      const button = screen.getByRole('button', { name: 'Create workspace' })

      fireEvent.click(button)
      // A native button turns Enter (on keydown) and Space (on keyup) into a
      // click; jsdom does not, so each key is followed by the click it causes.
      fireEvent.keyDown(button, { key: 'Enter', code: 'Enter' })
      button.click()
      fireEvent.keyDown(button, { key: ' ', code: 'Space' })
      fireEvent.keyUp(button, { key: ' ', code: 'Space' })
      button.click()

      expect(onClick).not.toHaveBeenCalled()
    })
  })

  describe('a pending button keeps its action name (A10 flag; A-T3e §6)', () => {
    // jsdom loads no stylesheet, so the two Tailwind utilities are injected
    // for real: without them a `visibility: hidden` label would still count
    // toward the accessible name, and this test could not go red.
    let style: HTMLStyleElement
    beforeEach(() => {
      style = document.createElement('style')
      style.textContent = '.invisible{visibility:hidden}.opacity-0{opacity:0}'
      document.head.appendChild(style)
    })
    afterEach(() => style.remove())

    it('is named by its label, not "Loading"', () => {
      render(<Button pending>Create workspace</Button>)

      expect(screen.getByRole('button', { name: 'Create workspace' }).getAttribute('aria-busy')).toBe('true')
    })

    it('carries no status inside the button; aria-busy is the state', () => {
      render(<Button pending>Create workspace</Button>)

      expect(within(screen.getByRole('button')).queryByRole('status')).toBeNull()
    })
  })
})
