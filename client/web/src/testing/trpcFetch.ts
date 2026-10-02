export type Handlers = Record<string, (input: unknown) => unknown>

/**
 * Answers batched tRPC requests by procedure name, the way the reflow harness
 * does: the path after `/trpc/` lists the procedures, comma-separated, and the
 * response is one `{ result: { data } }` per procedure in the same order.
 * Anything not handled answers `[]`. Non-tRPC URLs never settle.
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
    const body = procedures.map((procedure, index) => {
      calls.push(procedure)
      const entry = batchInput[String(index)] as { json?: unknown } | undefined
      const inputValue = entry && typeof entry === 'object' && 'json' in entry ? entry.json : entry
      const handler = handlers[procedure]
      try {
        return { result: { data: handler ? handler(inputValue) : [] } }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        if ((e as { trpcCode?: string }).trpcCode === 'UNAUTHORIZED') {
          return { error: { message, code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, path: procedure } } }
        }
        return {
          error: { message, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: procedure } },
        }
      }
    })
    // jsdom has no `Response`; a plain object with what the tRPC link reads.
    const text = JSON.stringify(body)
    return {
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => body,
      text: async () => text,
    } as unknown as Response
  }
