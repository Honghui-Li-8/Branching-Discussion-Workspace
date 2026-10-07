/**
 * A11d (P3.1) — the dense-rank heading mapping as a pure function. Rendering
 * is covered in the browser (`e2e/assistant-markdown-rendering.e2e.ts`):
 * `react-markdown` is ESM-only, so the jest seams stub `ModelMarkdown`.
 */
import { markdownHeadingLevels, usedHeadingLevels } from './markdownHeadingLevels'

/** The rendered level of each heading level the source uses. */
const renderedLevels = (source: string) => {
  const levels = markdownHeadingLevels(source)
  return usedHeadingLevels(source).map((level) => [level, levels[level]])
}

describe('markdownHeadingLevels', () => {
  it('a reply whose top heading is # renders it as h3, each next level one deeper, capped at h6', () => {
    const source = '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six'

    expect(renderedLevels(source)).toEqual([
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 6],
      [5, 6],
      [6, 6],
    ])
  })

  it('a reply that starts at ## (the usual model output) renders ##, ###, #### as h3, h4, h5', () => {
    const source = '## Overview\n\nText.\n\n### Detail\n\nMore.\n\n#### Fine print'

    expect(renderedLevels(source)).toEqual([
      [2, 3],
      [3, 4],
      [4, 5],
    ])
  })

  it('a skipped level in the source does not skip in the page: ## then #### render as h3, h4', () => {
    const source = '## Pricing\n\nAnnual plans.\n\n#### Annual\n\nCommit for a year.'

    expect(renderedLevels(source)).toEqual([
      [2, 3],
      [4, 4],
    ])
  })

  it('ignores a # inside fenced code, with backticks or tildes, until the fence closes', () => {
    const source = [
      '## Setup',
      '',
      '```bash',
      '# install the CLI',
      '```',
      '',
      '~~~~',
      '# still code',
      '~~~',
      '# still code: a shorter fence does not close',
      '~~~~',
      '',
      '### Run',
    ].join('\n')

    expect(usedHeadingLevels(source)).toEqual([2, 3])
    expect(renderedLevels(source)).toEqual([
      [2, 3],
      [3, 4],
    ])
  })

  // Review F8: a counted comment would push the real ## down and skip a level.
  it('ignores a # inside a fence opened on a list-item or quote line', () => {
    const listed = ['- Install:', '- ```bash', '  # install the CLI', '  ```', '', '## Run'].join('\n')
    const quoted = ['> ```', '> # a comment', '> ```', '', '## Run'].join('\n')

    expect(usedHeadingLevels(listed)).toEqual([2])
    expect(usedHeadingLevels(quoted)).toEqual([2])
    expect(renderedLevels(listed)).toEqual([[2, 3]])
  })

  it('counts only real ATX headings: a space or the line end after the #s, at most three spaces before', () => {
    const source = '#hashtag\n\n    # indented code\n\n#5 is a number\n\n   ## Real\n\n###'

    expect(usedHeadingLevels(source)).toEqual([2, 3])
  })

  it('counts headings in block quotes and list items, and setext headings under a paragraph', () => {
    expect(usedHeadingLevels('> ### Quoted\n\n- #### Listed')).toEqual([3, 4])
    expect(usedHeadingLevels('Title\n=====\n\nSection\n-------')).toEqual([1, 2])
    // A rule after a blank line or under a list item is a thematic break, not a heading.
    expect(usedHeadingLevels('Text.\n\n---\n\n- item\n---')).toEqual([])
  })

  it('a reply with no headings maps every level in order from h3', () => {
    expect(markdownHeadingLevels('Just a paragraph.')).toEqual({ 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 })
  })

  it('a level the scan did not see sits under the used levels above it, never above the top', () => {
    // ## and #### are used; an unseen ### lands where #### does, # at the top.
    expect(markdownHeadingLevels('## A\n\n#### B')).toEqual({ 1: 3, 2: 3, 3: 4, 4: 4, 5: 5, 6: 5 })
  })
})
