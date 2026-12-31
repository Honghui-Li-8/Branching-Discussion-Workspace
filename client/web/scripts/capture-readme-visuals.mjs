// Capture the README's product images from the real app.
//
// Same approach as capture-landing-visual.mjs: a local-only script against
// running dev servers with the local auth bypass configured, so the images can
// be regenerated whenever the UI changes and reviewed like any other change.
// It only reads: it opens the seeded "Museum Evening Hours" workspace and two of
// its topics, and creates, edits or merges nothing.
//
//   node client/web/scripts/capture-readme-visuals.mjs
//   README_CAPTURE_URL=http://127.0.0.1:5141 node client/web/scripts/capture-readme-visuals.mjs
//
// Writes four PNGs to .github/readme/: the hero (whole app) and one crop per
// step of the branch → approve → resume strip.
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { stat } from 'node:fs/promises'

const baseUrl = process.env.README_CAPTURE_URL ?? 'http://localhost:5173'
const outDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.github/readme')
const WORKSPACE_TITLE = /Museum Evening Hours/
const ROOT_TOPIC = 'Should our town museum stay open late two evenings a week?'
const BRANCH_TOPIC = 'Can current staff cover late evenings?'
const PAD = 16

const browser = await chromium.launch()
const written = []

async function shot(page, name, clip) {
  const path = resolve(outDir, name)
  await page.screenshot({ path, animations: 'disabled', ...(clip ? { clip } : {}) })
  written.push(`${name} ${Math.round((await stat(path)).size / 1024)} KB`)
}

/** Union of the given locators' boxes, widened to the conversation panel's x-range. */
async function panelBand(page, locators) {
  const panel = await page.getByRole('region', { name: 'Conversation' }).boundingBox()
  const boxes = await Promise.all(locators.map((l) => l.boundingBox()))
  if (!panel || boxes.some((b) => !b)) throw new Error('crop target not rendered')
  const y0 = Math.min(...boxes.map((b) => b.y)) - PAD
  const y1 = Math.max(...boxes.map((b) => b.y + b.height)) + PAD
  return { x: panel.x, y: y0, width: panel.width, height: y1 - y0 }
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await page.goto(`${baseUrl}/login`)
  await page.getByRole('button', { name: /continue as local developer/i }).click()
  const workspace = page.getByRole('button', { name: WORKSPACE_TITLE }).first()
  await workspace.waitFor({ timeout: 15_000 })
  await workspace.click()
  await page.getByRole('button', { name: `Open ${ROOT_TOPIC}` }).click()
  await page.getByRole('heading', { name: ROOT_TOPIC }).waitFor({ timeout: 15_000 })
  await page.waitForLoadState('networkidle')
  // The first-run guide banner is per-visitor onboarding, not product surface:
  // hide it in the capture rather than dismissing it (dismissing is a write).
  await page.addStyleTag({ content: 'section[data-guide]{display:none!important}' })
  // Fit the whole tree beside the open conversation (a view change, not a write).
  await page.getByRole('button', { name: 'Fit tree to view' }).click()
  await page.waitForTimeout(600)

  // 1. Hero — the whole app: tree on the left, the root topic's conversation open.
  await shot(page, 'hero-workspace.png')

  // 2. Branch — a reply with three highlighted branch origins.
  const question = page.getByText(/^Visitors keep asking for later hours/).first()
  const reply = page.getByText(/^It could work, but start small/).first()
  // Near the reply's start: a highlight over its middle would take the hover.
  await reply.hover({ position: { x: 8, y: 8 } })
  await page.waitForTimeout(300)
  const branchAction = page.getByText('Branch from this reply').first()
  await shot(page, 'step-1-branch.png', await panelBand(page, [question, reply, branchAction]))

  // 4. Resume — the approved conclusion, labelled, back in the parent thread.
  const merged = page.getByText(/Merged from: Can current staff cover/i).first()
  const followUp = page.getByText(/^Current staff can cover one late evening/).first()
  const nextTurn = page.getByText('Staffing is settled. What is left to decide?').first()
  await page.mouse.move(0, 0)
  await shot(page, 'step-3-resume.png', await panelBand(page, [merged, followUp, nextTurn]))

  // 3. Approve — the branch, its provenance, and its approved-and-merged state.
  await page.getByRole('button', { name: `Open ${BRANCH_TOPIC}` }).click()
  await page.getByRole('heading', { name: BRANCH_TOPIC }).waitFor({ timeout: 15_000 })
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(600)
  // Fold the inherited parent history (local view state) so the branch's own
  // thread — from its "Branched from" divider to the approved state — is one crop.
  await page.getByRole('button', { name: /Inherited history/ }).click()
  await page.waitForTimeout(300)
  const divider = page.getByText(/^Branched from “whether current staff/).first()
  // The whole badge, not just its text: it also holds the "Go to parent" link.
  const approved = page.getByText('Merged — conclusion approved').first().locator('..')
  await approved.scrollIntoViewIfNeeded()
  await shot(page, 'step-2-approve.png', await panelBand(page, [divider, approved]))

  console.log(`wrote to ${outDir}:\n  ${written.join('\n  ')}`)
} finally {
  await browser.close()
}
