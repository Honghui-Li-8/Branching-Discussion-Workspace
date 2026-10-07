/**
 * A13 — the contrast ledger: every colour pair the ui/ modules paint, checked
 * by arithmetic over the theme tokens in `index.css`.
 *
 * jsdom has no layout or paint, so axe's colour-contrast rule cannot run in the
 * unit suite (ADR-0004). Token contrast does not need a renderer: each pair is
 * two tokens, and the ratio is WCAG arithmetic. Bars are A-T3e conventions §8:
 * 4.5:1 for text, 3:1 for non-text UI (icons, rings, glyphs).
 *
 * The ledger is a real gate, not a parallel spreadsheet:
 * - pairs that live in a component's own style map are read from that map
 *   (badge statuses, alert titles, menu item tones), so a repoint there is
 *   measured with no ledger edit;
 * - every other pair is declared below with its bar, and the completeness
 *   test scans every ui module's class strings and fails on any colour pair
 *   that is neither in the ledger nor exempt with a reason.
 *
 * Contrast as rendered (opacity, overlap, images) is still not checked here.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  BARS,
  composite,
  contrastRatio,
  derivedPairs,
  hexToRgb,
  pairRatio,
  parseTheme,
  rgbToHex,
  sourcePairs,
  type Bar,
} from '../../testing/contrast'
import { listModuleStems } from '../../testing/uiFixtures'
import { ALERT_TONE_STYLES } from './alert-banner'
import { STATUS_STYLES } from './badge'
import { MENU_ITEM_TONE_STYLES as CONTEXT_ITEM_TONES } from './context-menu'
import { MENU_ITEM_TONE_STYLES as DROPDOWN_ITEM_TONES } from './dropdown-menu'

const theme = parseTheme(
  readFileSync(join(__dirname, '../../index.css'), 'utf8'),
  readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8'),
)

type Entry = {
  module: string
  what: string
  fg: string
  bg: string
  bar: Bar
  /** false: a pair the class scan cannot see (an inherited colour, a ring); exempt from the stale check. */
  scanned?: false
}

/** Text pairs read from a class string the component itself owns. */
const fromClasses = (module: string, what: (bg: string) => string, classes: string): Entry[] =>
  derivedPairs(classes, theme).map(({ fg, bg }) => ({ module, what: what(bg), fg, bg, bar: 'text' }))

const menuItem = (tone: string) => (bg: string) => `${tone} item, ${bg === 'bg-default' ? 'at rest' : 'highlighted'}`

const FROM_STYLE_MAPS: Entry[] = [
  ...Object.entries(STATUS_STYLES).flatMap(([status, classes]) =>
    fromClasses('badge', () => `${status} badge`, classes),
  ),
  ...Object.entries(ALERT_TONE_STYLES).flatMap(([tone, styles]) =>
    fromClasses('alert-banner', () => `${tone} title on the card (AlertPopup shares it)`, styles.title),
  ),
  ...Object.entries(DROPDOWN_ITEM_TONES).flatMap(([tone, classes]) =>
    fromClasses('dropdown-menu', menuItem(tone), classes),
  ),
  ...Object.entries(CONTEXT_ITEM_TONES).flatMap(([tone, classes]) =>
    fromClasses('context-menu', menuItem(tone), classes),
  ),
]

const DECLARED: Entry[] = [
  { module: 'alert-banner', what: 'description', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'alert-dialog', what: 'title', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'alert-dialog', what: 'description', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'alert-popup', what: 'description', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'alert-popup', what: 'Dismiss glyph', fg: 'text-muted', bg: 'bg-default', bar: 'non-text' },
  { module: 'alert-popup', what: 'Dismiss glyph, hovered', fg: 'text-muted', bg: 'bg-subtle', bar: 'non-text' },
  // ADR-0007: white on accent-default was 3.95:1, so the primary fill starts at accent-hover.
  { module: 'button', what: 'primary label (ADR-0007)', fg: 'white', bg: 'accent-hover', bar: 'text' },
  { module: 'button', what: 'primary label, hovered', fg: 'white', bg: 'accent-active', bar: 'text' },
  { module: 'button', what: 'primary label, pressed', fg: 'white', bg: 'accent-strong', bar: 'text' },
  { module: 'button', what: 'secondary/ghost label', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'button', what: 'secondary/ghost label, hovered', fg: 'text-default', bg: 'bg-subtle', bar: 'text' },
  { module: 'button', what: 'secondary/ghost label, pressed', fg: 'text-default', bg: 'bg-muted', bar: 'text' },
  { module: 'button', what: 'destructive label', fg: 'white', bg: 'error-default', bar: 'text' },
  { module: 'button', what: 'destructive label, hovered', fg: 'white', bg: 'error-hover', bar: 'text' },
  { module: 'button', what: 'destructive label, pressed', fg: 'white', bg: 'error-active', bar: 'text' },
  {
    module: 'button',
    what: 'focus ring on its offset colour (ADR-0005; every ui ring uses this recipe)',
    fg: 'accent-default',
    bg: 'bg-default',
    bar: 'non-text',
    scanned: false,
  },
  { module: 'combobox', what: 'chosen value', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'combobox', what: 'placeholder and chevron', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'combobox', what: 'check glyph on the chosen option', fg: 'accent-default', bg: 'bg-default', bar: 'non-text' },
  { module: 'command', what: 'item and input text', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  {
    module: 'command',
    what: 'selected item (colour inherited from the group)',
    fg: 'text-default',
    bg: 'bg-subtle',
    bar: 'text',
    scanned: false,
  },
  { module: 'command', what: 'placeholder, empty state, group heading, shortcut', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'context-menu', what: 'label', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  // C8: the item's keyboard indicator is ADR-0005's offset ring. The offset
  // paints --surface-ring-offset (bg-default), the menu surface is bg-default,
  // so both of the ring's neighbours are white.
  ...(['dropdown-menu', 'context-menu', 'command'] as const).map(
    (module): Entry => ({
      module,
      what: 'item focus ring on its offset colour (ADR-0005)',
      fg: 'accent-default',
      bg: 'bg-default',
      bar: 'non-text',
      scanned: false,
    }),
  ),
  { module: 'data-table', what: 'sort header, hovered', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'data-table', what: 'empty state and page count', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'dialog', what: 'title', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'dialog', what: 'description', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'disclosure', what: 'accordion trigger', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'disclosure', what: 'accordion trigger, hovered', fg: 'accent-hover', bg: 'bg-default', bar: 'text' },
  { module: 'disclosure', what: 'chevron', fg: 'text-muted', bg: 'bg-default', bar: 'non-text' },
  { module: 'disclosure', what: 'content and inactive tab', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'disclosure', what: 'active tab', fg: 'accent-active', bg: 'bg-default', bar: 'text' },
  { module: 'form-field', what: 'label and value', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'form-field', what: 'placeholder', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'form-field', what: 'error message', fg: 'error-default', bg: 'bg-default', bar: 'text' },
  { module: 'hover-card', what: 'content', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'link', what: 'link text (ADR-0005)', fg: 'text-link', bg: 'bg-default', bar: 'text' },
  { module: 'link', what: 'link text, hovered', fg: 'accent-hover', bg: 'bg-default', bar: 'text' },
  { module: 'navigation', what: 'breadcrumb link', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'navigation', what: 'breadcrumb link, hovered', fg: 'accent-hover', bg: 'bg-default', bar: 'text' },
  { module: 'navigation', what: 'current page', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'navigation', what: 'current pagination page', fg: 'accent-active', bg: 'accent-tint', bar: 'text' },
  { module: 'navigation', what: 'pagination page', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'navigation', what: 'pagination page, hovered', fg: 'text-secondary', bg: 'bg-subtle', bar: 'text' },
  { module: 'resizable', what: 'grip glyph', fg: 'text-muted', bg: 'bg-default', bar: 'non-text' },
  { module: 'sheet', what: 'title', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'sheet', what: 'description', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'table', what: 'header', fg: 'text-muted', bg: 'bg-default', bar: 'text' },
  { module: 'table', what: 'cell', fg: 'text-default', bg: 'bg-default', bar: 'text' },
  { module: 'toggles', what: 'checkbox check glyph', fg: 'white', bg: 'accent-default', bar: 'non-text' },
  { module: 'toggles', what: 'toggle label', fg: 'text-secondary', bg: 'bg-default', bar: 'text' },
  { module: 'toggles', what: 'toggle label, hovered', fg: 'text-secondary', bg: 'bg-subtle', bar: 'text' },
  { module: 'toggles', what: 'toggle label, on', fg: 'accent-active', bg: 'accent-tint', bar: 'text' },
  { module: 'tooltip', what: 'tooltip text', fg: 'white', bg: 'text-default', bar: 'text' },
]

const LEDGER: Entry[] = [...FROM_STYLE_MAPS, ...DECLARED]

/** Pairs the scan finds that need no bar, each with its reason. */
const EXEMPT: Array<{ module: string; fg: string; bg: string; reason: string }> = [
  {
    module: 'navigation',
    fg: 'text-disabled',
    bg: 'bg-default',
    reason: 'decorative, aria-hidden: the breadcrumb separator and ellipsis glyphs',
  },
]

const UI_DIR = __dirname
const SOURCES = listModuleStems(readdirSync(UI_DIR)).map((stem) => ({
  stem,
  source: readFileSync(join(UI_DIR, `${stem}.tsx`), 'utf8'),
}))

const ratioOf = (entry: { fg: string; bg: string }) => pairRatio(theme, entry.fg, entry.bg)
const round2 = (n: number) => Math.round(n * 100) / 100
const samePair = (a: { module: string; fg: string; bg: string }, b: { module: string; fg: string; bg: string }) =>
  a.module === b.module && a.fg === b.fg && a.bg === b.bg

/** The colour pairs a module's source paints that the ledger neither measures nor exempts. */
const unledgered = (module: string, source: string): string[] =>
  sourcePairs(source, theme)
    .filter((pair) => !LEDGER.some((e) => samePair(e, { module, ...pair })))
    .filter((pair) => !EXEMPT.some((e) => samePair(e, { module, ...pair })))
    .map((pair) => `ui/${module}.tsx: ${pair.fgClass} (on ${pair.bg}) has no ledger pair and no exemption`)

describe('contrast ledger (A13)', () => {
  it('reads the theme from index.css, white and black from Tailwind', () => {
    // If parsing broke, every pair below would throw rather than pass; this
    // pins the anchors the arithmetic rests on.
    expect(theme.size).toBeGreaterThan(80)
    expect(theme.get('bg-default')).toBe('#ffffff')
    expect(theme.get('white')).toBe('#ffffff')
    expect(theme.get('black')).toBe('#000000')
    expect(theme.get('text-link')).toBe(theme.get('teal-hover'))
  })

  it.each(LEDGER.map((e) => [`${e.module}: ${e.what} — ${e.fg} on ${e.bg} (${e.bar}, ${BARS[e.bar]}:1)`, e] as const))(
    '%s',
    (_name, entry) => {
      // Unrounded: WCAG thresholds are not rounded, so 4.499:1 fails 4.5.
      expect(ratioOf(entry)).toBeGreaterThanOrEqual(BARS[entry.bar])
    },
  )

  it('every colour pair a ui module paints is in the ledger or exempt', () => {
    const scanned = SOURCES.flatMap(({ source }) => sourcePairs(source, theme))
    // Non-vacuous: today's modules paint 70+ pairs.
    expect(scanned.length).toBeGreaterThan(60)
    expect(SOURCES.flatMap(({ stem, source }) => unledgered(stem, source))).toEqual([])
  })

  it('no ledger pair or exemption outlives the class that painted it', () => {
    const painted = SOURCES.flatMap(({ stem, source }) => sourcePairs(source, theme).map((p) => ({ module: stem, ...p })))
    const stale = [...LEDGER.filter((e) => e.scanned !== false), ...EXEMPT]
      .filter((e) => !painted.some((p) => samePair(e, p)))
      .map((e) => `${e.module}: ${e.fg} on ${e.bg}`)
    expect(stale).toEqual([])
  })

  it('info and pending: contrast does not decide them (R1, decision O4: the owner, at R2)', () => {
    // Measured on the palette steps, so the record holds whichever way the
    // semantic tokens are later pointed. Every value considered passes 4.5:1.
    const record = {
      'info badge today (blue-strong on blue-tint)': round2(pairRatio(theme, 'blue-strong', 'blue-tint')),
      'info title today (blue-hover on white)': round2(pairRatio(theme, 'blue-hover', 'bg-default')),
      'info → teal badge (teal-strong on teal-tint)': round2(pairRatio(theme, 'teal-strong', 'teal-tint')),
      'info → teal title (teal-hover on white)': round2(pairRatio(theme, 'teal-hover', 'bg-default')),
      'pending badge today (indigo-strong on indigo-tint)': round2(pairRatio(theme, 'indigo-strong', 'indigo-tint')),
      'pending → amber badge (amber-strong on amber-tint)': round2(pairRatio(theme, 'amber-strong', 'amber-tint')),
    }
    expect(record).toEqual({
      'info badge today (blue-strong on blue-tint)': 7.15,
      'info title today (blue-hover on white)': 5.17,
      'info → teal badge (teal-strong on teal-tint)': 6.93,
      'info → teal title (teal-hover on white)': 4.74,
      'pending badge today (indigo-strong on indigo-tint)': 8.06,
      'pending → amber badge (amber-strong on amber-tint)': 6.37,
    })
    expect(Object.values(record).every((ratio) => ratio >= BARS.text)).toBe(true)
  })

  // Non-text pairs that fail and need a visual decision, not a repoint.
  it.todo('R2: Checkbox/Radio unchecked border (border-strong on white) is 1.43:1, under 3:1 — the owner decides at R2')
  it.todo('R2: Switch off track (bg-muted on white) is 1.29:1, under 3:1 — the owner decides at R2')

  it('menu items: the highlight alone fails 3:1, so the ring is the indicator (recorded, not required)', () => {
    // The ring sits on its white offset (ledger above, 3.95:1). These are the
    // pairs if it ever sat on the highlight itself, the inset fallback (R13).
    expect({
      'highlight alone (bg-subtle on white)': round2(pairRatio(theme, 'bg-subtle', 'bg-default')),
      'ring on the highlight (accent-default on bg-subtle)': round2(pairRatio(theme, 'accent-default', 'bg-subtle')),
      'ring on the destructive highlight (accent-default on error-default/10)': round2(
        pairRatio(theme, 'accent-default', 'error-default/10'),
      ),
    }).toEqual({
      'highlight alone (bg-subtle on white)': 1.09,
      'ring on the highlight (accent-default on bg-subtle)': 3.64,
      'ring on the destructive highlight (accent-default on error-default/10)': 3.38,
    })
  })
})

describe('the contrast ledger can fail', () => {
  it('the arithmetic matches WCAG reference values', () => {
    expect(round2(contrastRatio(hexToRgb('#000000'), hexToRgb('#ffffff')))).toBe(21)
    expect(round2(contrastRatio(hexToRgb('#767676'), hexToRgb('#ffffff')))).toBe(4.54)
  })

  it('a pair under its bar is reported under it: accent-default as text on white', () => {
    expect(round2(pairRatio(theme, 'accent-default', 'bg-default'))).toBe(3.95)
    expect(pairRatio(theme, 'accent-default', 'bg-default')).toBeLessThan(BARS.text)
  })

  it('an alpha background is composited over its surface as a browser paints it', () => {
    expect(rgbToHex(composite(hexToRgb('#dc2626'), 0.1, hexToRgb('#ffffff')))).toBe('#fce9e9')
  })

  it('a variant background pairs with the text that sits on it', () => {
    expect(derivedPairs('text-text-default data-[highlighted]:bg-error-default/10', theme)).toEqual([
      { fg: 'text-default', bg: 'bg-default', fgClass: 'text-text-default' },
      { fg: 'text-default', bg: 'error-default/10', fgClass: 'text-text-default' },
    ])
  })

  it('a colour class with no ledger pair is named; one only in a comment is not read', () => {
    const source = "// text-merged-default in prose\nconst x = cn('text-label text-pending-default')"
    expect(unledgered('badge', source)).toEqual([
      'ui/badge.tsx: text-pending-default (on bg-default) has no ledger pair and no exemption',
    ])
  })
})
