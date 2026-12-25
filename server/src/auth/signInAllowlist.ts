// Optional server-side sign-in allowlist (A00b, runbook decision D4 fallback).
//
// Google's OAuth "Testing" publishing status does not limit who can sign in to an app that asks
// only for name, email and profile, so a hosted copy with Google sign-in is open to any Google
// account unless something else closes it. This is one of the two ways to close it: an explicit
// list of email addresses, checked after Supabase has verified the token and before a user row is
// created. The other way, turning off new sign-ups in the Supabase project, needs no code.
//
// Off unless configured. With AUTH_ALLOWED_EMAILS unset or blank, every verified identity may sign
// in, exactly as before. The local developer bypass is not subject to the list: it is already
// confined to APP_ENV=development on a loopback origin, and it signs in a fixed local user.

export const SIGN_IN_ALLOWLIST_ENV = 'AUTH_ALLOWED_EMAILS'

// Deliberately simple: one `@`, something on either side, no whitespace. The point is to catch a
// pasted name or a stray separator at startup, not to validate RFC 5322.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/

const normalizeEmail = (email: string): string => email.trim().toLowerCase()

// Returns null when the allowlist is off. Throws, without echoing any entry, when the variable is
// set but malformed: a typo must not silently turn the gate into "nobody may sign in" or, worse,
// into a gate that some intended reviewer can never pass without anyone noticing why.
export const parseAllowedEmails = (raw: string | undefined): ReadonlySet<string> | null => {
  if (raw === undefined || raw.trim().length === 0) {
    return null
  }

  const entries = raw
    .split(/[,\s]+/)
    .map(normalizeEmail)
    .filter((entry) => entry.length > 0)

  if (entries.length === 0) {
    throw new Error(`${SIGN_IN_ALLOWLIST_ENV} is set but lists no email address.`)
  }

  const malformedCount = entries.filter((entry) => !EMAIL_SHAPE.test(entry)).length
  if (malformedCount > 0) {
    throw new Error(
      `${SIGN_IN_ALLOWLIST_ENV} has ${malformedCount} malformed ` +
        `entr${malformedCount === 1 ? 'y' : 'ies'}. List email addresses separated by commas.`,
    )
  }

  return new Set(entries)
}

export const getSignInAllowlist = (): ReadonlySet<string> | null =>
  parseAllowedEmails(process.env[SIGN_IN_ALLOWLIST_ENV])

// An identity with no email, or with an email its provider has not confirmed, cannot be matched,
// so it is refused while the allowlist is on. Without the confirmation check, an email/password
// sign-up on a project with "Confirm email" off could claim any listed address.
export const isSignInAllowed = (
  identity: { email: string | null; emailVerified: boolean },
  allowlist: ReadonlySet<string> | null,
): boolean => {
  if (allowlist === null) {
    return true
  }

  return (
    identity.email !== null &&
    identity.emailVerified &&
    allowlist.has(normalizeEmail(identity.email))
  )
}

// Startup check, run beside the other auth-configuration guards in index.ts. Returns how many
// addresses are allowed (null when off) so the caller can log the gate's state without the list.
export const assertSignInAllowlistValid = (): number | null => {
  const allowlist = getSignInAllowlist()
  return allowlist === null ? null : allowlist.size
}
