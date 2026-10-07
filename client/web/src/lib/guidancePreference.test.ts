import { beforeEach, describe, expect, test } from '@jest/globals'
import {
  GUIDANCE_KEY_PREFIX,
  clearGuidance,
  guidanceKey,
  parseGuidanceRecord,
  readGuidance,
  resetGuidanceMemoryForTests,
  writeGuidance,
  type GuidanceRecord,
} from './guidancePreference'

const activeRecord: GuidanceRecord = {
  v: 1,
  status: 'active',
  workspaceId: 'ws-guided',
  startingNodeId: 'node-root',
  collapsed: false,
  updatedAt: '2026-10-03T00:00:00.000Z',
}

const declinedRecord: GuidanceRecord = {
  v: 1,
  status: 'declined',
  workspaceId: null,
  startingNodeId: null,
  collapsed: false,
  updatedAt: '2026-10-03T00:00:00.000Z',
}

const store = new Map<string, string>()
const workingStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
}

const installStorage = (localStorage: unknown) => {
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage },
    configurable: true,
    writable: true,
  })
}

const throwingStorage = {
  getItem: () => {
    throw new Error('blocked')
  },
  setItem: () => {
    throw new Error('blocked')
  },
  removeItem: () => {
    throw new Error('blocked')
  },
}

describe('guidance preference (A09)', () => {
  beforeEach(() => {
    store.clear()
    resetGuidanceMemoryForTests()
    installStorage(workingStorage)
  })

  test('keys are per user under the trellis guidance prefix', () => {
    expect(guidanceKey('user-1')).toBe(`${GUIDANCE_KEY_PREFIX}user-1`)
    expect(GUIDANCE_KEY_PREFIX).toBe('trellis.guidance.v1:')
    expect(guidanceKey('user-1')).not.toBe(guidanceKey('user-2'))
  })

  test('two users in one browser do not share a record', () => {
    writeGuidance('user-1', activeRecord)
    writeGuidance('user-2', declinedRecord)

    expect(readGuidance('user-1')).toEqual(activeRecord)
    expect(readGuidance('user-2')).toEqual(declinedRecord)
  })

  test('a written record reads back and is stored as JSON under the user key', () => {
    writeGuidance('user-1', activeRecord)

    expect(readGuidance('user-1')).toEqual(activeRecord)
    expect(JSON.parse(store.get(guidanceKey('user-1'))!)).toEqual(activeRecord)
  })

  test('a declined record keeps its null ids', () => {
    writeGuidance('user-1', declinedRecord)

    const record = readGuidance('user-1')
    expect(record?.status).toBe('declined')
    expect(record?.workspaceId).toBeNull()
    expect(record?.startingNodeId).toBeNull()
  })

  test('no record reads as null; clear removes a record', () => {
    expect(readGuidance('user-1')).toBeNull()

    writeGuidance('user-1', activeRecord)
    clearGuidance('user-1')
    expect(readGuidance('user-1')).toBeNull()
    expect(store.has(guidanceKey('user-1'))).toBe(false)
  })

  test('invalid JSON and a wrong shape read as no record', () => {
    store.set(guidanceKey('user-1'), '{not json')
    expect(readGuidance('user-1')).toBeNull()

    store.set(guidanceKey('user-1'), JSON.stringify({ ...activeRecord, status: 'paused' }))
    expect(readGuidance('user-1')).toBeNull()

    store.set(guidanceKey('user-1'), JSON.stringify({ ...activeRecord, collapsed: 'yes' }))
    expect(readGuidance('user-1')).toBeNull()

    store.set(guidanceKey('user-1'), JSON.stringify({ status: 'declined' }))
    expect(readGuidance('user-1')).toBeNull()

    store.set(guidanceKey('user-1'), JSON.stringify(null))
    expect(readGuidance('user-1')).toBeNull()
  })

  test('version policy: every v1 terminal status is kept; an unknown version is unreadable', () => {
    for (const status of ['declined', 'completed', 'ended'] as const) {
      expect(parseGuidanceRecord(JSON.stringify({ ...activeRecord, status }))?.status).toBe(status)
    }
    expect(parseGuidanceRecord(JSON.stringify({ ...activeRecord, v: 99 }))).toBeNull()
    expect(parseGuidanceRecord(null)).toBeNull()
  })

  test('storage that throws on read and write: no throw, the session keeps what was written', () => {
    installStorage(throwingStorage)

    expect(() => readGuidance('user-1')).not.toThrow()
    expect(readGuidance('user-1')).toBeNull()

    expect(() => writeGuidance('user-1', activeRecord)).not.toThrow()
    expect(readGuidance('user-1')).toEqual(activeRecord)

    writeGuidance('user-1', { ...activeRecord, collapsed: true })
    expect(readGuidance('user-1')?.collapsed).toBe(true)

    expect(() => clearGuidance('user-1')).not.toThrow()
    expect(readGuidance('user-1')).toBeNull()
  })

  test('a write refused by storage wins over an older stored record', () => {
    store.set(guidanceKey('user-1'), JSON.stringify(activeRecord))
    installStorage({
      ...workingStorage,
      setItem: () => {
        throw new Error('quota')
      },
    })

    writeGuidance('user-1', { ...activeRecord, status: 'ended' })
    expect(readGuidance('user-1')?.status).toBe('ended')
  })

  test('no localStorage at all: no throw, memory fallback', () => {
    installStorage(undefined)

    expect(() => writeGuidance('user-1', declinedRecord)).not.toThrow()
    expect(readGuidance('user-1')).toEqual(declinedRecord)
  })
})
