/**
 * @jest-environment jsdom
 *
 * A13 — AlertPopup's keyboard behaviour is entirely this repo's own code (no
 * Radix underneath). What works is asserted; what is missing is pinned with
 * its Record row, so a fix shows up here as a deliberate change.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { AlertPopupProvider, useAlertPopup } from './alert-popup'
import { Button } from './button'

function ShowNotificationButton() {
  const { show } = useAlertPopup()
  return (
    <Button
      variant="secondary"
      onClick={() => show({ tone: 'error', title: 'Merge failed', description: 'Try again.', duration: null })}
    >
      Show notification
    </Button>
  )
}

const showPopup = () => {
  render(
    <AlertPopupProvider>
      <ShowNotificationButton />
    </AlertPopupProvider>,
  )
  const trigger = screen.getByRole('button', { name: 'Show notification' })
  act(() => trigger.focus())
  fireEvent.click(trigger)
  return { trigger, popup: screen.getByRole('alert') }
}

describe('AlertPopup keyboard (A13)', () => {
  it('Dismiss is a named button and removes the popup', async () => {
    const { popup } = showPopup()
    const dismiss = within(popup).getByRole('button', { name: 'Dismiss' })

    act(() => dismiss.focus())
    fireEvent.click(dismiss)

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('pins: showing it moves no focus to the popup', () => {
    // Recorded: R3. Focus stays on the control that called show(); the card
    // relies on its live role alone.
    const { trigger, popup } = showPopup()

    expect(document.activeElement).toBe(trigger)
    expect(popup.contains(document.activeElement)).toBe(false)
  })

  it('pins: Escape does not dismiss it', () => {
    // Recorded: R3.
    const { popup } = showPopup()
    const dismiss = within(popup).getByRole('button', { name: 'Dismiss' })
    act(() => dismiss.focus())

    fireEvent.keyDown(dismiss, { key: 'Escape' })

    expect(screen.getByRole('alert')).toBe(popup)
  })

  it('pins: after Dismiss, focus falls to the document body', async () => {
    // Recorded: R3. Nothing returns focus to the control that showed it.
    const { popup } = showPopup()
    const dismiss = within(popup).getByRole('button', { name: 'Dismiss' })
    act(() => dismiss.focus())

    fireEvent.click(dismiss)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

    expect(document.activeElement).toBe(document.body)
  })
})
