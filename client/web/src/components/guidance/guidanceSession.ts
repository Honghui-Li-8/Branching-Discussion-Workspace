import { useMemo, useSyncExternalStore } from 'react'
import { readGuidance, writeGuidance, type GuidanceRecord } from '../../lib/guidancePreference'

// A09 — what the guide keeps for this session only, shared between surfaces
// that have no common React parent below `WorkspaceLayout`: the welcome and
// the sidebar's create menu set the pending focus-and-announce request; the
// guide region in `<main>` consumes it. A module-scoped store read through
// `useSyncExternalStore`, not Redux, so A09 stays out of `store/slices/`.
//
// Keyed by user: a session written for one user reads as empty for another,
// so a sign-out and a different sign-in never inherit a request or a note.
//
// It also carries the change signal for the browser record: every write made
// through `saveGuidanceRecord` (and every `storage` event from another tab)
// re-renders whatever reads the record through `useGuidanceRecord`.

export type GuidanceSession = {
  userId: string | null
  /**
   * M1: after a guided create (or a reopen), the step text for this workspace
   * does not exist yet. The guide fires the request — focus the step text,
   * announce "Guided example ready…" — when that text first renders; any
   * other workspace drops it.
   */
  pendingRequest: { workspaceId: string } | null
  /**
   * One line after End guide, Not now or Continue on your own; it holds
   * focus, and goes once the open node or workspace differs from where it
   * was left.
   */
  closingNote: GuideClosingNote | null
}

export type GuideClosingNote = { text: string; workspaceId: string | null; nodeId: string | null }

const EMPTY: GuidanceSession = { userId: null, pendingRequest: null, closingNote: null }

let session: GuidanceSession = EMPTY
const listeners = new Set<() => void>()

const update = (next: GuidanceSession) => {
  session = next
  listeners.forEach((listener) => listener())
}

/** The session as `userId` sees it: another user's session reads as empty. */
const forUser = (userId: string | null): GuidanceSession =>
  userId !== null && session.userId === userId ? session : { ...EMPTY, userId }

export const subscribeGuidanceSession = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getGuidanceSession = (): GuidanceSession => session

export const requestGuideFocus = (userId: string, workspaceId: string) => {
  update({ ...forUser(userId), pendingRequest: { workspaceId } })
}

export const clearGuideFocusRequest = () => {
  if (session.pendingRequest !== null) update({ ...session, pendingRequest: null })
}

export const setGuideClosingNote = (userId: string, note: GuideClosingNote) => {
  update({ ...forUser(userId), closingNote: note })
}

export const clearGuideClosingNote = () => {
  if (session.closingNote !== null) update({ ...session, closingNote: null })
}

/** Reads this user's session; re-renders on every change. */
export const useGuidanceSession = (userId: string | null): GuidanceSession => {
  const current = useSyncExternalStore(subscribeGuidanceSession, getGuidanceSession)
  return userId !== null && current.userId === userId ? current : EMPTY
}

/** Tells every reader to re-read the record (after an action found it changed elsewhere). */
export const refreshGuidanceRecord = () => {
  listeners.forEach((listener) => listener())
}

/** Writes the record through the preference helper and tells every reader. */
export const saveGuidanceRecord = (userId: string, record: GuidanceRecord) => {
  writeGuidance(userId, record)
  listeners.forEach((listener) => listener())
}

const subscribeGuidanceRecord = (listener: () => void) => {
  // Another tab's write (M3): last write wins, and this tab re-reads it.
  window.addEventListener('storage', listener)
  const unsubscribe = subscribeGuidanceSession(listener)
  return () => {
    window.removeEventListener('storage', listener)
    unsubscribe()
  }
}

/**
 * The record as stored now, for `userId`; re-read on every write made here
 * and on every `storage` event. Compared by its serialised value, so an
 * unchanged record never re-renders. Not authoritative: the guide's step is
 * always derived from workspace state.
 */
export const useGuidanceRecord = (userId: string | null): GuidanceRecord | null => {
  const raw = useSyncExternalStore(subscribeGuidanceRecord, () =>
    userId === null ? 'null' : JSON.stringify(readGuidance(userId)),
  )
  return useMemo(() => JSON.parse(raw) as GuidanceRecord | null, [raw])
}

export const resetGuidanceSessionForTests = () => {
  update(EMPTY)
}
