/**
 * What made the last text selection (A11e final review L2): the last pointer or
 * key press on the page. A drag on a fine pointer moves focus into the
 * follow-up box when the menu opens; a touch, a pen or the keyboard does not.
 * Focusing there would open a phone's soft keyboard and drop the native
 * selection handles, and would cut off a caret-browsing Shift+Arrow selection.
 */
export type SelectionInputSource = 'mouse' | 'touch' | 'keyboard'

let lastSource: SelectionInputSource | null = null
const trackedDocuments = new WeakSet<Document>()

/** Records an input; tests set it directly. */
export const noteSelectionInput = (source: SelectionInputSource | null) => {
  lastSource = source
}

export const lastSelectionInput = (): SelectionInputSource | null => lastSource

/** Starts recording on `doc` (once per document; capture, so nothing can stop it). */
export const trackSelectionInput = (doc: Document) => {
  if (trackedDocuments.has(doc)) return
  trackedDocuments.add(doc)
  doc.addEventListener(
    'pointerdown',
    (event) => noteSelectionInput((event as PointerEvent).pointerType === 'mouse' ? 'mouse' : 'touch'),
    true,
  )
  doc.addEventListener('keydown', () => noteSelectionInput('keyboard'), true)
}

/** Whether the follow-up box takes focus when a selection opens the menu. */
export const shouldFocusAfterSelection = ({
  source,
  coarsePointer,
}: {
  source: SelectionInputSource | null
  coarsePointer: boolean
}): boolean => source !== 'keyboard' && source !== 'touch' && !coarsePointer

/** The primary pointer is coarse (a phone or tablet). */
export const isPrimaryPointerCoarse = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(pointer: coarse)').matches
    : false
