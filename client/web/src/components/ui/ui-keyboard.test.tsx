/**
 * @jest-environment jsdom
 *
 * A13 — every ui/ module's keyboard contract, asserted.
 *
 * Each `ui/<module>.a11y.tsx` declares `keyboard` beside its fixtures (types
 * in testing/uiFixtures.ts, the runner in testing/keyboardContract.ts). An
 * overlay contract is driven from its fixture's closed render: focus the
 * trigger, open it the declared way, then observe initial focus, Tab
 * wrapping, Escape and focus return. A composite contract presses each key
 * from a fixed item and observes which item became current. The runner
 * reports what happened and this suite compares it with what the contract
 * declares, so a surprise shows as a diff.
 *
 * `source` records who implements each behaviour (Radix, cmdk, another
 * library, or this repo's own code). Our own keyboard code is also covered
 * by the suites beside its module: data-table, alert-popup, form-field,
 * button and link.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  declaredComposite,
  declaredOverlay,
  observeComposite,
  observeOverlay,
} from '../../testing/keyboardContract'
import { installModalMatchShim } from '../../testing/modalMatchShim'
import { fixtureFileProblems, type KeyboardContract, type UiModuleFixtures } from '../../testing/uiFixtures'
import { Button } from './button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog'

jest.setTimeout(15_000)

const FIXTURE_SUFFIX = '.a11y.tsx'
// Loaded the same way as ui-coverage.test.tsx: synchronously, through
// jest.requireActual (the lint config forbids CommonJS require imports).
const LOADED: UiModuleFixtures[] = readdirSync(__dirname)
  .filter((file) => file.endsWith(FIXTURE_SUFFIX))
  .sort()
  .map(
    (file) => jest.requireActual<{ default: UiModuleFixtures }>(join(__dirname, file)).default,
  )

type Overlay = Extract<KeyboardContract, { kind: 'overlay' }>
type Composite = Extract<KeyboardContract, { kind: 'composite' }>

const contractsOf = <K extends KeyboardContract['kind']>(kind: K) =>
  LOADED.flatMap((mod) =>
    mod.keyboard
      .filter((c): c is Extract<KeyboardContract, { kind: K }> => c.kind === kind)
      .map((c): [string, UiModuleFixtures, Extract<KeyboardContract, { kind: K }>] => [
        `${mod.module}: ${'fixture' in c ? c.fixture : kind}`,
        mod,
        c,
      ]),
  )

const originalResizeObserver = globalThis.ResizeObserver
const originalScrollIntoView = Element.prototype.scrollIntoView
let restoreModalMatch: () => void

beforeAll(() => {
  // jsdom has no layout engine; Radix Popper and cmdk observe size.
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = jest.fn()
  restoreModalMatch = installModalMatchShim()
})

afterAll(() => {
  globalThis.ResizeObserver = originalResizeObserver
  Element.prototype.scrollIntoView = originalScrollIntoView
  restoreModalMatch()
})

describe('ui keyboard contracts (A13)', () => {
  it('every module declares at least one contract, naming fixtures that exist', () => {
    expect(LOADED.filter((mod) => mod.keyboard.length === 0).map((mod) => mod.module)).toEqual([])
    expect(LOADED.flatMap((mod) => fixtureFileProblems(mod.module, mod))).toEqual([])
  })

  describe('overlay', () => {
    it.each(contractsOf('overlay'))('%s', async (_label, mod, contract) => {
      expect(await observeOverlay(mod, contract)).toEqual(declaredOverlay(contract))
    })
  })

  describe('composite', () => {
    it.each(contractsOf('composite'))('%s', async (_label, mod, contract) => {
      const { itemNames, landed } = await observeComposite(mod, contract)
      expect(landed).toEqual(declaredComposite(contract, itemNames))
    })
  })

  describe('native and none say why', () => {
    it.each([...contractsOf('native'), ...contractsOf('none')])('%s', (_label, _mod, contract) => {
      const text = contract.kind === 'native' ? contract.note : contract.kind === 'none' ? contract.reason : ''
      expect(text.trim().length).toBeGreaterThan(0)
    })
  })
})

// --- Seeded cases (ADR-0004: a harness that has never gone red is not evidence) ---

const seededDialog = (blockEscape: boolean): UiModuleFixtures => ({
  module: 'seeded',
  render: 'portal',
  openPrimitives: ['Dialog'],
  fixtures: [
    {
      name: 'open',
      audits: 'open',
      primitive: 'Dialog',
      where: 'portal',
      render: () => (
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Rename workspace</Button>
          </DialogTrigger>
          <DialogContent
            aria-describedby={undefined}
            onEscapeKeyDown={blockEscape ? (event) => event.preventDefault() : undefined}
          >
            <DialogTitle>Rename workspace</DialogTitle>
            <Button variant="secondary">Cancel</Button>
            <Button>Save</Button>
          </DialogContent>
        </Dialog>
      ),
      open: () => {},
      proof: { role: 'dialog', name: 'Rename workspace' },
    },
  ],
  keyboard: [{ kind: 'none', reason: 'seeded' }],
})

const seededOverlay: Overlay = {
  kind: 'overlay',
  fixture: 'open',
  source: 'radix',
  trigger: { role: 'button', name: 'Rename workspace' },
  openWith: 'click',
  initialFocus: { role: 'button', name: 'Cancel' },
  escapeCloses: true,
  returnsFocus: true,
  trapsTab: true,
}

describe('the keyboard runner can fail', () => {
  it('observes a dialog that ignores Escape: it stays open and focus never returns', async () => {
    expect(await observeOverlay(seededDialog(true), seededOverlay)).toEqual({
      ...declaredOverlay(seededOverlay),
      escapeCloses: false,
      returnsFocus: false,
    })
  })

  it('observes initial focus somewhere other than declared', async () => {
    const observed = await observeOverlay(seededDialog(false), {
      ...seededOverlay,
      initialFocus: { role: 'button', name: 'Save' },
    })

    expect(observed.initialFocus).toBe('button "Cancel"')
  })

  it('observes a composite key that lands on the wrong item', async () => {
    const mod = LOADED.find((m) => m.module === 'dropdown-menu')!
    const contract = mod.keyboard.find((c): c is Composite => c.kind === 'composite')!
    const { itemNames, landed } = await observeComposite(mod, contract)

    // Declared against a reversed item list, the same observation must differ.
    expect(landed).not.toEqual(declaredComposite(contract, [...itemNames].reverse()))
  })

  it('reports a contract that names a fixture the module does not have', () => {
    const mod = seededDialog(false)
    expect(fixtureFileProblems('seeded', { ...mod, keyboard: [{ ...seededOverlay, fixture: 'missing' }] })).toEqual([
      "seeded: keyboard contract names unknown fixture 'missing'",
    ])
  })
})
