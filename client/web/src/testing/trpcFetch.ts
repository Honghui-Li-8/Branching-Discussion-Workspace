/** A procedure's answer: a value, or a promise of one (a held or deferred response). */
export type Handlers = Record<string, (input: unknown) => unknown>

/**
 * Answers batched tRPC requests by procedure name, the way the reflow harness
 * does: the path after `/trpc/` lists the procedures, comma-separated, and the
 * response is one `{ result: { data } }` per procedure in the same order.
 * Anything not handled answers `[]`. Non-tRPC URLs never settle.
 *
 * Handlers may return a promise, which is awaited, so a test can hold a
 * response and release it later (A11c: the merge busy states). A held
 * procedure holds its whole batch: tRPC batches calls made together into one
 * request, and the response is sent only once every procedure in it settles.
 * A handler that throws or rejects answers with the tRPC error envelope for
 * its position, keeping its message.
 */
export const trpcFetch = (handlers: Handlers, calls: string[] = []): typeof fetch =>
  async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = url.split('/trpc/')[1]
    if (!path) return new Promise<Response>(() => {})
    const procedures = path.split('?')[0].split(',')
    let batchInput: Record<string, { json?: unknown } | unknown> = {}
    if (init?.method === 'POST' && typeof init.body === 'string') {
      batchInput = JSON.parse(init.body) as typeof batchInput
    } else {
      const raw = new URL(url).searchParams.get('input')
      if (raw) batchInput = JSON.parse(raw) as typeof batchInput
    }
    const body = await Promise.all(
      procedures.map(async (procedure, index) => {
        calls.push(procedure)
        const entry = batchInput[String(index)] as { json?: unknown } | undefined
        const inputValue = entry && typeof entry === 'object' && 'json' in entry ? entry.json : entry
        const handler = handlers[procedure]
        try {
          return { result: { data: handler ? await handler(inputValue) : [] } }
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e)
          if ((e as { trpcCode?: string }).trpcCode === 'CONFLICT') return { error: { message, code: -32009, data: { code: 'CONFLICT', httpStatus: 409, path: procedure } } }
          if ((e as { trpcCode?: string }).trpcCode === 'UNAUTHORIZED') {
            return { error: { message, code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, path: procedure } } }
          }
          return {
            error: { message, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: procedure } },
          }
        }
      }),
    )
    // jsdom has no `Response`; a plain object with what the tRPC link reads.
    // The body is parsed back from its text, as off the wire, so the client
    // never holds a handler's own objects: a stateful fake can change its rows
    // in place without reaching into the query cache.
    const text = JSON.stringify(body)
    return {
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => JSON.parse(text) as unknown,
      text: async () => text,
    } as unknown as Response
  }
