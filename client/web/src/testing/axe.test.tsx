/**
 * @jest-environment jsdom
 *
 * A13 stage 2, slice 1 — the surface scan reaches portalled layers. A Radix
 * menu, dialog or popover renders into `document.body`, outside the render
 * container; a scan that stopped at the container would pass while one of
 * them is open and broken.
 */
import { createPortal } from 'react-dom'
import { render } from '@testing-library/react'

import { seriousViolations } from './axe'

/** An unnamed dialog portalled into the body, the way Radix places an open overlay. */
function PortalledUnnamedDialog() {
  return (
    <>
      <p>Page content</p>
      {createPortal(
        <div role="dialog" aria-modal="true">
          <button type="button">Close</button>
        </div>,
        document.body,
      )}
    </>
  )
}

describe('seriousViolations (A13)', () => {
  it('scans a portalled overlay, not only the render container', async () => {
    const { container } = render(<PortalledUnnamedDialog />)

    // Not vacuous: the dialog is outside the container.
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    const rules = (await seriousViolations(container)).map((v) => v.id)

    expect(rules).toContain('aria-dialog-name')
  })

  it('reports nothing for a clean render', async () => {
    const { container } = render(<p>Page content</p>)

    expect(await seriousViolations(container)).toEqual([])
  })
})
