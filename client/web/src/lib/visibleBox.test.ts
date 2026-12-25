/**
 * @jest-environment jsdom
 */
import { visibleBox } from './visibleBox'

// jsdom lays nothing out: each element's box is stubbed, and its overflow and
// position come from inline styles (which jsdom's getComputedStyle reads).
const stubBox = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height })
}

const el = (style: Partial<CSSStyleDeclaration>, ...children: HTMLElement[]) => {
  const node = document.createElement('div')
  Object.assign(node.style, style)
  node.append(...children)
  return node
}

beforeEach(() => {
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 400 })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 300 })
  setVisualViewport({ offsetLeft: 0, offsetTop: 0, width: 400, height: 300 })
})

const setVisualViewport = (value: Partial<VisualViewport> | undefined) =>
  Object.defineProperty(window, 'visualViewport', { configurable: true, value })

afterEach(() => {
  document.body.replaceChildren()
})

describe('visibleBox', () => {
  test('with no clipping ancestor, the viewport', () => {
    const target = el({})
    document.body.append(el({}, target))
    expect(visibleBox(target)).toEqual({ left: 0, top: 0, right: 400, bottom: 300 })
  })

  test('every clipping ancestor’s padding box, within the viewport', () => {
    const target = el({})
    const list = el({ overflowY: 'auto' }, target)
    const panel = el({ overflow: 'hidden' }, list)
    document.body.append(el({}, panel))
    stubBox(panel, 50, 100, 300, 250) // runs past the viewport's bottom
    stubBox(list, 40, 120, 200, 400) // grown to its content: taller than the panel
    expect(visibleBox(target)).toEqual({ left: 50, top: 120, right: 240, bottom: 300 })
  })

  test('an absolutely positioned element escapes a static ancestor’s overflow, not its containing block’s', () => {
    const target = el({ position: 'absolute' })
    const staticClip = el({ overflow: 'hidden' }, target)
    const containingBlock = el({ position: 'relative', overflow: 'hidden' }, staticClip)
    document.body.append(containingBlock)
    stubBox(staticClip, 0, 0, 10, 10)
    stubBox(containingBlock, 20, 30, 200, 100)
    expect(visibleBox(target)).toEqual({ left: 20, top: 30, right: 220, bottom: 130 })
  })

  test('a fixed element escapes every clipping ancestor but one with a transform (A12c review L4)', () => {
    const target = el({ position: 'fixed' })
    const positionedClip = el({ position: 'relative', overflow: 'hidden' }, target)
    const transformed = el({ transform: 'translateX(0px)', overflow: 'hidden' }, positionedClip)
    const scroller = el({ overflow: 'auto' }, transformed)
    document.body.append(scroller)
    stubBox(positionedClip, 0, 0, 10, 10) // not its containing block: escaped
    stubBox(transformed, 20, 30, 200, 100) // its containing block
    stubBox(scroller, 0, 0, 400, 200) // clips the transformed block, so it too
    expect(visibleBox(target)).toEqual({ left: 20, top: 30, right: 220, bottom: 130 })
  })

  test.each([
    ['a size container (`container-type`, as `@container` sets it)', { containerType: 'inline-size' }],
    ['`will-change: transform`', { willChange: 'transform' }],
  ] as Array<[string, Partial<CSSStyleDeclaration>]>)(
    '%s is the containing block of an absolute element, so its overflow clips it (A12c review L4)',
    (_label, style) => {
      const target = el({ position: 'absolute' })
      const container = el({ ...style, overflowY: 'auto' }, target)
      document.body.append(el({ position: 'relative' }, container))
      stubBox(container, 20, 30, 200, 100)
      expect(visibleBox(target)).toEqual({ left: 20, top: 30, right: 220, bottom: 130 })
    },
  )

  test('within the visual viewport: an iOS keyboard shrinks it and leaves the layout viewport as it was', () => {
    setVisualViewport({ offsetLeft: 0, offsetTop: 40, width: 400, height: 150 })
    const target = el({})
    document.body.append(el({}, target))
    expect(visibleBox(target)).toEqual({ left: 0, top: 40, right: 400, bottom: 190 })
  })

  test('without a visual viewport, the layout viewport', () => {
    setVisualViewport(undefined)
    const target = el({})
    document.body.append(target)
    expect(visibleBox(target)).toEqual({ left: 0, top: 0, right: 400, bottom: 300 })
  })

  test('nothing laid out: an empty box', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 0 })
    const target = el({})
    document.body.append(target)
    const box = visibleBox(target)
    expect(box.right - box.left).toBe(0)
  })
})
