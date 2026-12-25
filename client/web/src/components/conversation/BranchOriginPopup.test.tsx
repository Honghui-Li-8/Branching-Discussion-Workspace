/**
 * @jest-environment jsdom
 *
 * A11e final review L4: the "Branch origin" popup is the annotator's
 * `.r6o-popup` too, at the library's `z-index: 1`, the level a later reply's
 * highlight layer also takes. It takes the popover level, as the follow-up
 * menu does (the 390 walk's F1).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import { BranchOriginPopup } from './BranchOriginPopup'
import { zIndex } from '../../theme/zIndex'

afterEach(cleanup)

describe('BranchOriginPopup', () => {
  it("raises the annotator's popup above later replies' highlights", () => {
    const { container } = render(
      <div className="r6o-popup" style={{ zIndex: 1 }}>
        <BranchOriginPopup selectedText="Quoted origin" onClose={jest.fn()} />
      </div>,
    )
    const popup = container.querySelector<HTMLElement>('.r6o-popup')!
    expect(popup.style.zIndex).toBe(String(zIndex.popoverMenu))
  })

  it('shows the origin text and closes', () => {
    const onClose = jest.fn()
    render(<BranchOriginPopup selectedText="Quoted origin" onClose={onClose} />)
    expect(screen.getByText('Branch origin')).toBeTruthy()
    expect(screen.getByText('Quoted origin')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
