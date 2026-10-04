import { describe, expect, test } from '@jest/globals'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  restoreWorkspaceFromJsonFile,
  type WorkspaceExportPayload,
} from '../../utils/workspace/importExport'

/* A09: the guided example is the one seed the guide walks a new user through.
   The user branches from its last reply through the app's own path, so the
   seed must stay one node, carry no message metadata (seeds cannot carry a
   branch-origin event), keep the designated reply short enough to become the
   whole branch title (titles are cut at 96 characters), and hold no personal
   data. */

const GUIDED_EXAMPLE_JSON_PATH = resolve(process.cwd(), 'server/src/db/seeds/guided-example.json')

const BRANCH_TITLE_LIMIT = 96
const PII_OR_SECRET_PATTERN = /@|https?:\/\/|sk-|[A-Za-z0-9]{32,}/

const compactWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim()

const textFields = (payload: WorkspaceExportPayload): string[] => [
  payload.workspace.title,
  ...payload.nodes.flatMap((node) => [
    node.title,
    node.summary,
    node.conclusion ?? '',
    node.rationale ?? '',
  ]),
  ...payload.messages.map((message) => message.content),
]

describe('guided example seed', () => {
  test('parses as a one-node workspace export', async () => {
    const payload = await restoreWorkspaceFromJsonFile(GUIDED_EXAMPLE_JSON_PATH)

    expect(payload.workspace.title).toBe('Guided example')
    expect(payload.nodes).toHaveLength(1)
    expect(payload.nodes[0].sourceNodeId).toBe(payload.workspace.rootNodeSourceId)
    expect(payload.nodes[0].status).toBe('open')
  })

  test('carries no message metadata', async () => {
    /* The parser strips unknown keys, so read the raw file too. */
    const raw = JSON.parse(await readFile(GUIDED_EXAMPLE_JSON_PATH, 'utf8')) as {
      messages: Array<Record<string, unknown>>
    }

    expect(raw.messages.filter((message) => 'metadata' in message)).toEqual([])
  })

  test('ends on a short assistant reply that can become a whole branch title', async () => {
    const payload = await restoreWorkspaceFromJsonFile(GUIDED_EXAMPLE_JSON_PATH)
    const ordered = [...payload.messages].sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    )
    const last = ordered[ordered.length - 1]

    expect(last.role).toBe('assistant')
    expect(compactWhitespace(last.content).length).toBeLessThanOrEqual(BRANCH_TITLE_LIMIT)
  })

  test('holds no email, URL or key-like string', async () => {
    const payload = await restoreWorkspaceFromJsonFile(GUIDED_EXAMPLE_JSON_PATH)

    expect(textFields(payload).filter((text) => PII_OR_SECRET_PATTERN.test(text))).toEqual([])
  })
})
