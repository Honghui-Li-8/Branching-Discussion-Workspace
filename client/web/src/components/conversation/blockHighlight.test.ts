/**
 * P4: which highlights are drawn as one block rather than line by line, and
 * how tall the block is. Drawing it is covered in the browser
 * (e2e/assistant-markdown-annotation.e2e.ts).
 */
import { BLOCK_MIN_LENGTH, isBlockHighlight, verticalExtent } from './blockHighlight'

describe('isBlockHighlight', () => {
  it('a phrase, a sentence, or two short lines stay line by line', () => {
    expect(isBlockHighlight('branch', ['A flat seat price'])).toBe(false)
    expect(isBlockHighlight('branch', ['x'.repeat(BLOCK_MIN_LENGTH - 1)])).toBe(false)
    expect(isBlockHighlight('branch', ['First item\n\nSecond item'])).toBe(false)
  })

  it('a long chunk is a block, even within one paragraph', () => {
    expect(isBlockHighlight('branch', ['x'.repeat(BLOCK_MIN_LENGTH)])).toBe(true)
  })

  it('three paragraphs or list items are a block, however short, in one range or several', () => {
    expect(isBlockHighlight('branch', ['Two items:\n\nFirst\nSecond'])).toBe(true)
    expect(isBlockHighlight('branch', ['One', 'Two', 'Three'])).toBe(true)
  })

  it('every branch kind can be a block; a suggestion, which has no underline, cannot', () => {
    const whole = ['x'.repeat(BLOCK_MIN_LENGTH)]
    expect(isBlockHighlight('suggestion-branch', whole)).toBe(true)
    expect(isBlockHighlight('branch-origin', whole)).toBe(true)
    expect(isBlockHighlight('suggestion', whole)).toBe(false)
  })
})

describe('verticalExtent', () => {
  it('spans the first line to the last, relative to the reply, ignoring empty rects', () => {
    const line = (top: number, width = 100) => ({ top, bottom: top + 18, width, height: 18 })
    expect(verticalExtent([line(140), line(110), line(20, 0)], 100)).toEqual({ top: 10, height: 48 })
  })

  it('is null when nothing is laid out', () => {
    expect(verticalExtent([], 0)).toBeNull()
  })
})
