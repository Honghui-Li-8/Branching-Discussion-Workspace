// jsdom has no `matchMedia`. This stub answers the two queries the app asks —
// the layout mode's `lg` query (A12a) and reduced motion (A11a's auto-follow) —
// and `false` for anything else. It fires registered `change` listeners when a
// case flips an answer, so resize and preference cases need no real browser.
// Wide by default, so a case that does not say otherwise keeps the desktop
// shell it was written against (A12a review, M1).

/** The layout mode's query: Tailwind v4's default `lg`, as the CSS uses it. */
export const WIDE_QUERY = '(min-width: 64rem)'
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

type Listener = (event: MediaQueryListEvent) => void

export type MatchMediaControl = {
  /** Answers the `lg` query with `next` and notifies its listeners if the answer changed. */
  setWide: (next: boolean) => void
  /** Answers the reduced-motion query with `next` and notifies its listeners if the answer changed. */
  setReducedMotion: (next: boolean) => void
  /** Puts back whatever `window.matchMedia` was before the install (jsdom: nothing). */
  restore: () => void
}

export const installMatchMedia = ({
  wide = true,
  reducedMotion = false,
}: { wide?: boolean; reducedMotion?: boolean } = {}): MatchMediaControl => {
  const answers = new Map<string, boolean>([
    [WIDE_QUERY, wide],
    [REDUCED_MOTION_QUERY, reducedMotion],
  ])
  const listeners = new Map<string, Set<Listener>>()
  const listenersOf = (query: string) => {
    let set = listeners.get(query)
    if (!set) {
      set = new Set()
      listeners.set(query, set)
    }
    return set
  }

  const matchMedia = (query: string): MediaQueryList => {
    const list = {
      get matches() {
        return answers.get(query) ?? false
      },
      media: query,
      onchange: null,
      addListener: (listener: Listener | null) => {
        if (listener) listenersOf(query).add(listener)
      },
      removeListener: (listener: Listener | null) => {
        if (listener) listenersOf(query).delete(listener)
      },
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'change' && typeof listener === 'function') listenersOf(query).add(listener as Listener)
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === 'change' && typeof listener === 'function') listenersOf(query).delete(listener as Listener)
      },
      dispatchEvent: () => false,
    }
    return list as unknown as MediaQueryList
  }

  const set = (query: string, next: boolean) => {
    if (answers.get(query) === next) return
    answers.set(query, next)
    const event = { matches: next, media: query } as MediaQueryListEvent
    // A copy: a listener may unsubscribe while being notified.
    for (const listener of [...listenersOf(query)]) listener(event)
  }

  const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia')
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: matchMedia })

  return {
    setWide: (next) => set(WIDE_QUERY, next),
    setReducedMotion: (next) => set(REDUCED_MOTION_QUERY, next),
    restore: () => {
      if (previous) Object.defineProperty(window, 'matchMedia', previous)
      else Reflect.deleteProperty(window, 'matchMedia')
    },
  }
}
