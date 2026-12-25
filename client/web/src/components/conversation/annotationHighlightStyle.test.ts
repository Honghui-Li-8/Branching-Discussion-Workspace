/**
 * A11e (F7): the annotation layer's colours come from design tokens. The
 * annotator paints highlights through a style function that needs concrete
 * colours, so the token variables are read at runtime; the three kinds also
 * differ without colour, by their underline.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createAnnotationHighlightStyle, HIGHLIGHT_TOKENS } from './annotationHighlightStyle'

const TOKEN_VALUES: Record<string, string> = {
  '--color-warning-default': '#f59e0b',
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

  it('no hex colour is left in the annotation layer or the follow-up menu', () => {
    const stripComments = (source: string) =>
      source.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    for (const file of ['AssistantMessageAnnotations.tsx', 'AssistantSelectionMenu.tsx', 'BranchOriginPopup.tsx', 'annotationHighlightStyle.ts']) {
      const code = stripComments(readFileSync(join(__dirname, file), 'utf8'))
      expect({ file, hex: code.match(/#[0-9a-f]{3,8}\b/gi) ?? [] }).toEqual({ file, hex: [] })
    }
  })
})
