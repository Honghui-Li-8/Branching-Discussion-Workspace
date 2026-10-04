/**
 * @jest-environment jsdom
 *
 * A09 (spec H2) — the probe for the existing-suite guard: a signed-in render
 * through the shared harness starts with the guidance offer declined, and
 * A09's own cases can opt out. The suites that rely on it are not edited.
 */
import { cleanup } from '@testing-library/react'

import { TEST_USER, renderWithProviders } from './renderWithProviders'
import { declinedGuidanceRecord, guidanceDeclinedInitScript } from './guidanceSeed'
import { guidanceKey, readGuidance } from '../lib/guidancePreference'

afterEach(() => {
  cleanup()
})

describe('guidance seed (A09, H2)', () => {
  it('a signed-in render reads a declined record for its user', () => {
    renderWithProviders(<p>probe</p>, { authStatus: 'authenticated' })

    expect(readGuidance(TEST_USER.id)).toEqual(declinedGuidanceRecord())
  })

  it('the previous case’s seeded record does not leak into this one', () => {
    expect(readGuidance(TEST_USER.id)).toBeNull()
  })

  it('guidance: fresh leaves no record', () => {
    renderWithProviders(<p>probe</p>, { authStatus: 'authenticated', guidance: 'fresh' })

    expect(readGuidance(TEST_USER.id)).toBeNull()
  })

  it('a signed-out render seeds nothing', () => {
    renderWithProviders(<p>probe</p>, { authStatus: 'unauthenticated' })

    expect(window.localStorage.length).toBe(0)
  })

  it('the init script writes the same record under the same key', () => {
    // What Playwright's addInitScript runs before the app loads.
    new Function(guidanceDeclinedInitScript('e2e-user'))()

    expect(window.localStorage.getItem(guidanceKey('e2e-user'))).toBe(JSON.stringify(declinedGuidanceRecord()))
    expect(readGuidance('e2e-user')).toEqual(declinedGuidanceRecord())
  })
})
