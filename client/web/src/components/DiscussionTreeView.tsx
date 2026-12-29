import { useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { NodeConversationPanel } from './NodeConversationPanel'
import { NoActiveWorkspace } from './NoActiveWorkspace'
import { useAppDispatch, useAppSelector } from '../store/hooks'
import { selectActiveWorkspace, showRegion } from '../store/slices/appShellSlice'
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
import { TreeZoomControls } from './discussion-tree/components/TreeZoomControls'
import { TreeStatusKey } from './discussion-tree/components/TreeStatusKey'
import { fitTarget, zoomInFrom, zoomOutFrom } from './tree/treeZoom'
import { BranchRequestContext, type BranchRequestSignals } from './discussion-tree/branchRequestContext'
import { BranchStatusContext, type BranchStatusLookup } from './discussion-tree/branchStatusContext'
import { Button } from './ui/button'
import { ICONS, NAV_CHEVRON_ICONS } from '../lib/icons'
import { zIndex } from '../theme/zIndex'
import { cn } from '../lib/utils'
import { REGION_HIDDEN_CLASS, useIsNarrow, useRegionVisibility } from './shell/useRegionVisibility'
import { isFocusInStrip, isFocusStranded, useRegionMove } from './shell/useRegionMove'
import { exposedHeading, isFocusLost } from './shell/focusTargets'

/**
 * A12a spec §9 (the cheap half of L8): at narrow the conversation region is on
 * screen for an open id whose node the tree does not have, so no panel renders.
 * Without this the region is blank apart from the bar. Nothing is dispatched
 * or announced; the way out is the tree, and it takes focus on arrival.
 */
const ConversationUnavailable = ({ backRef }: { backRef: Ref<HTMLButtonElement> }) => {
  const dispatch = useAppDispatch()
  const BackIcon = NAV_CHEVRON_ICONS.back
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-bg-default px-6 py-8 text-center">
      <p className="m-0 text-label text-text-default">This conversation isn’t available.</p>
      <Button ref={backRef} variant="secondary" size="sm" onClick={() => dispatch(showRegion('tree'))}>
        <BackIcon className="h-4 w-4" aria-hidden="true" />
        Tree
      </Button>
    </div>
  )
}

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
  const isNarrow = useIsNarrow()
  const treeRegion = useRegionVisibility('tree')
  const conversationRegion = useRegionVisibility('conversation')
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

  const branchStatusOf = useCallback<BranchStatusLookup>(
    (nodeId) => (tree ? findNodeById(tree, nodeId)?.status : undefined),
    [tree],
  )

  // At narrow, an open id the loaded tree does not have (A12a spec §9). A branch
  // child the parent's mark still waits for is on its way, not missing: the
  // branch opens before the refetch brings the child into the tree, and showing
  // "isn't available" for those seconds would be false — A12b's vanished-node
  // check (§9) makes the same exclusion. Once the mark gives up, the body shows.
  const isAwaitedBranchChild = Boolean(
    ui.conversationNodeId && branchPending?.childNodeIds.includes(ui.conversationNodeId),
  )
  const isConversationUnavailable =
    isNarrow && Boolean(ui.conversationNodeId) && !isTreeLoading && !conversationNode && !isAwaitedBranchChild
  const unavailableBackRef = useRef<HTMLButtonElement | null>(null)

  // FA-05: the canvas's zoom. A step keeps the point at the middle of the view
  // where it was; Fit scrolls to what it framed. Either way the scroll is set
  // once the new size is laid out, so it is the canvas's real scroll range.
  const [zoom, setZoom] = useState(1)
  // FA-10: the statuses on screen, so the key can add the rarer ones it explains.
  const presentStatuses = useMemo(() => new Set(layout?.nodes.map((node) => node.status)), [layout])
  const pendingScrollRef = useRef<((area: HTMLDivElement) => void) | null>(null)
  const stepZoom = (next: number) => {
    const area = scrollAreaRef.current
    if (area && area.scrollWidth > 0 && area.scrollHeight > 0) {
      const centreX = (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth
      const centreY = (area.scrollTop + area.clientHeight / 2) / area.scrollHeight
      pendingScrollRef.current = (laidOut) => {
        laidOut.scrollLeft = centreX * laidOut.scrollWidth - laidOut.clientWidth / 2
        laidOut.scrollTop = centreY * laidOut.scrollHeight - laidOut.clientHeight / 2
      }
    }
    setZoom(next)
  }
  const fitToView = () => {
    const area = scrollAreaRef.current
    if (!area || !layout) return
    const target = fitTarget(layout, { width: area.clientWidth, height: area.clientHeight }, ui.conversationNodeId)
    if (!target) return
    const scrollToTarget = (laidOut: HTMLDivElement) => {
      laidOut.scrollLeft = target.scrollLeft
      laidOut.scrollTop = target.scrollTop
    }
    // Already at the fitted zoom (Fit again after panning): nothing is laid out
    // anew, so no effect would run and the scroll is set here.
    if (target.zoom === zoom) {
      scrollToTarget(area)
      return
    }
    pendingScrollRef.current = scrollToTarget
    setZoom(target.zoom)
  }
  useLayoutEffect(() => {
    const apply = pendingScrollRef.current
    pendingScrollRef.current = null
    if (apply && scrollAreaRef.current) apply(scrollAreaRef.current)
  }, [zoom])

  const findCard = (nodeId: string | null | undefined) =>
    nodeId
      ? Array.from(scrollAreaRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []).find(
          (card) => card.dataset.nodeId === nodeId,
        )
      : undefined

  /** The card a keyboard user returns to: the open node's, else the tree's tab stop. */
  const findReturnCard = () => findCard(ui.conversationNodeId) ?? findCard(tabStopNodeId)

  // A13 stage 2, 7a (A12a R2-29): while a created branch's node is awaited, no
  // panel renders, and the parent's panel has gone with the Branch control that
  // had focus, so focus would sit on `body` until the child's panel takes it
  // (its focus request, unchanged). It holds on a target that survives the swap,
  // chosen here and nowhere else: at narrow the region bar's `h1` (the skip
  // link's narrow target, `focusTargets`), at wide the parent's card, through the
  // tree's roving tab stop (its focus handler), so the tree keeps one Tab stop.
  // Only when focus was lost: a user who moved on keeps their place. An approved
  // "Opening the branch…" placeholder (R2-29, the owner's) would be returned here.
  const isAwaitingBranchChild = isAwaitedBranchChild && !conversationNode
  const branchOpeningFocusTarget = (): HTMLElement | null =>
    isNarrow
      ? exposedHeading(canvasRef.current?.closest('main') ?? document)
      : (findCard(branchPending?.parentNodeId) ?? null)
  const parentHeldTabStopRef = useRef(false)
  const holdFocusWhileBranchOpens = useEffectEvent(() => {
    if (!isFocusLost()) return
    const target = branchOpeningFocusTarget()
    target?.focus({ preventScroll: true })
    parentHeldTabStopRef.current = !isNarrow && target !== null
  })
  // The parent held the tab stop only for the wait: once the child is in the
  // tree, the stop follows the open node again (A11a), as for any other open.
  const releaseHeldTabStop = useEffectEvent(() => {
    if (!parentHeldTabStopRef.current) return
    parentHeldTabStopRef.current = false
    if (ui.conversationNodeId) ui.focusNode(ui.conversationNodeId)
  })
  useLayoutEffect(() => {
    if (isAwaitingBranchChild) holdFocusWhileBranchOpens()
    else releaseHeldTabStop()
  }, [isAwaitingBranchChild])

  // KB-01: Close at wide. The header's Close goes with the panel, and at wide no
  // region move follows (narrow's coordinator below handles it there), so focus
  // fell to `body` and the next Tab started over at the skip link. It returns to
  // the closed node's card — the control that opened it, or the card holding the
  // tab stop that followed the open (A11a) — and, if that card has gone (folded
  // away while open), to the tree's tab stop. Only when focus was lost: a user
  // who moved on keeps their place. Like every other card focus, it asks
  // auto-follow to bring the card into view: the canvas may have been scrolled.
  const closedNodeIdRef = useRef(ui.conversationNodeId)
  const returnFocusAfterClose = useEffectEvent((closedNodeId: string) => {
    if (isNarrow || !isFocusLost()) return
    const target = findCard(closedNodeId) ?? findReturnCard()
    if (!target) return
    target.focus({ preventScroll: true })
    if (target.dataset.nodeId) follow.requestScroll(target.dataset.nodeId)
  })
  useLayoutEffect(() => {
    const closedNodeId = closedNodeIdRef.current
    closedNodeIdRef.current = ui.conversationNodeId
    if (closedNodeId !== null && ui.conversationNodeId === null) returnFocusAfterClose(closedNodeId)
  }, [ui.conversationNodeId])

  // Narrow focus coordinator (A12a spec §6–7), for the two regions this view holds.
  // - Into the conversation, for any reason — an open from the tree or the Outline,
  //   the bar's Conversation ›, the node that is already open included (review M2) —
  //   the panel is asked to take focus. Raised on the region move, not on a node
  //   change, so re-entering the same conversation moves focus too, while a node
  //   change inside the region keeps its own request (A11a) and wide is untouched.
  // - Back into the tree from the conversation (‹ Tree, Close): the open node's card,
  //   or the tree's tab stop with nothing open, and auto-follow brings the open card
  //   into view from any route in.
  // - A resize into either region focuses it only when focus was left in a hidden one.
  // - A move into the conversation from the guide strip leaves focus with the guide
  //   (spec §7, C12): its step text, focused by A09 in the same commit or the next.
  useRegionMove(({ from, to }) => {
    if (to === 'conversation') {
      if (from === 'wide' && !isFocusStranded()) return
      if (isFocusInStrip()) return
      if (conversationNode) ui.requestPanelFocus(conversationNode.id)
      else unavailableBackRef.current?.focus()
      return
    }
    if (to !== 'tree' || from === 'wide') return
    if (ui.conversationNodeId) follow.requestScroll(ui.conversationNodeId)
    if (from === 'conversation') findReturnCard()?.focus({ preventScroll: true })
  })

  return (
    <DiscussionTreeShell workspaceTitle={activeWorkspace.title} isNarrow={isNarrow}>
      <TreeCanvasFrame canvasRef={canvasRef}>
        <TreeCanvasScrollArea
          scrollAreaRef={scrollAreaRef}
          regionProps={treeRegion.regionProps}
          hidden={treeRegion.hidden}
          label="Discussion tree view"
          overlay={
            <>
              {layout ? (
                <div
                  className="absolute bottom-3 left-3 flex flex-col items-center gap-2"
                  style={{ zIndex: zIndex.inlineControls }}
                >
                  <TreeStatusKey present={presentStatuses} />
                  <TreeZoomControls
                    zoom={zoom}
                    onZoomIn={() => stepZoom(zoomInFrom(zoom))}
                    onZoomOut={() => stepZoom(zoomOutFrom(zoom))}
                    onFit={fitToView}
                  />
                </div>
              ) : null}
              {/* Recenter (A11a): in the tree region but outside the tree, so it is its own tab
                  stop after the tree's. Absent, not disabled, while nothing is open: there is no
                  card for it to return to, and a control that can never act is only noise. */}
              {ui.conversationNodeId ? (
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
              ) : null}
            </>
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
            zoom={zoom}
          />
        </TreeCanvasScrollArea>

        {conversationNode || isConversationUnavailable ? (
          // The conversation region's container (A12a spec §3). At wide it adds no box, so the
          // panel stays the canvas's flex sibling; at narrow it fills the frame over the tree
          // region, and whichever of the two is off screen is inert and invisible. Rendered the
          // same way at every width, so the panel never remounts on a region or mode change.
          <div
            {...conversationRegion.regionProps}
            className={cn(
              isNarrow ? 'absolute inset-0 flex min-h-0 min-w-0' : 'contents',
              conversationRegion.hidden && REGION_HIDDEN_CLASS,
            )}
          >
            {conversationNode ? (
              // The panel is the only consumer: its follow-up menu starts and fails branch requests,
              // a node change made inside it asks that the next panel take focus, and an approved
              // merge resumes into the parent (A11b). Its highlights read their branch's status.
              <BranchRequestContext.Provider value={branchRequestSignals}>
                <BranchStatusContext.Provider value={branchStatusOf}>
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
                </BranchStatusContext.Provider>
              </BranchRequestContext.Provider>
            ) : (
              <ConversationUnavailable backRef={unavailableBackRef} />
            )}
          </div>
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

  if (!activeWorkspace) {
    return <NoActiveWorkspace />
  }

  return <WorkspaceTreeCanvas key={activeWorkspace.id} activeWorkspace={activeWorkspace} />
}
