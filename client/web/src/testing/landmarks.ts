import { screen } from '@testing-library/react'

type LandmarkRole = 'banner' | 'complementary' | 'contentinfo' | 'main' | 'navigation' | 'region'

/** An element's accessible name as its landmark is listed: `aria-label`, else the `aria-labelledby` text. */
const landmarkName = (element: HTMLElement) => {
  const label = element.getAttribute('aria-label')
  if (label !== null) return label
  const ids = element.getAttribute('aria-labelledby')?.split(/\s+/) ?? []
  return ids.map((id) => element.ownerDocument.getElementById(id)?.textContent ?? '').join(' ').trim()
}

/**
 * A13 stage 2, slice 3 — the names of every `role` landmark in the document,
 * in tree order, as a screen reader's landmark list shows them. A `section`
 * is a `region` only while it has a name, which is what the role query
 * applies; nothing here reads a class name.
 */
export const landmarkNames = (role: LandmarkRole) => screen.queryAllByRole(role).map(landmarkName)

const LANDMARK_ROLES: LandmarkRole[] = ['banner', 'complementary', 'contentinfo', 'main', 'navigation', 'region']

/**
 * HTML-AAM: a `header` or `footer` inside `article`, `aside`, `main`, `nav` or
 * `section` is not a banner or contentinfo landmark, which browsers and axe
 * apply and jsdom's role query does not.
 */
const isScopedHeaderOrFooter = (element: HTMLElement) =>
  ['HEADER', 'FOOTER'].includes(element.tagName) &&
  !element.hasAttribute('role') &&
  element.parentElement?.closest('article, aside, main, nav, section') != null

/**
 * A13 stage 2 (review M1) — every exposed landmark in tree order, each with the
 * landmark it sits in: `region "Conversation" in main "Workspace"`, or `in
 * (top)`. A flat name list cannot tell siblings from a region nested in
 * another, which a screen reader announces as one ("End of …" only after the
 * inner one ends). A landmark under `inert` is left out, as assistive
 * technology leaves it out; jsdom's role query does not apply `inert` itself.
 */
export const landmarkOutline = () => {
  const landmarks = LANDMARK_ROLES.flatMap((role) =>
    screen.queryAllByRole(role).map((element) => ({ role, element })),
  ).filter(({ element }) => element.closest('[inert]') === null && !isScopedHeaderOrFooter(element))
  const labelOf = (element: Element) => {
    const found = landmarks.find((landmark) => landmark.element === element)
    return found ? `${found.role} "${landmarkName(found.element)}"` : null
  }
  return landmarks
    .sort(({ element: a }, { element: b }) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(({ element }) => {
      let ancestor = element.parentElement
      while (ancestor && labelOf(ancestor) === null) ancestor = ancestor.parentElement
      return `${labelOf(element)} in ${ancestor ? labelOf(ancestor) : '(top)'}`
    })
}
