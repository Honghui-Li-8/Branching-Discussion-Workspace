import { useEffect, useRef } from 'react'

/** The slice of the annotator that hydration writes to. */
export type HydratableAnnotator<A> = {
  setAnnotations: (annotations: A[], replace?: boolean) => void
}

type UseAnnotationHydrationParams<A> = {
  annotator: HydratableAnnotator<A> | undefined
  /** The server's annotations for this reply, mapped for the annotator. */
  initialAnnotations: A[]
  /** Hold hydration while a branch request is in flight. */
  suspend: boolean
  /** Something is selected (from `useSelection`): the follow-up menu is open on it. */
  selectionActive: boolean
}

/**
 * Loads the server's annotations for one reply into the annotator, replacing what it holds.
 *
 * Held while anything is selected (A12a M2). Replacing clears the annotator's store, and
 * @annotorious/core then drops every deleted annotation from the selection, so an answer
 * landing while the follow-up menu is open would delete the selection the menu belongs to
 * ("Branch from this reply" and the end of a drag both add one and select it) and close the
 * menu. The latest answer is applied as soon as the selection clears.
 *
 * A selection that clears with nothing held back replaces nothing (review F3): the long-press
 * Suggest path, and Delete, clear the selection before the server answers, and replacing with
 * the stale list would hide, or redraw, a highlight until that answer lands.
 */
export const useAnnotationHydration = <A>({
  annotator,
  initialAnnotations,
  suspend,
  selectionActive,
}: UseAnnotationHydrationParams<A>) => {
  // Set by any change that applied before the selection hold (the annotator, the list, the
  // branch settling); cleared once applied. Declared first, so it runs first in a commit.
  const hasUnappliedRef = useRef(false)

  useEffect(() => {
    hasUnappliedRef.current = true
  }, [annotator, initialAnnotations, suspend])

  useEffect(() => {
    if (!annotator || suspend || selectionActive || !hasUnappliedRef.current) {
      return
    }

    hasUnappliedRef.current = false
    annotator.setAnnotations(initialAnnotations, true)
  }, [annotator, initialAnnotations, suspend, selectionActive])
}
