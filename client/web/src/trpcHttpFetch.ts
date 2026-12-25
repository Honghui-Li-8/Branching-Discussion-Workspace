/**
 * The fetch behind every tRPC HTTP link in the app: the app's client
 * (`trpc.ts`) and the e2e harness's (`testing/e2e-main.tsx`), so both map
 * errors the same way (A11e review H1).
 *
 * It sends the session cookie, and turns a 429 into Error('RATE_LIMITED'): the
 * rate limiter answers before tRPC, with no tRPC error body, so the client
 * would otherwise see only a generic parse failure. `branchFailureReason.ts`
 * reads the message.
 */
export const createTrpcHttpFetch =
  (baseFetch: typeof fetch): typeof fetch =>
  async (url, options) => {
    const response = await baseFetch(url, {
      ...(options ?? {}),
      credentials: 'include',
    })
    if (response.status === 429) {
      throw new Error('RATE_LIMITED')
    }
    return response
  }

/** The browser's fetch, read at call time so a test or harness can replace it. */
export const trpcHttpFetch: typeof fetch = createTrpcHttpFetch((url, options) => fetch(url, options))
