/**
 * @jest-environment jsdom
 *
 * A12a: the shared `matchMedia` stub answers per query and notifies listeners,
 * so the layout-mode and reduced-motion cases can drive it.
 */
import { REDUCED_MOTION_QUERY, WIDE_QUERY, installMatchMedia, type MatchMediaControl } from './matchMedia'

describe('installMatchMedia', () => {
  let control: MatchMediaControl | null = null
  afterEach(() => {
    control?.restore()
    control = null
  })

  it('answers wide and no reduced motion by default, and false for any other query', () => {
    control = installMatchMedia()
    expect(window.matchMedia(WIDE_QUERY).matches).toBe(true)
    expect(window.matchMedia(REDUCED_MOTION_QUERY).matches).toBe(false)
    expect(window.matchMedia('(min-width: 48rem)').matches).toBe(false)
    expect(window.matchMedia(WIDE_QUERY).media).toBe(WIDE_QUERY)
  })

  it('answers what the case asks for', () => {
    control = installMatchMedia({ wide: false, reducedMotion: true })
    expect(window.matchMedia(WIDE_QUERY).matches).toBe(false)
    expect(window.matchMedia(REDUCED_MOTION_QUERY).matches).toBe(true)
  })

  it('a change fires both listener styles for that query only, and a list reads the new answer', () => {
    control = installMatchMedia({ wide: true })
    const wideList = window.matchMedia(WIDE_QUERY)
    const modern = jest.fn()
    const legacy = jest.fn()
    const motion = jest.fn()
    wideList.addEventListener('change', modern)
    wideList.addListener(legacy)
    window.matchMedia(REDUCED_MOTION_QUERY).addEventListener('change', motion)

    control.setWide(false)
    expect(modern).toHaveBeenCalledTimes(1)
    expect(modern.mock.calls[0][0]).toMatchObject({ matches: false, media: WIDE_QUERY })
    expect(legacy).toHaveBeenCalledTimes(1)
    expect(motion).not.toHaveBeenCalled()
    expect(wideList.matches).toBe(false)

    // The same answer again is not a change.
    control.setWide(false)
    expect(modern).toHaveBeenCalledTimes(1)

    control.setReducedMotion(true)
    expect(motion).toHaveBeenCalledTimes(1)
  })

  it('a removed listener is not called, and restore takes the stub away', () => {
    control = installMatchMedia()
    const list = window.matchMedia(WIDE_QUERY)
    const modern = jest.fn()
    const legacy = jest.fn()
    list.addEventListener('change', modern)
    list.addListener(legacy)
    list.removeEventListener('change', modern)
    list.removeListener(legacy)
    control.setWide(false)
    expect(modern).not.toHaveBeenCalled()
    expect(legacy).not.toHaveBeenCalled()

    control.restore()
    control = null
    expect('matchMedia' in window).toBe(false)
  })
})
