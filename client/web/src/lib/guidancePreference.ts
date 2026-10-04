import { z } from 'zod'

/**
 * The browser-local guidance record (A09). It says which workspace is the
 * guided example and whether the user hid, ended, finished or declined the
 * guide — ids only, no content. It is not authoritative: the guide's step is
 * always derived from workspace state.
 *
 * Kept in `localStorage`, one key per user, so two accounts in one browser do
 * not share it. Every access is wrapped (as `authCallbackLogic.ts` does): when
 * storage throws, an in-memory copy serves the rest of the session, so the
 * guide still works and can be dismissed; nothing persists.
 *
 * Two tabs: last write wins. Every write replaces the single key; callers
 * re-read at action time and listen to `storage` events, but two tabs acting
 * at once still leave whichever wrote last. The record does not follow the
 * user to another browser or device.
 */
export const GUIDANCE_KEY_PREFIX = 'trellis.guidance.v1:'

export const guidanceKey = (userId: string): string => `${GUIDANCE_KEY_PREFIX}${userId}`

export type GuidanceStatus = 'active' | 'completed' | 'ended' | 'declined'

export type GuidanceRecord = {
  v: 1
  status: GuidanceStatus
  /** Null when the offer was declined before any example existed. */
  workspaceId: string | null
  startingNodeId: string | null
  collapsed: boolean
  updatedAt: string
}

const guidanceRecordV1Schema = z.object({
  v: z.literal(1),
  status: z.enum(['active', 'completed', 'ended', 'declined']),
  workspaceId: z.string().min(1).nullable(),
  startingNodeId: z.string().min(1).nullable(),
  collapsed: z.boolean(),
  updatedAt: z.string().min(1),
})

const versionSchema = z.object({ v: z.number().int() })

/**
 * Parses a stored value. Anything unreadable — not JSON, an unknown version,
 * a wrong shape — reads as no record.
 */
export const parseGuidanceRecord = (raw: string | null): GuidanceRecord | null => {
  if (raw === null) return null

  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }

  const versioned = versionSchema.safeParse(value)
  if (!versioned.success) return null

  switch (versioned.data.v) {
    case 1: {
      const parsed = guidanceRecordV1Schema.safeParse(value)
      return parsed.success ? parsed.data : null
    }
    // Version policy: a later format adds its own case and maps every older
    // version forward here. A terminal status (`declined`, `completed`,
    // `ended`) is always carried forward, never dropped, so a format change
    // never re-shows the offer to someone who declined or finished. Only an
    // unreadable record counts as no record.
    default:
      return null
  }
}

/** Session copies, used only when storage throws. */
const memory = new Map<string, GuidanceRecord>()

export const readGuidance = (userId: string): GuidanceRecord | null => {
  const key = guidanceKey(userId)
  // A write that storage refused lives here and is the newest value.
  const remembered = memory.get(key)
  if (remembered) return remembered
  try {
    return parseGuidanceRecord(window.localStorage.getItem(key))
  } catch {
    // Storage can be unavailable (private mode, blocked): no record.
    return null
  }
}

export const writeGuidance = (userId: string, record: GuidanceRecord): void => {
  const key = guidanceKey(userId)
  try {
    window.localStorage.setItem(key, JSON.stringify(record))
    memory.delete(key)
  } catch {
    // Storage refused the write: keep it for this session only.
    memory.set(key, record)
  }
}

export const clearGuidance = (userId: string): void => {
  const key = guidanceKey(userId)
  memory.delete(key)
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

export const resetGuidanceMemoryForTests = (): void => {
  memory.clear()
}
