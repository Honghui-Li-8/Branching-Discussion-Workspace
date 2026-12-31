import type { TreeNode } from '../../types/tree'
import { buildTreeLayout } from './treeUtils'
import { nextFocusId, readingOrder, rovingTabStopId, type TreeNavKey } from './treeNavigation'

const node = (id: string, overrides: Partial<TreeNode> = {}): TreeNode => ({
  id,
  title: id,
  status: 'Open',
  depth: 0,
  folded: false,
  children: [],
  ...overrides,
})

// root ─┬─ a ─┬─ a1
//       │     └─ a2 ── a2x
//       ├─ b (folded) ── b1
//       └─ c ── c1 (folded)
const tree = node('root', {
  children: [
    node('a', {
      depth: 1,
      children: [node('a1', { depth: 2 }), node('a2', { depth: 2, children: [node('a2x', { depth: 3 })] })],
    }),
    node('b', { depth: 1, folded: true, children: [node('b1', { depth: 2 })] }),
    node('c', { depth: 1, children: [node('c1', { depth: 2, folded: true })] }),
  ],
})
const layout = buildTreeLayout(tree)

describe('readingOrder', () => {
  test('is the pre-order of the visible nodes, siblings in layout order, folded ones skipped', () => {
    expect(readingOrder(layout)).toEqual(['root', 'a', 'a1', 'a2', 'a2x', 'c'])
  })

  test('a lone root reads as itself', () => {
    expect(readingOrder(buildTreeLayout(node('solo')))).toEqual(['solo'])
  })
})

describe('nextFocusId', () => {
  test.each<[string, TreeNavKey, string]>([
    // ↑/↓ step through reading order and stop at either end.
    ['root', 'ArrowDown', 'a'],
    ['a1', 'ArrowDown', 'a2'],
    ['a2x', 'ArrowDown', 'c'],
    ['c', 'ArrowDown', 'c'],
    ['root', 'ArrowUp', 'root'],
    ['a2', 'ArrowUp', 'a1'],
    ['c', 'ArrowUp', 'a2x'],
    // → goes to the first visible child; a leaf, or a node whose children are all folded, stays.
    ['root', 'ArrowRight', 'a'],
    ['a', 'ArrowRight', 'a1'],
    ['a1', 'ArrowRight', 'a1'],
    ['c', 'ArrowRight', 'c'],
    // ← goes to the parent; the root stays.
    ['a2x', 'ArrowLeft', 'a2'],
    ['c', 'ArrowLeft', 'root'],
    ['root', 'ArrowLeft', 'root'],
    // Home and End jump to the first and last item from anywhere.
    ['a2', 'Home', 'root'],
    ['root', 'Home', 'root'],
    ['a', 'End', 'c'],
    ['c', 'End', 'c'],
  ])('from %s, %s focuses %s', (from, key, expected) => {
    expect(nextFocusId(layout, from, key)).toBe(expected)
  })

  test('an id not in the layout stays put', () => {
    expect(nextFocusId(layout, 'b1', 'ArrowDown')).toBe('b1')
  })
})

describe('rovingTabStopId', () => {
  test('the focused card holds the tab stop when it is visible', () => {
    expect(rovingTabStopId(layout, tree, 'a2', 'c')).toBe('a2')
  })

  test('with nothing focused, the open card holds it; with neither, the root', () => {
    expect(rovingTabStopId(layout, tree, null, 'a1')).toBe('a1')
    expect(rovingTabStopId(layout, tree, null, null)).toBe('root')
  })

  test('a folded focused card hands the tab stop to its parent', () => {
    const foldedA2 = node('root', {
      children: [
        node('a', {
          depth: 1,
          children: [node('a1', { depth: 2 }), node('a2', { depth: 2, folded: true, children: [node('a2x', { depth: 3 })] })],
        }),
      ],
    })

    expect(rovingTabStopId(buildTreeLayout(foldedA2), foldedA2, 'a2', null)).toBe('a')
  })

  test('a card hidden under a folded ancestor hands it to the nearest visible ancestor', () => {
    expect(rovingTabStopId(layout, tree, 'b1', null)).toBe('root')
  })

  test('a card no longer in the tree (deleted) hands it to the root', () => {
    expect(rovingTabStopId(layout, tree, 'gone', 'a1')).toBe('root')
  })

  test('an empty tree has no tab stop', () => {
    expect(rovingTabStopId(null, null, 'a', 'a')).toBeNull()
  })
})
