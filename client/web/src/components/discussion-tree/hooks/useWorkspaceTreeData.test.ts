import type { TreeNode, TreeStatus } from '../../../types/tree'
import { applyFoldState, type FoldedNodeIds } from './useWorkspaceTreeData'

// A root with one child of each status; `applyFoldState` overlays fold state
// on the hydrated tree, so each child's `folded` is the rule under test.
const STATUSES: TreeStatus[] = ['Open', 'Exploring', 'Needs Approval', 'Approved', 'Merged', 'Closed', 'Deferred']
const tree: TreeNode = {
  id: 'root',
  title: 'root',
  status: 'Open',
  depth: 0,
  children: STATUSES.map((status) => ({ id: status, title: status, status, depth: 1, children: [] })),
}

const foldedOf = (overrides: FoldedNodeIds) =>
  Object.fromEntries(applyFoldState(tree, overrides).children!.map((child) => [child.id, child.folded]))

describe('applyFoldState', () => {
  test('by default only Closed and Deferred fold; Merged shows', () => {
    expect(foldedOf({})).toEqual({
      Open: false,
      Exploring: false,
      'Needs Approval': false,
      Approved: false,
      Merged: false,
      Closed: true,
      Deferred: true,
    })
  })

  test('an explicit fold folds a Merged node', () => {
    expect(foldedOf({ Merged: true }).Merged).toBe(true)
  })

  test('an explicit unfold shows a Closed or Deferred node', () => {
    expect(foldedOf({ Closed: false })).toMatchObject({ Closed: false, Deferred: true })
    expect(foldedOf({ Deferred: false })).toMatchObject({ Closed: true, Deferred: false })
  })

  test('an explicit unfold of a node that shows by default changes nothing', () => {
    expect(foldedOf({ Merged: false, Open: false })).toMatchObject({ Merged: false, Open: false })
  })
})
