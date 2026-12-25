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
1920 × 1080 (wide desktop). Contrast and target size remain manual.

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
  conversation chrome are measured at every width — in the shell's own scrolling and labelled
  regions as well as the document, because the signed-in shell clips at the viewport and the
  document alone can never widen there.
