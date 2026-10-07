// A09b — the bootstrap that runs right before the journey's API server, as the
// first half of its `webServer` command in `playwright.journey.config.ts`:
//
//   tsx client/web/e2e/journey.prepare.ts && yarn workspace server start
//
// Why here and not in Playwright's `globalSetup`: Playwright (1.59) starts the
// `webServer` entries before `globalSetup` runs, so a global setup could only
// check the database after the server had already connected to it.
//
// In order, before the server starts:
//   1. The name guard, on the URL this run composed and on the DATABASE_URL in
//      this process's env (the env the server inherits): both must name exactly
//      bdw_a09_e2e, and be the same URL. Exit 2 otherwise; nothing has run.
//   2. A09's bootstrap, `scripts/journey-env.sh`, with JOURNEY_DATABASE_URL set
//      to that URL and JOURNEY_ENV_FILES=skip: it creates bdw_a09_e2e if
//      missing and migrates it, and reads and writes no env file. Its own guard
//      refuses any other name too. The servers get every setting as process
//      env (playwright.journey.config.ts), so the run leaves a worktree's
//      .env.local files, or their absence, exactly as it found them.
//
// Exit codes: the script's own (2 name, 4 Postgres), 2 for this file's guard.

import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertJourneyDatabaseUrl, journeyDatabaseUrl, redactDatabaseUrl } from './journeyEnvironment'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

const say = (line: string) => process.stderr.write(`journey-prepare: ${line}\n`)

const stop = (code: number, line: string): never => {
  say(line)
  process.exit(code)
}

// 1. The name guard, twice.
const composedUrl = journeyDatabaseUrl()
try {
  assertJourneyDatabaseUrl(composedUrl, 'the journey database URL')
  assertJourneyDatabaseUrl(process.env.DATABASE_URL, "the API server's DATABASE_URL")
} catch (error) {
  stop(2, (error as Error).message)
}
if (process.env.DATABASE_URL !== composedUrl) {
  stop(2, "refusing: the API server's DATABASE_URL is not the journey database URL this run composed.")
}

// 2. A09's bootstrap: the database only.
say(`bootstrapping ${redactDatabaseUrl(composedUrl)} with scripts/journey-env.sh (database only)`)
const bootstrap = spawnSync('bash', [resolve(ROOT, 'scripts/journey-env.sh')], {
  cwd: ROOT,
  env: { ...process.env, JOURNEY_DATABASE_URL: composedUrl, JOURNEY_ENV_FILES: 'skip' },
  // The script's report goes to stderr, which Playwright shows; its stdout would be dropped.
  stdio: ['ignore', 2, 2],
})
if (bootstrap.status !== 0) {
  stop(bootstrap.status ?? 1, `scripts/journey-env.sh failed (exit ${bootstrap.status ?? bootstrap.signal}); the server was not started.`)
}

say('database ready; starting the API server')
