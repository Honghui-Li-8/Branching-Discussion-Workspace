import { randomBytes } from 'node:crypto'
import { defineConfig } from '@playwright/test'
import {
  JOURNEY_API_URL,
  JOURNEY_HOST,
  JOURNEY_SERVER_PORT,
  JOURNEY_WEB_PORT,
  JOURNEY_WEB_URL,
  assertJourneyDatabaseUrl,
  journeyDatabaseUrl,
} from './client/web/e2e/journeyEnvironment'

// A09b — the full-stack guided journey: the real server on the dedicated
// database bdw_a09_e2e and Vite, both started here and never reused, on the
// placeholder provider. `yarn test:journey`. Kept apart from
// `playwright.config.ts` so `yarn test:e2e` stays fixture-only and needs no
// database (`*.journey.ts` vs `*.e2e.ts`).

// The name guard, before anything starts: a URL naming any other database
// throws here, so neither server is launched and the bootstrap never runs.
const databaseUrl = assertJourneyDatabaseUrl(journeyDatabaseUrl(), 'the journey database URL')

// One token per run, shared by the server's dev auth and the client's local
// sign-in. Not the lane's: nothing here reads the lane's env files.
const devAuthToken = `a09b-journey-${randomBytes(12).toString('hex')}`

export default defineConfig({
  testDir: './client/web/e2e',
  testMatch: '*.journey.ts',
  // The journey asserts its own three-minute budget; this only bounds a hang.
  timeout: 240_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: JOURNEY_WEB_URL,
    headless: true,
    viewport: { width: 1440, height: 900 },
    // A control that is missing or renamed fails its step quickly, named, instead of at the test timeout.
    actionTimeout: 20_000,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      // The bootstrap (guard, create and migrate, env files untouched), then the server.
      command: 'yarn workspace server exec tsx ../client/web/e2e/journey.prepare.ts && yarn workspace server start',
      url: `${JOURNEY_API_URL}/health`,
      // Never attach to a server already on the port: it could be bound to another database.
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      stderr: 'pipe',
      // Process env wins over every env file the server loads, even when blank.
      env: {
        PORT: String(JOURNEY_SERVER_PORT),
        DATABASE_URL: databaseUrl,
        // Seed and reset scripts read this one; it must never reach bdw_dev from here.
        DATABASE_URL_DEV: databaseUrl,
        // The placeholder provider: no key, and the placeholder for chat and for the merge conclusion.
        OPENAI_API_KEY: '',
        CHAT_MODEL: 'placeholder',
        MERGE_CONCLUSION_MODEL: 'placeholder',
        // The local sign-in.
        APP_ENV: 'development',
        DEV_AUTH_ENABLED: 'true',
        DEV_AUTH_TOKEN: devAuthToken,
        // Blank: the loopback :51xx rule admits the journey's web origin.
        CORS_ORIGIN: '',
      },
    },
    {
      command: `yarn workspace web dev --host ${JOURNEY_HOST} --port ${JOURNEY_WEB_PORT} --strictPort`,
      url: JOURNEY_WEB_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_URL: JOURNEY_API_URL,
        VITE_ENABLE_LOCAL_AUTH_BYPASS: 'true',
        VITE_DEV_AUTH_TOKEN: devAuthToken,
      },
    },
  ],
})
