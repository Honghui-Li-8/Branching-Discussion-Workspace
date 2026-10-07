import { useCallback, useEffect, useRef } from 'react'

/** The panel's visible status entry, merge or conversation, with its severity class. */
export type ConversationStatusEntry = { message: string; className: string }

/** A refused send. `id` changes on every refusal, so a repeated one is announced again. */
export type ConversationRefusalAnnouncement = { text: string; id: number }

type ConversationStatusLineProps = {
  /** What the line shows. Never a live region, so progress and its counter are never read out. */
  entry: ConversationStatusEntry | null
  /** The line's id, for a control whose reason the line is already showing. */
  lineId: string
  /**
   * The conversation's current outcome ("Reply ready", a failure), announced
   * politely when it changes after mount. Conversation texts only: merge
   * texts are A11c's and go through the merge regions.
   */
  announcement: string | null
  /** The last conversation refusal, announced assertively once per refusal. */
  refusal: ConversationRefusalAnnouncement | null
  /** Whether the user is in the conversation; nothing is announced otherwise (P4.8, R1-12). */
  isUserPresent: () => boolean
}

type Politeness = 'polite' | 'assertive'

/**
 * A11d — the conversation's status line and its two live regions. The regions
 * are mounted with the line, empty until something is announced, and written
 * directly (emptied, then filled on the next frame, so a repeated message is
 * spoken again): an announcement is a side effect of a change, not state to
 * render. Nothing is written while the user is away; the visible line, or the
 * thread, still carries the outcome.
 */
export const ConversationStatusLine = ({
  entry,
  lineId,
  announcement,
  refusal,
  isUserPresent,
}: ConversationStatusLineProps) => {
  const politeRef = useRef<HTMLDivElement | null>(null)
  const assertiveRef = useRef<HTMLDivElement | null>(null)
  const framesRef = useRef<Record<Politeness, number | null>>({ polite: null, assertive: null })
  // What was on screen when the line mounted is not news: only later changes are announced.
  const announcedRef = useRef(announcement)
  const refusalIdRef = useRef(refusal?.id ?? null)

  const announce = useCallback(
    (politeness: Politeness, text: string) => {
      const region = politeness === 'polite' ? politeRef.current : assertiveRef.current
      if (!region) return
      const frames = framesRef.current
      const pending = frames[politeness]
      if (pending !== null) window.cancelAnimationFrame(pending)
      frames[politeness] = null
      region.textContent = ''
      if (!text || !isUserPresent()) return
      frames[politeness] = window.requestAnimationFrame(() => {
        frames[politeness] = null
        if (isUserPresent()) region.textContent = text
      })
    },
    [isUserPresent],
  )

  useEffect(() => {
    if (announcedRef.current === announcement) return
    announcedRef.current = announcement
    announce('polite', announcement ?? '')
  }, [announcement, announce])

  useEffect(() => {
    const id = refusal?.id ?? null
    if (refusalIdRef.current === id) return
    refusalIdRef.current = id
    announce('assertive', refusal?.text ?? '')
  }, [refusal, announce])

  useEffect(() => {
    const frames = framesRef.current
    return () => {
      if (frames.polite !== null) window.cancelAnimationFrame(frames.polite)
      if (frames.assertive !== null) window.cancelAnimationFrame(frames.assertive)
      frames.polite = null
      frames.assertive = null
    }
  }, [])

  return (
    <>
      {entry ? (
        <p id={lineId} className={`m-0 shrink-0 border-t px-4 py-2 text-caption ${entry.className}`}>
          {entry.message}
        </p>
      ) : null}
      {/* `alert` is the assertive live role; a bare `aria-live` element may
          not carry a label (axe aria-prohibited-attr), as with the merge regions. */}
      <div ref={politeRef} role="status" aria-label="Conversation updates" className="sr-only" />
      <div ref={assertiveRef} role="alert" aria-label="Conversation alerts" className="sr-only" />
    </>
  )
}
