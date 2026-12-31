import { describe, expect, test } from '@jest/globals'
import { resolve } from 'node:path'
import { parseBranchEventMetadata, parseMergeEventMetadata } from '@branching/shared'
import { restoreWorkspaceFromJsonFile } from '../../utils/workspace/importExport'

/* The candidate examples share the intro workspace's shape: a root topic and
   three branches cut from one reply, one of them merged back. Deleting an
   example means deleting its line here. */
const EXAMPLE_SEEDS: ReadonlyArray<[fileName: string, title: string]> = [
  ['example-slow-reports.json', 'Slow Monthly Reports'],
  ['example-food-waste-talk.json', 'Food Waste Talk'],
  ['example-renovate-or-move.json', 'Renovate or Move'],
  ['example-supplier-contract.json', 'Supplier Contract Review'],
]

const loadSeed = (fileName: string) =>
  restoreWorkspaceFromJsonFile(resolve(process.cwd(), 'server/src/db/seeds', fileName))

test('the walkthrough guide is titled as the example menu names it', async () => {
  const { workspace } = await loadSeed('project-walkthrough-script.json')

  expect(workspace.title).toBe('Project Walkthrough Guide')
})

test('the database example opens on a question and a reply in its main topic', async () => {
  const { workspace, messages } = await loadSeed('database-selection.json')
  const opening = messages.filter((message) => message.nodeSourceId === workspace.rootNodeSourceId)

  expect(opening.map((message) => message.role)).toEqual(['user', 'assistant'])
})

describe.each(EXAMPLE_SEEDS)('%s', (fileName, title) => {
  test('loads as a root topic with three branches', async () => {
    const { workspace, nodes, messages } = await loadSeed(fileName)
    const rootId = workspace.rootNodeSourceId

    expect(workspace.title).toBe(title)
    expect(nodes).toHaveLength(4)
    expect(nodes.filter((node) => node.sourceNodeId !== rootId).map((node) => node.sourceParentNodeId)).toEqual([
      rootId,
      rootId,
      rootId,
    ])
    expect(messages).toHaveLength(19)
  })

  test('highlights text that is verbatim in the reply each branch came from', async () => {
    const { annotations = [], messages } = await loadSeed(fileName)

    expect(annotations).toHaveLength(3)
    for (const annotation of annotations) {
      const reply = messages.find((message) => message.sourceMessageId === annotation.messageSourceId)
      const origin = messages.find((message) => message.nodeSourceId === annotation.leadsToNodeSourceId)

      expect(reply?.role).toBe('assistant')
      expect(reply?.content.slice(annotation.startOffset!, annotation.endOffset!)).toBe(annotation.quote)
      expect(parseBranchEventMetadata(origin?.metadata)?.sourceContext).toBe(annotation.quote)
    }
  })

  test('merges exactly one branch, whose conclusion arrives in the root topic', async () => {
    const { workspace, nodes, messages } = await loadSeed(fileName)
    const merged = nodes.filter((node) => node.status === 'merged')
    const arrivals = messages.filter((message) => parseMergeEventMetadata(message.metadata))

    expect(merged).toHaveLength(1)
    expect(arrivals).toHaveLength(1)
    expect(arrivals[0].nodeSourceId).toBe(workspace.rootNodeSourceId)
    expect(parseMergeEventMetadata(arrivals[0].metadata)?.conclusion).toBe(merged[0].conclusion)
  })
})
