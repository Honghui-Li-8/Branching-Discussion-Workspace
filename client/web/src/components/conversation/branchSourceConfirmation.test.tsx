/**
 * @jest-environment jsdom
 *
 * A11e final review H1, over the real `AssistantMessageAnnotationWrapper`: when
 * a saved suggestion whose branch may have been written can be removed again.
 * The annotation packages are ESM-only, so they are stubbed with the one thing
 * these tests need, a menu open on the suggestion; the menu, the queries and
 * the mutation are real. Drawing and selecting highlights is covered in the
 * browser (e2e/assistant-markdown-annotation.e2e.ts).
 */
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'

import { AssistantMessageAnnotationWrapper } from './AssistantMessageAnnotations'
import { resetFollowupDrafts } from './followupDrafts'
import { renderWithProviders } from '../../testing/renderWithProviders'
import { trpcFetch } from '../../testing/trpcFetch'

const MESSAGE_ID = '11111111-1111-4111-8111-111111111111'
const SUGGESTION_ID = '22222222-2222-4222-8222-222222222222'
const QUOTE = 'Annual plans convert better'

const mockAnnotation = {
  id: SUGGESTION_ID,
  bodies: [],
  properties: { kind: 'suggestion' },
  target: { annotation: SUGGESTION_ID, selector: [{ quote: QUOTE, start: 0, end: QUOTE.length }] },
}

// Virtual: Jest's CommonJS resolver cannot find the ESM-only Recogito packages.
jest.mock(
  '@annotorious/react',
  () => {
    const annotator = {
      element: document.createElement('div'),
      on: () => {},
      off: () => {},
      setAnnotations: () => {},
      cancelSelected: () => {},
      state: {
        store: { all: () => [mockAnnotation], getAnnotation: () => mockAnnotation },
        selection: { isSelected: () => true },
      },
    }
    return {
      Annotorious: ({ children }: { children: ReactNode }) => <>{children}</>,
      useAnnotator: () => annotator,
      useAnnotations: () => [],
      useSelection: () => ({ selected: [] }),
    }
  },
  { virtual: true },
)
jest.mock(
  '@recogito/react-text-annotator',
  () => ({
    TextAnnotator: ({ children }: { children: ReactNode }) => <>{children}</>,
    TextAnnotationPopup: ({ popup }: { popup: (props: { annotation: unknown }) => ReactNode }) => (
      <>{popup({ annotation: mockAnnotation })}</>
    ),
    UserSelectAction: {},
    W3CTextFormat: () => ({}),
  }),
  { virtual: true },
)
jest.mock('@recogito/text-annotator', () => ({ NOT_ANNOTATABLE_SELECTOR: '.not-annotatable' }), { virtual: true })

const savedRow = (kind: 'suggestion' | 'suggestion-branch') => ({
  id: SUGGESTION_ID,
  messageId: MESSAGE_ID,
  kind,
  quote: QUOTE,
  selectorJson: { selector: [{ quote: QUOTE, start: 0, end: QUOTE.length }] },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})

const removeHighlight = () => screen.queryByRole('button', { name: 'Remove highlight' })

const annotationsQuery = (queryClient: QueryClient) => {
  const query = queryClient
    .getQueryCache()
    .getAll()
    .find(({ queryKey }) => JSON.stringify(queryKey).includes('messageAnnotationsByMessage'))
  if (!query) throw new Error('no annotations query')
  return query
}

/** Loads the reply, then branches from the suggestion with the network down, refetch included. */
const branchDuringOutage = async () => {
  const server = { down: false, kind: 'suggestion' as 'suggestion' | 'suggestion-branch' }
  const answer = trpcFetch({ messageAnnotationsByMessage: () => [savedRow(server.kind)] })
  const ui = (
    <AssistantMessageAnnotationWrapper messageId={MESSAGE_ID}>
      <p>{QUOTE}</p>
    </AssistantMessageAnnotationWrapper>
  )
  const { queryClient, rerender } = renderWithProviders(ui, {
    authStatus: 'authenticated',
    fetchImpl: (input, init) => (server.down ? Promise.reject(new TypeError('Failed to fetch')) : answer(input, init)),
  })
  await waitFor(() => expect(removeHighlight()).not.toBeNull())

  server.down = true
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Why?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Branch' }))
  await waitFor(() => expect(annotationsQuery(queryClient).state.status).toBe('error'))
  expect(removeHighlight()).toBeNull()

  const load = () => act(() => queryClient.refetchQueries({ queryKey: annotationsQuery(queryClient).queryKey }))
  return { server, queryClient, load, ui, rerender }
}

describe('a suggestion whose branch may have been written', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    resetFollowupDrafts()
    jest.restoreAllMocks()
  })

  it('can be removed again once a later load says it is still a suggestion', async () => {
    const { server, load } = await branchDuringOutage()

    await load()
    expect(removeHighlight()).toBeNull()

    server.down = false
    await load()
    await waitFor(() => expect(removeHighlight()).not.toBeNull())
  })

  it('can be removed again when the later load comes with the reply opened anew', async () => {
    const { server, ui, rerender } = await branchDuringOutage()
    rerender(<p>Elsewhere</p>)
    server.down = false
    rerender(ui)
    await waitFor(() => expect(removeHighlight()).not.toBeNull())
  })

  it('stays unremovable when the later load says the branch took it', async () => {
    const { server, queryClient, load } = await branchDuringOutage()
    server.down = false
    server.kind = 'suggestion-branch'
    await load()
    expect(annotationsQuery(queryClient).state.status).toBe('success')
    expect(removeHighlight()).toBeNull()
  })

  it('a list written to the cache without a load does not confirm it', async () => {
    const { queryClient } = await branchDuringOutage()
    act(() => {
      queryClient.setQueryData(annotationsQuery(queryClient).queryKey, [{ ...savedRow('suggestion'), updatedAt: 'later' }])
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(annotationsQuery(queryClient).state.status).toBe('success')
    expect(removeHighlight()).toBeNull()
  })
})
