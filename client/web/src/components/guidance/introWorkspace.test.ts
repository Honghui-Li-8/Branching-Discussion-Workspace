import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from '@jest/globals'
import { EXAMPLE_WORKSPACES } from '../useCreateWorkspaceActions'
import { INTRO_WORKSPACE_TITLE } from './introWorkspace'

// The client recognises the login-seeded intro workspace by title; the title
// lives in the server's seed. Read the seed itself, so a retitled seed fails
// here instead of silently hiding the first-run offer.
const SEED_PATH = join(__dirname, '../../../../../server/src/db/seeds/introWorkspace.json')

describe('the intro workspace title (A09)', () => {
  test('equals the login seed’s workspace title', () => {
    const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8')) as { workspace: { title: string } }

    expect(INTRO_WORKSPACE_TITLE).toBe(seed.workspace.title)
  })

  // m8 (d): the landing and the create menu name this example "Project
  // Decision"; the sample in the sidebar must read as that same example.
  test('begins with the example name the landing and the create menu use', () => {
    const example = EXAMPLE_WORKSPACES.find((item) => item.key === 'project-decision')!

    expect(INTRO_WORKSPACE_TITLE.startsWith(`${example.title}: `)).toBe(true)
  })
})
