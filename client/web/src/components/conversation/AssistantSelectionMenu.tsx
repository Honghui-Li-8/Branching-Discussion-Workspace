import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent, RefObject } from 'react'
import { ICONS } from '../../lib/icons'
import { boxHeight, visibleBox } from '../../lib/visibleBox'
import { useRaiseAnnotatorPopup } from './annotatorPopupLayer'
import { isPrimaryPointerCoarse, lastSelectionInput, shouldFocusAfterSelection } from './selectionInputSource'

// ── Hardcoded suggestions (placeholder — replace with computed suggestions) ──
const BRANCH_SUGGESTIONS = [
  'What are the implications of this?',
  'Can you give a concrete example?',
  'How does this compare to alternatives?',
]

// ── Hint text (commented out — section hidden) ───────────────────────────────
// const HINT_ENTRIES: Array<{ minWidth: number; text: string }> = [
//   { minWidth: 0,   text: 'Expand' },
//   { minWidth: 120, text: 'Dig deeper' },
//   { minWidth: 180, text: 'Ask a follow-up' },
//   { minWidth: 240, text: 'Explore this further' },
//   { minWidth: 320, text: 'What would you like to explore?' },
//   { minWidth: 400, text: 'Ask a follow-up to branch from this selection' },
// ]
// const selectHintText = (widthPx: number): string => {
//   const eligible = HINT_ENTRIES.filter(({ minWidth }) => widthPx >= minWidth).map(({ text }) => text)
//   const pool = eligible.length > 0 ? eligible : [HINT_ENTRIES[0]!.text]
//   return pool[Math.floor(Math.random() * pool.length)]!
// }
// const TYPEWRITER_CHAR_MS = 38
// const useTypewriter = (fullText: string): string => {
//   const [displayed, setDisplayed] = useState('')
//   useEffect(() => {
//     setDisplayed('')
//     if (!fullText) return
//     let i = 0
//     const step = () => { i += 1; setDisplayed(fullText.slice(0, i)); if (i < fullText.length) setTimeout(step, TYPEWRITER_CHAR_MS) }
//     const timer = setTimeout(step, TYPEWRITER_CHAR_MS)
//     return () => clearTimeout(timer)
//   }, [fullText])
//   return displayed
// }


// ── AutoResizeTextarea ────────────────────────────────────────────────────────
const TEXTAREA_LINE_HEIGHT_PX = 20
const TEXTAREA_MAX_LINES = 5
const TEXTAREA_MAX_HEIGHT_PX = TEXTAREA_LINE_HEIGHT_PX * TEXTAREA_MAX_LINES

/**
 * Whether the follow-up input takes focus when the menu opens: `true` for
 * "Branch from this reply" (A11a); `'after-drag'` for a drag selection (A11e),
 * which first moves the document selection off the reply (see below). Only a
 * mouse selection on a fine pointer: after a touch, a pen or the keyboard,
 * focus and the selection stay where they are (final review L2).
 */
export type FocusInputOnOpen = boolean | 'after-drag'

/**
 * Text-annotator 3.4.9 listens for `selectionchange` (debounced 10 ms): a
 * selection that collapses inside the reply deletes the annotation it is still
 * drawing from the drag, and the menu with it. Focusing the input does that
 * collapse (the popup is inside the reply). A selection outside the reply
 * makes it forget the drag instead, so the selection is moved to the start of
 * <body> first, and focus follows once that has been seen: the
 * `selectionchange` the move causes, then longer than the annotator's
 * debounce (final review L1: a fixed wait could be beaten by a slow task).
 * If no `selectionchange` comes (nothing moved), a fallback focuses anyway.
 */
const AFTER_SELECTION_RELEASE_MS = 20
const SELECTION_RELEASE_FALLBACK_MS = 250

type AutoResizeTextareaProps = {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  focusOnOpen?: FocusInputOnOpen
  /** The id of text that describes the input (A11d, P5.11). */
  describedBy?: string
}

const AutoResizeTextarea = ({ value, onChange, placeholder, focusOnOpen, describedBy }: AutoResizeTextareaProps) => {
  const ref = useRef<HTMLTextAreaElement | null>(null)

  const adjust = () => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT_PX)}px`
    el.style.overflowY = el.scrollHeight > TEXTAREA_MAX_HEIGHT_PX ? 'auto' : 'hidden'
  }

  useEffect(() => { adjust() }, [value])

  // The annotator's popup mounts at its offset parent's origin and is placed a frame later.
  // Focusing at mount (autoFocus) scrolled the page to that origin, the top of a tall reply,
  // away from where the popup then landed; focus once it is placed, then bring it into view.
  useEffect(() => {
    if (!focusOnOpen) return
    let frame: number | null = null
    let wait: number | null = null
    const focusOncePlaced = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const el = ref.current
          if (!el) return
          el.focus({ preventScroll: true })
          el.scrollIntoView({ block: 'nearest' })
        })
      })
    }
    let fallback: number | null = null
    const onSelectionReleased = () => {
      document.removeEventListener('selectionchange', onSelectionReleased)
      if (fallback !== null) window.clearTimeout(fallback)
      fallback = null
      wait = window.setTimeout(focusOncePlaced, AFTER_SELECTION_RELEASE_MS)
    }
    if (focusOnOpen === 'after-drag') {
      if (!shouldFocusAfterSelection({ source: lastSelectionInput(), coarsePointer: isPrimaryPointerCoarse() })) return
      document.addEventListener('selectionchange', onSelectionReleased)
      document.getSelection()?.collapse(document.body, 0)
      fallback = window.setTimeout(() => {
        fallback = null
        document.removeEventListener('selectionchange', onSelectionReleased)
        focusOncePlaced()
      }, SELECTION_RELEASE_FALLBACK_MS)
    } else {
      focusOncePlaced()
    }
    return () => {
      document.removeEventListener('selectionchange', onSelectionReleased)
      if (frame !== null) cancelAnimationFrame(frame)
      if (wait !== null) window.clearTimeout(wait)
      if (fallback !== null) window.clearTimeout(fallback)
    }
  }, [focusOnOpen])

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onInput={adjust}
      placeholder={placeholder}
      // A visible-label-free input needs a name of its own once it has a
      // description (axe label-title-only); the placeholder alone is not one.
      aria-label="Follow-up question"
      aria-describedby={describedBy}
      rows={1}
      className="w-full resize-none bg-transparent px-1 py-1 text-sm text-text-default focus:outline-none placeholder:text-text-muted"
      style={{
        lineHeight: `${TEXTAREA_LINE_HEIGHT_PX}px`,
        minHeight: `${TEXTAREA_LINE_HEIGHT_PX}px`,
        maxHeight: `${TEXTAREA_MAX_HEIGHT_PX}px`,
      }}
    />
  )
}

// ── useFitHeight ──────────────────────────────────────────────────────────────
// The popup's shift padding (floating-ui `shift({ padding: 10 })` in the annotator).
const POPUP_SHIFT_PADDING_PX = 10

/**
 * Whether the element's content overflows its height (A13 B-08): measured after
 * layout, again whenever its box or its `content` changes.
 */
const useScrollsVertically = (ref: RefObject<HTMLElement | null>, content: string): boolean => {
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setScrolls(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [ref, content])
  return scrolls
}

/**
 * The tallest the menu may be and still show whole: the height of the box that
 * clips the popup, less the popup's shift padding. A menu taller than the box
 * less both paddings is shifted to the top padding, so one padding is what it
 * gives up. `null` (no clamp) when there is no space to measure.
 *
 * The box is the one floating-ui's `shift` clamps against (`getClippingRect`
 * with `boundary: 'clippingAncestors'`, `rootBoundary: 'viewport'`): every
 * clipping ancestor of the popup (`.r6o-popup`, the menu's parent) within the
 * viewport — measured by `visibleBox`, not the library, which this package does
 * not depend on directly. The copy that runs is the annotator's nested
 * `@floating-ui/core` 1.7.5 (`shift({ padding: 10 })`); an upgrade that dedupes
 * to the root copy (1.8.0) clamps the same way. A12c (R-05/R-06, A12a review
 * M1): in A12a's one-column fallback the message list grows to its content, so
 * its own height overstates the room; the visible part of the panel is the box.
 * That box moves as the panel scrolls and as the keyboard opens, so it is
 * re-measured on any scroll, on visual-viewport scroll and resize, and when a
 * clipping ancestor resizes.
 */
const useFitHeight = (ref: RefObject<HTMLElement | null>): number | null => {
  const [fitHeight, setFitHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    const popup = menu.parentElement ?? menu
    const measure = () => {
      const space = boxHeight(visibleBox(popup)) - POPUP_SHIFT_PADDING_PX
      setFitHeight(space > 0 ? space : null)
    }
    measure()
    // Every scroll on the page while the menu is open lands here (the tree canvas
    // included), so the scrolls of one frame share one measure (A12c review L5).
    // A resize measures at once: the annotator places the popup from the same event.
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        measure()
      })
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    for (let el = popup.parentElement; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el)
      if (/auto|scroll|hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) observer?.observe(el)
    }
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', schedule)
    window.addEventListener('resize', measure)
    // Capture: element scrolls do not bubble.
    window.addEventListener('scroll', schedule, true)
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      observer?.disconnect()
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', schedule, true)
    }
  }, [ref])

  return fitHeight
}

/**
 * Scrolls `menu` itself, and nothing behind it, so `target` is inside its
 * scrollport: the least distance down or up, or to `target`'s top when it is
 * taller than the menu. Scrolling the panel instead would move the box the cap
 * is measured from, and the cap again.
 */
const keepInMenuScrollport = (menu: HTMLElement, target: HTMLElement) => {
  const top = menu.getBoundingClientRect().top + menu.clientTop
  const bottom = top + menu.clientHeight
  const box = target.getBoundingClientRect()
  if (box.top < top || box.bottom - box.top > menu.clientHeight) menu.scrollTop -= top - box.top
  else if (box.bottom > bottom) menu.scrollTop += box.bottom - bottom
}

// ── AssistantSelectionMenu ────────────────────────────────────────────────────
/** An `aria-describedby` value from the ids that apply, or none. */
const idList = (...ids: Array<string | null>): string | undefined => ids.filter(Boolean).join(' ') || undefined

/** Branch's reason while the follow-up is empty (A11d, P5.5, M1; draft copy, R1-4). */
const EMPTY_FOLLOWUP_REASON = 'Type a follow-up first.'
/** Branch's description while its request is in flight (A11d r1-12: the label stays "Branch"). */
const BRANCH_PENDING_REASON = 'Creating branch…'
/** Branch's description while a Save as suggestion or Remove highlight runs (final review L3). */
const HIGHLIGHT_PENDING_REASON = 'Updating the highlight…'
const SUGGESTION_CONFLICT = 'Clear your input first to use a suggestion.'
/** Save as suggestion and Remove highlight: quiet text buttons, a 24px target at least. */
const SECONDARY_ACTION_CLASS =
  'inline-flex min-h-6 min-w-6 items-center rounded-md px-1.5 text-caption font-medium text-text-secondary underline-offset-2 transition-colors hover:bg-bg-subtle hover:text-text-default hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus aria-disabled:cursor-not-allowed aria-disabled:text-text-muted aria-disabled:hover:bg-transparent aria-disabled:hover:no-underline'

type AssistantSelectionMenuProps = {
  selectedText: string
  onBranch: (inputText: string) => void
  /** "Save as suggestion": keeps the selection as a suggestion highlight. */
  onSuggest: (inputText: string) => void
  /** "Remove highlight": deletes the suggestion highlight the menu is open on. */
  onRemove: () => void
  /** Whether "Save as suggestion" applies: a new selection, not a saved highlight. */
  canSuggest?: boolean
  /**
   * Whether "Remove highlight" applies: only a saved suggestion. A branch's
   * highlight is never removable here — removing it deletes the branch.
   */
  canRemove?: boolean
  onDismiss: () => void
  isBranchActionPending?: boolean
  // Keyboard path (A11a): move focus into the follow-up input on open, and on dismiss
  // return it to the control that opened the menu. A drag selection too (A11e).
  focusInputOnOpen?: FocusInputOnOpen
  returnFocusTo?: HTMLElement | null
  /**
   * Where focus goes on dismiss when no opener is known (a drag selection): the
   * reply's "Branch from this reply" control, so it never lands on <body>.
   */
  fallbackFocus?: HTMLElement | null
  /** The follow-up typed earlier on this reply (A11e: kept per reply for the session). */
  initialDraft?: string
  /** Every change to the follow-up, so the draft outlives the menu. */
  onDraftChange?: (text: string) => void
  /**
   * Why the last branch from this selection failed (A11e). Shown in the menu's
   * polite region until the next keystroke or Branch press; a new failure
   * (a new object) shows again.
   */
  failure?: { text: string } | null
  /**
   * Why the last Save as suggestion or Remove highlight failed (A11e). Shown as
   * `failure` is, until the next keystroke or press.
   */
  actionFailure?: { text: string } | null
  /** A Save as suggestion or Remove highlight request is in flight. */
  isHighlightActionPending?: boolean
  /**
   * Focus settled on a control outside the popup (A11e, A13 B-09): close
   * without moving focus, as the library's own Tab-out close does.
   */
  onFocusLeave?: () => void
}

/** `@floating-ui/react`'s focus guards: outside the popup, but they pass focus on. */
const FOCUS_GUARD = '[data-floating-ui-focus-guard]'

export const AssistantSelectionMenu = ({
  selectedText,
  onBranch,
  onSuggest,
  onRemove,
  onDismiss,
  isBranchActionPending = false,
  canSuggest = true,
  canRemove = false,
  focusInputOnOpen = false,
  returnFocusTo = null,
  fallbackFocus = null,
  initialDraft = '',
  onDraftChange,
  failure = null,
  actionFailure = null,
  isHighlightActionPending = false,
  onFocusLeave,
}: AssistantSelectionMenuProps) => {
  const [inputText, setInputText] = useState(initialDraft)
  const [suggestionConflictError, setSuggestionConflictError] = useState<string | null>(null)
  // const [hintText, setHintText] = useState(() => selectHintText(440))
  // const displayedHint = useTypewriter(hintText)
  const emptyReasonId = useId()
  const conflictId = useId()
  const failureId = useId()
  // The failure the user has moved past (typed, or pressed Branch again).
  const [clearedFailure, setClearedFailure] = useState<{ text: string } | null>(null)
  const shownFailure = failure && failure !== clearedFailure ? failure : null
  const actionFailureId = useId()
  const [clearedActionFailure, setClearedActionFailure] = useState<{ text: string } | null>(null)
  const shownActionFailure = actionFailure && actionFailure !== clearedActionFailure ? actionFailure : null
  // Save as suggestion and Remove highlight are inert while a branch or either
  // of them is in flight.
  const highlightActionsBlocked = isBranchActionPending || isHighlightActionPending
  const menuRef = useRef<HTMLDivElement | null>(null)
  const inputRowRef = useRef<HTMLDivElement | null>(null)
  const fitHeight = useFitHeight(menuRef)
  const quoteRef = useRef<HTMLDivElement | null>(null)
  const quoteScrolls = useScrollsVertically(quoteRef, selectedText)
  // A11e (the 390 walk's F1): the popup paints above later replies' highlights.
  useRaiseAnnotatorPopup(menuRef)
  // A12c: the browser scrolls a focused control into the menu at its height at
  // that moment; a cap that then shrinks (the panel scrolled, by the caret, the
  // focus or the reader) left it below the menu's own scrollport, out of sight
  // until the next scroll. When the cap changes, the focused control is brought
  // back inside it — the follow-up row whole when focus is in it, so Branch
  // shows beside the box it sends.
  useLayoutEffect(() => {
    const menu = menuRef.current
    const focused = document.activeElement
    if (!menu || fitHeight === null || !(focused instanceof HTMLElement) || !menu.contains(focused)) return
    const row = inputRowRef.current
    keepInMenuScrollport(menu, row?.contains(focused) ? row : focused)
  }, [fitHeight])
  // A11d (P5.5, M1): Branch needs a follow-up. While the input is empty it stays
  // focusable with `aria-disabled` and says why; a press does nothing. Save as
  // suggestion needs no text.
  const isFollowupEmpty = !inputText.trim()
  // A13 item 16 (R2-18): a pending Branch is never natively disabled — focus
  // would drop to <body> — it is aria-disabled and aria-busy, keeps its name,
  // and says why on the reason line. Its activation is ignored meanwhile. The
  // same while a save or remove runs (final review L3).
  const branchBusy = isBranchActionPending || isHighlightActionPending
  const branchReason = isBranchActionPending
    ? BRANCH_PENDING_REASON
    : isHighlightActionPending
      ? HIGHLIGHT_PENDING_REASON
      : isFollowupEmpty
        ? EMPTY_FOLLOWUP_REASON
        : null

  // A11d (P5.3): no mouse-up clamp. The width follows the conversation (below),
  // so resize, zoom and touch need no rescue, and nothing writes a pixel width.

  const changeInputText = (value: string) => {
    setInputText(value)
    onDraftChange?.(value)
  }

  // The user has moved past whatever failed: a keystroke or another press.
  const clearShownFailures = () => {
    setClearedFailure(failure)
    setClearedActionFailure(actionFailure)
  }

  const handleInputChange = (value: string) => {
    changeInputText(value)
    setSuggestionConflictError(null)
    clearShownFailures()
  }

  const handleBranchClick = () => {
    if (branchBusy) return
    if (isFollowupEmpty) return
    clearShownFailures()
    onBranch(inputText)
  }

  // A11e (R-07): Save as suggestion and Remove highlight replace the long press
  // on Branch. While a branch is pending they are inert, as Branch is — focus
  // stays, and a press does nothing (A11d review M8: a remove then would delete
  // the highlight the pending branch is creating).
  const handleSuggestClick = () => {
    if (highlightActionsBlocked) return
    clearShownFailures()
    onSuggest(inputText)
  }

  const handleRemoveClick = () => {
    if (highlightActionsBlocked) return
    clearShownFailures()
    onRemove()
  }

  // A mouse press on Branch does not take focus: a mouse user stays in the
  // follow-up box, ready to edit after a refusal.
  const keepFocusInBox = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
  }

  // × and Escape close the same way: the draft is already kept (every change
  // is reported), and focus goes back to the opener, else the reply's control.
  // An opener that left the page while the menu was open (a refetch took a
  // suggestion's control away) cannot take focus: the fallback does (final review M1).
  const dismissAndRestoreFocus = () => {
    onDismiss()
    ;(returnFocusTo?.isConnected ? returnFocusTo : fallbackFocus)?.focus()
  }

  // A11e: Escape closes the menu. The annotator registers no dismiss hook, so
  // Escape did nothing. Listened for on the document while the menu is open,
  // not on the menu: a drag-opened menu does not take focus (moving it would
  // collapse the selection), so its Escape arrives where the drag left focus:
  // the reply's text, which the annotator makes focusable (tabindex -1) and
  // which holds the popup, or <body> (review M2). An Escape aimed at another
  // control — focus outside the menu and not on the page or that text — is
  // left to that control.
  const dismissRef = useRef(dismissAndRestoreFocus)
  useLayoutEffect(() => {
    dismissRef.current = dismissAndRestoreFocus
  })
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // keyCode 229: Safari ends IME composition with a keydown that is not
      // marked isComposing.
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      const focused = document.activeElement
      const focusOnPage =
        !focused || focused === document.body || focused === menuRef.current?.closest('.r6o-annotatable')
      // The popup root, not just the menu: Tab from Branch reaches the
      // library's own close button, a sibling of the menu inside `.r6o-popup`.
      const menuScope = menuRef.current?.closest('.r6o-popup') ?? menuRef.current
      const focusInMenu = !!focused && !!menuScope?.contains(focused)
      if (!focusOnPage && !focusInMenu) return
      event.preventDefault()
      dismissRef.current()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  // A11e (A13 B-09): the popup closes when focus settles outside it. The
  // library closes it only from its end guard (Tab out); its start guard
  // (Shift+Tab out) hands focus to the previous control and leaves it open.
  // Not onBlur: the guards sit outside the popup and blur it mid-hand-off, and
  // closing then can unmount a guard before it passes focus on, dropping it on
  // <body>. Instead, a focusin outside the portal and not on a guard is checked
  // once the hand-off is done; if focus is still there, the menu closes.
  const focusLeaveRef = useRef(onFocusLeave)
  useLayoutEffect(() => {
    focusLeaveRef.current = onFocusLeave
  })
  useEffect(() => {
    const landedOutside = (element: Element | null) => {
      const popup = menuRef.current?.closest('[data-floating-ui-portal]') ?? menuRef.current
      return !!element && element !== document.body && !element.matches(FOCUS_GUARD) && !popup?.contains(element)
    }
    let settle: number | null = null
    const handleFocusIn = (event: FocusEvent) => {
      if (!landedOutside(event.target as Element | null) || settle !== null) return
      settle = window.setTimeout(() => {
        settle = null
        if (landedOutside(document.activeElement)) focusLeaveRef.current?.()
      }, 0)
    }
    document.addEventListener('focusin', handleFocusIn)
    return () => {
      document.removeEventListener('focusin', handleFocusIn)
      if (settle !== null) window.clearTimeout(settle)
    }
  }, [])

  const handleDismissClick = () => {
    dismissAndRestoreFocus()
  }

  // A13f (gate 6): Left/Right (wrapping) and Home/End walk the suggestions, as
  // in a toolbar. Each one stays a Tab stop too: the menu's Tab order is
  // A11e's keyboard model, pinned in a11y-reflow (review M2).
  const handleSuggestionKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const chips = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
    const current = chips.indexOf(event.target as HTMLButtonElement)
    if (current < 0 || chips.length === 0) return
    const next =
      event.key === 'ArrowRight'
        ? (current + 1) % chips.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + chips.length) % chips.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? chips.length - 1
              : null
    if (next === null) return
    event.preventDefault()
    chips[next]!.focus()
  }

  const handleSuggestionClick = (suggestion: string) => {
    if (inputText.trim()) {
      setSuggestionConflictError(SUGGESTION_CONFLICT)
      return
    }
    changeInputText(suggestion)
  }

  // A11d (P5.1, R1-6): the width comes from the conversation, not a pin. The
  // message list is the size container: the menu takes its inline size less
  // the popup's shift padding (10px a side), capped at the prose measure, with
  // no floor. No user-resize handle. The popup renders inside the annotator
  // (`asPortal={false}`), so `cqi` resolves against the list; outside one it
  // falls back to the viewport.
  //
  // Its height is capped at the space it can show in (`useFitHeight`): in a
  // short list (844 × 390) it scrolls inside, so the follow-up box and Branch
  // are never clipped, and focus scrolls them into view. Where it fits, the cap
  // is above its height and nothing changes. A scroll inside it stops at its
  // ends (`overscroll-contain`, A12a review L2): it does not chain to the list
  // or panel behind it, which would move the reply the popup is placed over.
  //
  // A13f (gate 6): a named, non-modal dialog — focus is not trapped (the
  // library's focus manager is `modal={false}`, and Tab out closes it, A11e).
  // It is not portalled to <body>: the annotator's popup places it, and the
  // width (`cqi` against the list), the height cap (the panel's visible box)
  // and the clip as the reply scrolls away all come from rendering inside the
  // conversation. `asPortal` would lose all three; see the A13f report.
  return (
    <div
      data-followup-menu=""
      ref={menuRef}
      role="dialog"
      aria-label="Follow-up on the selection"
      className="relative w-[calc(100cqi-1.25rem)] min-w-0 max-w-prose overflow-x-hidden overflow-y-auto overscroll-contain rounded-lg border border-border-strong bg-bg-default shadow-overlay"
      style={fitHeight === null ? undefined : { maxHeight: `${fitHeight}px` }}
    >
      {/* × — dismiss only, no deletion (Remove highlight deletes a suggestion) */}
      <button
        type="button"
        aria-label="Close selection menu"
        onClick={handleDismissClick}
        className="absolute top-2 right-2 z-10 inline-flex size-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-bg-subtle hover:text-text-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <ICONS.close className="size-4" aria-hidden="true" />
      </button>

      {/* 1. Selected text — read-only, left-border accent as visual quote indicator */}
      <div className="px-4 pt-4 pb-0">
        {/* A13 (browser audit B-08, WCAG 2.1.1): while the quote overflows its box it
            is a named, focusable region, so the keyboard can reach and scroll it; a
            quote that fits adds no Tab stop. */}
        <div
          ref={quoteRef}
          data-followup-quote=""
          tabIndex={quoteScrolls ? 0 : undefined}
          role={quoteScrolls ? 'region' : undefined}
          aria-label={quoteScrolls ? 'Selected text' : undefined}
          className="max-h-60 overflow-y-auto border-l-2 border-accent-default bg-bg-subtle px-2.5 py-2 text-caption font-medium italic leading-relaxed text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          {selectedText.trim() || 'No text selected.'}
        </div>
      </div>

      {/* Divider — separates context (display) from action area */}
      <div className="mx-4 my-3 h-0.5 rounded-full bg-border-default" />

      {/* Action zone — hint + suggestions + input */}
      <div className="px-4 pt-0 pb-4">

        {/* 2. Hint heading — left-aligned, medium weight, introduces the action zone */}
        {/* <p className="m-0 pb-2 text-[12px] font-medium tracking-wide text-[#487089]">
          {displayedHint}
        </p> */}

        {/* 3. Suggestions row — horizontal scroll, narrower than input */}
        <div
          role="group"
          aria-label="Suggested follow-ups"
          onKeyDown={handleSuggestionKeyDown}
          className="sugg-row mx-1 mb-2 flex gap-1.5 overflow-x-auto rounded-md px-2 py-1.5"
          style={{ scrollbarWidth: 'thin', scrollbarColor: 'var(--color-border-strong) transparent' }}>
          {BRANCH_SUGGESTIONS.map((suggestion) => (
            // A11d (P5.1): chips size relative to the row (at most 40% of it),
            // at least a 24px target, truncating with an ellipsis.
            <button
              key={suggestion}
              type="button"
              onClick={() => handleSuggestionClick(suggestion)}
              title={suggestion}
              // TODO: Show full suggestion in a tooltip after 1 s hover (deferred)
              className="min-h-6 min-w-18 max-w-[40%] flex-shrink-0 truncate rounded-md border border-border-strong bg-bg-subtle px-2 py-1 text-left text-caption text-text-secondary transition-colors duration-150 hover:bg-bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              {suggestion}
            </button>
          ))}
        </div>
        {/* A11d (P5.11): the conflict describes the input, and is read out politely
            from a region mounted with the menu. */}
        <div aria-live="polite">
          {suggestionConflictError ? (
            <p id={conflictId} className="m-0 mt-1 text-caption text-error-strong">
              {suggestionConflictError}
            </p>
          ) : null}
          {/* A11e: a refused branch says why here, politely; focus stays on Branch. */}
          {shownFailure ? (
            <p id={failureId} className="m-0 mt-1 mb-1 text-caption text-error-strong">
              {shownFailure.text}
            </p>
          ) : null}
          {/* A11e: a failed Save as suggestion or Remove highlight, the same way. */}
          {shownActionFailure ? (
            <p id={actionFailureId} className="m-0 mt-1 mb-1 text-caption text-error-strong">
              {shownActionFailure.text}
            </p>
          ) : null}
        </div>

        {/* 4 + 5. Input area + Branch button inline (send-button layout) */}
        <div ref={inputRowRef} className="flex items-end gap-2 rounded-lg border border-border-strong bg-bg-default px-2 py-2 transition-colors focus-within:border-focus">
          <AutoResizeTextarea
            value={inputText}
            onChange={handleInputChange}
            placeholder="Ask a follow-up question to explore this further…"
            focusOnOpen={focusInputOnOpen}
            describedBy={idList(
              suggestionConflictError ? conflictId : null,
              shownFailure ? failureId : null,
              shownActionFailure ? actionFailureId : null,
            )}
          />
          {/* Branch button — aligned to bottom of last text line */}
          <button
            type="button"
            aria-disabled={branchReason ? true : undefined}
            aria-busy={branchBusy ? true : undefined}
            aria-describedby={idList(branchReason ? emptyReasonId : null, shownFailure ? failureId : null)}
            onMouseDown={keepFocusInBox}
            onClick={handleBranchClick}
            className="mb-0.5 inline-flex min-h-6 flex-shrink-0 select-none items-center rounded-md border border-border-strong bg-bg-default px-3 py-1 text-caption font-semibold text-accent-strong transition-colors duration-150 hover:bg-accent-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus aria-busy:cursor-wait"
          >
            Branch
          </button>
        </div>
        <div className="mt-1 flex flex-wrap items-start gap-x-2 gap-y-1">
          {/* A11e (R-07): the secondary actions, visible, at least 24px each. */}
          {canSuggest || canRemove ? (
            <div className="flex flex-wrap gap-1">
              {canSuggest ? (
                <button
                  type="button"
                  aria-disabled={highlightActionsBlocked ? true : undefined}
                  aria-busy={isHighlightActionPending ? true : undefined}
                  aria-describedby={shownActionFailure ? actionFailureId : undefined}
                  onClick={handleSuggestClick}
                  className={SECONDARY_ACTION_CLASS}
                >
                  Save as suggestion
                </button>
              ) : null}
              {canRemove ? (
                <button
                  type="button"
                  aria-disabled={highlightActionsBlocked ? true : undefined}
                  aria-busy={isHighlightActionPending ? true : undefined}
                  aria-describedby={shownActionFailure ? actionFailureId : undefined}
                  onClick={handleRemoveClick}
                  className={SECONDARY_ACTION_CLASS}
                >
                  Remove highlight
                </button>
              ) : null}
            </div>
          ) : null}
          {/* The reason's line is always laid out, and only shown while it applies:
              typing must not resize the menu under the pointer (the popup is placed
              over the reply, and a moved Branch can release onto the text). */}
          <p
            id={emptyReasonId}
            className={`m-0 ml-auto text-right text-caption text-text-muted ${branchReason ? '' : 'invisible'}`}
          >
            {branchReason ?? EMPTY_FOLLOWUP_REASON}
          </p>
        </div>

      </div>{/* end action zone */}
    </div>
  )
}
