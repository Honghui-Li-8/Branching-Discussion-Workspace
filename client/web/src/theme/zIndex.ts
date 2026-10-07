export const zIndex = {
  // A12a: at narrow the sidebar shares a grid cell with the main region's
  // content and paints above it while it is the region on screen. Under every
  // portalled layer, so its own menus and popover still open above it.
  narrowRegion: 10,
  canvasBase: 20,
  edgeLayer: 30,
  cardLayer: 40,
  inlineControls: 50,
  dropdownMenu: 60,
  popoverMenu: 70,
  conversationPanel: 80,
  sheet: 90,
  dialog: 100,
  // A13: the signed-in shell's skip link, above everything while it is focused.
  skipLink: 110,
} as const
