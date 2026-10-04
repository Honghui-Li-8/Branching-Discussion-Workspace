import { useEffect } from 'react'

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
 */
export const useAnnotationHydration = <A>({
  annotator,
  initialAnnotations,
  suspend,
  selectionActive,
}: UseAnnotationHydrationParams<A>) => {
  useEffect(() => {
    if (!annotator || suspend || selectionActive) {
      return
    }

    annotator.setAnnotations(initialAnnotations, true)
  }, [annotator, initialAnnotations, suspend, selectionActive])
}
