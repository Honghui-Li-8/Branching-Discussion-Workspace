import { parseMergeEventMetadata } from '@branching/shared'
import type { TreeMessage } from '../../types/tree'

type MergeEventMessageProps = {
  message: TreeMessage
}

export const MergeEventMessage = ({ message }: MergeEventMessageProps) => {
  const metadata = parseMergeEventMetadata(message.metadata)

  if (!metadata) {
    return null
  }

  return (
    <div className="rounded-lg border border-merged-wash bg-merged-tint px-4 py-3">
      <p className="m-0 mb-1 text-caption font-medium uppercase tracking-wide text-merged-strong">
        ↩ Merged from: {metadata.sourceBranchTitle}
      </p>
      <p className="m-0 text-body text-text-default">{metadata.conclusion}</p>
    </div>
  )
}
