import type { AssistantAnnotationKind } from './assistantAnnotationLogic'

/** Text this long, about three lines of the panel, is a chunk rather than a phrase. */
export const BLOCK_MIN_LENGTH = 160
/** So is text over this many paragraphs, list items or code lines, however short. */
export const BLOCK_MIN_LINES = 3

/**
 * Whether a highlight is drawn as one block instead of line by line (P4): a
 * branch from a whole reply, or from a large part of one, underlined every
 * line. Decided from the text, not the layout, so it is the same at every
 * width. A saved suggestion has no underline, so it stays line by line.
 */
export const isBlockHighlight = (kind: AssistantAnnotationKind, quotes: readonly string[]): boolean => {
  if (kind === 'suggestion') {
    return false
  }
  const lines = quotes
    .flatMap((quote) => quote.split('\n'))
    .map((line) => line.trim())
    .filter(Boolean)
  const length = lines.reduce((total, line) => total + line.length, 0)
  return lines.length >= BLOCK_MIN_LINES || length >= BLOCK_MIN_LENGTH
}

export type VerticalExtent = { top: number; height: number }

/** From the top of the first line to the bottom of the last, relative to `originTop`; null with nothing drawn. */
export const verticalExtent = (
  rects: ReadonlyArray<Pick<DOMRect, 'top' | 'bottom' | 'width' | 'height'>>,
  originTop: number,
): VerticalExtent | null => {
  const drawn = rects.filter(({ width, height }) => width > 0 && height > 0)
  if (drawn.length === 0) {
    return null
  }
  const top = Math.min(...drawn.map((rect) => rect.top))
  const bottom = Math.max(...drawn.map((rect) => rect.bottom))
  return { top: top - originTop, height: bottom - top }
}
