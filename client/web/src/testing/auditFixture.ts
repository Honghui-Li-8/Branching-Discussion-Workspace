// A13 — the runtime half of the ui/ fixture registry (types in ./uiFixtures).
//
// Two rules make an audit trustworthy:
//   1. An opened state is proven, not assumed: its proof must be absent after
//      the closed render, present after `open`, and — for a portalled
//      primitive — outside the render container, so an inline look-alike
//      cannot stand in for the portalled content.
//   2. Every scan is settled first. A Radix Popper overlay schedules a
//      floating-ui position update after it mounts; scanning before it lands
//      costs 6–11 s per overlay and logs an act() warning. One
//      `await act(async () => {})` after render and again after `open` lets
//      it land, and the same scan then takes milliseconds.

import { act, fireEvent, render, screen, within } from '@testing-library/react'

import { seriousViolations } from './axe'
import { sortedRules, type OpenProof, type UiFixture, type UiModuleFixtures } from './uiFixtures'

const flush = () => act(async () => {})

/** The element an open-state proof points at, or null when it is not on screen. */
export const findProof = (proof: OpenProof): Element | null => {
  if ('text' in proof) return screen.queryByText(proof.text)
  if ('containing' in proof) {
    const { role, name } = proof.containing
    return (
      screen
        .queryAllByRole(proof.role)
        .find((candidate) => within(candidate as HTMLElement).queryAllByRole(role, { name }).length > 0) ??
      null
    )
  }
  return screen.queryByRole(proof.role, { name: proof.name })
}

const describeProof = (proof: OpenProof): string => {
  if ('text' in proof) return `text "${proof.text}"`
  if ('containing' in proof) {
    return `role ${proof.role} containing role ${proof.containing.role} named ${String(proof.containing.name)}`
  }
  return `role ${proof.role} named ${String(proof.name)}`
}

/**
 * Render one fixture, open it if it is an opened state (guarding the open),
 * and return the sorted serious/critical axe rule ids found in document.body.
 */
export const auditFixture = async (mod: UiModuleFixtures, fixture: UiFixture): Promise<string[]> => {
  const label = `${mod.module}/${fixture.name}`
  const { container } = render(fixture.render())
  await flush()

  if (fixture.audits === 'open') {
    if (findProof(fixture.proof)) {
      throw new Error(`${label}: proof present before open — the guard would pass vacuously`)
    }
    await fixture.open({ screen, fireEvent, act })
    await flush()
    const match = findProof(fixture.proof)
    if (!match) {
      throw new Error(`${label}: open state not rendered — expected ${describeProof(fixture.proof)}`)
    }
    if (fixture.where === 'portal' && container.contains(match)) {
      throw new Error(`${label}: proof found inside the render container — not the portalled content`)
    }
  }

  return sortedRules((await seriousViolations(document.body)).map((v) => v.id))
}
