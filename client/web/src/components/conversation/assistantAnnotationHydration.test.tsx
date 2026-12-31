/**
 * @jest-environment jsdom
 *
 * A12a M2 — a reply's annotations answer that arrives while its follow-up
 * menu is open must not close the menu. The annotation layer is ESM-only and
 * stubbed in every jsdom seam, so this drives the hydration hook against a
 * stand-in annotator that keeps the one rule of @annotorious/core the race
 * turns on: `setAnnotations(list, true)` clears the store, and the selection
 * drops every annotation the store deleted (core's store `bulkAddAnnotations`
 * with replace, and the selection's observer on deletions). The press itself
 * and the menu staying open are checked in the browser by
 * e2e/assistant-markdown-annotation.e2e.ts ("a late annotations answer").
 */
import { renderHook } from '@testing-library/react'

import { useAnnotationHydration, type HydratableAnnotator } from './assistantAnnotationHydration'

type Annotation = { id: string }

const createAnnotator = () => {
  const store = new Map<string, Annotation>()
  const selection = { selected: [] as { id: string }[] }
  const annotator: HydratableAnnotator<Annotation> = {
    setAnnotations: jest.fn((annotations: Annotation[], replace = true) => {
      if (replace) {
        const deleted = new Set(store.keys())
        store.clear()
        selection.selected = selection.selected.filter(({ id }) => !deleted.has(id))
      }
      annotations.forEach((annotation) => store.set(annotation.id, annotation))
    }),
  }
  return {
    annotator,
    ids: () => [...store.keys()],
    selectedIds: () => selection.selected.map(({ id }) => id),
    /** What "Branch from this reply" (or the end of a drag) does: add a client annotation and select it. */
    addAndSelect: (annotation: Annotation) => {
      store.set(annotation.id, annotation)
      selection.selected = [{ id: annotation.id }]
    },
    /** What dismissing the menu does with an unsaved selection. */
    removeAndClear: (id: string) => {
      store.delete(id)
      selection.selected = []
    },
  }
}

const SERVER = { id: 'server-1' }
const SERVER_LATER = { id: 'server-2' }
const TEMPORARY = { id: 'whole-reply-1' }

type Props = { initialAnnotations: Annotation[]; selectionActive: boolean; suspend?: boolean }

const renderHydration = (fake: ReturnType<typeof createAnnotator>) =>
  renderHook(
    ({ initialAnnotations, selectionActive, suspend = false }: Props) =>
      useAnnotationHydration({ annotator: fake.annotator, initialAnnotations, suspend, selectionActive }),
    { initialProps: { initialAnnotations: [], selectionActive: false } as Props },
  )

describe('annotation hydration and a live selection (A12a M2)', () => {
  test('an answer that arrives after "Branch from this reply" keeps the temporary annotation selected', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)

    fake.addAndSelect(TEMPORARY)
    hook.rerender({ initialAnnotations: [], selectionActive: true })
    hook.rerender({ initialAnnotations: [SERVER], selectionActive: true })

    expect(fake.ids()).toContain(TEMPORARY.id)
    expect(fake.selectedIds()).toEqual([TEMPORARY.id])
  })

  test('the held answer is applied once the selection clears', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)
    fake.addAndSelect(TEMPORARY)
    hook.rerender({ initialAnnotations: [SERVER], selectionActive: true })

    fake.removeAndClear(TEMPORARY.id)
    hook.rerender({ initialAnnotations: [SERVER], selectionActive: false })

    expect(fake.ids()).toEqual([SERVER.id])
  })

  test('with nothing selected, each answer replaces what the annotator holds', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)

    hook.rerender({ initialAnnotations: [SERVER], selectionActive: false })
    expect(fake.ids()).toEqual([SERVER.id])

    hook.rerender({ initialAnnotations: [SERVER_LATER], selectionActive: false })
    expect(fake.ids()).toEqual([SERVER_LATER.id])
  })

  // Review F3: the long-press Suggest path re-kinds its annotation and clears
  // the selection before the server answers; a replace on that clear would
  // delete the provisional highlight until the answer lands.
  test('a selection that clears with no held answer leaves the annotator alone', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)
    // One list, as the component memoises it from the query's data.
    const answer = [SERVER]
    hook.rerender({ initialAnnotations: answer, selectionActive: false })
    fake.addAndSelect(TEMPORARY)
    hook.rerender({ initialAnnotations: answer, selectionActive: true })
    jest.mocked(fake.annotator.setAnnotations).mockClear()

    // `cancelSelected()`: the selection goes, the provisional annotation stays.
    hook.rerender({ initialAnnotations: answer, selectionActive: false })

    expect(fake.annotator.setAnnotations).not.toHaveBeenCalled()
    expect(fake.ids()).toEqual([SERVER.id, TEMPORARY.id])
  })

  test('a branch that settles re-applies the list, as before the selection hold', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)
    const answer = [SERVER]
    hook.rerender({ initialAnnotations: answer, selectionActive: false, suspend: true })
    jest.mocked(fake.annotator.setAnnotations).mockClear()

    hook.rerender({ initialAnnotations: answer, selectionActive: false, suspend: false })

    expect(fake.annotator.setAnnotations).toHaveBeenCalledTimes(1)
  })

  test('a branch in flight still holds hydration after the selection clears', () => {
    const fake = createAnnotator()
    const hook = renderHydration(fake)
    jest.mocked(fake.annotator.setAnnotations).mockClear()

    hook.rerender({ initialAnnotations: [SERVER], selectionActive: false, suspend: true })

    expect(fake.annotator.setAnnotations).not.toHaveBeenCalled()
  })
})
