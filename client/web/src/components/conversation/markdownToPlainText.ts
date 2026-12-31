/** Stands in for text that must survive the rules below untouched (private-use characters). */
const HELD = /\uE000(\d+)\uE001/g

/**
 * Markdown as one-glance text, for an excerpt too small to render it in: the
 * panel header clamps to three lines and repeats the text in a `title`
 * attribute, where `ModelMarkdown`'s headings, lists and links do not fit.
 * Drops the common markers and keeps the words; it is not a full parser.
 */
export const markdownToPlainText = (markdown: string): string => {
  const held: string[] = []
  const hold = (text: string) => `\uE000${held.push(text) - 1}\uE001`

  return (
    markdown
      // Inline code and escaped characters are literal: `__init__` keeps its underscores.
      .replace(/(`+)([^`]+)\1/g, (_match, _ticks, code: string) => hold(code.trim()))
      .replace(/\\([\\`*_~#>[\]()+.!|-])/g, (_match, character: string) => hold(character))
      .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')
      .replace(/^[ \t]*(?:>[ \t]?)+/gm, '')
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
      .replace(/^[ \t]*[-*+][ \t]+/gm, '• ')
      .replace(/!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, '$1')
      .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1')
      .replace(/(^|\W)__(\S(?:.*?\S)?)__(?!\w)/gm, '$1$2')
      // A lone marker counts only at a word's edge, so `5*3`, `2 * 3` and `snake_case` stay as written.
      .replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/gm, '$1$2')
      .replace(/(^|\W)_([^\s_](?:.*?\S)?)_(?!\w)/gm, '$1$2')
      .replace(/~~(\S(?:.*?\S)?)~~/g, '$1')
      .replace(HELD, (_match, index: string) => held[Number(index)])
  )
}
