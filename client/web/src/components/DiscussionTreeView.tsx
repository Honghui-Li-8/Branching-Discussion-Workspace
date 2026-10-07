import { useMemo, useRef } from 'react'
import { NodeConversationPanel } from './NodeConversationPanel'
import { IntroScreen } from './IntroScreen'
import { WorkspacesLoadError } from './WorkspacesLoadError'
import { useAppSelector } from '../store/hooks'
import { selectActiveWorkspace, selectWorkspacesLoadFailed } from '../store/slices/appShellSlice'
import { findNodeById, findParentNode } from './tree/treeUtils'
import { rovingTabStopId } from './tree/treeNavigation'
import { useWorkspaceTreeData } from './discussion-tree/hooks/useWorkspaceTreeData'
import { useTreeCanvasWidth } from './discussion-tree/hooks/useTreeCanvasWidth'
import { branchPendingParentId, useDiscussionTreeUiState } from './discussion-tree/hooks/useDiscussionTreeUiState'
import { useTreeFollow } from './discussion-tree/hooks/useTreeFollow'
import { TreeCanvasContent } from './discussion-tree/components/TreeCanvasContent'
import { DiscussionTreeShell } from './discussion-tree/components/DiscussionTreeShell'
import { TreeCanvasFrame } from './discussion-tree/components/TreeCanvasFrame'
import { TreeCanvasScrollArea } from './discussion-tree/components/TreeCanvasScrollArea'
import { BranchRequestContext, type BranchRequestSignals } from './discussion-tree/branchRequestContext'
import { Button } from './ui/button'
import { ICONS } from '../lib/icons'
import { zIndex } from '../theme/zIndex'

type WorkspaceTreeCanvasProps = {
  activeWorkspace: {
    id: string
    title: string
  }
}

const WorkspaceTreeCanvas = ({ activeWorkspace }: WorkspaceTreeCanvasProps) => {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const scrollAreaRef = useRef<HTMLDivElement | null>(null)
  const containerWidth = useTreeCanvasWidth(canvasRef)
  const ui = useDiscussionTreeUiState({ containerWidth })
  const { tree, layout, isLoading: isTreeLoading, error: treeError } = useWorkspaceTreeData({
    workspaceId: activeWorkspace.id,
    foldedNodeIds: ui.foldedNodeIds,
  })
  const follow = useTreeFollow({
    tree,
    layout,
    openNodeId: ui.conversationNodeId,
    unfoldNodes: ui.unfoldNodes,
    scrollAreaRef,
  })
  const conversationNode =
    tree && ui.conversationTarget?.nodeId
      ? findNodeById(tree, ui.conversationTarget.nodeId)
      : null
  const parentNode = tree && conversationNode ? findParentNode(tree, conversationNode.id) : null
  // The parent's branch-being-created mark ends once the child is in the
  // layout; deriving it here means no effect has to watch the refetch.
  const {
    branchPending,
    startBranchPending,
    failBranchPending,
    panelFocusRequestNodeId,
    requestPanelFocus,
    consumePanelFocusRequest,
    mergeArrival,
    resumeAfterMerge,
    announceInTree,
  } = ui
  const branchPendingParent = branchPendingParentId(branchPending, (nodeId) => Boolean(layout?.nodeById.has(nodeId)))
  // The tree's one tab stop: the focused card, falling back when it has gone.
  const tabStopNodeId = rovingTabStopId(layout, tree, ui.focusedNodeId, ui.conversationNodeId)
  const branchRequestSignals = useMemo<BranchRequestSignals>(
    () => ({
      branchRequestStarted: startBranchPending,
      branchRequestFailed: failBranchPending,
      requestPanelFocus,
      panelFocusRequestNodeId,
      panelFocusRequestConsumed: consumePanelFocusRequest,
      // A11b: the parent can be opened only if the tree shows it.
      resumeAfterMerge: (request) => resumeAfterMerge(request, (nodeId) => Boolean(tree && findNodeById(tree, nodeId))),
      mergeArrival,
      announceInTree,
    }),
    [
      startBranchPending,
      failBranchPending,
      requestPanelFocus,
      panelFocusRequestNodeId,
      consumePanelFocusRequest,
      resumeAfterMerge,
      tree,
      mergeArrival,
      announceInTree,
    ],
  )

  return (
    <DiscussionTreeShell workspaceTitle={activeWorkspace.title}>
      <TreeCanvasFrame canvasRef={canvasRef}>
        <TreeCanvasScrollArea
          scrollAreaRef={scrollAreaRef}
          overlay={
            // Recenter (A11a): in the tree region but outside the tree, so it is its own tab
            // stop after the tree's. Absent, not disabled, while nothing is open: there is no
            // card for it to return to, and a control that can never act is only noise.
            ui.conversationNodeId ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="absolute bottom-3 right-3"
                style={{ zIndex: zIndex.inlineControls }}
                aria-label="Recenter on open node"
                onClick={follow.recenter}
              >
                <ICONS.navigate className="h-4 w-4 shrink-0" aria-hidden="true" />
                Recenter
              </Button>
            ) : null
          }
        >
          <TreeCanvasContent
            layout={layout}
            isLoading={isTreeLoading}
            error={treeError}
            conversationNodeId={ui.conversationNodeId}
            branchPendingParentId={branchPendingParent}
            tabStopNodeId={tabStopNodeId}
            expandedFoldMenuNodeId={ui.expandedFoldMenuNodeId}
            expandedCardOptionsNodeId={ui.expandedCardOptionsNodeId}
            onOpenConversation={ui.openConversation}
            onFocusNode={ui.focusNode}
            onRequestScroll={follow.requestScroll}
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
          // The panel is the only consumer: its follow-up menu starts and fails branch requests,
          // a node change made inside it asks that the next panel take focus, and an approved
          // merge resumes into the parent (A11b).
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
      {/* A11b: the arrival announcement. Outside the tree and the panel, so it
          survives the panel swap and stays in the accessibility tree whichever
          of the two a narrow screen shows (A12a). Empty until a merge lands. */}
      <div role="status" aria-label="Workspace updates" className="sr-only">
        {ui.treeAnnouncement}
      </div>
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
