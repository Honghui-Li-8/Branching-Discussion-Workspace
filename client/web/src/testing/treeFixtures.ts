import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'

// A11a — node lists for the tree seam, in the `nodesByWorkspace` row shape the
// hydrator reads. Built by hand or by a deterministic generator, never from
// the server seed, so a seed edit cannot move a test.

export type NodeRow = inferRouterOutputs<AppRouter>['nodesByWorkspace'][number]
export type NodeRowStatus = NodeRow['status']

export const WORKSPACE = { id: 'w1', title: 'Tree fixture workspace', summary: null }

type NodeRowInput = {
  id: string
  /** Omitted or null for the root, which is its own parent (the canonical root shape). */
  parent?: string | null
  depth: number
  title: string
  status?: NodeRowStatus
  /** Creation order; the hydrator sorts siblings by it. */
  at: number
}

export const nodeRow = ({ id, parent = null, depth, title, status = 'open', at }: NodeRowInput): NodeRow => {
  const timestamp = new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString()
  return {
    id,
    workspaceId: WORKSPACE.id,
    authorUserId: 'user-1',
    parentNodeId: parent ?? id,
    depth,
    type: 'decision',
    title,
    status,
    confidence: 'medium',
    summary: '',
    conclusion: null,
    rationale: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

export const EMPTY: NodeRow[] = []

/**
 * The intro workspace's shape: 35 nodes at depths 0–4 of 1/4/12/16/2, with
 * exploring 6, approved 7, merged 6, open 6, closed 6 and deferred 4. Nodes are
 * laid out breadth-first and statuses dealt round-robin in that order, so every
 * depth carries a mix and the root is Open.
 */
export const POPULATED: NodeRow[] = (() => {
  const remaining: Array<[NodeRowStatus, number]> = [
    ['open', 6],
    ['exploring', 6],
    ['approved', 7],
    ['merged', 6],
    ['closed', 6],
    ['deferred', 4],
  ]
  const statuses: NodeRowStatus[] = []
  while (statuses.length < 35) {
    for (const entry of remaining) {
      if (entry[1] === 0) continue
      statuses.push(entry[0])
      entry[1] -= 1
    }
  }

  // Children per parent, level by level: 4 under the root, 3 under each of
  // those, 2 under the first four depth-2 nodes and 1 under the rest, then 1
  // under each of the first two depth-3 nodes.
  const childCounts = [[4], [3, 3, 3, 3], [2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1], [1, 1]]
  const rows: NodeRow[] = [nodeRow({ id: 'p0', depth: 0, title: 'Intro root', status: statuses[0], at: 0 })]
  let level = [rows[0]]
  childCounts.forEach((counts, depth) => {
    const next: NodeRow[] = []
    counts.forEach((count, index) => {
      for (let child = 0; child < count; child += 1) {
        const n = rows.length
        const row = nodeRow({
          id: `p${n}`,
          parent: level[index].id,
          depth: depth + 1,
          title: `Intro node ${n}`,
          status: statuses[n],
          at: n,
        })
        rows.push(row)
        next.push(row)
      }
    })
    level = next
  })
  return rows
})()

/** A chain of 8: every node but the last has exactly one child. */
export const DEEP: NodeRow[] = Array.from({ length: 8 }, (_, i) =>
  nodeRow({ id: `d${i}`, parent: i === 0 ? null : `d${i - 1}`, depth: i, title: `Deep level ${i}`, at: i }),
)

/** A root with 14 Open children. */
export const WIDE: NodeRow[] = [
  nodeRow({ id: 'w0', depth: 0, title: 'Wide root', at: 0 }),
  ...Array.from({ length: 14 }, (_, i) =>
    nodeRow({ id: `w${i + 1}`, parent: 'w0', depth: 1, title: `Wide child ${i + 1}`, at: i + 1 }),
  ),
]

/** A root with one open, one closed and one deferred child. */
export const FOLDED: NodeRow[] = [
  nodeRow({ id: 'f0', depth: 0, title: 'Folded root', at: 0 }),
  nodeRow({ id: 'f1', parent: 'f0', depth: 1, title: 'Live child', status: 'open', at: 1 }),
  nodeRow({ id: 'f2', parent: 'f0', depth: 1, title: 'Closed child', status: 'closed', at: 2 }),
  nodeRow({ id: 'f3', parent: 'f0', depth: 1, title: 'Deferred child', status: 'deferred', at: 3 }),
]

/** A root with an open child and a merged child. */
export const MERGED_CHILD: NodeRow[] = [
  nodeRow({ id: 'm0', depth: 0, title: 'Merge root', at: 0 }),
  nodeRow({ id: 'm1', parent: 'm0', depth: 1, title: 'Open child', status: 'open', at: 1 }),
  nodeRow({ id: 'm2', parent: 'm0', depth: 1, title: 'Merged child', status: 'merged', at: 2 }),
]

/** 220 characters, including one unbroken 60-character token. */
export const LONG_TITLE_TEXT = (() => {
  const token = 'x'.repeat(60)
  const words = `A long node title that keeps going ${token} and then continues with ordinary words`
  return (words + ' and more ordinary words'.repeat(10)).slice(0, 220)
})()

/** A root and a child whose title is `LONG_TITLE_TEXT`. */
export const LONG_TITLE: NodeRow[] = [
  nodeRow({ id: 'l0', depth: 0, title: 'Long title root', at: 0 }),
  nodeRow({ id: 'l1', parent: 'l0', depth: 1, title: LONG_TITLE_TEXT, at: 1 }),
]

/** A one-node tree whose root carries `status`. */
export const ROOT_WITH_STATUS = (status: NodeRowStatus): NodeRow[] => [
  nodeRow({ id: `s-${status}`, depth: 0, title: `Root that is ${status}`, status, at: 0 }),
]
