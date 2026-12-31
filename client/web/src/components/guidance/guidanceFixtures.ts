import type { inferRouterOutputs } from '@trpc/server'
import type { AppRouter } from '@branching/shared'

import { trpcFetch } from '../../testing/trpcFetch'
import { nodeRow, type NodeRow, type NodeRowStatus } from '../../testing/treeFixtures'
import { INTRO_WORKSPACE_TITLE } from './introWorkspace'

// A09 — a stateful fake backend for the guide's jsdom seams. It serves the
// procedures the guide reads or causes (`workspacesList`, `nodesByWorkspace`,
// `workspaceCreateFromExample`, and `workspaceCreate` for the offer's blank
// create) over `trpcFetch`, records
// every procedure called, and can hold or fail the next call. The test, not
// the product, adds a branch and moves its status, standing in for the app's
// own branch, merge and approve. Built by hand, never from the server seed,
// so a seed edit cannot move a test.

export type WorkspaceRow = inferRouterOutputs<AppRouter>['workspacesList'][number]

export const GUIDED_TITLE = 'Guided example'
export const GUIDED_ROOT_TITLE = 'Should our club start a newsletter now?'

/** A workspace that is neither the guided example nor the intro workspace: no offer, and O4. */
export const OWN_WORKSPACE: WorkspaceRow = workspaceRow('own', 'My own decisions', 'own-root', 0)

/** The login-seeded intro workspace, by its title: the only workspace the offer shows on (R1 item 3). */
export const INTRO_WORKSPACE: WorkspaceRow = workspaceRow('intro', INTRO_WORKSPACE_TITLE, 'intro-root', 0)

function workspaceRow(id: string, title: string, rootNodeId: string, at: number): WorkspaceRow {
  const timestamp = new Date(Date.UTC(2026, 0, 1) + at * 60_000).toISOString()
  return { id, title, summary: null, authorUserId: 'user-1', rootNodeId, createdAt: timestamp, updatedAt: timestamp }
}

const rootRow = (workspaceId: string, id: string, title: string, at: number): NodeRow => ({
  ...nodeRow({ id, depth: 0, title, at }),
  workspaceId,
})

export type HeldCall = {
  /** Lets the held call through; resolves once its batch has been answered. */
  release: () => Promise<void>
}

export type GuidanceBackend = {
  fetchImpl: typeof fetch
  /** Every procedure called, in order (one entry per procedure in a batch). */
  calls: string[]
  workspaces: WorkspaceRow[]
  nodes: NodeRow[]
  /** Holds the next call to `procedure` until released. */
  hold: (procedure: string) => HeldCall
  /** Makes the next call to `procedure` fail, changing nothing. */
  failNext: (procedure: string) => void
  /** Adds a child of `parentId` in its workspace, as the app's branch path would. */
  addChild: (parentId: string, childId: string, options?: { status?: NodeRowStatus; title?: string }) => NodeRow
  /** Moves a node's status, as initiate (`needs_approval`) and approve (`merged`) would. */
  setStatus: (nodeId: string, status: NodeRowStatus) => void
  /** Deletes a workspace and its nodes, as the sidebar's delete would. */
  removeWorkspace: (workspaceId: string) => void
  /** How many times `procedure` was called. */
  count: (procedure: string) => number
}

/**
 * A fresh backend. `workspaces` and `nodes` seed it; every guided create adds
 * a one-node "Guided example" copy, numbered as the server numbers them.
 */
export const createGuidanceBackend = ({
  workspaces = [],
  nodes = [],
}: { workspaces?: WorkspaceRow[]; nodes?: NodeRow[] } = {}): GuidanceBackend => {
  const state = { workspaces: [...workspaces], nodes: [...nodes] }
  const calls: string[] = []
  const holds = new Map<string, Array<{ gate: Promise<void>; answered: () => void }>>()
  const failures = new Set<string>()
  let at = 100
  let copies = 0

  const addWorkspace = (id: string, title: string, rootTitle: string) => {
    const created = workspaceRow(id, title, `${id}-root`, at)
    state.workspaces.push(created)
    state.nodes.push(rootRow(id, `${id}-root`, rootTitle, at))
    return created
  }

  const gateFor = async (procedure: string) => {
    const queue = holds.get(procedure)
    const held = queue?.shift()
    if (!held) return () => {}
    await held.gate
    return held.answered
  }

  const run = async <T>(procedure: string, body: () => T): Promise<T> => {
    const answered = await gateFor(procedure)
    // Answered on the next tick, after `trpcFetch` has built the batch's response.
    setTimeout(answered, 0)
    if (failures.delete(procedure)) throw new Error(`${procedure} failed`)
    return body()
  }

  const fetchImpl = trpcFetch(
    {
      workspacesList: () => run('workspacesList', () => state.workspaces),
      nodesByWorkspace: (input) =>
        run('nodesByWorkspace', () =>
          state.nodes.filter((node) => node.workspaceId === (input as { workspaceId: string }).workspaceId),
        ),
      workspaceCreateFromExample: (input) =>
        run('workspaceCreateFromExample', () => {
          copies += 1
          at += 1
          // Guided copies are `guided-n`, numbered as the server titles them; other keys are `example-n`.
          const guided = (input as { key: string }).key === 'guided-example'
          const id = `${guided ? 'guided' : 'example'}-${copies}`
          const base = guided ? GUIDED_TITLE : (input as { key: string }).key
          const taken = state.workspaces.filter(
            (workspace) => workspace.title === base || workspace.title.startsWith(`${base} (`),
          ).length
          return addWorkspace(id, taken === 0 ? base : `${base} (${taken + 1})`, guided ? GUIDED_ROOT_TITLE : 'Root')
        }),
      workspaceCreate: (input) =>
        run('workspaceCreate', () => {
          copies += 1
          at += 1
          return addWorkspace(`blank-${copies}`, (input as { title: string }).title, 'Root decision')
        }),
    },
    calls,
  )

  return {
    fetchImpl,
    calls,
    get workspaces() {
      return state.workspaces
    },
    get nodes() {
      return state.nodes
    },
    hold: (procedure) => {
      let open = () => {}
      let answered = () => {}
      const gate = new Promise<void>((resolve) => {
        open = resolve
      })
      const done = new Promise<void>((resolve) => {
        answered = resolve
      })
      holds.set(procedure, [...(holds.get(procedure) ?? []), { gate, answered }])
      return {
        release: () => {
          open()
          return done
        },
      }
    },
    failNext: (procedure) => {
      failures.add(procedure)
    },
    addChild: (parentId, childId, { status = 'open', title = `Branch ${childId}` } = {}) => {
      const parent = state.nodes.find((node) => node.id === parentId)
      if (!parent) throw new Error(`no node ${parentId}`)
      at += 1
      const child: NodeRow = {
        ...nodeRow({ id: childId, parent: parentId, depth: parent.depth + 1, title, status, at }),
        workspaceId: parent.workspaceId,
      }
      state.nodes.push(child)
      return child
    },
    setStatus: (nodeId, status) => {
      const node = state.nodes.find((row) => row.id === nodeId)
      if (!node) throw new Error(`no node ${nodeId}`)
      node.status = status
    },
    removeWorkspace: (workspaceId) => {
      state.workspaces = state.workspaces.filter((workspace) => workspace.id !== workspaceId)
      state.nodes = state.nodes.filter((node) => node.workspaceId !== workspaceId)
    },
    count: (procedure) => calls.filter((call) => call === procedure).length,
  }
}

/** The root row of a workspace the backend already holds (for seeding an existing guided example). */
export const guidedExampleRows = (workspaceId: string, at = 1) => {
  const rootNodeId = `${workspaceId}-root`
  return {
    workspace: workspaceRow(workspaceId, GUIDED_TITLE, rootNodeId, at),
    root: rootRow(workspaceId, rootNodeId, GUIDED_ROOT_TITLE, at),
  }
}

export const ownWorkspaceRoot = (): NodeRow => rootRow(OWN_WORKSPACE.id, OWN_WORKSPACE.rootNodeId, 'My root', 0)

export const introWorkspaceRoot = (): NodeRow =>
  rootRow(INTRO_WORKSPACE.id, INTRO_WORKSPACE.rootNodeId, 'Should our town museum stay open late two evenings a week?', 0)
