import type { HighlightStyle } from '@recogito/react-text-annotator'
import type { TreeStatus } from '../../types/tree'
import type { AssistantAnnotationKind } from './assistantAnnotationLogic'

/**
 * A11e (F7): the design tokens each highlight is painted with. The annotator
 * paints through a style function that needs concrete colours (it parses
 * them to apply the opacity), so the variables are read at runtime, not
 * written as `var(...)`.
 */
export const HIGHLIGHT_TOKENS = {
  /** A branch's source text, and a suggestion that became a branch. */
  branch: '--color-warning-default',
  /** The same, once that branch is merged: the merged status's own hue. */
  mergedBranch: '--color-merged-default',
  /** A saved suggestion. */
  suggestion: '--color-warning-wash',
  /** Where this branch came from, in its parent's reply (display only). */
  origin: '--color-accent-default',
} as const

/**
 * How a branch's highlight looks, whatever its colour: a soft tint and a thin
 * underline, so the text reads first. The one place to change it. The
 * stylesheet's `::before` paints the fill a second time, at 0.7.
 */
export const BRANCH_LOOK = {
  fillOpacity: 0.1,
  underlineStyle: 'solid',
  underlineThickness: 1,
  underlineOffset: 2,
} as const satisfies HighlightStyle

/**
 * A large selection is drawn as one block with a bar at its left (P4), fainter
 * than a phrase because it covers far more. The bar takes the underline's style.
 */
export const BLOCK_LOOK = { fillOpacity: 0.06, barWidth: 2 } as const

/** The lines under a block: invisible, but still there to be clicked. */
export const BLOCK_LINE_STYLE: HighlightStyle = { fillOpacity: 0 }

type HighlightToken = (typeof HIGHLIGHT_TOKENS)[keyof typeof HIGHLIGHT_TOKENS]

/**
 * The one place a branch's status picks its highlight colour. A status not
 * listed reads as an open branch.
 */
const BRANCH_STATUS_TOKENS: Partial<Record<TreeStatus, HighlightToken>> = {
  Merged: HIGHLIGHT_TOKENS.mergedBranch,
}

export const branchHighlightToken = (status: TreeStatus | undefined): HighlightToken =>
  (status && BRANCH_STATUS_TOKENS[status]) ?? HIGHLIGHT_TOKENS.branch

type HighlightColor = NonNullable<HighlightStyle['fill']>

/** Reads one CSS custom property, resolved, from an element's computed style. */
export const readCssToken =
  (element: Element) =>
  (name: string): string =>
    getComputedStyle(element).getPropertyValue(name).trim()

/**
 * The style for each annotation kind; a branch's also follows its status.
 * Tokens are read once, on first use; one that does not resolve leaves the
 * library's default colour.
 *
 * Without colour the kinds still differ by their underline: a branch is
 * underlined solid, a branch origin dashed, a suggestion not at all.
 */
export const createAnnotationHighlightStyle = (readToken: (name: string) => string) => {
  const resolved = new Map<HighlightToken, HighlightColor | undefined>()
  const color = (token: HighlightToken): HighlightColor | undefined => {
    if (!resolved.has(token)) {
      const value = readToken(token)
      resolved.set(token, value ? (value as HighlightColor) : undefined)
    }
    return resolved.get(token)
  }

  return (kind: AssistantAnnotationKind, branchStatus?: TreeStatus): HighlightStyle => {
    if (kind === 'suggestion') {
      return { fill: color(HIGHLIGHT_TOKENS.suggestion), fillOpacity: 0.25 }
    }

    if (kind === 'branch-origin') {
      const origin = color(HIGHLIGHT_TOKENS.origin)
      return {
        fill: origin,
        fillOpacity: 0.18,
        underlineStyle: 'dashed',
        underlineColor: origin,
        underlineThickness: 2,
        underlineOffset: 2,
      }
    }

    const branch = color(branchHighlightToken(branchStatus))
    return {
      ...BRANCH_LOOK,
      fill: branch,
      underlineColor: branch,
    }
  }
}
