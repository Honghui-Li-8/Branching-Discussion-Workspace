import { isMenuDisplacedBy, placeTreeMenu, type Box } from './treeMenuPlacement'

// Geometry as the tree lays it out at the default root size (16px): a card is
// 15rem (240px) wide at x = 3rem (48px) for the root. The Options trigger sits
// 4px inside the card's top-right corner (32 × 32); the "N+" chip hangs off the
// card's right edge (32 × 32, centred on the card). The Options menu is about
// 8rem wide; the folded-nodes menu is w-64 × h-44 (256 × 176).
const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

const GAP = 4
const OPTIONS_MENU = { width: 128, height: 42 }
const FOLDED_MENU = { width: 256, height: 176 }

// The root card at the canvas origin: card 48–288 across, its top 100px down the region.
const rootOptionsTrigger = box(252, 104, 32, 32)
const rootFoldedChip = box(284, 150, 32, 32)

describe('placeTreeMenu', () => {
  test('beside the trigger on the end side when the region has room (1440, unchanged)', () => {
    const bounds = box(256, 56, 1184 - 480, 844)
    const trigger = box(256 + 252, 160, 32, 32)
    const placement = placeTreeMenu({ trigger, menu: OPTIONS_MENU, bounds, gap: GAP, align: 'start' })
    expect(placement).toEqual({ side: 'end', left: trigger.right + GAP, top: trigger.top })
  })

  test.each([
    ['360 × 800', box(0, 56, 360, 744)],
    ['390 × 900', box(0, 56, 390, 844)],
  ])('the root card’s Options menu opens on the start side at %s', (_size, bounds) => {
    const placement = placeTreeMenu({ trigger: rootOptionsTrigger, menu: OPTIONS_MENU, bounds, gap: GAP, align: 'start' })
    expect(placement).toEqual({
      side: 'start',
      left: rootOptionsTrigger.left - GAP - OPTIONS_MENU.width,
      top: rootOptionsTrigger.top,
    })
    expect(placement!.left).toBeGreaterThanOrEqual(bounds.left)
  })

  test.each([
    ['360 × 800', box(0, 56, 360, 744)],
    ['390 × 900', box(0, 56, 390, 844)],
  ])('the root card’s "N+" menu opens on the start side, centred on the chip, at %s', (_size, bounds) => {
    const placement = placeTreeMenu({ trigger: rootFoldedChip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toMatchObject({ side: 'start', left: rootFoldedChip.left - GAP - FOLDED_MENU.width })
    expect(placement!.top).toBe(rootFoldedChip.top + 16 - FOLDED_MENU.height / 2)
  })

  test('a card at the region’s right edge on a phone opens on the start side (360)', () => {
    const bounds = box(0, 56, 360, 744)
    // The chip's right edge 4px inside the region.
    const chip = box(324, 300, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toMatchObject({ side: 'start', left: chip.left - GAP - FOLDED_MENU.width })
  })

  test('a chip with room on neither side: below, shifted inside the region (360)', () => {
    const bounds = box(0, 56, 360, 744)
    // 200px from the left: the start side would need 260px, the end side 260px more than is left.
    const chip = box(200, 300, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toEqual({ side: 'below', left: bounds.left + GAP, top: chip.bottom + GAP })
    expect(placement!.left).toBeGreaterThanOrEqual(bounds.left)
  })

  test('lg with the panel docked: the region is the tree’s share of the width (1024)', () => {
    // Sidebar 0–256, tree region 256–600, the panel beside it.
    const bounds = box(256, 56, 344, 844)
    const trigger = box(256 + 252, 160, 32, 32)
    const placement = placeTreeMenu({ trigger, menu: OPTIONS_MENU, bounds, gap: GAP, align: 'start' })
    expect(placement).toEqual({ side: 'start', left: trigger.left - GAP - OPTIONS_MENU.width, top: trigger.top })
  })

  test('beside the trigger, shifted down to stay inside the region’s top (844 × 390)', () => {
    const bounds = box(0, 48, 844, 342)
    const chip = box(600, 60, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toMatchObject({ side: 'start', top: bounds.top + GAP })
  })

  test('a region shorter than the menu caps its height; the menu scrolls inside', () => {
    const bounds = box(0, 48, 844, 152)
    const chip = box(600, 100, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toEqual({ side: 'start', left: chip.left - GAP - FOLDED_MENU.width, top: bounds.top + GAP, maxHeight: 152 - 2 * GAP })
  })

  test('below with no room under the trigger flips above', () => {
    const bounds = box(0, 0, 300, 400)
    const chip = box(150, 330, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toEqual({ side: 'above', left: bounds.left + GAP, top: chip.top - GAP - FOLDED_MENU.height })
  })

  test('below or above, too tall for either: the larger room, capped', () => {
    const bounds = box(0, 0, 300, 200)
    const chip = box(150, 60, 32, 32)
    const placement = placeTreeMenu({ trigger: chip, menu: FOLDED_MENU, bounds, gap: GAP, align: 'center' })
    expect(placement).toEqual({ side: 'below', left: bounds.left + GAP, top: chip.bottom + GAP, maxHeight: 200 - GAP - (chip.bottom + GAP) })
  })

  test('a menu wider than the region (large text at 360) is capped to the room and placed inside it (A12c review L6)', () => {
    const bounds = box(0, 56, 360, 744)
    // w-64 at a 24px root font: 384px, wider than the 352px between the region's insets.
    const placement = placeTreeMenu({ trigger: rootFoldedChip, menu: { width: 384, height: 264 }, bounds, gap: GAP, align: 'center' })
    expect(placement).toEqual({ side: 'below', left: bounds.left + GAP, top: rootFoldedChip.bottom + GAP, maxWidth: 360 - 2 * GAP })
    expect(placement!.left + placement!.maxWidth!).toBeLessThanOrEqual(bounds.right)
  })

  test('no measurable region (no layout, as in jsdom): no placement, the menu keeps its default side', () => {
    expect(placeTreeMenu({ trigger: box(0, 0, 0, 0), menu: { width: 0, height: 0 }, bounds: box(0, 0, 0, 0), gap: GAP, align: 'start' })).toBeNull()
  })
})

describe('isMenuDisplacedBy (A12c review M1)', () => {
  // A menu is placed once, at open, inside the box it measured then.
  test.each([
    ['a phone rotated, landscape to portrait', { width: 844, height: 390 }, { width: 390, height: 844 }],
    ['a window narrowed beside the docked panel', { width: 1440, height: 900 }, { width: 1024, height: 900 }],
    ['a window widened', { width: 1024, height: 900 }, { width: 1440, height: 900 }],
    ['a window made shorter (the soft keyboard opening)', { width: 390, height: 844 }, { width: 390, height: 400 }],
  ])('%s: displaced', (_change, before, after) => {
    expect(isMenuDisplacedBy(before, after)).toBe(true)
  })

  test.each([
    ['no change (the observer’s first report)', { width: 390, height: 844 }, { width: 390, height: 844 }],
    ['a sub-pixel change', { width: 390, height: 844 }, { width: 390.4, height: 843.6 }],
    ['taller only (the soft keyboard leaving as focus moves into the menu)', { width: 390, height: 400 }, { width: 390, height: 844 }],
  ])('%s: not displaced', (_change, before, after) => {
    expect(isMenuDisplacedBy(before, after)).toBe(false)
  })
})
