# Web Client

This package contains the React + Vite frontend for Trellis (a branching discussion workspace).

Its main responsibilities are:

- Workspace sync and app-shell state
- Tree hydration, layout, and navigation
- Node-scoped conversation UI
- Assistant text selection and branch UX
- SSE-driven conversation updates on the client side

For project overview, local setup, and shared architecture notes, see the root `README.md`.

## UI conventions

The UI is built on a two-layer token system in `src/index.css`: palette primitives
(`--color-gray-700`, `--text-sm`) sit underneath semantic roles (`--color-accent-default`,
`--text-label`) that components actually reference. Components name the *role*, so a palette
change lands everywhere at once. Tailwind v4 is configured CSS-first — there is no
`tailwind.config.*`; the tokens live in an `@theme static` block.

### Typography

Seven semantic roles, applied as ordinary Tailwind classes (`text-body`, `text-caption`):

| Role | Size | Use |
|---|---|---|
| `hero` | 36px | Landing hero title — once per product |
| `display` | 30px | Section titles on public pages |
| `title` | 20px | Page and panel titles |
| `heading` | 18px | Section headings within a surface |
| `body` | 16px | Prose and message content |
| `label` | 14px | Buttons, menu items, form labels — the workhorse |
| `caption` | 12px | Timestamps, metadata, helper text |

Each role aliases **both** the font size and its paired line height. Tailwind treats those as
one unit, so a role that aliases only the size silently drops its leading. Add both when you
add a role.

`--container-prose` (65ch) and `--container-narrow` (45ch) cap line length for prose.

Spacing has no token layer on purpose: the design source's spacing values all resolve through
Tailwind's default 4px grid, so a parallel set would only duplicate what Tailwind computes.

### Sizing

Do not pin a width or height in px. A pinned dimension stops a component from adapting to its
container, which is what makes container queries expensive to adopt later. Use a spacing-scale
step (`w-64`), a relative unit (`w-full`, `min-w-0`), or a semantic max-width instead.

`min-*` and `max-*` are constraints rather than pins and are allowed. px stays correct inside
shadows, blurs, and hairline borders.

ESLint enforces this at `error`.

### Landing visual

The landing hero shows a screenshot of the seeded intro workspace, not an illustration.
`public/landing/intro-workspace-tree.png` is produced by `yarn workspace web capture:landing-visual`
(Playwright against the local dev servers with the auth bypass configured; set
`LANDING_CAPTURE_URL` if Vite is not on :5173). Re-run it whenever the tree or its cards are
restyled and review the new image like code. CI never runs it — there is no API there.

### Brand assets

`public/favicon.svg` is the Trellis mark (the Figma "Brand Mark": teal-tint disc, teal branch
glyph). `yarn workspace web render:brand-assets` renders the PNG derivatives — the apple-touch and
manifest icons and the 1200×630 Open Graph card — from that SVG and the palette, via Playwright.
Re-run it after changing the mark, the palette or the descriptor, and review the PNGs like code.

### Accessibility

The target is WCAG 2.2 AA. These harnesses cover different parts of it, and none covers
everything:

| Harness | Runs | Covers |
|---|---|---|
| `src/components/ui/accessibility.test.tsx`, `src/App.a11y.test.tsx`, `src/components/public/PublicShell.test.tsx` (jest-axe) | `yarn test:unit`, and CI | Accessible names, ARIA validity, landmarks, heading order — over the ui primitives and every public route composition |
| `src/components/ui/ui-coverage.test.tsx`, `ui-keyboard.test.tsx`, `contrast.test.ts` (jest, jest-axe) | `yarn test:unit`, and CI | Every ui module: a required a11y fixture, open states opened and scanned; a keyboard contract; WCAG contrast arithmetic over every text/background token pair it paints; non-text pairs declared |
| `e2e/a11y-reflow.e2e.ts` (Playwright) | `yarn test:e2e`, and CI via `yarn test` | No page-level horizontal overflow at sm/md/lg/xl/1440 and at 720px (the 200%-zoom equivalent) — over every public route (driven from `src/routePaths.ts`, sheet menu open below `lg`) and the signed-in workspace shell (auth and workspace-list requests intercepted, since CI runs no API); plus the cross-route section deep-link scroll-and-focus case |
| `e2e/support/axe.ts` (Playwright, opt-in) | `A13_BROWSER_AXE=1 yarn test:e2e` only; not in CI | Browser axe over the reflow, narrow-region and sweep cases' states at 390 and 1440, contrast as rendered included. Writes JSON lines (`A13_BROWSER_AXE_DIR`, default `test-results/`, which Playwright clears at each run start); asserts nothing |

**The root `axe-core` is the wrong one.** `node_modules/axe-core` is 3.5.6, hoisted from
`@types/jest-axe`; it predates CSS Color 4 and reports "NaN" contrast on Tailwind v4 colours.
jest-axe's own copy (4.12.1) is the one to use; `e2e/support/axe.ts` resolves it from
jest-axe's directory and refuses any other version.

jsdom has no layout engine, so **contrast as rendered, target size, and reflow cannot be checked
in the unit suite** — they are verified manually or in the Playwright harness. Contrast of token
pairs is checked by arithmetic (`contrast.test.ts`). Treat a green unit run as evidence about
structure and token contrast only.

Each harness ships with seeded failing cases that assert the harness itself can fail. Keep
them. They exist because a check that cannot go red is not evidence.

Conventions worth knowing before building a surface:

- One `<main>` per page. A skip link to it, visible on focus. One `<h1>` per page.
- Focus rings are `ring-2 ring-offset-2`. The offset is required — several components set
  `outline-none`, so the ring is the only indicator, and without the offset it disappears
  against accent and destructive fills.
- Icon-only controls take their accessible name from the icon mapping in `src/lib/icons.ts`.
- Errors announce `assertive`; state changes `polite`; streamed tokens stay silent.
- Any motion that is the sole carrier of a state needs a non-animated equivalent.
