/**
 * A11e (F7): the annotation layer's colours come from design tokens. The
 * annotator paints highlights through a style function that needs concrete
 * colours, so the token variables are read at runtime; the three kinds also
 * differ without colour, by their underline.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { BARS, composite, contrastRatio, parseTheme, resolveColour } from '../../testing/contrast'
import { BRANCH_LOOK, branchHighlightToken, createAnnotationHighlightStyle, HIGHLIGHT_TOKENS } from './annotationHighlightStyle'

const TOKEN_VALUES: Record<string, string> = {
  '--color-warning-default': '#f59e0b',
  '--color-merged-default': '#a855f7',
  '--color-warning-wash': '#fde68a',
  '--color-accent-default': '#008ca8',
}

const fakeReader = () => {
  const read = jest.fn((name: string) => TOKEN_VALUES[name] ?? '')
  return { read, styleFor: createAnnotationHighlightStyle(read) }
}

describe('annotation highlight style (A11e, F7)', () => {
  it('each kind is painted with its token: branch and suggestion amber, origin teal', () => {
    const { styleFor } = fakeReader()

    expect(styleFor('branch')).toMatchObject({ fill: '#f59e0b', underlineColor: '#f59e0b' })
    expect(styleFor('suggestion-branch')).toMatchObject({ fill: '#f59e0b', underlineColor: '#f59e0b' })
    expect(styleFor('suggestion')).toMatchObject({ fill: '#fde68a' })
    expect(styleFor('branch-origin')).toMatchObject({ fill: '#008ca8', underlineColor: '#008ca8' })
  })

  it('a merged branch takes the merged colour; every other status, and none, reads as open', () => {
    expect(branchHighlightToken('Merged')).toBe('--color-merged-default')
    for (const status of ['Open', 'Exploring', 'Needs Approval', 'Approved', 'Deferred', 'Closed', undefined] as const) {
      expect(branchHighlightToken(status)).toBe('--color-warning-default')
    }

    const { styleFor } = fakeReader()
    for (const kind of ['branch', 'suggestion-branch'] as const) {
      expect(styleFor(kind, 'Merged')).toMatchObject({ fill: '#a855f7', underlineColor: '#a855f7' })
      // Only the colour follows the status.
      expect({ ...styleFor(kind, 'Merged'), fill: '', underlineColor: '' }).toEqual({
        ...styleFor(kind, 'Open'),
        fill: '',
        underlineColor: '',
      })
    }
  })

  it('a suggestion and a branch origin do not follow a status', () => {
    const { styleFor } = fakeReader()
    expect(styleFor('suggestion', 'Merged')).toEqual(styleFor('suggestion'))
    expect(styleFor('branch-origin', 'Merged')).toEqual(styleFor('branch-origin'))
  })

  it('the kinds differ without colour: a branch is underlined solid, an origin dashed, a suggestion not at all', () => {
    const { styleFor } = fakeReader()

    expect(styleFor('branch').underlineStyle).toBe('solid')
    expect(styleFor('branch-origin').underlineStyle).toBe('dashed')
    expect(styleFor('suggestion').underlineStyle).toBeUndefined()
  })

  it('reads each token once, however many highlights are painted', () => {
    const { read, styleFor } = fakeReader()
    for (let i = 0; i < 5; i += 1) {
      styleFor('branch')
      styleFor('branch', 'Merged')
      styleFor('suggestion')
      styleFor('branch-origin')
    }
    expect(read.mock.calls.map(([name]) => name).sort()).toEqual(Object.values(HIGHLIGHT_TOKENS).sort())
  })

  it('a token that does not resolve leaves the library default, never a hard-coded colour', () => {
    const styleFor = createAnnotationHighlightStyle(() => '')
    expect(styleFor('branch').fill).toBeUndefined()
    expect(styleFor('branch').underlineColor).toBeUndefined()
    expect(styleFor('branch').underlineStyle).toBe('solid')
  })

  it('every token it reads is defined in the stylesheet', () => {
    const css = readFileSync(join(__dirname, '../../index.css'), 'utf8')
    for (const token of Object.values(HIGHLIGHT_TOKENS)) {
      expect(css).toMatch(new RegExp(`^\\s*${token}:\\s*\\S`, 'm'))
    }
  })

  it.each(['branch', 'mergedBranch'] as const)('body text on the %s tint clears WCAG AA', (name) => {
    const css = readFileSync(join(__dirname, '../../index.css'), 'utf8')
    const theme = parseTheme(css, '')
    const hue = resolveColour(theme, HIGHLIGHT_TOKENS[name].replace('--color-', ''))
    // The fill, then the stylesheet's ::before copy of it at 0.7.
    const once = composite(hue, BRANCH_LOOK.fillOpacity, resolveColour(theme, 'bg-default'))
    const tint = composite(hue, BRANCH_LOOK.fillOpacity * 0.7, once)
    for (const text of ['text-default', 'text-secondary']) {
      expect(contrastRatio(resolveColour(theme, text), tint)).toBeGreaterThanOrEqual(BARS.text)
    }
  })

  // On the page, and on the inherited history's surface.
  it.each(
    (['branch', 'mergedBranch'] as const).flatMap((name) =>
      (['bg-default', 'bg-subtle'] as const).map((surface) => ({ name, surface })),
    ),
  )('a link on the $name tint over $surface clears WCAG AA', ({ name, surface }) => {
    const theme = parseTheme(readFileSync(join(__dirname, '../../index.css'), 'utf8'), '')
    const hue = resolveColour(theme, HIGHLIGHT_TOKENS[name].replace('--color-', ''))
    const once = composite(hue, BRANCH_LOOK.fillOpacity, resolveColour(theme, surface))
    const tint = composite(hue, BRANCH_LOOK.fillOpacity * 0.7, once)
    expect(contrastRatio(resolveColour(theme, 'text-link-on-highlight'), tint)).toBeGreaterThanOrEqual(BARS.text)
  })

  it('no hex colour is left in the annotation layer or the follow-up menu', () => {
    const stripComments = (source: string) =>
      source.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const file of ['AssistantMessageAnnotations.tsx', 'AssistantSelectionMenu.tsx', 'BranchOriginPopup.tsx', 'BlockHighlights.tsx', 'annotationHighlightStyle.ts']) {
      const code = stripComments(readFileSync(join(__dirname, file), 'utf8'))
      expect({ file, hex: code.match(/#[0-9a-f]{3,8}\b/gi) ?? [] }).toEqual({ file, hex: [] })
    }
  })
})
