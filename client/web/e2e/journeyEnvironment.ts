// A09b — where the full-stack guided journey runs, in one place. Read by
// `playwright.journey.config.ts` (the two servers' env), by
// `journey.prepare.ts` (the bootstrap before the API starts) and by the
// journey spec. No side effects: importing it starts, writes and connects to
// nothing.

import { userInfo } from 'node:os'

/** The only database the journey may touch. Never `bdw` or `bdw_dev`. */
export const JOURNEY_DATABASE = 'bdw_a09_e2e'

/**
 * One hostname for both servers: the `bdw_session` cookie is per host, and
 * `localhost` and `127.0.0.1` do not share it.
 */
export const JOURNEY_HOST = '127.0.0.1'

/**
 * The journey's own ports, set as process env on the two servers. They are not
 * the lane's 3109/5109: the owner's dev servers keep those. The web port must
 * stay on `:51xx`, the only loopback ports the server's CORS rule admits.
 */
export const JOURNEY_SERVER_PORT = 3119
export const JOURNEY_WEB_PORT = 5119

export const JOURNEY_API_URL = `http://${JOURNEY_HOST}:${JOURNEY_SERVER_PORT}`
export const JOURNEY_WEB_URL = `http://${JOURNEY_HOST}:${JOURNEY_WEB_PORT}`

type Env = Record<string, string | undefined>

/**
 * The journey database's URL: `JOURNEY_DATABASE_URL` when set, else composed
 * from `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`. `PGUSER` defaults to the OS
 * user, as libpq's own default does (on the owner's machine the `postgres`
 * role cannot create databases). Never read from an env file. The name guard
 * is `assertJourneyDatabaseUrl`, not this.
 */
export const journeyDatabaseUrl = (env: Env = process.env): string => {
  if (env.JOURNEY_DATABASE_URL) return env.JOURNEY_DATABASE_URL
  const user = env.PGUSER || userInfo().username
  const auth = env.PGPASSWORD ? `${user}:${env.PGPASSWORD}` : user
  return `postgresql://${auth}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || '5432'}/${JOURNEY_DATABASE}`
}

/** A URL as it may be printed: the password masked. */
export const redactDatabaseUrl = (url: string): string => url.replace(/(:\/\/[^:/@]+):[^@]*@/, '$1:***@')

/**
 * The database-name guard. Refuses (throws) unless the URL's database is
 * exactly `bdw_a09_e2e`: no other name, no query string, no fragment, no
 * trailing slash. Called before anything starts and again in the API's own
 * process env, right before the server does.
 */
export const assertJourneyDatabaseUrl = (url: string | undefined, label = 'DATABASE_URL'): string => {
  const refuse = (why: string): never => {
    throw new Error(
      `journey: refusing ${label} ${url === undefined ? '(unset)' : redactDatabaseUrl(url)}: ${why}. ` +
        `The journey only ever runs against the database ${JOURNEY_DATABASE}; bdw and bdw_dev are never touched.`,
    )
  }
  if (!url) return refuse('it is not set')
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return refuse('it is not a URL')
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') refuse('it is not a Postgres URL')
  if (parsed.search || parsed.hash) refuse('it carries a query string or fragment')
  if (parsed.pathname !== `/${JOURNEY_DATABASE}`) refuse(`it names the database "${parsed.pathname.slice(1)}"`)
  return url
}
