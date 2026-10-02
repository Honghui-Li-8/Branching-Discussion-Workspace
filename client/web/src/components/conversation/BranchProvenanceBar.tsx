import { useAppDispatch } from '../../store/hooks'
import { setOpenNodeId } from '../../store/slices/appShellSlice'
import { ICONS } from '../../lib/icons'
import { Button } from '../ui/button'
import { useBranchRequest } from '../discussion-tree/branchRequestContext'

type BranchProvenanceBarProps = {
  parentId: string
  parentTitle: string
  /** The source reply's summary: the label the in-list "Branched from" row shows. */
  sourceLabel: string | null
}

/**
 * A11a — where a branch came from, and the way back. Mounted between the panel
 * header and the message list, outside the list's scroll container, so it stays
 * in view while the conversation scrolls. "Back to parent" writes the open-node
 * id in the store, the same open path the sidebar Outline uses — and, because
 * the button unmounts with this panel, first asks that the parent's panel take
 * focus as it opens.
 */
export const BranchProvenanceBar = ({ parentId, parentTitle, sourceLabel }: BranchProvenanceBarProps) => {
  const dispatch = useAppDispatch()
  const { requestPanelFocus } = useBranchRequest()

  return (
    <div
      role="group"
      aria-label="Branch provenance"
      className="flex shrink-0 items-center gap-3 border-b border-border-default bg-bg-subtle px-4 py-2"
    >
      <div className="min-w-0 flex-1">
        <p className="m-0 truncate text-caption text-text-secondary">
          Branched from <span className="font-semibold text-text-default">{parentTitle}</span>
        </p>
        {sourceLabel ? (
          <p className="m-0 line-clamp-1 text-caption text-text-muted [overflow-wrap:anywhere]">“{sourceLabel}”</p>
        ) : null}
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="shrink-0"
        onClick={() => {
          requestPanelFocus(parentId)
          dispatch(setOpenNodeId(parentId))
        }}
      >
        <ICONS.return className="h-4 w-4" aria-hidden="true" />
        Back to parent
      </Button>
    </div>
  )
}
