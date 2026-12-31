---
status: accepted
---

# Reflow contract, and accessibility verification split by runtime

**The contract.** Breakpoints are Tailwind's default set — `sm` 640, `md` 768, `lg` 1024,
`xl` 1280 — with `lg` as the product's canonical boundary and 1440 as the design canvas.
200% zoom on a 1440 window leaves 720 CSS px, below `lg`; that narrow state exists whether or
not it is designed, so it is in scope. There is **no page-level horizontal scrolling** at any
supported width. **The verification.** No single runtime can check the whole contract:
jsdom has no layout engine. So `jest-axe` runs in the unit suite for structure (accessible
names, ARIA validity, landmarks, heading order) at a **serious/critical** threshold, and a
Playwright harness measures overflow at seven widths at a height of 900 — the five breakpoint
widths (640, 768, 1024, 1280 and the 1440 design canvas), 390 (a **verification width** added
2026-09-22 by A10, not a breakpoint token; the Tailwind set above is unchanged) and the 720
zoom equivalent — and at four more supported sizes: 360 × 800 (the narrowest phone), 720 × 450
(200% zoom on a 1440 × 900 window at its real height), 844 × 390 (a phone in landscape) and
1920 × 1080 (wide desktop). Contrast and target size remain manual. **Amended 2026-12-30**: the
signed-in states run at five of these eleven sizes (below).

## Amendment, 2026-12-30: which states run at which sizes

The contract above is unchanged. The matrix ran every state at all eleven sizes, 583 of the
suite's 858 tests, and most of them repeated a layout another size had already measured.

| States | Sizes | Tests |
|---|---|---|
| Public pages (13) | all eleven, one load resized through them | one per state |
| Signed-in states (38) | 360 × 800, 720 × 450, 844 × 390, 1024 × 900, 1440 × 900 | one per size |
| Inline rename (2, focus and saving, not layout) | 360 × 800, 1440 × 900 | one per size |

**Why these.** The signed-in shell has one viewport breakpoint, `lg`. Its other width rules follow
a container: the conversation header shows the conclusion from 32rem (hidden at 360, shown at
720), and a docked panel is capped to leave the tree a card column (capped at 1024, at its default
from about 1200). The five sizes cover both sides of each, and the two shortest heights. The public
pages also change at `md` and `xl`, so they keep every size; their layout is CSS alone, so a
resized page lays out as a freshly loaded one.

**Evidence.** Six size defects were found by the full matrix and fixed. Four were found in these
states, and each failed at one or more of the kept sizes; the other two, a soft keyboard at
844 × 200, have tests of their own. Faults seeded at 360, 720 × 450, 844 × 390, 768, 1024 and
1280, and in rename focus, all turned the trimmed suite red.

**What is given up.** A signed-in fault that shows only at 390, 640, 768, 1280 or 1920, or at 720
with a tall window: text that wraps badly at one in-between width, for example. Narrow-region and
touch cases still run at 390 × 844. If a signed-in style starts to use another breakpoint, add its
size to `SIGNED_IN_SIZES` (`client/web/e2e/support/reflow.ts`); nothing checks that automatically.

**320 px.** WCAG 1.4.10 defines reflow at 320 CSS px, below the narrowest size here. The five
public routes, and five signed-in screens (the workspace list, the tree, a conversation, a merge
proposal and the guide), also run at 320 × 800. That checks the main screens, not every state.

## Consequences

- Every harness ships with seeded violations that assert it can go red. A check that has
  never failed is not evidence — this repository was handed convincing false green twice
  before that rule was written.
- Playwright was originally kept out of CI (the jsdom gate ran there "at no cost", a browser
  on every push was judged a tax). **Reversed 2026-09-06**: five e2e specs sat broken on
  `main` unnoticed and masked a shipped product bug. Both harnesses now run as required
  tasks of `yarn test`.
- The reflow harness originally navigated only the unauthenticated route, so the signed-in
  workspace shell was measured at zero widths. A06 retargeted it (a route table shared with the
  router, authentication by request interception); A10 added the populated signed-in state and
  the 390 verification width, so both shell states are measured at seven widths. A11a gave the
  populated state a per-procedure fixture map and a branch node open, so the tree and
  conversation chrome are measured at every width (since 2026-12-30, every signed-in size) — in the shell's own scrolling and labelled
  regions as well as the document, because the signed-in shell clips at the viewport and the
  document alone can never widen there.
