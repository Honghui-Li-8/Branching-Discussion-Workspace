/**
 * The fetch every tRPC client in the app uses: the app's own client and the
 * e2e harness's (A11e review H1). A 429 carries no tRPC error body, so the
 * fetch turns it into Error('RATE_LIMITED'), which the branch failure reason
 * reads; everything else passes through with the session cookie.
 */
import { createTrpcHttpFetch } from './trpcHttpFetch'

const answer = (status: number) =>
  jest.fn<Promise<Response>, Parameters<typeof fetch>>(async () => new Response('{}', { status }))

describe('createTrpcHttpFetch', () => {
  it('a 429 rejects with RATE_LIMITED', async () => {
    const trpcFetch = createTrpcHttpFetch(answer(429))
    await expect(trpcFetch('/trpc/branchAndSendFollowup', { method: 'POST' })).rejects.toThrow('RATE_LIMITED')
  })

  it('any other status is returned as it came, including errors', async () => {
    const trpcFetch = createTrpcHttpFetch(answer(500))
    const response = await trpcFetch('/trpc/x', {})
    expect(response.status).toBe(500)
  })

  it('sends the session cookie and keeps the caller\'s options', async () => {
    const base = answer(200)
    const trpcFetch = createTrpcHttpFetch(base)
    await trpcFetch('/trpc/x', { method: 'POST', body: 'b' })
    expect(base).toHaveBeenCalledWith('/trpc/x', { method: 'POST', body: 'b', credentials: 'include' })
  })
})
