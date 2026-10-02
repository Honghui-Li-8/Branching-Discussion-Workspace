import type { TreeNode } from '../../types/tree'
import { buildTreeLayout } from './treeUtils'
import { resolveFollowTarget } from './treeFollow'

const node = (id: string, overrides: Partial<TreeNode> = {}): TreeNode => ({
  id,
  title: id,
  status: 'Open',
  depth: 0,
  folded: false,
  children: [],
  ...overrides,
})

// root ─┬─ a ── a1
//       ├─ b (folded) ── b1 ── b1x
//       └─ c (folded) ── c1 (folded) ── c1x
const tree = node('root', {
  children: [
    node('a', { depth: 1, children: [node('a1', { depth: 2 })] }),
    node('b', {
      depth: 1,
      folded: true,
      children: [node('b1', { depth: 2, children: [node('b1x', { depth: 3 })] })],
    }),
    node('c', {
      depth: 1,
      folded: true,
      children: [node('c1', { depth: 2, folded: true, children: [node('c1x', { depth: 3 })] })],
    }),
  ],
})
const layout = buildTreeLayout(tree)

describe('resolveFollowTarget', () => {
  test('a laid-out node is scrolled to as it is', () => {
    expect(resolveFollowTarget(tree, layout, 'a1')).toEqual({ kind: 'card', nodeId: 'a1' })
    expect(resolveFollowTarget(tree, layout, 'root')).toEqual({ kind: 'card', nodeId: 'root' })
  })

  test('a folded target unfolds itself', () => {
    expect(resolveFollowTarget(tree, layout, 'b')).toEqual({ kind: 'unfold', nodeIds: ['b'] })
  })

  test('a node under a folded ancestor unfolds that ancestor, however deep', () => {
    expect(resolveFollowTarget(tree, layout, 'b1')).toEqual({ kind: 'unfold', nodeIds: ['b'] })
    expect(resolveFollowTarget(tree, layout, 'b1x')).toEqual({ kind: 'unfold', nodeIds: ['b'] })
  })

  test('every fold on the path unfolds, root-most first, and nothing off the path', () => {
    expect(resolveFollowTarget(tree, layout, 'c1')).toEqual({ kind: 'unfold', nodeIds: ['c', 'c1'] })
    expect(resolveFollowTarget(tree, layout, 'c1x')).toEqual({ kind: 'unfold', nodeIds: ['c', 'c1'] })
  })

  test('an id the tree does not hold yet waits for it', () => {
    expect(resolveFollowTarget(tree, layout, 'not-yet')).toEqual({ kind: 'wait', nodeId: 'not-yet' })
  })

  test('after the unfold the same node is a card', () => {
    const unfolded = node('root', {
      children: [{ ...tree.children![1], folded: false }],
    })
    expect(resolveFollowTarget(unfolded, buildTreeLayout(unfolded), 'b1x')).toEqual({ kind: 'card', nodeId: 'b1x' })
  })

  test('a folded root is still laid out, so it is a card', () => {
    const foldedRoot = node('solo', { status: 'Closed', folded: true })
    expect(resolveFollowTarget(foldedRoot, buildTreeLayout(foldedRoot), 'solo')).toEqual({ kind: 'card', nodeId: 'solo' })
  })
})
