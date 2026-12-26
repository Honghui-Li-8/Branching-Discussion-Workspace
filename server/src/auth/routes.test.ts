import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import type { Request, Response } from 'express'
import { createClient } from '@supabase/supabase-js'
import { getOrCreateUserByAuthIdentity, getUserById, seedIntroWorkspace } from '../db/index.js'
import { clearAllSessions } from './sessionStore'
import { handleLogin, handleLogout, handleMe } from './routes'

jest.mock('node:crypto', () => {
  const actual = jest.requireActual('node:crypto') as typeof import('node:crypto')
  return {
    ...actual,
    randomUUID: jest.fn(() => 'mocked-session-id'),
  }
})

jest.mock('@supabase/supabase-js')

const mockGetUser = jest.fn<(token: string) => Promise<unknown>>()

;(createClient as jest.Mock).mockReturnValue({
  auth: {
    getUser: mockGetUser,
  },
})

const mockUserRecord = {
  id: '00000000-0000-4000-8000-000000000001',
  authUserId: 'local:dev-user',
  email: 'dev@example.com',
  displayName: 'Local Dev',
  creditBalance: 100_000,
  createdAt: '2026-03-19T00:00:00.000Z',
  updatedAt: '2026-03-19T00:00:00.000Z',
}

jest.mock('../db/index.js', () => ({
  getOrCreateUserByAuthIdentity: jest.fn(async () => mockUserRecord),
  getUserById: jest.fn(async () => mockUserRecord),
  hasGrantTransaction: jest.fn(async () => false),
  insertCreditTransaction: jest.fn(async () => undefined),
  seedIntroWorkspace: jest.fn(async () => ({
    id: '10000000-0000-4000-8000-000000000001',
    title: 'Project Decision: Open the Beta Before Billing?',
    summary: 'Intro workspace root summary',
    authorUserId: '00000000-0000-4000-8000-000000000001',
    rootNodeId: '20000000-0000-4000-8000-000000000001',
    createdAt: '2026-03-19T00:00:00.000Z',
    updatedAt: '2026-03-19T00:00:00.000Z',
  })),
}))

const getOrCreateUserByAuthIdentityMock = getOrCreateUserByAuthIdentity as jest.MockedFunction<
  typeof getOrCreateUserByAuthIdentity
>
const getUserByIdMock = getUserById as jest.MockedFunction<typeof getUserById>
const seedIntroWorkspaceMock = seedIntroWorkspace as jest.MockedFunction<typeof seedIntroWorkspace>

type AuthResponseBody = {
  authenticated?: unknown
  user?: {
    id: string
    authUserId: string
    email: string | null
    displayName: string | null
  }
  error?: unknown
}

type MockResponse = {
  statusCode: number
  headers: Record<string, string>
  body: AuthResponseBody | null
  status: (code: number) => MockResponse
  setHeader: (name: string, value: string) => MockResponse
  json: (payload: AuthResponseBody) => MockResponse
}

const createMockResponse = (): MockResponse => {
  const response: MockResponse = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code: number) {
      response.statusCode = code
      return response
    },
    setHeader(name: string, value: string) {
      response.headers[name.toLowerCase()] = value
      return response
    },
    json(payload: AuthResponseBody) {
      response.body = payload
      return response
    },
  }

  return response
}

const requestWithBody = (body: unknown, origin = 'http://localhost:5173'): Request =>
  ({ body, headers: { origin } } as Request)

const requestWithCookie = (cookie: string): Request =>
  ({ headers: { cookie } } as Request)

describe('auth handlers', () => {
  beforeEach(() => {
    process.env.DEV_AUTH_TOKEN = 'dev-token-123'
    process.env.APP_ENV = 'development'
    process.env.DEV_AUTH_ENABLED = 'true'
    clearAllSessions()
    getOrCreateUserByAuthIdentityMock.mockClear()
    getUserByIdMock.mockClear()
    seedIntroWorkspaceMock.mockClear()
    mockGetUser.mockReset()
  })

  afterEach(() => {
    clearAllSessions()
    delete process.env.DEV_AUTH_TOKEN
    delete process.env.APP_ENV
    delete process.env.DEV_AUTH_ENABLED
    delete process.env.AUTH_ALLOWED_EMAILS
    jest.restoreAllMocks()
  })

  test('handleLogin with dev token creates session and returns fallback user', async () => {
    const req = requestWithBody({ token: 'dev-token-123' })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(200)
    expect(res.body?.authenticated).toBe(true)
    expect(res.body?.user).toEqual(mockUserRecord)
    expect(getOrCreateUserByAuthIdentityMock).toHaveBeenCalledTimes(1)
    expect(seedIntroWorkspaceMock).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000001')
    expect(res.headers['set-cookie']).toContain('bdw_session=mocked-session-id')
    expect(res.headers['set-cookie']).toContain('HttpOnly')
  })

  test('handleLogin rejects the dev token when DEV_AUTH_ENABLED is not true', async () => {
    delete process.env.DEV_AUTH_ENABLED
    const req = requestWithBody({ token: 'dev-token-123' })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(401)
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  test('handleLogin rejects the dev token when APP_ENV is not development', async () => {
    process.env.APP_ENV = 'production'
    const req = requestWithBody({ token: 'dev-token-123' })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(401)
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  test('handleLogin rejects the dev token from a non-loopback Origin', async () => {
    const req = requestWithBody({ token: 'dev-token-123' }, 'https://example.com')
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(401)
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  test('handleLogin ignores a client-supplied identity override for the dev token', async () => {
    const req = requestWithBody({
      token: 'dev-token-123',
      user: { id: 'someone-else', authUserId: 'someone:else' },
    })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(200)
    expect(getOrCreateUserByAuthIdentityMock).toHaveBeenCalledWith(
      expect.objectContaining({ authUserId: 'local:dev-user' }),
    )
  })

  test('handleMe returns authenticated user with valid session cookie', async () => {
    const loginReq = requestWithBody({ token: 'dev-token-123' })
    const loginRes = createMockResponse()
    await handleLogin(loginReq, loginRes as unknown as Response)

    const cookieHeader = loginRes.headers['set-cookie'].split(';')[0]
    const meReq = requestWithCookie(cookieHeader)
    const meRes = createMockResponse()

    await handleMe(meReq, meRes as unknown as Response)

    expect(meRes.statusCode).toBe(200)
    expect(meRes.body?.authenticated).toBe(true)
    expect(meRes.body?.user?.id).toBe('00000000-0000-4000-8000-000000000001')
  })

  test('handleMe returns 401 when session cookie is missing', async () => {
    const req = requestWithCookie('')
    const res = createMockResponse()

    await handleMe(req, res as unknown as Response)

    expect(res.statusCode).toBe(401)
    expect(res.body?.authenticated).toBe(false)
  })

  test('handleLogin with unsupported third-party provider returns 501', async () => {
    const req = requestWithBody({ token: 'google-token-placeholder', provider: 'google' })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(501)
    expect(res.body?.error).toBe('Third-party auth flow is not implemented yet.')
    expect(getOrCreateUserByAuthIdentityMock).not.toHaveBeenCalled()
    expect(seedIntroWorkspaceMock).not.toHaveBeenCalled()
  })

  test('handleLogin returns 503 when Supabase verification is unavailable', async () => {
    mockGetUser.mockRejectedValue(new Error('network failure'))
    const req = requestWithBody({ token: 'supabase-token', provider: 'supabase' })
    const res = createMockResponse()

    await handleLogin(req, res as unknown as Response)

    expect(res.statusCode).toBe(503)
    expect(res.body?.error).toBe('Authentication service unavailable. Please try again.')
    expect(getOrCreateUserByAuthIdentityMock).not.toHaveBeenCalled()
    expect(seedIntroWorkspaceMock).not.toHaveBeenCalled()
  })

  describe('sign-in allowlist', () => {
    const verifiedSupabaseUser = (email: string | null, emailConfirmed = true) => ({
      data: {
        user: {
          id: 'supabase-user-1',
          email: email ?? undefined,
          email_confirmed_at: emailConfirmed ? '2026-12-24T00:00:00Z' : undefined,
          user_metadata: {},
        },
      },
      error: null,
    })
    const supabaseLogin = () => requestWithBody({ token: 'supabase-token', provider: 'supabase' })

    test('lets any verified identity in while AUTH_ALLOWED_EMAILS is unset', async () => {
      mockGetUser.mockResolvedValue(verifiedSupabaseUser('stranger@example.net'))
      const res = createMockResponse()

      await handleLogin(supabaseLogin(), res as unknown as Response)

      expect(res.statusCode).toBe(200)
      expect(getOrCreateUserByAuthIdentityMock).toHaveBeenCalledWith(
        expect.objectContaining({ authUserId: 'supabase:supabase-user-1' }),
      )
    })

    test('lets a listed email in, ignoring case', async () => {
      process.env.AUTH_ALLOWED_EMAILS = 'reviewer@example.com'
      mockGetUser.mockResolvedValue(verifiedSupabaseUser('Reviewer@Example.com'))
      const res = createMockResponse()

      await handleLogin(supabaseLogin(), res as unknown as Response)

      expect(res.statusCode).toBe(200)
      expect(res.headers['set-cookie']).toContain('bdw_session=')
    })

    test('refuses an unlisted email with 403, before any user row or session exists', async () => {
      process.env.AUTH_ALLOWED_EMAILS = 'reviewer@example.com'
      mockGetUser.mockResolvedValue(verifiedSupabaseUser('stranger@example.net'))
      const res = createMockResponse()

      await handleLogin(supabaseLogin(), res as unknown as Response)

      expect(res.statusCode).toBe(403)
      expect(res.body?.error).toMatch(/invite-only/)
      expect(res.headers['set-cookie']).toBeUndefined()
      expect(getOrCreateUserByAuthIdentityMock).not.toHaveBeenCalled()
      expect(seedIntroWorkspaceMock).not.toHaveBeenCalled()
    })

    test('refuses a listed but unconfirmed email while the allowlist is on', async () => {
      process.env.AUTH_ALLOWED_EMAILS = 'reviewer@example.com'
      mockGetUser.mockResolvedValue(verifiedSupabaseUser('reviewer@example.com', false))
      const res = createMockResponse()

      await handleLogin(supabaseLogin(), res as unknown as Response)

      expect(res.statusCode).toBe(403)
      expect(getOrCreateUserByAuthIdentityMock).not.toHaveBeenCalled()
    })

    test('refuses an identity with no email while the allowlist is on', async () => {
      process.env.AUTH_ALLOWED_EMAILS = 'reviewer@example.com'
      mockGetUser.mockResolvedValue(verifiedSupabaseUser(null))
      const res = createMockResponse()

      await handleLogin(supabaseLogin(), res as unknown as Response)

      expect(res.statusCode).toBe(403)
      expect(getOrCreateUserByAuthIdentityMock).not.toHaveBeenCalled()
    })

    test('does not apply to the local developer bypass', async () => {
      process.env.AUTH_ALLOWED_EMAILS = 'reviewer@example.com'
      const res = createMockResponse()

      await handleLogin(requestWithBody({ token: 'dev-token-123' }), res as unknown as Response)

      expect(res.statusCode).toBe(200)
    })
  })

  test('handleLogout clears session and invalidates auth/me', async () => {
    const loginReq = requestWithBody({ token: 'dev-token-123' })
    const loginRes = createMockResponse()
    await handleLogin(loginReq, loginRes as unknown as Response)

    const cookieHeader = loginRes.headers['set-cookie'].split(';')[0]
    const logoutReq = requestWithCookie(cookieHeader)
    const logoutRes = createMockResponse()

    handleLogout(logoutReq, logoutRes as unknown as Response)

    expect(logoutRes.statusCode).toBe(200)
    expect(logoutRes.body?.authenticated).toBe(false)
    expect(logoutRes.headers['set-cookie']).toContain('Max-Age=0')

    const meReq = requestWithCookie(cookieHeader)
    const meRes = createMockResponse()
    await handleMe(meReq, meRes as unknown as Response)

    expect(meRes.statusCode).toBe(401)
    expect(meRes.body?.authenticated).toBe(false)
  })
})
