import type { PoolClient } from 'pg'
import { getClient } from './client.js'

/** Runs `work` on one connection inside a transaction: commits its result, rolls back if it throws. */
export const withTransaction = async <T>(work: (client: PoolClient) => Promise<T>): Promise<T> => {
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
