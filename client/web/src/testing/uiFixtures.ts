// A13 — the ui/ accessibility fixture registry: types and pure checks only.
//
// Each `components/ui/<module>.tsx` has a `<module>.a11y.tsx` beside it whose
// default export is a `UiModuleFixtures`. `ui/ui-coverage.test.tsx` finds them
// from the directory listing and audits every fixture; the runtime half lives
// in `./auditFixture`. Nothing here imports testing-library at runtime, so a
// fixture file can import these types without pulling a test renderer into the
// app program.
//
// Each file also declares `keyboard`: the module's keyboard contracts, which
// `ui/ui-keyboard.test.tsx` drives from the same fixtures (runtime half in
// `./keyboardContract`).
//
// Every opened state renders CLOSED and opens through its `open` step, so the
// guard can prove the state was absent before and present after (no
// `defaultOpen` in any fixture).
//
// There is no way to pin a known violation: every fixture must scan clean at
// serious/critical (the ticket's hard floor, Q6). The `known` pins C3 used
// until C5 were removed from the type in C10, so a pin cannot come back
// without a reviewed type change.

import type { ReactElement } from 'react'
import type { act, fireEvent, Screen } from '@testing-library/react'
import type { ARIARole } from 'aria-query'

export type FixtureHelpers = { screen: Screen; fireEvent: typeof fireEvent; act: typeof act }
export type OpenProof =
  | { role: ARIARole; name: string | RegExp }                      // the normal case: role and name required
  | { role: ARIARole; containing: { role: ARIARole; name: string | RegExp } } // a role left unnamed (ContextMenu's menu; alert/status)
  | { text: string }                                               // role-less content (HoverCard, Collapsible)
export type UiFixture =
  | { name: string; audits: 'static'; render: () => ReactElement }
  | { name: string; audits: 'open'
      primitive: string                                            // which primitive this opens (e.g. 'Accordion')
      where: 'portal' | 'inline'                                   // portal: the proof must sit outside the render container
      render: () => ReactElement                                   // ALWAYS the closed state; no defaultOpen in any fixture
      open: (h: FixtureHelpers) => void | Promise<void>            // the interaction that opens it
      proof: OpenProof }                                           // absent before open, present after
export type UiModuleFixtures = {
  module: string                                                   // must equal the file stem
  render: 'direct' | 'portal' | 'trigger'
  openPrimitives: string[]                                         // each needs >= 1 'open' fixture; [] only when the source renders no overlay (overlaySourceProblems)
  fixtures: UiFixture[]                                            // length >= 1
  keyboard: [KeyboardContract, ...KeyboardContract[]]              // required from C4; at least one entry
}
export type KeyboardContract =
  | { kind: 'overlay'; fixture: string; source: 'radix' | 'cmdk' | 'custom'
      trigger: { role: ARIARole; name: string | RegExp }
      openWith: 'click' | 'Enter' | 'ArrowDown' | 'focus' | 'contextmenu'
      initialFocus: { role: ARIARole; name?: string | RegExp } | 'trigger'
      escapeCloses: boolean
      returnsFocus: boolean                                        // after Escape only; other close paths are stage 2's consumer flows
      trapsTab: boolean }
  | { kind: 'composite'; fixture: string; source: 'radix' | 'cmdk' | 'react-resizable-panels' | 'custom'
      container: { role: ARIARole; name?: string | RegExp }; item: { role: ARIARole }
      keys: [CompositeKey, ...CompositeKey[]] }                    // at least one: an empty list would pass vacuously
  | { kind: 'native'; note: string }
  | { kind: 'none'; reason: string }

type CompositeKey = 'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

const MODULE_FILE = /\.tsx?$/
const NOT_A_MODULE = /\.test\.tsx?$|\.a11y\.tsx$/

/** The ui module stems in a directory listing: `.ts`/`.tsx`, minus tests and fixture files, sorted. */
export const listModuleStems = (fileNames: string[]): string[] =>
  fileNames
    .filter((file) => MODULE_FILE.test(file) && !NOT_A_MODULE.test(file))
    .map((file) => file.replace(MODULE_FILE, ''))
    .sort()

/**
 * Modules with neither a fixture file nor a pending entry, and pending entries
 * that already have a fixture file (the pending list must shrink as they land).
 */
export const missingFixtures = (
  moduleStems: string[],
  fixtureStems: string[],
  pending: string[],
): { missing: string[]; staleInPending: string[] } => {
  const hasFixture = new Set(fixtureStems)
  const isPending = new Set(pending)
  return {
    missing: moduleStems.filter((stem) => !hasFixture.has(stem) && !isPending.has(stem)),
    staleInPending: pending.filter((stem) => hasFixture.has(stem)),
  }
}

/** Everything wrong with one fixture file's default export; `[]` when well-formed. */
export const fixtureFileProblems = (stem: string, mod: UiModuleFixtures): string[] => {
  const problems: string[] = []
  if (mod.fixtures.length === 0) problems.push(`${stem}: fixtures is empty`)
  if (mod.module !== stem) problems.push(`${stem}: module is '${mod.module}', expected '${stem}'`)
  if (mod.render !== 'direct' && mod.openPrimitives.length === 0) {
    problems.push(`${stem}: a '${mod.render}' module must list its openPrimitives`)
  }
  for (const primitive of mod.openPrimitives) {
    const covered = mod.fixtures.some((f) => f.audits === 'open' && f.primitive === primitive)
    if (!covered) problems.push(`${stem}: opened primitive '${primitive}' has no 'open' fixture`)
  }
  const seen = new Set<string>()
  for (const { name } of mod.fixtures) {
    if (seen.has(name)) problems.push(`${stem}: duplicate fixture name '${name}'`)
    seen.add(name)
  }
  for (const contract of mod.keyboard) {
    if (contract.kind !== 'overlay' && contract.kind !== 'composite') continue
    const fixture = mod.fixtures.find((f) => f.name === contract.fixture)
    if (!fixture) {
      problems.push(`${stem}: keyboard contract names unknown fixture '${contract.fixture}'`)
    } else if (contract.kind === 'overlay' && fixture.audits !== 'open') {
      problems.push(`${stem}: overlay contract '${contract.fixture}' must name an 'open' fixture`)
    }
  }
  if (mod.keyboard.length === 0) problems.push(`${stem}: keyboard is empty`)
  return problems
}

// The ui modules whose `*Content` export renders in a portal. A module that
// imports one composes an overlay, even with no Portal in its own source
// (Combobox from popover, DataTable from dropdown-menu, Command from dialog).
const OVERLAY_MODULES = [
  'alert-dialog',
  'context-menu',
  'dialog',
  'dropdown-menu',
  'hover-card',
  'popover',
  'sheet',
  'tooltip',
]
const OVERLAY_CONTENT_IMPORT = new RegExp(
  `import\\s*\\{[^}]*\\b\\w+Content\\b[^}]*\\}\\s*from\\s*'\\./(${OVERLAY_MODULES.join('|')})'`,
)

/** Whether a module's source renders an overlay: a Portal of its own, or an overlay module's `*Content`. */
export const rendersOverlay = (source: string): boolean =>
  /Portal/.test(source) || OVERLAY_CONTENT_IMPORT.test(source)

/**
 * The registry's classification is checked against the module's source, not
 * taken from the fixture file: a module that renders an overlay must list at
 * least one opened primitive, so its open content is scanned. Without this a
 * Portal module could declare itself `'direct'` with no opened primitive and
 * have only its closed state audited (implementation review M1).
 */
export const overlaySourceProblems = (stem: string, source: string, mod: UiModuleFixtures): string[] =>
  rendersOverlay(source) && mod.openPrimitives.length === 0
    ? [`${stem}: its source renders an overlay (Portal or an overlay *Content), but its fixture lists no openPrimitives`]
    : []

/** Rule ids in a stable order, so a scan's result compares exactly. */
export const sortedRules = (ids: string[]): string[] => [...ids].sort()
