// Unit tests for the line rules in check-client-secrets.mjs. Run with `yarn test:scripts`
// (node:test; the scripts/ folder is outside Jest's roots).
//
// Every credential-shaped fixture is assembled at run time, so this file never contains a string
// the scanner itself would flag.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findLineIssues } from './check-client-secrets.mjs'

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (claims) =>
  [base64url({ alg: 'HS256', typ: 'JWT' }), base64url(claims), 'c2lnbmF0dXJlLXBsYWNlaG9sZGVy'].join('.')

const SECRET_PREFIX = 'sb_' + 'secret_'
const PUBLISHABLE_PREFIX = 'sb_' + 'publishable_'
const KEY_BODY = 'Q2xd8VnR4kT1pW7sY3mB0cHf'

test('flags a Supabase secret key anywhere on a line', () => {
  assert.deepEqual(findLineIssues(`const key = "${SECRET_PREFIX}${KEY_BODY}"`), ['Supabase secret key'])
})

test('does not flag a short sb_secret_ placeholder in prose', () => {
  assert.deepEqual(findLineIssues(`Paste the ${SECRET_PREFIX}... key into Fly`), [])
})

test('accepts a Supabase publishable key, which is public by design', () => {
  assert.deepEqual(findLineIssues(`VITE_SUPABASE_ANON_KEY="${PUBLISHABLE_PREFIX}${KEY_BODY}"`), [])
})

test('accepts a legacy anon-role JWT, which the browser has to carry', () => {
  const anonKey = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon', iat: 1, exp: 2 })
  assert.deepEqual(findLineIssues(`var k="${anonKey}"`), [])
})

test('flags a legacy service-role JWT', () => {
  const serviceKey = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'service_role', iat: 1, exp: 2 })
  assert.deepEqual(findLineIssues(`var k="${serviceKey}"`), ['JWT body'])
})

test('flags a JWT with no role claim: the anon exemption needs positive evidence', () => {
  const otherToken = jwt({ sub: 'user-1234567890', aud: 'authenticated', iat: 1 })
  assert.deepEqual(findLineIssues(`token: "${otherToken}"`), ['JWT body'])
})

test('flags the service-role key even beside an anon key on the same line', () => {
  const anonKey = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'anon', iat: 1, exp: 2 })
  const serviceKey = jwt({ iss: 'supabase', ref: 'abcdefghijklmnop', role: 'service_role', iat: 1, exp: 2 })
  assert.deepEqual(findLineIssues(`a="${anonKey}",b="${serviceKey}"`), ['JWT body'])
})

test('still flags a credential assignment and leaves placeholders alone', () => {
  assert.deepEqual(findLineIssues(`SUPABASE_SERVICE_ROLE_KEY=${'real' + 'Value' + '9f3k2m'}`), ['credential assignment'])
  assert.deepEqual(findLineIssues('SUPABASE_SERVICE_ROLE_KEY=your-service-role-key'), [])
})

test('treats variable references as references, not credentials', () => {
  assert.deepEqual(findLineIssues('DEV_AUTH_TOKEN=$dev_auth_token'), [])
  assert.deepEqual(findLineIssues('VITE_DEV_AUTH_TOKEN=$dev_auth_token"'), [])
  assert.deepEqual(findLineIssues('        DEV_AUTH_TOKEN: devAuthToken,'), [])
  assert.deepEqual(findLineIssues("  sed -n 's/^DEV_AUTH_TOKEN=//p' \"$SERVER_ENV\" | head -n 1"), [])
})

test('treats every shell reference form as a reference: $name, ${name}, $(command)', () => {
  assert.deepEqual(findLineIssues('FLY_API_TOKEN=${FLY_API_TOKEN_FROM_VAULT}'), [])
  assert.deepEqual(findLineIssues('FLY_API_TOKEN=$(op read op://vault/fly/token)'), [])
  assert.deepEqual(findLineIssues('DATABASE_URL=postgres://app:${DB_PASSWORD}@db.example.net:5432/app'), [])
})

test('flags a credential literal that merely starts with $', () => {
  const dollarLiteral = '$' + '9fk2' + '!x7Lq'
  assert.deepEqual(findLineIssues(`FLY_API_TOKEN=${dollarLiteral}`), ['credential assignment'])
  assert.deepEqual(findLineIssues(`OPENAI_API_KEY: "${dollarLiteral}"`), ['credential assignment'])
})

test('flags a non-loopback postgres URL whose password starts with $', () => {
  const password = '$' + '7Hq' + '2wz9'
  const url = ['postgres', '://app:', password, '@db.internal.net:5432/app'].join('')
  assert.deepEqual(findLineIssues(`DATABASE_URL=${url}`), ['credentialed connection string'])
})

test('still flags literals that only resemble references', () => {
  const camel = 'devAuth' + 'TokenValue'
  assert.deepEqual(findLineIssues(`DEV_AUTH_TOKEN: "${camel}"`), ['credential assignment'])
  assert.deepEqual(findLineIssues(`DEV_AUTH_TOKEN=${camel}`), ['credential assignment'])
  assert.deepEqual(findLineIssues(`FLY_API_TOKEN: ${'plain' + 'lowercasevalue'}`), ['credential assignment'])
})

test('flags a Fly deploy token, whose space-separated prefix hides it from the assignment rule', () => {
  const flyToken = 'FlyV1 ' + 'fm2' + '_' + 'lJPECAAAAAAAAMS8xBCmN0dHBzOi8vYXBp'
  assert.deepEqual(findLineIssues(`FLY_API_TOKEN=${flyToken}`), ['Fly API token'])
  assert.deepEqual(findLineIssues(`export FLY_API_TOKEN="${flyToken}"`), ['Fly API token'])
  assert.deepEqual(findLineIssues('Paste the FlyV1 fm2_... token into GitHub secrets'), [])
})
