/**
 * @jest-environment jsdom
 *
 * A13 — every ui/ module is audited by jest-axe in the state that matters.
 *
 * Each `ui/<module>.tsx` has a `ui/<module>.a11y.tsx` beside it (types and
 * checks in testing/uiFixtures.ts, the audit in testing/auditFixture.ts). This
 * suite finds them from the directory listing, so a new module without a
 * fixture fails here by name instead of going unscanned. Opened states render
 * closed and are proven open before the scan; see auditFixture.ts.
 *
 * The scan is ADR-0004's serious/critical threshold over document.body, so
 * portalled content is included, and every fixture must come back clean: there
 * is no pin for a known violation (the ticket's hard floor). Colour contrast is
 * off in jsdom (ADR-0004).
 *
 * Whether a module needs an opened-state scan is read from its source, not
 * from its fixture file's own `render` claim (overlaySourceProblems).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'

import { auditFixture } from '../../testing/auditFixture'
import { installModalMatchShim } from '../../testing/modalMatchShim'
import {
  fixtureFileProblems,
  listModuleStems,
  missingFixtures,
  overlaySourceProblems,
  rendersOverlay,
  type UiFixture,
  type UiModuleFixtures,
} from '../../testing/uiFixtures'
import { Button } from './button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './disclosure'

jest.setTimeout(15_000)

const FIXTURE_SUFFIX = '.a11y.tsx'
const FILES = readdirSync(__dirname)
const STEMS = listModuleStems(FILES)
const FIXTURE_STEMS = FILES.filter((file) => file.endsWith(FIXTURE_SUFFIX))
  .map((file) => file.slice(0, -FIXTURE_SUFFIX.length))
  .sort()

// Loaded synchronously at module scope so describe.each can name every fixture
// as its own test, through jest.requireActual: the lint config forbids
// CommonJS require imports.
const LOADED: Array<[string, UiModuleFixtures]> = FIXTURE_STEMS.map((stem) => [
  stem,
  jest.requireActual<{ default: UiModuleFixtures }>(join(__dirname, `${stem}${FIXTURE_SUFFIX}`)).default,
])

/** A module's own source, `.tsx` or `.ts`. */
const sourceOf = (stem: string): string => {
  const file = FILES.find((name) => name === `${stem}.tsx` || name === `${stem}.ts`)
  if (!file) throw new Error(`ui/${stem}: no module source beside its fixture file`)
  return readFileSync(join(__dirname, file), 'utf8')
}

const originalResizeObserver = globalThis.ResizeObserver
const originalScrollIntoView = Element.prototype.scrollIntoView
let restoreModalMatch: () => void

beforeAll(() => {
  // jsdom has no layout engine; Radix Popper and the panels observe size.
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = jest.fn()
  // nwsapi's `:modal` recursion makes each Popper overlay cost ~6 s; see the shim.
  restoreModalMatch = installModalMatchShim()
})

afterAll(() => {
  globalThis.ResizeObserver = originalResizeObserver
  Element.prototype.scrollIntoView = originalScrollIntoView
  restoreModalMatch()
})

describe('ui a11y registry (A13)', () => {
  it('every ui module has an a11y fixture file', () => {
    // No pending list any more: every ui module needs its fixture file.
    const { missing } = missingFixtures(STEMS, FIXTURE_STEMS, [])

    expect(missing.map((stem) => `ui/${stem}.tsx has no a11y fixture`)).toEqual([])
  })

  it('each fixture file is well-formed', () => {
    expect(LOADED.flatMap(([stem, mod]) => fixtureFileProblems(stem, mod))).toEqual([])
  })

  it('every module whose source renders an overlay has an opened state scanned', () => {
    expect(LOADED.flatMap(([stem, mod]) => overlaySourceProblems(stem, sourceOf(stem), mod))).toEqual([])
  })
})

describe.each(LOADED)('%s', (_stem, mod) => {
  it.each(mod.fixtures.map((fixture): [string, UiFixture] => [fixture.name, fixture]))(
    '%s',
    async (_name, fixture) => {
      expect(await auditFixture(mod, fixture)).toEqual([])
    },
  )
})

// --- Seeded cases (ADR-0004: a harness that has never gone red is not evidence) ---

const SEEDED: UiModuleFixtures = {
  module: 'seeded',
  render: 'portal',
  openPrimitives: [],
  fixtures: [],
  keyboard: [{ kind: 'none', reason: 'seeded' }],
}

const closedDialog = (title?: string) => (
  <Dialog>
    <DialogTrigger asChild>
      <Button variant="secondary">Open dialog</Button>
    </DialogTrigger>
    {/* aria-describedby={undefined} opts out of Radix's description warning. */}
    <DialogContent aria-describedby={undefined}>
      {title && <DialogTitle>{title}</DialogTitle>}
      <p>Dialog body text.</p>
    </DialogContent>
  </Dialog>
)

/** An inline element sharing the proof's role and name — what a portal proof must not accept. */
function InlinePanelHarness() {
  const [shown, setShown] = useState(false)
  return (
    <>
      <Button onClick={() => setShown(true)}>Show panel</Button>
      {shown && (
        <div role="dialog" aria-label="Inline panel">
          Inline panel body.
        </div>
      )}
    </>
  )
}

describe('the registry can fail', () => {
  it('reports a module with no fixture file and no pending entry', () => {
    expect(missingFixtures(['a', 'b'], ['a'], [])).toEqual({ missing: ['b'], staleInPending: [] })
  })

  it('reports a pending entry that already has a fixture file', () => {
    expect(missingFixtures(['a'], ['a'], ['a'])).toEqual({ missing: [], staleInPending: ['a'] })
  })

  it('reports an empty fixture list and a module that does not match its file stem', () => {
    const problems = fixtureFileProblems('x', {
      module: 'y',
      render: 'direct',
      openPrimitives: [],
      fixtures: [],
      keyboard: [{ kind: 'none', reason: 'seeded' }],
    })

    expect(problems).toEqual(["x: fixtures is empty", "x: module is 'y', expected 'x'"])
  })

  it('reports a Portal module that declares itself direct with nothing to open (review M1)', () => {
    // The probe from the implementation review: Radix Popover wrapped with its
    // Portal, declared 'direct' with one closed fixture. Before C10 this passed
    // every registry check, and the content's critical violation was never scanned.
    const source = [
      "import * as PopoverPrimitive from '@radix-ui/react-popover'",
      'export const SneakyContent = (props) => (',
      '  <PopoverPrimitive.Portal><PopoverPrimitive.Content {...props}><button /></PopoverPrimitive.Content></PopoverPrimitive.Portal>',
      ')',
    ].join('\n')
    const declared: UiModuleFixtures = {
      module: 'zz-sneaky',
      render: 'direct',
      openPrimitives: [],
      fixtures: [{ name: 'closed', audits: 'static', render: () => <p>Closed</p> }],
      keyboard: [{ kind: 'none', reason: 'seeded' }],
    }

    expect(fixtureFileProblems('zz-sneaky', declared)).toEqual([])
    expect(overlaySourceProblems('zz-sneaky', source, declared)).toEqual([
      'zz-sneaky: its source renders an overlay (Portal or an overlay *Content), but its fixture lists no openPrimitives',
    ])
  })

  it('treats importing an overlay module\'s Content as rendering an overlay', () => {
    expect(rendersOverlay("import {\n  Popover,\n  PopoverContent,\n} from './popover'")).toBe(true)
    expect(rendersOverlay("import { TabsContent } from './disclosure'")).toBe(false)
    expect(rendersOverlay("import type { Elevation } from './dialog'")).toBe(false)
  })

  it('reports an opened primitive with no open fixture', () => {
    const problems = fixtureFileProblems('x', {
      module: 'x',
      render: 'portal',
      openPrimitives: ['Popover'],
      fixtures: [{ name: 'closed', audits: 'static', render: () => <p>Closed</p> }],
      keyboard: [{ kind: 'none', reason: 'seeded' }],
    })

    expect(problems).toEqual(["x: opened primitive 'Popover' has no 'open' fixture"])
  })

  it('rejects an open fixture whose open step never opens it', async () => {
    const fixture: UiFixture = {
      name: 'never opens',
      audits: 'open',
      primitive: 'Dialog',
      where: 'portal',
      render: () => closedDialog('Rename workspace'),
      open: () => {},
      proof: { role: 'dialog', name: 'Rename workspace' },
    }

    await expect(auditFixture(SEEDED, fixture)).rejects.toThrow(/open state not rendered/)
  })

  it('rejects a proof that is already on screen before open', async () => {
    const fixture: UiFixture = {
      name: 'vacuous',
      audits: 'open',
      primitive: 'Tabs',
      where: 'inline',
      render: () => (
        <Tabs defaultValue="messages">
          <TabsList aria-label="Sidebar view">
            <TabsTrigger value="messages">Messages</TabsTrigger>
            <TabsTrigger value="outline">Outline</TabsTrigger>
          </TabsList>
          <TabsContent value="messages">Messages panel</TabsContent>
          <TabsContent value="outline">Outline panel</TabsContent>
        </Tabs>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Outline' }))
      },
      // The already-active panel: present before open, so it proves nothing.
      proof: { role: 'tabpanel', name: 'Messages' },
    }

    await expect(auditFixture(SEEDED, fixture)).rejects.toThrow(/present before open/)
  })

  it('rejects a portal proof that matches an element inside the render container', async () => {
    const fixture: UiFixture = {
      name: 'inline look-alike',
      audits: 'open',
      primitive: 'Dialog',
      where: 'portal',
      render: () => <InlinePanelHarness />,
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Show panel' }))
      },
      proof: { role: 'dialog', name: 'Inline panel' },
    }

    await expect(auditFixture(SEEDED, fixture)).rejects.toThrow(/inside the render container/)
  })

  it('the scan itself goes red: an untitled dialog has no accessible name', async () => {
    // Radix logs a missing-DialogTitle error for exactly this markup; that
    // warning is the point of the case, so it is silenced here only.
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fixture: UiFixture = {
        name: 'untitled',
        audits: 'open',
        primitive: 'Dialog',
        where: 'portal',
        render: () => closedDialog(),
        open: ({ screen, fireEvent }) => {
          fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }))
        },
        proof: { text: 'Dialog body text.' },
      }

      expect(await auditFixture(SEEDED, fixture)).toContain('aria-dialog-name')
    } finally {
      consoleError.mockRestore()
    }
  })
})
