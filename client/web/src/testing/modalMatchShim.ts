// jsdom 26 + nwsapi 2.2.27: matching `:modal` recurses until the stack
// overflows. nwsapi's isModal → isFullscreen → matchesNative calls back into
// jsdom's Element.matches, which hands the selector to nwsapi again; the
// RangeError is swallowed and the match returns false, after ~740k nested
// calls (~150 ms each time). floating-ui's top-layer check runs
// `matches(':modal')` on every position update, so one Radix Popper overlay
// costs ~6 s in jsdom.
//
// jsdom has no top layer, so `:modal` can never match there anyway. This shim
// answers it directly; every other selector goes to jsdom unchanged. Install
// in beforeAll and call the returned restore in afterAll, like a stub.

/** Make `Element.prototype.matches(':modal')` return false; returns the restore function. */
export const installModalMatchShim = (): (() => void) => {
  const original = Element.prototype.matches
  Element.prototype.matches = function matches(this: Element, selectors: string) {
    if (selectors === ':modal') return false
    return original.call(this, selectors)
  }
  return () => {
    Element.prototype.matches = original
  }
}
