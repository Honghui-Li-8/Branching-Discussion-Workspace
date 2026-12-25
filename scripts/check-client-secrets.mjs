#!/usr/bin/env node
/**
 * Makes A00b's "no secret in the client bundle or repository diff" criterion executable.
 *
 * A00a could only satisfy that criterion by hand -- after finding a real leak. This turns it into
 * a required task in scripts/test-all.sh, so every CI run enforces it.
 *
 * Three surfaces:
 *   A  tracked repository files (`git ls-files`) -- exactly what a clone contains.
 *   B  the built client bundle (client/web/dist), when it exists. Missing is not a failure, so
 *      `yarn test` does not require a build; the skip is printed rather than silent.
 *   C  every **.env.example. These are not skipped -- they are the most likely place for a real
 *      secret to be pasted by accident -- so they get the stricter rule below.
 *
 * Design note (why matching on name-plus-length was rejected): a `NAME [:=] \S{8,}` rule was red
 * on the clean tree, matching 12 committed sentinels (`OPENAI_API_KEY = 'test-openai-key'`) and one
 * ternary (`VITE_DEV_AUTH_TOKEN : undefined`). A scanner that is red on a clean tree gets disabled
 * within a week. What separates a sentinel from a credential here is the placeholder vocabulary
 * below, not a length threshold. It is deliberately generous: a false negative costs one missed
 * placeholder-looking secret, a false positive costs the check's credibility.
 *
 * No finding ever prints the matched value -- only the file, line, and finding name.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const BUNDLE_DIR = 'client/web/dist'
const SELF = 'scripts/check-client-secrets.mjs'

// Test files never ship, and sentinel credentials are their normal content. yarn.lock is
// high-entropy integrity hashes with no credential shape.
const EXCLUDED_PATHS = new Set(['yarn.lock', SELF])
const isTestFile = (file) => /\.test\.(?:tsx?|mjs)$/.test(file)

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.svgz',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.pdf', '.zip', '.gz', '.mp4', '.webm', '.wasm',
])

// ---------------------------------------------------------------------------
// Placeholder vocabulary -- the single definition every rule below shares.
// ---------------------------------------------------------------------------

const PLACEHOLDER_SUBSTRINGS = [
  'test-', 'local-', 'example', 'dev-token', 'placeholder', 'changeme', 'your-', 'dummy', 'fake',
]
const PLACEHOLDER_EXACT = new Set(['undefined', 'null', "''", '""', ''])
const PLACEHOLDER_PREFIXES = ['process.env.', 'import.meta.env.', '<']
// Shell references in every form: `$name`, `${name}`, `$(command)`. Only the reference shapes, not
// a bare `$`: a literal credential can start with `$` (`$9fk2...`), and that must stay a finding.
const SHELL_REFERENCE = /^\$(?:\{?[A-Za-z_]|\()/
const LOOPBACK_URL = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i

const isPlaceholder = (raw) => {
  const value = String(raw ?? '').trim()
  const lower = value.toLowerCase()
  if (PLACEHOLDER_EXACT.has(value)) return true
  if (PLACEHOLDER_SUBSTRINGS.some((token) => lower.includes(token))) return true
  if (PLACEHOLDER_PREFIXES.some((prefix) => value.startsWith(prefix))) return true
  if (SHELL_REFERENCE.test(value)) return true
  if (LOOPBACK_URL.test(value)) return true
  return false
}

// Surface C only. The .env.example rule judges *every* assigned value, including names that are
// not credentials at all (`APP_ENV=development`, `DB_ENV=dev`, `DEV_AUTH_ENABLED=true`,
// `SERVER_LOG_LEVEL=info`). Those are plain lowercase words: no digits, no punctuation, short.
// No real credential has that shape, and treating them as findings would make the strict rule red
// on the clean tree. Deliberately NOT part of the shared vocabulary above, so a value like
// `SUPABASE_SERVICE_ROLE_KEY=supersecret` still trips the credential-assignment rule.
const isLowEntropyLiteral = (value) => /^[A-Za-z]{1,19}$/.test(value.trim())

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

const CREDENTIAL_NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY',
  'DEV_AUTH_TOKEN',
  'VITE_DEV_AUTH_TOKEN',
  'FLY_API_TOKEN',
  'OPENAI_API_KEY',
]
// SUPABASE_URL is deliberately absent: it is the public project URL, not a secret. DATABASE_URL is
// likewise not matched by name -- a database URL is a finding only when it carries credentials,
// which the connection-string rule handles precisely.
const CREDENTIAL_ASSIGNMENT = new RegExp(
  `(?:${CREDENTIAL_NAMES.join('|')})[^\\S\\n]*([:=])[^\\S\\n]*(['"]?)([^\\s'",;)]+)`,
  'g',
)

// No provider issues a credential this short. Catches pattern text that merely names a variable,
// such as `sed -n 's/^DEV_AUTH_TOKEN=//p'`.
const MIN_CREDENTIAL_LENGTH = 8

// `DEV_AUTH_TOKEN: devAuthToken,` passes a variable through an object literal. An unquoted
// camelCase identifier after a colon is a code reference; a literal credential would be quoted
// there, and a YAML literal is practically never camelCase letters. The `=` form is excluded on
// purpose: `NAME=someValue` in an env file is a literal.
const CAMEL_CASE_IDENTIFIER = /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/

const isCredentialAssignmentValue = (separator, quote, value) => {
  if (isPlaceholder(value) || value.length < MIN_CREDENTIAL_LENGTH) return false
  if (separator === ':' && quote === '' && CAMEL_CASE_IDENTIFIER.test(value)) return false
  return true
}

// A database URL that carries a password, to a host that is not loopback.
const CREDENTIALED_CONNECTION_STRING = /postgres(?:ql)?:\/\/[^\s'"]+:([^\s'"@]+)@([^\s'"/]+)/g

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i

// These catch a credential inlined with no variable name at all -- the case the assignment rule
// cannot see. Supabase issues two key formats: legacy JWTs (the anon key and the service-role key)
// and the newer `sb_publishable_…` / `sb_secret_…` keys. A publishable key is meant for the
// browser and is deliberately not matched; a secret key is a finding anywhere. The JWT rule below
// handles the legacy pair, because both are JWTs and only one of them is secret.
const SIMPLE_PATTERNS = [
  ['service-role JWT claim', /"role"\s*:\s*"service_role"/],
  // Length-anchored, so prose and placeholders such as `sb_secret_...` do not match.
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{16,}/],
  ['Google OAuth client secret', /GOCSPX-[A-Za-z0-9_-]{10,}/],
  // Length-anchored: a bare `sk-` prefix collides with ordinary identifiers and minified names.
  ['OpenAI API key', /sk-[A-Za-z0-9]{32,}/],
  // Fly tokens are `FlyV1 fm2_…`. The space splits the value, so the assignment rule only sees the
  // short `FlyV1` prefix; match the macaroon body itself instead.
  ['Fly API token', /\bfm[12]_[A-Za-z0-9_+/=-]{20,}/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
]

// Any JWT is a finding unless its payload decodes to the Supabase `anon` role. The anon key is
// public by design -- a legacy-key project has to ship it in the bundle as VITE_SUPABASE_ANON_KEY --
// so flagging it would make the bundle scan red on every correct hosted build. A payload that does
// not decode is still reported: the exemption needs positive evidence.
const JWT = /eyJ[A-Za-z0-9_-]{20,}\.(eyJ[A-Za-z0-9_-]{20,})\./g

const isAnonRoleJwtPayload = (segment) => {
  try {
    const claims = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'))
    return claims !== null && typeof claims === 'object' && claims.role === 'anon'
  } catch {
    return false
  }
}

// Every finding name on one line, without the matched values. Exported for the unit tests.
export const findLineIssues = (line) => {
  const names = []

  for (const [name, pattern] of SIMPLE_PATTERNS) {
    if (pattern.test(line)) names.push(name)
  }

  JWT.lastIndex = 0
  for (const match of line.matchAll(JWT)) {
    if (!isAnonRoleJwtPayload(match[1])) names.push('JWT body')
  }

  CREDENTIAL_ASSIGNMENT.lastIndex = 0
  for (const match of line.matchAll(CREDENTIAL_ASSIGNMENT)) {
    const [, separator, quote, value] = match
    if (isCredentialAssignmentValue(separator, quote, value)) names.push('credential assignment')
  }

  CREDENTIALED_CONNECTION_STRING.lastIndex = 0
  for (const match of line.matchAll(CREDENTIALED_CONNECTION_STRING)) {
    const [, password, host] = match
    if (!LOOPBACK_HOST.test(host) && !isPlaceholder(password)) {
      names.push('credentialed connection string')
    }
  }

  return names
}

const findings = []
const report = (file, line, name) => findings.push({ file, line, name })

const scanLine = (file, lineNumber, line) => {
  for (const name of findLineIssues(line)) report(file, lineNumber, name)
}

// Surface C: every assigned value must be placeholder-shaped (or a plain literal word), whether or
// not its name is on the credential list.
const ENV_ASSIGNMENT = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.*)$/

const scanEnvExampleLine = (file, lineNumber, line) => {
  if (/^\s*(?:#|$)/.test(line)) return
  const match = ENV_ASSIGNMENT.exec(line)
  if (!match) return

  const rest = match[1].trim()
  const quoted = /^(['"])(.*?)\1/.exec(rest)
  const value = quoted ? quoted[2] : (rest.split(/\s/)[0] ?? '')

  if (!isPlaceholder(value) && !isLowEntropyLiteral(value)) {
    report(file, lineNumber, 'non-placeholder value in an .env.example')
  }
}

// ---------------------------------------------------------------------------
// File collection
// ---------------------------------------------------------------------------

const looksBinary = (file) => {
  if (BINARY_EXTENSIONS.has(path.extname(file).toLowerCase())) return true
  try {
    const head = readFileSync(file).subarray(0, 8192)
    return head.includes(0)
  } catch {
    return true
  }
}

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)

const walk = (dir) => {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const scanFile = (file, lineScanner) => {
  const lines = readFileSync(file, 'utf8').split('\n')
  lines.forEach((line, index) => lineScanner(file, index + 1, line))
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const main = () => {
  console.log('Client secret scan')
  console.log('==================')

  const tracked = trackedFiles()
  const surfaceA = tracked.filter(
    (file) => !EXCLUDED_PATHS.has(file) && !isTestFile(file) && existsSync(file) && !looksBinary(file),
  )
  surfaceA.forEach((file) => scanFile(file, scanLine))
  console.log(`surface A  tracked repository files: ${surfaceA.length} scanned ` +
    `(${tracked.length} tracked; test files, yarn.lock and binaries excluded)`)

  if (existsSync(BUNDLE_DIR)) {
    const surfaceB = walk(BUNDLE_DIR).filter((file) => !looksBinary(file))
    surfaceB.forEach((file) => scanFile(file, scanLine))
    console.log(`surface B  built client bundle ${BUNDLE_DIR}: ${surfaceB.length} scanned`)
  } else {
    console.log(`surface B  bundle not built — repo scan only (${BUNDLE_DIR} does not exist)`)
  }

  const surfaceC = surfaceA.filter((file) => path.basename(file) === '.env.example')
  surfaceC.forEach((file) => scanFile(file, scanEnvExampleLine))
  console.log(`surface C  .env.example files: ${surfaceC.length} scanned` +
    (surfaceC.length > 0 ? ` (${surfaceC.join(', ')})` : ''))

  if (findings.length === 0) {
    console.log('Summary: pass — no credential-shaped value found.')
    process.exit(0)
  }

  console.log('')
  for (const { file, line, name } of findings) {
    console.log(`  ${file}:${line} — ${name}`)
  }
  console.log(`Summary: FAIL — ${findings.length} finding(s). Values are withheld deliberately.`)
  process.exit(1)
}

// Only when executed (`yarn check:client-secrets`), not when the unit tests import this module.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
