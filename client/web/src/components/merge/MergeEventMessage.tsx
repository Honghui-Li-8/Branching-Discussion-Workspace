import { useEffect, useRef } from 'react'
import { parseMergeEventMetadata } from '@branching/shared'
import { ICONS } from '../../lib/icons'
import type { TreeMessage } from '../../types/tree'

type MergeEventMessageProps = {
  message: TreeMessage
  /** A11b (S17): the merge that just brought the user here. Marked, and scrolled into view once. */
  isArrival?: boolean
}

export const MergeEventMessage = ({ message, isArrival = false }: MergeEventMessageProps) => {
  const metadata = parseMergeEventMetadata(message.metadata)
  const ref = useRef<HTMLDivElement | null>(null)
  const hasScrolledRef = useRef(false)

  // Instant, never animated (reduced motion), and a frame after the panel's
  // own re-pin to the bottom, so the arrival point is where the thread rests.
  useEffect(() => {
    if (!isArrival || hasScrolledRef.current) return
    const frame = window.requestAnimationFrame(() => {
      hasScrolledRef.current = true
      ref.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [isArrival])

  if (!metadata) {
    return null
  }

  return (
    <div
      ref={ref}
      className={`rounded-lg border bg-merged-tint px-4 py-3 ${isArrival ? 'border-accent-default' : 'border-merged-wash'}`}
    >
      {isArrival ? (
        <p className="m-0 mb-1 flex items-center gap-1.5 text-caption font-medium text-accent-strong">
          <ICONS.resume className="h-4 w-4 shrink-0" aria-hidden="true" />
          Just brought back
        </p>
      ) : null}
      <p className="m-0 mb-1 text-caption font-medium uppercase tracking-wide text-merged-strong">
        ↩ Merged from: {metadata.sourceBranchTitle}
      </p>
      <p className="m-0 text-body text-text-default">{metadata.conclusion}</p>
    </div>
  )
}
