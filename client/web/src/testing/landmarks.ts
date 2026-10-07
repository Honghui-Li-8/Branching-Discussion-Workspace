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
