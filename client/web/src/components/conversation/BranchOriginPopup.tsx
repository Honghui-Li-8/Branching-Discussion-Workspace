import { useRef } from 'react'
import { useRaiseAnnotatorPopup } from './annotatorPopupLayer'

type BranchOriginPopupProps = {
  selectedText: string
  onClose: () => void
}

/** The display-only popup on a "Branch origin" highlight: what the branch came from. */
export const BranchOriginPopup = ({ selectedText, onClose }: BranchOriginPopupProps) => {
  const rootRef = useRef<HTMLDivElement | null>(null)
  useRaiseAnnotatorPopup(rootRef)

  return (
    <div
      ref={rootRef}
      className="max-w-xs rounded-lg border border-border-strong bg-bg-default p-4 text-text-default shadow-overlay"
    >
      <p className="m-0 text-caption font-semibold uppercase tracking-wide text-accent-strong">
        Branch origin
      </p>
      <p className="mt-2 mb-0 text-sm leading-relaxed">
        {selectedText || 'Selected branch source'}
      </p>
      <p className="mt-3 mb-0 text-caption leading-snug text-text-muted">
        Provenance highlight only. This annotation cannot be edited, converted, or deleted.
      </p>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          className="inline-flex min-h-6 items-center rounded-md border border-border-strong bg-bg-default px-3 py-1 text-caption font-semibold text-text-secondary transition-colors hover:bg-bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          onClick={onClose}
        >
          Close
        </button>
      </div>
    </div>
  )
}
