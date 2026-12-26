import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  GUIDE_ACTION_LABELS,
  OFFER_TEXT,
  PRODUCT_LABELS,
  SUGGESTED_FOLLOW_UP,
} from '../src/components/guidance/guidanceCopy'
import { GUIDE_ANNOUNCEMENTS, GUIDE_LIVE_CLEAR_MS } from '../src/components/guidance/guidanceState'

// A09b — the guided journey end to end against the real server, the dedicated
// database bdw_a09_e2e and the placeholder provider (playwright.journey.config.ts,
// `yarn test:journey`). Visible controls only: Try guided example → Branch from
// this reply → the suggested follow-up → Branch → Merge → Approve and bring back
// → the completion card. Timed from the Try guided example action to the
// completion card, once by mouse and once by keyboard only, each from a fresh
// browser context (no guidance record, so the first-run offer shows on the
// intro workspace, which the run opens from the sidebar first). Each run
// creates a new "Guided example (n)" copy and leaves it: the database is the
// journey's own.

/** D2: the canonical journey in under three minutes. */
const BUDGET_MS = 180_000

// The A09 spec's expected text on the placeholder (A09-spec.md, "Expected text
// on the placeholder"), written out rather than derived, so drift in the seed,
// the branch title or the conclusion format fails here.
const ROOT_TITLE = 'Should I start my side project now?'
/** The login-seeded intro workspace (`server/src/db/seeds/introWorkspace.json`), the offer's only home. */
const INTRO_WORKSPACE_TITLE = 'Project Decision: Open the Beta Before Billing?'
/** The designated reply without its final period: the whole-reply selection ends at the last word character. */
const BRANCH_TITLE = 'The biggest risk is scope: a four-week plan rarely survives week one, so start smaller'
const EXPECTED_REPLY = 'echo - What should the smallest first version include?'
const EXPECTED_CONCLUSION =
  'The biggest risk is scope: a four-week plan rarely survives week one, so start smaller: echo - What should the smallest first version include?'

const PLACEHOLDER_HINT =
  'the branch reply is not the placeholder\'s "echo - …": the run reached a real provider or none at all. ' +
  "Check the journey server's env in playwright.journey.config.ts: OPENAI_API_KEY blank, CHAT_MODEL=placeholder."

const FOLLOW_UP_INPUT = 'Ask a follow-up question to explore this further…'
const MERGE_BUTTON = { name: 'Merge branch back to parent', exact: true } as const

type Mode = 'mouse' | 'keyboard'
type Mark = { step: string; atMs: number }

const shell = (page: Page) => ({
  guide: page.getByRole('region', { name: 'Guide', exact: true }),
  tree: page.getByRole('tree', { name: 'Discussion tree' }),
  panel: page.getByRole('region', { name: 'Conversation' }),
})

/** The guide's polite region (A09 spec: one announcement per transition, empty when idle). */
const guideLive = (page: Page) => shell(page).guide.getByRole('status', { name: 'Guide updates', exact: true })

const guideButton = (page: Page, id: keyof typeof GUIDE_ACTION_LABELS) =>
  shell(page).guide.getByRole('button', { name: GUIDE_ACTION_LABELS[id], exact: true })

/** The guide's indicator with step `n` current. */
const expectGuideAtStep = async (page: Page, n: 1 | 2 | 3 | 4) => {
  const names = ['Branch', 'Explore', 'Approve', 'Resume']
  const steps = shell(page).guide.getByRole('list', { name: 'Guide steps' })
  await expect(steps.locator('[aria-current="step"]')).toHaveText(`${n}. ${names[n - 1]}`)
}

/**
 * Keyboard only: Tab until `target` holds focus, as a user would. Returns the
 * presses used; fails if it is not reached in `limit` presses.
 */
const tabTo = async (page: Page, target: Locator, label: string, limit = 80): Promise<number> => {
  await expect(target, `${label} is on screen before tabbing to it`).toBeVisible()
  for (let presses = 1; presses <= limit; presses += 1) {
    await page.keyboard.press('Tab')
    if (await target.evaluate((el) => el === document.activeElement)) return presses
  }
  throw new Error(`keyboard only: ${label} was not reached in ${limit} Tab presses`)
}

const runJourney = async (page: Page, mode: Mode) => {
  const { guide, tree, panel } = shell(page)
  let keyPresses = 0
  let actions = 0
  /** One user action on a visible control: a click, or Tab to it and Enter. */
  const activate = async (target: Locator, label: string) => {
    actions += 1
    if (mode === 'mouse') {
      await target.click()
    } else {
      keyPresses += (await tabTo(page, target, label)) + 1
      await page.keyboard.press('Enter')
    }
  }

  // Sign in (not timed): the local bypass, from a context with no guidance record.
  await page.goto('/login')
  const signIn = page.getByRole('button', { name: 'Continue as local developer', exact: true })
  if (mode === 'mouse') {
    await signIn.click()
  } else {
    await tabTo(page, signIn, 'Continue as local developer')
    await page.keyboard.press('Enter')
  }
  // Open the login-seeded intro workspace (not timed): the offer shows only
  // there (A09 R1 item 3), and the auto-selected workspace is the newest — in
  // this database, the last run's guided copy.
  const workspaces = page.getByRole('navigation', { name: 'Workspace navigation' })
  const intro = workspaces
    .getByRole('button')
    .filter({ has: page.getByText(INTRO_WORKSPACE_TITLE, { exact: true }) })
  if (mode === 'mouse') {
    await intro.click()
  } else {
    // Every run adds two copies above it, so the Tab budget follows the list.
    await expect(intro, 'the intro workspace is listed').toBeVisible()
    const tabStops = await workspaces.getByRole('button').count()
    await tabTo(page, intro, INTRO_WORKSPACE_TITLE, tabStops + 40)
    await page.keyboard.press('Enter')
  }
  await expect(intro).toHaveAttribute('aria-current', 'true')
  await expect(guide.getByText(OFFER_TEXT, { exact: true }), 'the first-run offer shows').toBeVisible()

  // The timed journey.
  const marks: Mark[] = []
  const t0 = performance.now()
  const mark = (step: string) => marks.push({ step, atMs: Math.round(performance.now() - t0) })

  await activate(guideButton(page, 'try-guided-example'), GUIDE_ACTION_LABELS['try-guided-example'])
  await expectGuideAtStep(page, 1)
  await expect(tree.getByRole('treeitem', { name: ROOT_TITLE, exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByRole('heading', { name: ROOT_TITLE })).toBeVisible()
  if (mode === 'keyboard') {
    // The guide takes focus after the user's own create (A09 spec, focus rules).
    await expect(guide.locator('p[tabindex="-1"]')).toBeFocused()
  }
  await expect(guideLive(page), 'the ready text is announced').toHaveText(GUIDE_ANNOUNCEMENTS.ready(1))
  mark('example created, step 1 Branch')

  // 1. Branch: the last reply's "Branch from this reply", the suggested follow-up, Branch.
  const branchFromReply = panel.getByRole('button', { name: PRODUCT_LABELS.BRANCH_FROM_REPLY, exact: true }).last()
  await activate(branchFromReply, `the last "${PRODUCT_LABELS.BRANCH_FROM_REPLY}"`)
  const followUp = page.getByPlaceholder(FOLLOW_UP_INPUT)
  await expect(followUp).toBeFocused()
  actions += 1
  await page.keyboard.type(SUGGESTED_FOLLOW_UP)
  keyPresses += mode === 'keyboard' ? SUGGESTED_FOLLOW_UP.length : 0
  const branch = page.getByRole('button', { name: PRODUCT_LABELS.BRANCH, exact: true })
  if (mode === 'keyboard') {
    // The walk's path: Tab from the input reaches Branch.
    await page.keyboard.press('Tab')
    await expect(branch).toBeFocused()
    await page.keyboard.press('Enter')
    keyPresses += 2
    actions += 1
  } else {
    await activate(branch, PRODUCT_LABELS.BRANCH)
  }

  // 2. Explore: the branch opens with the placeholder's reply.
  const branchItem = tree.getByRole('treeitem', { name: BRANCH_TITLE, exact: true })
  await expect(branchItem, 'the branch is titled from the designated reply').toHaveAttribute('aria-selected', 'true')
  await expectGuideAtStep(page, 2)
  await expect(guideLive(page), 'Explore is announced on entry').toHaveText(GUIDE_ANNOUNCEMENTS.explore)
  // The reply in the thread equals the placeholder's text. The panel header also
  // shows the latest reply as a clamped summary (its `title` holds the full text);
  // that copy is not the message, so it is excluded.
  const reply = panel.getByText(EXPECTED_REPLY, { exact: true }).and(panel.locator(':not([title])'))
  await expect(reply, PLACEHOLDER_HINT).toBeVisible()
  mark('branched, step 2 Explore (reply in)')

  // 3. Approve: Merge, then the proposal equals the expected conclusion and the branch reads Needs Approval.
  const merge = panel.getByRole('button', MERGE_BUTTON)
  await expect(merge, "the guide's Merge label names this control").toHaveText(PRODUCT_LABELS.MERGE)
  await activate(merge, PRODUCT_LABELS.MERGE)
  const card = panel.getByRole('group', { name: 'Merge proposal', exact: true })
  await expect(panel.getByRole('status', { name: 'Merge updates' })).toHaveText('Proposal ready')
  await expect(card.getByText(EXPECTED_CONCLUSION, { exact: true }), 'the proposed conclusion').toBeVisible()
  await expect(branchItem).toHaveAccessibleDescription(/Needs Approval/)
  await expectGuideAtStep(page, 3)
  mark('proposal ready, step 3 Approve')

  await activate(card.getByRole('button', { name: PRODUCT_LABELS.APPROVE, exact: true }), PRODUCT_LABELS.APPROVE)

  // 4. Resume: the main topic opens at the marked merge event; the branch reads Merged; the completion card.
  await expect(tree.getByRole('treeitem', { name: ROOT_TITLE, exact: true })).toHaveAttribute('aria-selected', 'true')
  const arrival = panel.getByText(PRODUCT_LABELS.ARRIVAL_MARK, { exact: true })
  await expect(arrival).toBeVisible()
  await expect(arrival.locator('..'), 'the merge event carries the conclusion').toContainText(EXPECTED_CONCLUSION)
  await expect(branchItem).toHaveAccessibleDescription(/Merged/)
  await expectGuideAtStep(page, 4)
  await expect(guideButton(page, 'continue-on-your-own')).toBeVisible()
  await expect(guideButton(page, 'start-fresh-example')).toBeVisible()
  mark('completion card')

  // Not timed: the guide's live region empties once its last announcement settles (review L1).
  await expect(guideLive(page), 'the guide live region is empty when idle').toHaveText('', {
    timeout: GUIDE_LIVE_CLEAR_MS + 5_000,
  })

  const totalMs = marks[marks.length - 1].atMs
  return { totalMs, marks, actions, keyPresses }
}

const record = (mode: Mode, result: Awaited<ReturnType<typeof runJourney>>) => {
  const info = test.info()
  const steps = result.marks.map((m, i) => ({ ...m, deltaMs: m.atMs - (i === 0 ? 0 : result.marks[i - 1].atMs) }))
  const evidence = {
    mode,
    totalMs: result.totalMs,
    budgetMs: BUDGET_MS,
    steps,
    actions: result.actions,
    ...(mode === 'keyboard' ? { keyPresses: result.keyPresses } : {}),
    finishedAt: new Date().toISOString(),
  }
  const file = resolve(info.project.outputDir, 'guided-journey', `evidence-${mode}.json`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`)
  info.annotations.push({
    type: 'journey time',
    description: `${mode}: ${(result.totalMs / 1000).toFixed(1)} s from Try guided example to the completion card (budget ${BUDGET_MS / 1000} s); ${result.actions} actions${mode === 'keyboard' ? `, ${result.keyPresses} key presses` : ''}`,
  })
  console.log(`[journey] ${mode}: ${JSON.stringify(evidence)}`)
}

test.describe('guided journey, full stack (A09b)', () => {
  for (const mode of ['mouse', 'keyboard'] as const) {
    test(`by ${mode === 'mouse' ? 'mouse' : 'keyboard only'}: Try guided example to completion in under three minutes`, async ({
      page,
    }) => {
      const result = await runJourney(page, mode)
      record(mode, result)
      // The canonical path: Try guided example, Branch from this reply, the follow-up, Branch, Merge, Approve.
      expect(result.actions, 'actions on the canonical path').toBe(6)
      expect(result.totalMs, `the journey by ${mode} took ${result.totalMs} ms`).toBeLessThan(BUDGET_MS)
    })
  }
})
