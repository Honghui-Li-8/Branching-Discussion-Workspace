/**
 * The journey bootstrap's guards (A09, plan commit 10), without Postgres.
 *
 * The script runs for real in a scratch copy of the repo layout, with stub
 * `pg_isready`, `psql`, `createdb` and `yarn` first on PATH. Each stub records
 * its arguments (and DATABASE_URL), so a test can say exactly what would have
 * been created, migrated and written — and that a refused run touched nothing.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const SCRIPT = join(__dirname, 'journey-env.sh')
const MARKER = '# written by scripts/journey-env.sh'

type Sandbox = {
  root: string
  serverEnv: string
  clientEnv: string
  run: (env?: Record<string, string>) => { status: number | null; stdout: string; stderr: string }
  /** One line per stub call: `<tool> <args…>`, and `yarn` adds `DATABASE_URL=<url>`. */
  calls: () => string[]
  /** What the stub `psql` answers for "does bdw_a09_e2e exist": '1' or ''. */
  setDatabaseExists: (exists: boolean) => void
  setPostgresUp: (up: boolean) => void
}

let sandboxes: string[] = []

const stub = (dir: string, name: string, body: string) => {
  const path = join(dir, name)
  writeFileSync(path, `#!/bin/bash\necho "${name} $*" >> "$STUB_LOG"\n${body}\n`)
  chmodSync(path, 0o755)
}

const createSandbox = (): Sandbox => {
  const root = mkdtempSync(join(tmpdir(), 'journey-env-'))
  sandboxes.push(root)
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'server'))
  mkdirSync(join(root, 'client', 'web'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'scripts', 'journey-env.sh'))

  const bin = join(root, 'stub-bin')
  mkdirSync(bin)
  const log = join(root, 'stub.log')
  const state = join(root, 'stub-state')
  mkdirSync(state)
  writeFileSync(log, '')
  stub(bin, 'pg_isready', `[ -f "${state}/down" ] && exit 2; exit 0`)
  stub(bin, 'psql', `cat "${state}/exists" 2>/dev/null; exit 0`)
  stub(bin, 'createdb', 'exit 0')
  stub(bin, 'yarn', `echo "yarn DATABASE_URL=$DATABASE_URL" >> "$STUB_LOG"; exit 0`)

  return {
    root,
    serverEnv: join(root, 'server', '.env.local'),
    clientEnv: join(root, 'client', 'web', '.env.local'),
    run: (env = {}) => {
      const result = spawnSync('bash', [join(root, 'scripts', 'journey-env.sh')], {
        cwd: tmpdir(),
        encoding: 'utf8',
        // A clean environment: no PG* or JOURNEY_* from the caller's shell.
        env: { PATH: `${bin}:/usr/bin:/bin`, HOME: root, STUB_LOG: log, ...env },
      })
      return { status: result.status, stdout: result.stdout, stderr: result.stderr }
    },
    calls: () => readFileSync(log, 'utf8').split('\n').filter(Boolean),
    setDatabaseExists: (exists) => writeFileSync(join(state, 'exists'), exists ? '1\n' : ''),
    setPostgresUp: (up) => (up ? rmSync(join(state, 'down'), { force: true }) : writeFileSync(join(state, 'down'), '')),
  }
}

const envValue = (file: string, key: string) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .find((line) => line.startsWith(`${key}=`))
    ?.slice(key.length + 1)

afterEach(() => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true })
  sandboxes = []
})

describe('journey-env.sh — database name guard', () => {
  it.each([
    ['bdw', 'postgresql://postgres@127.0.0.1:5432/bdw'],
    ['bdw_dev', 'postgresql://postgres@127.0.0.1:5432/bdw_dev'],
    ['a longer name', 'postgresql://postgres@127.0.0.1:5432/bdw_a09_e2e_copy'],
    ['a query string after the name', 'postgresql://postgres@127.0.0.1:5432/bdw_a09_e2e?sslmode=disable'],
    ['bdw behind a query string that ends in the name', 'postgresql://postgres@127.0.0.1:5432/bdw?application_name=/bdw_a09_e2e'],
    ['bdw behind a fragment that ends in the name', 'postgresql://postgres@127.0.0.1:5432/bdw#/bdw_a09_e2e'],
  ])('refuses %s with exit 2, before anything is created or written', (_, url) => {
    const box = createSandbox()
    const result = box.run({ JOURNEY_DATABASE_URL: url })

    expect(result.status).toBe(2)
    expect(result.stderr).toContain('must name the database bdw_a09_e2e')
    expect(box.calls()).toEqual([])
    expect(existsSync(box.serverEnv)).toBe(false)
    expect(existsSync(box.clientEnv)).toBe(false)
  })

  it('never prints the password from a refused URL', () => {
    const box = createSandbox()
    const result = box.run({ JOURNEY_DATABASE_URL: 'postgresql://postgres:hunter2-secret@127.0.0.1:5432/bdw' })

    expect(result.status).toBe(2)
    expect(result.stdout + result.stderr).not.toContain('hunter2-secret')
  })
})

describe('journey-env.sh — env files it did not write', () => {
  it('refuses an unmarked server/.env.local with exit 3 and touches nothing', () => {
    const box = createSandbox()
    writeFileSync(box.serverEnv, 'DATABASE_URL=postgresql://postgres@127.0.0.1:5432/bdw\n')

    const result = box.run()

    expect(result.status).toBe(3)
    expect(result.stderr).toContain('it was not written by this script')
    expect(box.calls()).toEqual([])
    expect(readFileSync(box.serverEnv, 'utf8')).toBe('DATABASE_URL=postgresql://postgres@127.0.0.1:5432/bdw\n')
    expect(existsSync(box.clientEnv)).toBe(false)
  })

  it('refuses an unmarked client/web/.env.local too', () => {
    const box = createSandbox()
    writeFileSync(box.clientEnv, 'VITE_API_URL=http://localhost:3001\n')

    expect(box.run().status).toBe(3)
    expect(box.calls()).toEqual([])
    expect(existsSync(box.serverEnv)).toBe(false)
  })

  it('refuses a symlinked env file even when its target carries the marker', () => {
    const box = createSandbox()
    const elsewhere = join(box.root, 'someone-elses.env')
    writeFileSync(elsewhere, `${MARKER}\nDATABASE_URL=x\n`)
    symlinkSync(elsewhere, box.serverEnv)

    const result = box.run()

    expect(result.status).toBe(3)
    expect(result.stderr).toContain('is a symlink')
    expect(box.calls()).toEqual([])
    expect(readFileSync(elsewhere, 'utf8')).toBe(`${MARKER}\nDATABASE_URL=x\n`)
  })
})

describe('journey-env.sh — Postgres', () => {
  it('stops with exit 4 when Postgres does not answer, creating and writing nothing', () => {
    const box = createSandbox()
    box.setPostgresUp(false)

    const result = box.run()

    expect(result.status).toBe(4)
    expect(box.calls()).toEqual([expect.stringMatching(/^pg_isready /)])
    expect(existsSync(box.serverEnv)).toBe(false)
  })
})

describe('journey-env.sh — a run', () => {
  const DATABASE_URL = 'postgresql://postgres@127.0.0.1:5432/bdw_a09_e2e'
  const MAINTENANCE_URL = 'postgresql://postgres@127.0.0.1:5432/postgres'

  it('creates bdw_a09_e2e when missing, migrates it and writes both marked files', () => {
    const box = createSandbox()
    box.setDatabaseExists(false)

    const result = box.run()

    expect(result.status).toBe(0)
    expect(box.calls()).toEqual([
      `pg_isready -q -d ${MAINTENANCE_URL}`,
      expect.stringMatching(new RegExp(`^psql ${MAINTENANCE_URL} .*datname = 'bdw_a09_e2e'`)),
      `createdb --maintenance-db=${MAINTENANCE_URL} bdw_a09_e2e`,
      'yarn workspace server db:migrate',
      `yarn DATABASE_URL=${DATABASE_URL}`,
    ])
    expect(result.stdout).toContain('database bdw_a09_e2e: created')

    const server = readFileSync(box.serverEnv, 'utf8')
    expect(server.split('\n')[0]).toBe(MARKER)
    expect(envValue(box.serverEnv, 'DATABASE_URL')).toBe(DATABASE_URL)
    expect(envValue(box.serverEnv, 'DATABASE_URL_DEV')).toBe(DATABASE_URL)
    expect(envValue(box.serverEnv, 'OPENAI_API_KEY')).toBe('')
    expect(envValue(box.serverEnv, 'CHAT_MODEL')).toBe('placeholder')
    expect(envValue(box.serverEnv, 'MERGE_CONCLUSION_MODEL')).toBe('placeholder')
    expect(envValue(box.serverEnv, 'APP_ENV')).toBe('development')
    expect(envValue(box.serverEnv, 'DEV_AUTH_ENABLED')).toBe('true')
    expect(envValue(box.serverEnv, 'CORS_ORIGIN')).toBe('')
    expect(envValue(box.serverEnv, 'PORT')).toBe('3109')
    // No database name but the journey's anywhere in the file.
    expect(server.match(/\/bdw[a-z0-9_]*/g)).toEqual(['/bdw_a09_e2e', '/bdw_a09_e2e'])

    expect(readFileSync(box.clientEnv, 'utf8').split('\n')[0]).toBe(MARKER)
    expect(envValue(box.clientEnv, 'VITE_API_URL')).toBe('http://127.0.0.1:3109')
    expect(envValue(box.clientEnv, 'VITE_ENABLE_LOCAL_AUTH_BYPASS')).toBe('true')
    const token = envValue(box.serverEnv, 'DEV_AUTH_TOKEN')
    expect(token).toMatch(/^a09-journey-[0-9a-f]{24}$/)
    expect(envValue(box.clientEnv, 'VITE_DEV_AUTH_TOKEN')).toBe(token)

    expect(result.stdout).toContain('yarn workspace web dev --host 127.0.0.1 --port 5109')
  })

  it('a second run leaves the database and both files as they are, and still migrates', () => {
    const box = createSandbox()
    box.setDatabaseExists(false)
    expect(box.run().status).toBe(0)
    const before = [readFileSync(box.serverEnv, 'utf8'), readFileSync(box.clientEnv, 'utf8')]
    box.setDatabaseExists(true)
    writeFileSync(join(box.root, 'stub.log'), '')

    const result = box.run()

    expect(result.status).toBe(0)
    expect(box.calls().some((call) => call.startsWith('createdb'))).toBe(false)
    expect(box.calls()).toContain(`yarn DATABASE_URL=${DATABASE_URL}`)
    expect(result.stdout).toContain('database bdw_a09_e2e: present, left as it is')
    expect(result.stdout).toContain(`${box.serverEnv}: unchanged`)
    expect(result.stdout).toContain(`${box.clientEnv}: unchanged`)
    expect([readFileSync(box.serverEnv, 'utf8'), readFileSync(box.clientEnv, 'utf8')]).toEqual(before)
  })

  it('honours PG* and port overrides, and never prints the password', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)

    const result = box.run({
      PGHOST: 'db.local',
      PGPORT: '6543',
      PGUSER: 'trellis',
      PGPASSWORD: 'pw-secret',
      JOURNEY_SERVER_PORT: '3119',
      JOURNEY_WEB_PORT: '5119',
    })

    expect(result.status).toBe(0)
    expect(envValue(box.serverEnv, 'DATABASE_URL')).toBe('postgresql://trellis:pw-secret@db.local:6543/bdw_a09_e2e')
    expect(box.calls()[0]).toBe('pg_isready -q -d postgresql://trellis:pw-secret@db.local:6543/postgres')
    expect(envValue(box.serverEnv, 'PORT')).toBe('3119')
    expect(envValue(box.clientEnv, 'VITE_API_URL')).toBe('http://127.0.0.1:3119')
    expect(result.stdout).toContain('--port 5119')
    expect(result.stdout + result.stderr).not.toContain('pw-secret')
  })

  it('accepts a JOURNEY_DATABASE_URL that names bdw_a09_e2e', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)
    const url = 'postgresql://other@10.0.0.5:5433/bdw_a09_e2e'

    expect(box.run({ JOURNEY_DATABASE_URL: url }).status).toBe(0)
    expect(envValue(box.serverEnv, 'DATABASE_URL')).toBe(url)
    expect(box.calls()).toContain(`yarn DATABASE_URL=${url}`)
  })

  it('JOURNEY_ENV_FILES=skip creates and migrates the database and writes no env file', () => {
    const box = createSandbox()
    box.setDatabaseExists(false)

    const result = box.run({ JOURNEY_ENV_FILES: 'skip' })

    expect(result.status).toBe(0)
    expect(box.calls()).toEqual([
      `pg_isready -q -d ${MAINTENANCE_URL}`,
      expect.stringMatching(new RegExp(`^psql ${MAINTENANCE_URL} .*datname = 'bdw_a09_e2e'`)),
      `createdb --maintenance-db=${MAINTENANCE_URL} bdw_a09_e2e`,
      'yarn workspace server db:migrate',
      `yarn DATABASE_URL=${DATABASE_URL}`,
    ])
    expect(existsSync(box.serverEnv)).toBe(false)
    expect(existsSync(box.clientEnv)).toBe(false)
    expect(result.stdout).toContain('env files: skipped')
  })

  it('JOURNEY_ENV_FILES=skip runs beside a developer’s own .env.local files and leaves them as they are', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)
    const own = 'DATABASE_URL=postgresql://me@127.0.0.1:5432/my_dev\n'
    writeFileSync(box.serverEnv, own)
    const elsewhere = join(box.root, 'someone-elses.env')
    writeFileSync(elsewhere, 'VITE_API_URL=http://127.0.0.1:3000\n')
    symlinkSync(elsewhere, box.clientEnv)

    const result = box.run({ JOURNEY_ENV_FILES: 'skip' })

    expect(result.status).toBe(0)
    expect(box.calls()).toContain(`yarn DATABASE_URL=${DATABASE_URL}`)
    expect(readFileSync(box.serverEnv, 'utf8')).toBe(own)
    expect(readFileSync(elsewhere, 'utf8')).toBe('VITE_API_URL=http://127.0.0.1:3000\n')
  })

  it('refuses an unknown JOURNEY_ENV_FILES value with exit 2, before anything runs', () => {
    const box = createSandbox()

    const result = box.run({ JOURNEY_ENV_FILES: 'skp' })

    expect(result.status).toBe(2)
    expect(result.stderr).toContain('JOURNEY_ENV_FILES')
    expect(box.calls()).toEqual([])
    expect(existsSync(box.serverEnv)).toBe(false)
  })

  it('replaces a marked file whose content changed', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)
    writeFileSync(box.clientEnv, `${MARKER}\nVITE_API_URL=http://127.0.0.1:9999\n`)

    const result = box.run()

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`${box.clientEnv}: written`)
    expect(envValue(box.clientEnv, 'VITE_API_URL')).toBe('http://127.0.0.1:3109')
  })
})

/**
 * A09b's `client/web/e2e/journey.prepare.ts` runs this script before the
 * journey's API server. The journey passes every server and Vite setting as
 * process env, so the run must leave a worktree's env files exactly as it found
 * them: none created where there were none, and a developer's own left alone.
 */
describe('journey.prepare.ts — the journey run writes no env file', () => {
  const REPO = join(__dirname, '..')
  const TSX = join(REPO, 'node_modules', '.bin', 'tsx')
  const DATABASE_URL = 'postgresql://postgres@127.0.0.1:5432/bdw_a09_e2e'

  const prepareIn = (box: Sandbox) => {
    const e2e = join(box.root, 'client', 'web', 'e2e')
    mkdirSync(e2e, { recursive: true })
    writeFileSync(join(box.root, 'client', 'web', 'package.json'), '{ "type": "module" }\n')
    for (const file of ['journey.prepare.ts', 'journeyEnvironment.ts']) {
      copyFileSync(join(REPO, 'client', 'web', 'e2e', file), join(e2e, file))
    }
    const result = spawnSync(TSX, [join(e2e, 'journey.prepare.ts')], {
      cwd: tmpdir(),
      encoding: 'utf8',
      env: {
        PATH: `${join(box.root, 'stub-bin')}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: box.root,
        STUB_LOG: join(box.root, 'stub.log'),
        JOURNEY_DATABASE_URL: DATABASE_URL,
        DATABASE_URL,
      },
    })
    return { status: result.status, stderr: result.stderr }
  }

  it('a worktree with no env files still has none after the bootstrap', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)

    const result = prepareIn(box)

    expect(result.stderr).toContain('database ready')
    expect(result.status).toBe(0)
    expect(box.calls()).toContain(`yarn DATABASE_URL=${DATABASE_URL}`)
    expect(existsSync(box.serverEnv)).toBe(false)
    expect(existsSync(box.clientEnv)).toBe(false)
  })

  it('runs beside a developer’s own server/.env.local and leaves it byte for byte', () => {
    const box = createSandbox()
    box.setDatabaseExists(true)
    const own = 'DATABASE_URL=postgresql://me@127.0.0.1:5432/my_dev\n'
    writeFileSync(box.serverEnv, own)

    const result = prepareIn(box)

    expect(result.status).toBe(0)
    expect(readFileSync(box.serverEnv, 'utf8')).toBe(own)
    expect(existsSync(box.clientEnv)).toBe(false)
  })
})
