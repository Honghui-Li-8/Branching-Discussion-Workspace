import { parseMergeEventMetadata } from '@branching/shared'
import { ICONS } from '../../lib/icons'
import type { TreeMessage } from '../../types/tree'

type MergeEventMessageProps = {
  message: TreeMessage
  /**
   * A11b (S17): the merge event that brought the user here. Marked, and found by
   * `data-merge-arrival`: the conversation panel scrolls it into view, so the
   * scroll is ordered against its pin-to-bottom (review H1). `'approved'` is the
   * approval itself, which says so; `'revisited'` a later "Go to parent".
   */
  arrival?: 'approved' | 'revisited' | null
}

export const MergeEventMessage = ({ message, arrival = null }: MergeEventMessageProps) => {
  const metadata = parseMergeEventMetadata(message.metadata)
  if (!metadata) {
    return null
  }

  return (
    <div
      data-merge-arrival={arrival ?? undefined}
      className={`rounded-lg border bg-merged-tint px-4 py-3 ${arrival ? 'border-accent-default' : 'border-merged-wash'}`}
    >
      {arrival === 'approved' ? (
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
