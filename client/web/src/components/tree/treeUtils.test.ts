import type { TreeNode, TreeStatus } from '../../types/tree'
import {
  CARD_MAX_HEIGHT_REM,
  CARD_WIDTH_REM,
  STATUS_PILL,
  branchCountLabel,
  buildEdgePath,
  buildTreeLayout,
  describeEdges,
  findParentNode,
  type PositionedNode,
} from './treeUtils'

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
//       ├─ b (folded)
//       └─ c (folded) ── c1
const tree = node('root', {
  children: [
    node('a', { depth: 1, children: [node('a1', { depth: 2 })] }),
    node('b', { depth: 1, folded: true }),
    node('c', { depth: 1, folded: true, children: [node('c1', { depth: 2 })] }),
  ],
})

describe('buildTreeLayout', () => {
  test('childCount counts every child, folded ones included', () => {
    const layout = buildTreeLayout(tree)

    expect(layout.nodeById.get('root')?.childCount).toBe(3)
    expect(layout.nodeById.get('a')?.childCount).toBe(1)
    expect(layout.nodeById.get('a1')?.childCount).toBe(0)
  })

  test('folded nodes and their subtrees are not positioned', () => {
    const layout = buildTreeLayout(tree)

    expect([...layout.nodeById.keys()].sort()).toEqual(['a', 'a1', 'root'])
    expect(layout.nodeById.get('root')?.foldedChildren.map((child) => child.id)).toEqual(['b', 'c'])
  })

  test('each node knows its parent and depth', () => {
    const layout = buildTreeLayout(tree)

    expect(layout.nodeById.get('root')).toMatchObject({ parentId: null, depth: 0 })
    expect(layout.nodeById.get('a')).toMatchObject({ parentId: 'root', depth: 1 })
    expect(layout.nodeById.get('a1')).toMatchObject({ parentId: 'a', depth: 2 })
  })
})

/** Splits an SVG path into [command, ...numbers] steps. */
const steps = (d: string) =>
  d.match(/[A-Z][^A-Z]*/g)!.map((step) => {
    const [command, ...numbers] = step.trim().split(/\s+/)
    return [command, ...numbers.map(Number)] as [string, ...number[]]
  })

describe('buildEdgePath', () => {
  // root over three leaves: the first child sits above the root's row, the
  // second level with it, the third below.
  const layout = buildTreeLayout(
    node('root', {
      children: [node('above', { depth: 1 }), node('level', { depth: 1 }), node('below', { depth: 1 })],
    }),
  )
  const at = (id: string) => layout.nodeById.get(id) as PositionedNode
  const root = at('root')

  test('the fixture really has a child above, level with and below its parent', () => {
    expect(at('above').y).toBeLessThan(root.y)
    expect(at('level').y).toBe(root.y)
    expect(at('below').y).toBeGreaterThan(root.y)
  })

  test.each(['above', 'level', 'below'])(
    'to a child %s the parent: right edge → midpoint → child row → left edge, axis-aligned',
    (id) => {
      const child = at(id)
      const sx = root.x + CARD_WIDTH_REM * 16
      const mid = sx + (child.x - sx) / 2

      // M then exactly three segments: horizontal, vertical, horizontal.
      expect(steps(buildEdgePath(root, child, layout.cardWidthPx))).toEqual([
        ['M', sx, root.y],
        ['H', mid],
        ['V', child.y],
        ['H', child.x],
      ])
    },
  )

  test('flags an edge to a merged child, and only that edge', () => {
    const mixed = buildTreeLayout(
      node('root', {
        children: [node('merged', { depth: 1, status: 'Merged' }), node('exploring', { depth: 1, status: 'Exploring' })],
      }),
    )

    expect(mixed.edges).toEqual([
      { from: 'root', to: 'merged', isMergedChild: true },
      { from: 'root', to: 'exploring', isMergedChild: false },
    ])
  })
})

describe('one rem source for card width (ADR-0003)', () => {
  // root ─┬─ a ─┬─ a1
  //       │     └─ a2
  //       └─ b
  const sample = node('root', {
    children: [
      node('a', { depth: 1, children: [node('a1', { depth: 2 }), node('a2', { depth: 2 })] }),
      node('b', { depth: 1 }),
    ],
  })

  test.each([16, 24])('at a %spx root size, every edge leaves its parent at x + CARD_WIDTH_REM rem', (remPx) => {
    const layout = buildTreeLayout(sample, { remPx })

    expect(layout.cardWidthPx).toBe(CARD_WIDTH_REM * remPx)
    expect(layout.edges).toHaveLength(4)
    for (const edge of layout.edges) {
      const from = layout.nodeById.get(edge.from) as PositionedNode
      const to = layout.nodeById.get(edge.to) as PositionedNode
      const [[command, startX]] = steps(buildEdgePath(from, to, layout.cardWidthPx))
      expect(command).toBe('M')
      expect(startX).toBe(from.x + CARD_WIDTH_REM * remPx)
    }
  })

  test('the whole layout scales with the root size', () => {
    const at16 = buildTreeLayout(sample)
    const at24 = buildTreeLayout(sample, { remPx: 24 })

    expect(at24.width).toBe(at16.width * 1.5)
    expect(at24.height).toBe(at16.height * 1.5)
    for (const positioned of at16.nodes) {
      expect(at24.nodeById.get(positioned.id)).toMatchObject({ x: positioned.x * 1.5, y: positioned.y * 1.5 })
    }
  })

  test('a card of the maximum height, centred on its row, stays inside the canvas and clear of its column neighbours', () => {
    const layout = buildTreeLayout(sample)
    const half = (CARD_MAX_HEIGHT_REM * 16) / 2

    for (const positioned of layout.nodes) {
      expect(positioned.y - half).toBeGreaterThanOrEqual(0)
      expect(positioned.y + half).toBeLessThanOrEqual(layout.height)
      expect(positioned.x + layout.cardWidthPx).toBeLessThanOrEqual(layout.width)
    }
    for (const depth of [1, 2]) {
      const ys = layout.nodes.filter((positioned) => positioned.depth === depth).map((positioned) => positioned.y)
      ys.sort((a, b) => a - b)
      for (let i = 1; i < ys.length; i += 1) {
        expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(half * 2)
      }
    }
  })
})

describe('describeEdges', () => {
  const edge = (to: string, isMergedChild = false) => ({ from: 'root', to, isMergedChild })

  test('counts the lines and names the dashed ones', () => {
    expect(describeEdges([])).toBe('No connections')
    expect(describeEdges([edge('a')])).toBe('1 connection')
    expect(describeEdges([edge('a'), edge('b')])).toBe('2 connections')
    expect(describeEdges([edge('a'), edge('b', true)])).toBe('2 connections, 1 to a merged branch drawn dashed')
    expect(describeEdges([edge('a', true), edge('b', true), edge('c')])).toBe(
      '3 connections, 2 to merged branches drawn dashed',
    )
  })
})

describe('STATUS_PILL (ADR-0008)', () => {
  test('Open carries no pill', () => {
    expect(STATUS_PILL.Open).toBeNull()
  })

  test.each<[TreeStatus, string]>([
    ['Exploring', 'Exploring'],
    ['Needs Approval', 'Needs Approval'],
    ['Approved', 'Approved'],
    ['Deferred', 'Deferred'],
    ['Closed', 'Closed'],
    ['Merged', 'Merged'],
  ])('%s is labelled with the glossary term "%s"', (status, label) => {
    expect(STATUS_PILL[status]?.label).toBe(label)
  })
})

describe('branchCountLabel', () => {
  test('a leaf has no label, one child is singular, more are plural', () => {
    expect(branchCountLabel(0)).toBeNull()
    expect(branchCountLabel(1)).toBe('1 branch')
    expect(branchCountLabel(3)).toBe('3 branches')
  })
})

describe('findParentNode', () => {
  test('the root has no parent', () => {
    expect(findParentNode(tree, 'root')).toBeNull()
  })

  test('a child of the root has the root as its parent', () => {
    expect(findParentNode(tree, 'a')?.id).toBe('root')
  })

  test('a grandchild has its own parent, folded subtrees included', () => {
    expect(findParentNode(tree, 'a1')?.id).toBe('a')
    expect(findParentNode(tree, 'c1')?.id).toBe('c')
  })

  test('an id not in the tree has no parent', () => {
    expect(findParentNode(tree, 'missing')).toBeNull()
  })
})
