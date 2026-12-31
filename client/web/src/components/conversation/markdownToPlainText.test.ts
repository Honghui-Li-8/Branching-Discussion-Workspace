import { describe, expect, test } from '@jest/globals'
import { markdownToPlainText } from './markdownToPlainText'

describe('markdownToPlainText', () => {
  test.each([
    ['bold', '1. **Workspace load** - the frontend loads', '1. Workspace load - the frontend loads'],
    ['underscore bold', '__Workspace load__ first', 'Workspace load first'],
    ['italic', 'an *open* and _shut_ case', 'an open and shut case'],
    ['bold italic', '***Both*** at once', 'Both at once'],
    ['strikethrough', '~~old~~ new', 'old new'],
    ['bold around code', '**Use `yarn dev`** first', 'Use yarn dev first'],
    ['heading', '## Summary\nText', 'Summary\nText'],
    ['bullets', '- one\n* two', '• one\n• two'],
    ['quote', '> quoted', 'quoted'],
    ['link and image', '[docs](https://example.com) ![chart](c.png)', 'docs chart'],
    ['divider', 'a\n\n---\n\nb', 'a\n\n\n\nb'],
    ['escaped marker', '\\*not italic\\*', '*not italic*'],
  ])('%s', (_name, markdown, text) => {
    expect(markdownToPlainText(markdown)).toBe(text)
  })

  test.each([
    'Plain text, with a dash - and a full stop.',
    'snake_case_name stays',
    '2 * 3 * 4 and 5*3 and 4*2',
    'an unclosed **marker',
  ])('leaves "%s" as written', (text) => {
    expect(markdownToPlainText(text)).toBe(text)
  })

  test('keeps the characters inside inline code', () => {
    expect(markdownToPlainText('call `__init__` or `a*b*c`')).toBe('call __init__ or a*b*c')
  })
})
