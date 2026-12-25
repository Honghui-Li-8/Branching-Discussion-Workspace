import { afterEach, describe, expect, test } from '@jest/globals'
import {
  SIGN_IN_ALLOWLIST_ENV,
  assertSignInAllowlistValid,
  isSignInAllowed,
  parseAllowedEmails,
} from './signInAllowlist'

describe('parseAllowedEmails', () => {
  test('is off when the variable is unset or blank', () => {
    expect(parseAllowedEmails(undefined)).toBeNull()
    expect(parseAllowedEmails('')).toBeNull()
    expect(parseAllowedEmails('   ')).toBeNull()
  })

  test('normalises case and whitespace, and accepts commas or spaces as separators', () => {
    const allowlist = parseAllowedEmails(' Owner@Example.com, reviewer@example.com\nthird@example.org ')
    expect(allowlist).toEqual(new Set(['owner@example.com', 'reviewer@example.com', 'third@example.org']))
  })

  test('refuses a value that lists no address', () => {
    expect(() => parseAllowedEmails(' , ,')).toThrow(`${SIGN_IN_ALLOWLIST_ENV} is set but lists no email address.`)
  })

  test('refuses a malformed entry without echoing it', () => {
    let message = ''
    try {
      parseAllowedEmails('owner@example.com,Jane Reviewer')
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('2 malformed entries')
    expect(message).not.toContain('Jane')
    expect(message).not.toContain('owner@example.com')
  })
})

describe('isSignInAllowed', () => {
  const allowlist = new Set(['owner@example.com'])

  test('lets every identity through while the allowlist is off', () => {
    expect(isSignInAllowed({ email: 'anyone@example.net', emailVerified: true }, null)).toBe(true)
    expect(isSignInAllowed({ email: null, emailVerified: false }, null)).toBe(true)
  })

  test('matches listed emails regardless of case', () => {
    expect(isSignInAllowed({ email: 'OWNER@example.com', emailVerified: true }, allowlist)).toBe(true)
  })

  test('refuses unlisted emails and identities with no email', () => {
    expect(isSignInAllowed({ email: 'stranger@example.com', emailVerified: true }, allowlist)).toBe(false)
    expect(isSignInAllowed({ email: null, emailVerified: false }, allowlist)).toBe(false)
  })

  test('refuses a listed email its provider has not confirmed', () => {
    expect(isSignInAllowed({ email: 'owner@example.com', emailVerified: false }, allowlist)).toBe(false)
  })
})

describe('assertSignInAllowlistValid', () => {
  afterEach(() => {
    delete process.env[SIGN_IN_ALLOWLIST_ENV]
  })

  test('reports the gate off, or the number of allowed addresses', () => {
    expect(assertSignInAllowlistValid()).toBeNull()
    process.env[SIGN_IN_ALLOWLIST_ENV] = 'a@example.com,b@example.com'
    expect(assertSignInAllowlistValid()).toBe(2)
  })

  test('throws on a malformed value, so the server refuses to start', () => {
    process.env[SIGN_IN_ALLOWLIST_ENV] = 'not-an-email'
    expect(() => assertSignInAllowlistValid()).toThrow('1 malformed entry')
  })
})
