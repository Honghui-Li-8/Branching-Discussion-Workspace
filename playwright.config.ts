import { defineConfig } from '@playwright/test'

// The dev server's port. Override with PLAYWRIGHT_PORT so parallel worktrees
// each run their own server: with `reuseExistingServer`, a shared port means
// one run tests (or kills) another worktree's server.
const port = Number(process.env.PLAYWRIGHT_PORT || 4173)
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './client/web/e2e',
  testMatch: '*.e2e.ts',
  timeout: 30_000,
  // Every test opens its own page and mocks its own API, so none depends on another. Declaring it
  // lets `--shard` split single tests: most of the suite is in two files, and whole-file shards
  // would leave CI waiting on those. CI passes its own --shard and --workers (see ci.yml).
  fullyParallel: true,
  workers: 1,
  use: {
    baseURL,
    headless: true,
  },
  webServer: {
    command: `yarn workspace web dev --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
