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

import type { ReactElement } from 'react'
import type { act, fireEvent, Screen } from '@testing-library/react'
import type { ARIARole } from 'aria-query'

export type FixtureHelpers = { screen: Screen; fireEvent: typeof fireEvent; act: typeof act }
export type Known = { rule: string; removedBy: string }          // compared order-insensitively
export type OpenProof =
  | { role: ARIARole; name: string | RegExp }                      // the normal case: role and name required
  | { role: ARIARole; containing: { role: ARIARole; name: string | RegExp } } // a role left unnamed (ContextMenu's menu; alert/status)
  | { text: string }                                               // role-less content (HoverCard, Collapsible)
export type UiFixture =
  | { name: string; audits: 'static'; render: () => ReactElement; known?: Known[] }
  | { name: string; audits: 'open'
      primitive: string                                            // which primitive this opens (e.g. 'Accordion')
      where: 'portal' | 'inline'                                   // portal: the proof must sit outside the render container
      render: () => ReactElement                                   // ALWAYS the closed state; no defaultOpen in any fixture
      open: (h: FixtureHelpers) => void | Promise<void>            // the interaction that opens it
      proof: OpenProof                                             // absent before open, present after
      known?: Known[] }
export type UiModuleFixtures = {
  module: string                                                   // must equal the file stem
  render: 'direct' | 'portal' | 'trigger'
  openPrimitives: string[]                                         // each needs >= 1 'open' fixture; [] for direct modules without one
  fixtures: UiFixture[]                                            // length >= 1
  keyboard: [KeyboardContract, ...KeyboardContract[]]              // required from C4; at least one entry
}
export type KeyboardContract =
  | { kind: 'overlay'; fixture: string; source: 'radix' | 'cmdk' | 'custom'
      trigger: { role: ARIARole; name: string | RegExp }
      openWith: 'click' | 'Enter' | 'ArrowDown' | 'focus' | 'contextmenu'
      initialFocus: { role: ARIARole; name?: string | RegExp } | 'content' | 'trigger'
      escapeCloses: boolean; returnsFocus: boolean; trapsTab: boolean }
  | { kind: 'composite'; fixture: string; source: 'radix' | 'cmdk' | 'react-resizable-panels' | 'custom'
      container: { role: ARIARole; name?: string | RegExp }; item: { role: ARIARole }
      keys: Array<'ArrowDown' | 'ArrowUp' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'> }
  | { kind: 'native'; note: string }
  | { kind: 'none'; reason: string }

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

/** Rule ids in a stable order, so `known` pins compare order-insensitively. */
export const sortedRules = (ids: string[]): string[] => [...ids].sort()
