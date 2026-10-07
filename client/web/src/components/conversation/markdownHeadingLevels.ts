/**
 * A11d (P3.1; A-T3e §4) — the heading level each Markdown heading in a reply
 * renders at. A reply sits under the conversation panel's title (an `h2`), so
 * its own top heading must not outrank it, and its levels must never skip.
 *
 * The rule is a dense rank from `h3`: the reply's highest heading level used
 * renders as `h3`, each deeper level actually used renders one level deeper,
 * capped at `h6`. So `##`/`###`/`####` render as `h3`/`h4`/`h5`, and `##` then
 * `####` (a skip in the source) as `h3`/`h4`. Visual size comes from the type
 * scale by rank, not from the level.
 *
 * A pure function over the source, because `react-markdown` is ESM-only and
 * the jest seams stub `ModelMarkdown`; rendering is covered in the browser
 * (`e2e/assistant-markdown-rendering.e2e.ts`).
 */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6

/** Where a reply's top heading lands: one level under the panel's `h2`. */
export const TOP_REPLY_HEADING_LEVEL = 3
const DEEPEST_HEADING_LEVEL = 6
const SOURCE_LEVELS: readonly HeadingLevel[] = [1, 2, 3, 4, 5, 6]

// An ATX heading, also inside block quotes and list items: up to three spaces,
// then one to six `#`, then a space, a tab or the end of the line.
const CONTAINER_PREFIX = String.raw`^(?: {0,3}>[ \t]?)*(?:[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)?`
const ATX_HEADING = new RegExp(`${CONTAINER_PREFIX} {0,3}(#{1,6})(?:[ \\t]|$)`)
// A setext underline under a paragraph line: `===` is level 1, `---` level 2.
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/
// Lines a setext underline cannot belong to: blank, a list item, a quote, a table row.
const NOT_A_PARAGRAPH = /^\s*$|^\s*(?:[-*+]|\d{1,9}[.)])\s|^\s*>|^\s*\|/
// A code fence, also opened or closed inside block quotes and list items
// (review F8). Looser than CommonMark on indentation on purpose: reading too
// much as code can only under-count headings, which never skips a level.
const FENCE = /^(?: {0,3}>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})/

/** The heading levels a Markdown source uses, outside fenced code, sorted and unique. */
export const usedHeadingLevels = (source: string): HeadingLevel[] => {
  const used = new Set<HeadingLevel>()
  let openFence: string | null = null
  let previous = ''

  for (const line of source.split(/\r?\n/)) {
    const fence = FENCE.exec(line)?.[1]
    if (openFence) {
      if (fence && fence[0] === openFence[0] && fence.length >= openFence.length) openFence = null
      previous = ''
      continue
    }
    if (fence) {
      openFence = fence
      previous = ''
      continue
    }

    const atx = ATX_HEADING.exec(line)?.[1]
    if (atx) {
      used.add(atx.length as HeadingLevel)
      previous = ''
      continue
    }

    const underline = SETEXT_UNDERLINE.exec(line)?.[1]
    if (underline && previous && !NOT_A_PARAGRAPH.test(previous)) {
      used.add(underline[0] === '=' ? 1 : 2)
      previous = ''
      continue
    }

    previous = line
  }

  return SOURCE_LEVELS.filter((level) => used.has(level))
}

/**
 * The rendered level for every source level, by dense rank from `h3`, capped
 * at `h6`. A level the scan did not see (a construct it does not parse) still
 * gets a level that keeps the order: one under the used levels above it.
 */
export const markdownHeadingLevels = (source: string): Record<HeadingLevel, HeadingLevel> => {
  const used = usedHeadingLevels(source)
  const rendered = (level: HeadingLevel): HeadingLevel => {
    const rank = used.filter((usedLevel) => usedLevel < level).length
    return Math.min(TOP_REPLY_HEADING_LEVEL + rank, DEEPEST_HEADING_LEVEL) as HeadingLevel
  }
  return {
    1: rendered(1),
    2: rendered(2),
    3: rendered(3),
    4: rendered(4),
    5: rendered(5),
    6: rendered(6),
  }
}
