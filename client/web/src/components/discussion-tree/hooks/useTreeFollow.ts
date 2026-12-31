import { useEffect, useRef, useState, type RefObject } from 'react'
import type { TreeNode } from '../../../types/tree'
import type { TreeLayout } from '../../tree/treeUtils'
import { resolveFollowTarget } from '../../tree/treeFollow'

/**
 * One request to bring a card into view. `seq` tells requests apart, so the
 * same node can be asked for twice and a re-render never repeats a scroll.
 * `resolved` turns true once any unfold it needed is made; until then — while
 * the tree is loading or the node has not arrived — it is re-resolved each render.
 */
type FollowRequest = {
  nodeId: string
  seq: number
  resolved: boolean
}

type UseTreeFollowParams = {
  /** The fold-overlaid tree the layout was built from. */
  tree: TreeNode | null
  layout: TreeLayout | null
  openNodeId: string | null
  unfoldNodes: (nodeIds: string[]) => void
  /** The tree's scroll container: the card is looked up inside it. */
  scrollAreaRef: RefObject<HTMLDivElement | null>
}

const nextRequest = (current: FollowRequest | null, nodeId: string): FollowRequest => ({
  nodeId,
  seq: (current?.seq ?? 0) + 1,
  resolved: false,
})

/** Instant when the user prefers reduced motion (user story 36), smooth otherwise. */
const scrollBehavior = (): ScrollBehavior =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ? 'auto' : 'smooth'

/**
 * Auto-follow and recenter (A11a, spec "Auto-follow and recenter"). Opening a
 * node from any source — the canvas, the Outline, the keyboard, Back to parent,
 * a new branch — and moving tree focus each scroll the card into view at its
 * nearest edge, so a card already in view does not move.
 *
 * Opens arrive as store writes, so they are followed in the render phase, the
 * way `useDiscussionTreeUiState` follows the open node. A hidden target is
 * unfolded there too; a node the tree does not hold yet is resolved again when
 * a refetch delivers it. The scroll itself runs in an effect once the card is
 * laid out, at most once per request, so a later refetch never pulls back a
 * user who has scrolled away.
 */
export const useTreeFollow = ({ tree, layout, openNodeId, unfoldNodes, scrollAreaRef }: UseTreeFollowParams) => {
  const [request, setRequest] = useState<FollowRequest | null>(null)
  // Null at first, so an open node the view mounts with is followed too.
  const [followedOpenNodeId, setFollowedOpenNodeId] = useState<string | null>(null)
  if (openNodeId !== followedOpenNodeId) {
    setFollowedOpenNodeId(openNodeId)
    if (openNodeId !== null) {
      setRequest((current) => nextRequest(current, openNodeId))
    }
  }

  if (request && !request.resolved && tree && layout) {
    const target = resolveFollowTarget(tree, layout, request.nodeId)
    if (target.kind !== 'wait') {
      if (target.kind === 'unfold') {
        unfoldNodes(target.nodeIds)
      }
      setRequest({ ...request, resolved: true })
    }
  }

  const cardIsLaidOut = Boolean(request && layout?.nodeById.has(request.nodeId))
  const scrolledSeqRef = useRef(0)
  useEffect(() => {
    if (!request?.resolved || !cardIsLaidOut || scrolledSeqRef.current === request.seq) {
      return
    }

    const card = Array.from(
      scrollAreaRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
    ).find((element) => element.dataset.nodeId === request.nodeId)
    if (!card) {
      return
    }

    scrolledSeqRef.current = request.seq
    card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: scrollBehavior() })
  }, [request, cardIsLaidOut, scrollAreaRef])

  /** Follows a card tree focus has moved to. */
  const requestScroll = (nodeId: string) => {
    setRequest((current) => nextRequest(current, nodeId))
  }

  /** The recenter control: the same follow, on demand, for the open node. */
  const recenter = () => {
    if (openNodeId !== null) {
      requestScroll(openNodeId)
    }
  }

  return { requestScroll, recenter }
}
