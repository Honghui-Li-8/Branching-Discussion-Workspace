import { useMemo, useRef } from 'react'
import { NodeConversationPanel } from './NodeConversationPanel'
import { IntroScreen } from './IntroScreen'
import { WorkspacesLoadError } from './WorkspacesLoadError'
import { useAppSelector } from '../store/hooks'
import { selectActiveWorkspace, selectWorkspacesLoadFailed } from '../store/slices/appShellSlice'
import { findNodeById, findParentNode } from './tree/treeUtils'
import { useWorkspaceTreeData } from './discussion-tree/hooks/useWorkspaceTreeData'
import { useTreeCanvasWidth } from './discussion-tree/hooks/useTreeCanvasWidth'
import { useDiscussionTreeUiState } from './discussion-tree/hooks/useDiscussionTreeUiState'
import { TreeCanvasContent } from './discussion-tree/components/TreeCanvasContent'
import { DiscussionTreeShell } from './discussion-tree/components/DiscussionTreeShell'
import { TreeCanvasFrame } from './discussion-tree/components/TreeCanvasFrame'
import { TreeCanvasScrollArea } from './discussion-tree/components/TreeCanvasScrollArea'
import { BranchRequestContext, type BranchRequestSignals } from './discussion-tree/branchRequestContext'

type WorkspaceTreeCanvasProps = {
  activeWorkspace: {
    id: string
    title: string
  }
}

const WorkspaceTreeCanvas = ({ activeWorkspace }: WorkspaceTreeCanvasProps) => {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const containerWidth = useTreeCanvasWidth(canvasRef)
  const ui = useDiscussionTreeUiState({ containerWidth })
  const { tree, layout, isLoading: isTreeLoading, error: treeError } = useWorkspaceTreeData({
    workspaceId: activeWorkspace.id,
    foldedNodeIds: ui.foldedNodeIds,
  })
  const conversationNode =
    tree && ui.conversationTarget?.nodeId
      ? findNodeById(tree, ui.conversationTarget.nodeId)
      : null
  const parentNode = tree && conversationNode ? findParentNode(tree, conversationNode.id) : null
  // The parent's branch-being-created mark ends once the child is in the
  // layout; deriving it here means no effect has to watch the refetch.
  const { branchPending, startBranchPending, failBranchPending } = ui
  const branchPendingParentId =
    branchPending && !(branchPending.childNodeId && layout?.nodeById.has(branchPending.childNodeId))
      ? branchPending.parentNodeId
      : null
  const branchRequestSignals = useMemo<BranchRequestSignals>(
    () => ({ branchRequestStarted: startBranchPending, branchRequestFailed: failBranchPending }),
    [startBranchPending, failBranchPending],
  )

  return (
    <DiscussionTreeShell workspaceTitle={activeWorkspace.title}>
      <TreeCanvasFrame canvasRef={canvasRef}>
        <TreeCanvasScrollArea>
          <TreeCanvasContent
            layout={layout}
            isLoading={isTreeLoading}
            error={treeError}
            conversationNodeId={ui.conversationNodeId}
            branchPendingParentId={branchPendingParentId}
            expandedFoldMenuNodeId={ui.expandedFoldMenuNodeId}
            expandedCardOptionsNodeId={ui.expandedCardOptionsNodeId}
            onOpenConversation={ui.openConversation}
            onCardOptionsOpenChange={ui.onCardOptionsOpenChange}
            onFoldedMenuOpenChange={ui.onFoldedMenuOpenChange}
            onFoldNode={ui.foldNode}
            onOpenFoldedNode={(foldedNodeId) => {
              ui.unfoldNode(foldedNodeId)
              ui.clearMenus()
            }}
          />
        </TreeCanvasScrollArea>

        {conversationNode ? (
          // The panel is the only consumer: its follow-up menu starts and fails branch requests.
          <BranchRequestContext.Provider value={branchRequestSignals}>
            <NodeConversationPanel
              key={`${conversationNode.id}:${ui.conversationTarget?.branchFollowupBootstrap?.turnId ?? 'base'}`}
              node={conversationNode}
              branchFollowupBootstrap={ui.conversationTarget?.branchFollowupBootstrap ?? null}
              onOpenBranchConversation={ui.openConversationWithBranchFollowup}
              width={ui.panelWidth}
              minWidth={ui.panelWidthMin}
              maxWidth={ui.panelWidthMax}
              isFullscreen={ui.isPanelFullscreenLike}
              onClose={ui.closeConversation}
              onWidthChange={ui.handlePanelResize}
              onToggleFullScreen={ui.togglePanelFullScreen}
              parentNode={parentNode ? { id: parentNode.id, title: parentNode.title } : null}
            />
          </BranchRequestContext.Provider>
        ) : null}
      </TreeCanvasFrame>
    </DiscussionTreeShell>
  )
}

export const DiscussionTreeView = () => {
  const activeWorkspace = useAppSelector(selectActiveWorkspace)
  const isWorkspacesLoadFailed = useAppSelector(selectWorkspacesLoadFailed)

  if (!activeWorkspace) {
    // A failed load is not an empty account: offer the retry, not the create actions.
    return isWorkspacesLoadFailed ? <WorkspacesLoadError placement="main" /> : <IntroScreen />
  }

  return <WorkspaceTreeCanvas key={activeWorkspace.id} activeWorkspace={activeWorkspace} />
}
