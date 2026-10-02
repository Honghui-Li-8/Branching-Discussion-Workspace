import { useMemo } from 'react'
import type { TRPCClientErrorLike } from '@trpc/client'
import type { AppRouter } from '@branching/shared'
import { trpc } from '../../../trpc'
import type { TreeNode } from '../../../types/tree'
import { buildTreeLayout, type TreeLayout } from '../../tree/treeUtils'
import { buildTreeFromWorkspaceNodes } from '../../tree/treeHydration'
import { useRootFontSize } from './useRootFontSize'

export type FoldedNodeIds = Record<string, boolean>

type WorkspaceTreeData = {
  tree: TreeNode | null
  layout: TreeLayout | null
  isLoading: boolean
  error: TRPCClientErrorLike<AppRouter> | null
}

/**
 * Overlays the local fold state on the hydrated tree. Closed and Deferred fold
 * by default; Merged and every other status show. An explicit entry overrides
 * either default: `false` unfolds a default-folded node, `true` folds any node.
 */
export const applyFoldState = (node: TreeNode, foldedNodeIds: FoldedNodeIds): TreeNode => {
  const children = node.children?.map((child) => applyFoldState(child, foldedNodeIds))

  const defaultFolded = node.status === 'Closed' || node.status === 'Deferred'
  const folded = defaultFolded
    ? foldedNodeIds[node.id] !== false
    : foldedNodeIds[node.id] === true

  return {
    ...node,
    folded,
    children,
  }
}

type UseWorkspaceTreeDataParams = {
  workspaceId: string
  foldedNodeIds: FoldedNodeIds
}

/**
 * Fetches workspace nodes and returns the render-ready tree model.
 * Pipeline: query flat rows -> hydrate nested tree -> apply local UI overlays -> build layout.
 */
export const useWorkspaceTreeData = ({
  workspaceId,
  foldedNodeIds,
}: UseWorkspaceTreeDataParams): WorkspaceTreeData => {
  const nodesQuery = trpc.nodesByWorkspace.useQuery({ workspaceId })
  const remPx = useRootFontSize()

  const hydratedTree = useMemo(
    () => buildTreeFromWorkspaceNodes(nodesQuery.data ?? []),
    [nodesQuery.data],
  )
  const tree = useMemo(() => {
    if (!hydratedTree) {
      return null
    }

    return applyFoldState(hydratedTree, foldedNodeIds)
  }, [hydratedTree, foldedNodeIds])
  const layout = useMemo(() => (tree ? buildTreeLayout(tree, { remPx }) : null), [tree, remPx])

  return {
    tree,
    layout,
    isLoading: nodesQuery.isLoading,
    error: nodesQuery.error,
  }
}
