// A07 — capture the landing page's product visual from the real product.
//
// The landing hero shows a screenshot of the seeded intro workspace ("Museum
// Evening Hours"), not an illustration. This script produces that image so it can
// be regenerated whenever the tree or its cards are restyled, and reviewed as
// a committed artefact like any other change.
//
// Local only. It needs both dev servers running with the local auth bypass
// configured (see client/web/.env.example): the API on :3001 and Vite on the
// URL below. CI never runs it — there is no API there.
//
//   yarn workspace web capture:landing-visual
//   LANDING_CAPTURE_URL=http://localhost:5190 yarn workspace web capture:landing-visual
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { stat } from 'node:fs/promises'

const baseUrl = process.env.LANDING_CAPTURE_URL ?? 'http://localhost:5173'
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/landing/intro-workspace-tree.png')
const WORKSPACE_TITLE = /Museum Evening Hours/
const ROOT_TOPIC = 'Should our town museum stay open late two evenings a week?'

// A08b — the crop is a named set of topics, not the tree's bounding box, so the
// framing is a reviewed choice and stays stable when the seed grows. Owner pick
// (checkpoint 1, crop C) set the shape: 1260×760 px, roughly 1.66:1, which
// reads at hero width and balances the copy column. The intro sample is a root
// question and three branches, so the frame holds the whole tree.
const CROP_TOPICS = [
  ROOT_TOPIC,
  'Can current staff cover late evenings?',
  'Who would visit after work?',
  'What should evenings offer?',
]
const IMAGE = { width: 1260, height: 760 }
const SCALE = 1.8

const browser = await chromium.launch()
try {
  // Large enough that every card renders without the canvas scrolling: anything
  // scrolled out of view would be missing from the capture.
  const page = await browser.newPage({ viewport: { width: 2400, height: 1400 }, deviceScaleFactor: SCALE })
  await page.goto(`${baseUrl}/login`)
  await page.getByRole('button', { name: /continue as local developer/i }).click()
  // The bypass user auto-imports the intro workspace on first sign-in (A00c).
  const workspace = page.getByRole('button', { name: WORKSPACE_TITLE }).first()
  await workspace.waitFor({ timeout: 15_000 })
  await workspace.click()
  await page.getByText(ROOT_TOPIC, { exact: true }).first().waitFor({ timeout: 15_000 })
  await page.waitForLoadState('networkidle')
  // Let the tree layout settle (card measurement runs after mount).
  await page.waitForTimeout(600)

  // Clip to the topics, not the canvas: a fixed frame around their cards.
  const boxes = []
  for (const topic of CROP_TOPICS) {
    // Loudly, not silently: a reseeded or refolded tree must not quietly crop to
    // whatever happens to be on screen.
    const box = await page.getByRole('tree').getByRole('treeitem', { name: topic }).boundingBox()
    if (!box) throw new Error(`crop topic missing from the rendered tree: "${topic}"`)
    boxes.push(box)
  }
  const x0 = Math.min(...boxes.map((b) => b.x))
  const y0 = Math.min(...boxes.map((b) => b.y))
  const x1 = Math.max(...boxes.map((b) => b.x + b.width))
  const y1 = Math.max(...boxes.map((b) => b.y + b.height))
  const width = IMAGE.width / SCALE
  const height = IMAGE.height / SCALE
  if (x1 - x0 > width || y1 - y0 > height) {
    throw new Error(`the topics need ${Math.round(x1 - x0)}×${Math.round(y1 - y0)} CSS px; the frame is ${width}×${Math.round(height)}`)
  }
  // Never past the canvas's own left edge, so the sidebar stays out of the picture.
  const canvas = await page.getByRole('main', { name: 'Workspace' }).boundingBox()
  if (!canvas) throw new Error('the workspace canvas is not rendered')
  await page.screenshot({
    path: out,
    animations: 'disabled',
    clip: { x: Math.max(canvas.x + 1, (x0 + x1 - width) / 2), y: (y0 + y1 - height) / 2, width, height },
  })
  const { size } = await stat(out)
  console.log(`wrote ${out} (${Math.round(size / 1024)} KB, ${boxes.length} topics)`)
} finally {
  await browser.close()
}
