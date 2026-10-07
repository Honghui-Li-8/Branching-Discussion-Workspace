/**
 * @jest-environment jsdom
 *
 * A11d, q-b (owner, 2026-10-06): the composer's placeholder is a hint the
 * caller can set (later: a suggested input or follow-up), and the helper line
 * under an empty box stays. Without a hint, the placeholder is today's.
 */
import { createRef } from 'react'
import { render, screen } from '@testing-library/react'
import { ConversationComposer } from './ConversationComposer'
import { COMPOSER_TEXT } from './composerState'
import { DEFAULT_COMPOSER_HINT } from './conversationComposerConstants'
import { seriousViolations } from '../../testing/axe'

const renderComposer = (hint?: string) =>
  render(
    <ConversationComposer
      conversationModel="gpt-5"
      setConversationModel={() => {}}
      conversationInputText=""
      onConversationInputChange={() => {}}
      onInputResize={() => {}}
      onConversationKeyDown={() => {}}
      onConversationSubmit={() => {}}
      conversationInputRef={createRef<HTMLTextAreaElement>()}
      send={{ state: 'disabled', reason: COMPOSER_TEXT.empty }}
      hint={hint}
    />,
  )

describe('composer hint (A11d, q-b)', () => {
  test('a supplied hint is the placeholder, and the helper line still shows under the empty box', async () => {
    const { container } = renderComposer('What should the smallest first version include?')

    const box = screen.getByRole('textbox', { name: 'Message' })
    expect(box.getAttribute('placeholder')).toBe('What should the smallest first version include?')
    expect(screen.getByText(COMPOSER_TEXT.empty)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send', description: COMPOSER_TEXT.empty })).toBeTruthy()
    expect(await seriousViolations(container)).toHaveLength(0)
  })

  test("without a hint the placeholder is today's", () => {
    renderComposer()

    expect(DEFAULT_COMPOSER_HINT).toBe('Message...')
    expect(screen.getByRole('textbox', { name: 'Message' }).getAttribute('placeholder')).toBe(DEFAULT_COMPOSER_HINT)
    expect(screen.getByText(COMPOSER_TEXT.empty)).toBeTruthy()
  })
})
