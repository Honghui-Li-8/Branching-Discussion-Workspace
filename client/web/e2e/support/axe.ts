/**
 * A13 stage 2, slice 5 — browser accessibility audit, opt-in (option (b), the
 * owner's 2026-10-07 answer o-09: a measurement, not a gate; ADR-0004 unchanged).
 *
 * axe-core runs in the real browser, where contrast is computed as rendered
 * (jsdom has no layout or paint, so jest-axe keeps `color-contrast` off).
 * The script is jest-axe's own pinned axe-core, resolved from jest-axe's own
 * directory, so it works whether that copy is nested or hoisted, and adds no
 * dependency. Never the project root's `axe-core`: today that is 3.5.6, hoisted
 * from `@types/jest-axe`, which predates CSS Color 4 and misled two reviews
 * with "NaN" contrast results. The version is asserted before use.
 *
 * Nothing runs unless `A13_BROWSER_AXE=1`. With it, the reflow, narrow-region
 * and sweep specs audit each case's final state at 360, 390 and 1440 wide (and the
 * overlay moments a case closes before it ends), and append one JSON line per
 * audit to a file per worker. Nothing is asserted: the lines are triaged into
 * the A13 record. Not a spec file (`testMatch` is `*.e2e.ts`).
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'

const require = createRequire(import.meta.url)

/** jest-axe 11's pinned axe-core: the only copy this audit accepts. */
export const AXE_VERSION = '4.12.1'

/** Whether the opt-in audit is on for this run. */
export const BROWSER_AXE = process.env.A13_BROWSER_AXE === '1'

/** The widths audited: the narrowest phone (the size matrix), 390 (the cases fixed at it) and the design width. */
export const AUDIT_WIDTHS: ReadonlySet<number> = new Set([360, 390, 1440])

/**
 * The path of axe-core's browser bundle, resolved from `base` (default: jest-axe's
 * own directory). Throws unless that copy is `AXE_VERSION`.
 */
export const resolveAxeScript = (base: string = dirname(require.resolve('jest-axe/package.json'))) => {
  const pkgPath = require.resolve('axe-core/package.json', { paths: [base] })
  const { version } = require(pkgPath) as { version: string }
  if (version !== AXE_VERSION) {
    throw new Error(
      `axe-core ${version} resolved from ${base} (${pkgPath}); the audit needs jest-axe's ${AXE_VERSION}. ` +
        'The project root resolves the 3.5.6 copy hoisted from @types/jest-axe: never audit with it.',
    )
  }
  return join(dirname(pkgPath), 'axe.min.js')
}

type AuditNode = { target: string; summary: string; data?: unknown }
type AuditResult = { id: string; impact: string | null; help: string; nodes: AuditNode[] }
export type PageAudit = { violations: AuditResult[]; incomplete: AuditResult[] }

/**
 * Runs axe over the whole document with the default rules. Returns the serious
 * and critical violations, and every incomplete result (to be measured by hand),
 * each node with its selector, axe's summary and, for contrast, axe's colour data.
 */
export const auditPage = async (page: Page): Promise<PageAudit> => {
  // Contrast as the user reads it, not mid-fade: an overlay audited the moment it
  // opens is still running its enter animation, and a reveal its transition (the
  // first flagged run read Radix menus at 1.5–2:1 this way). Waits for every
  // finite running animation and transition, at most 2 s; spinners never finish.
  await page.evaluate(async () => {
    const running = document.getAnimations().filter((animation) => {
      const timing = animation.effect?.getComputedTiming()
      return animation.playState === 'running' && timing !== undefined && timing.iterations !== Infinity
    })
    await Promise.race([
      Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ])
  })
  const loaded = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe === 'object')
  if (!loaded) await page.addScriptTag({ path: resolveAxeScript() })
  return page.evaluate(async () => {
    type AxeNode = { target: unknown[]; failureSummary?: string; any: Array<{ id: string; data?: unknown }> }
    type AxeResult = { id: string; impact?: string | null; help: string; nodes: AxeNode[] }
    const axe = (window as unknown as {
      axe: { run: (context: Document, options: object) => Promise<{ violations: AxeResult[]; incomplete: AxeResult[] }> }
    }).axe
    const results = await axe.run(document, { resultTypes: ['violations', 'incomplete'] })
    const shape = (result: AxeResult) => ({
      id: result.id,
      impact: result.impact ?? null,
      help: result.help,
      nodes: result.nodes.map((node) => ({
        target: node.target.map(String).join(' '),
        summary: (node.failureSummary ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        data: node.any.find((check) => check.data !== undefined && check.data !== null)?.data,
      })),
    })
    return {
      violations: results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map(shape),
      incomplete: results.incomplete.map(shape),
    }
  })
}

/** Where the JSON lines go: `A13_BROWSER_AXE_DIR`, else `test-results/` (cleared by Playwright at each run start). */
const outputDir = () => resolve(process.env.A13_BROWSER_AXE_DIR ?? 'test-results')

/**
 * Audits the page now and appends the result, labelled `moment`, to this worker's
 * file — a no-op unless the flag is on and the viewport is an audited width. An
 * audit that cannot run (the page closed, a navigation mid-audit) is recorded as
 * an error line, never a test failure: the measurement asserts nothing.
 */
export const auditMoment = async (page: Page, testInfo: TestInfo, moment: string) => {
  if (!BROWSER_AXE || page.isClosed()) return
  const width = page.viewportSize()?.width ?? 0
  if (!AUDIT_WIDTHS.has(width)) return
  const line: Record<string, unknown> = {
    file: testInfo.file.split('/e2e/').pop(),
    title: testInfo.titlePath.slice(1).join(' › '),
    moment,
    width,
    height: page.viewportSize()?.height ?? 0,
    url: page.url(),
  }
  try {
    Object.assign(line, await auditPage(page))
  } catch (error) {
    line.error = (error as Error).message.split('\n')[0]
  }
  mkdirSync(outputDir(), { recursive: true })
  const shard = testInfo.config.shard ? `-s${testInfo.config.shard.current}` : ''
  appendFileSync(join(outputDir(), `a13-browser-axe${shard}-${testInfo.workerIndex}.jsonl`), `${JSON.stringify(line)}\n`)
}

/** The `afterEach` hook: the case's final state. Returns at once without the flag. */
export const auditAfterEach = async ({ page }: { page: Page }, testInfo: TestInfo) => {
  if (!BROWSER_AXE) return
  await auditMoment(page, testInfo, 'final state')
}
