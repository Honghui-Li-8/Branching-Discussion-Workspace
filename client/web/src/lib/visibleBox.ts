/** A box in viewport (client) coordinates, as `getBoundingClientRect` reports it. */
export type Box = { left: number; top: number; right: number; bottom: number }

export const intersectBoxes = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
})

export const boxWidth = (box: Box) => Math.max(0, box.right - box.left)
export const boxHeight = (box: Box) => Math.max(0, box.bottom - box.top)

/**
 * The part of the page the reader can see: the layout viewport less any
 * scrollbars, within the visual viewport (pinch zoom; iOS Safari's keyboard,
 * which shrinks the visual viewport and leaves the layout one as it was).
 */
export const viewportBox = (): Box => {
  const root = document.documentElement
  const layout = { left: 0, top: 0, right: root.clientWidth, bottom: root.clientHeight }
  const visual = window.visualViewport
  if (!visual) return layout
  return intersectBoxes(layout, {
    left: visual.offsetLeft,
    top: visual.offsetTop,
    right: visual.offsetLeft + visual.width,
    bottom: visual.offsetTop + visual.height,
  })
}

const positionOf = (style: CSSStyleDeclaration) => style.position || 'static'

const clips = (style: CSSStyleDeclaration) =>
  /auto|scroll|hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)

/** Whether `style`'s element is the containing block for an absolutely positioned descendant. */
const containsAbsolute = (style: CSSStyleDeclaration) =>
  positionOf(style) !== 'static' || containsFixed(style)

/**
 * Whether `style`'s element is the containing block for a fixed descendant: a
 * transform, perspective, filter or backdrop filter; `will-change` naming one;
 * layout or paint containment, which `contain`, a size container
 * (`container-type`, as `@container` sets it) and `content-visibility` each apply.
 */
const containsFixed = (style: CSSStyleDeclaration) =>
  [style.transform, style.translate, style.scale, style.rotate, style.perspective, style.filter, style.backdropFilter].some(
    (value) => !!value && value !== 'none',
  ) ||
  /transform|translate|scale|rotate|perspective|filter/.test(style.willChange ?? '') ||
  /paint|layout|strict|content/.test(style.contain ?? '') ||
  /size/.test(style.containerType ?? '') ||
  /auto|hidden/.test(style.contentVisibility ?? '')

/**
 * The box `element` can be seen in: the viewport (`viewportBox`) intersected
 * with the padding box of every ancestor that clips it — an ancestor whose
 * overflow is not `visible` and that contains it (an absolutely positioned
 * element escapes a static ancestor's overflow; a fixed one escapes every
 * ancestor without a transform, filter or containment). This is the box a
 * positioning library clips against (floating-ui's `getClippingRect` with
 * `boundary: 'clippingAncestors'`, `rootBoundary: 'viewport'`), measured
 * without depending on that library. Empty (zero size) when nothing is laid
 * out, as in jsdom.
 *
 * Limits: an ancestor's box is its transformed `getBoundingClientRect` origin
 * plus its untransformed client size, so a scaled ancestor is measured wrong;
 * and a scrollbar is taken to sit on the right and bottom (the app is LTR).
 * Neither holds a current caller.
 */
export const visibleBox = (element: Element): Box => {
  let box = viewportBox()
  let position = positionOf(getComputedStyle(element))
  for (let ancestor = element.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor)
    const contains =
      position === 'fixed' ? containsFixed(style) : position === 'absolute' ? containsAbsolute(style) : true
    if (!contains) continue
    if (clips(style) && ancestor !== document.body) {
      const rect = ancestor.getBoundingClientRect()
      const left = rect.left + ancestor.clientLeft
      const top = rect.top + ancestor.clientTop
      box = intersectBoxes(box, { left, top, right: left + ancestor.clientWidth, bottom: top + ancestor.clientHeight })
    }
    position = positionOf(style)
  }
  return box
}
