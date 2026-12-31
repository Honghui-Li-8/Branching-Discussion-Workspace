// A13 — contrast arithmetic over the theme tokens, for `ui/contrast.test.ts`.
//
// Pure functions only: the test reads `index.css` and Tailwind's theme from
// disk and passes the text in, so nothing here needs node or a DOM.
//
// Ratios are WCAG 2.2's (relative luminance of sRGB, (L1 + 0.05) / (L2 + 0.05)).
// A `/NN` alpha modifier is composited over the surface it sits on: Tailwind v4
// emits `color-mix(in oklab, X NN%, transparent)`, which mixed with transparent
// is X at NN% alpha (premultiplied, so the hue is kept), and the browser then
// blends that over the surface in gamma-encoded sRGB. Red at 10% over white is
// #fce9e9, which is what a browser paints.

export type Rgb = readonly [number, number, number]

/** WCAG 2.2 bars: 1.4.3 for text, 1.4.11 for non-text UI (and 1.4.3's large-text bar). */
export const BARS = { text: 4.5, 'non-text': 3 } as const
export type Bar = keyof typeof BARS

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

const normaliseHex = (value: string): string => {
  const match = HEX.exec(value.trim())
  if (!match) throw new Error(`not a hex colour: ${value}`)
  const digits = match[1].toLowerCase()
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
}

/** `--color-<name>: <value>;` declarations, in source order. */
const colourDeclarations = (css: string): Array<[string, string]> =>
  [...css.matchAll(/--color-([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()])

/**
 * Every `--color-*` token the app's theme defines, resolved through its
 * `var()` chain to a 6-digit hex. `white` and `black` come from Tailwind's own
 * default theme (they are not redeclared in index.css); nothing else is taken
 * from it, so a utility naming a Tailwind palette colour is not a theme token.
 */
export const parseTheme = (appCss: string, tailwindThemeCss: string): Map<string, string> => {
  const raw = new Map(colourDeclarations(appCss))
  for (const [name, value] of colourDeclarations(tailwindThemeCss)) {
    if (name === 'white' || name === 'black') raw.set(name, value)
  }
  const resolved = new Map<string, string>()
  const resolve = (name: string, seen: string[]): string => {
    const known = resolved.get(name)
    if (known) return known
    const value = raw.get(name)
    if (value === undefined) throw new Error(`--color-${name} is not defined (via ${seen.join(' → ')})`)
    if (seen.includes(name)) throw new Error(`--color-${name} refers to itself (${seen.join(' → ')})`)
    const ref = /^var\(--color-([a-z0-9-]+)\)$/.exec(value)
    const hex = ref ? resolve(ref[1], [...seen, name]) : normaliseHex(value)
    resolved.set(name, hex)
    return hex
  }
  for (const name of raw.keys()) resolve(name, [])
  return resolved
}

export const hexToRgb = (hex: string): Rgb => {
  const h = normaliseHex(hex)
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb
}

export const rgbToHex = (rgb: Rgb): string =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`

const channel = (c: number): number => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export const relativeLuminance = ([r, g, b]: Rgb): number =>
  0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

export const contrastRatio = (a: Rgb, b: Rgb): number => {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * `fg` at `alpha` (0–1) painted over an opaque `bg`, blended in sRGB and
 * rounded to 8-bit channels, as a browser paints it.
 */
export const composite = (fg: Rgb, alpha: number, bg: Rgb): Rgb =>
  [0, 1, 2].map((i) => Math.round(fg[i] * alpha + bg[i] * (1 - alpha))) as unknown as Rgb

/**
 * A token as a utility names it (`error-default`, `error-default/10`), made
 * opaque: an alpha modifier is composited over `surface` (a token, opaque).
 */
export const resolveColour = (theme: Map<string, string>, token: string, surface = 'bg-default'): Rgb => {
  const [name, alphaPct] = token.split('/')
  const hex = theme.get(name)
  if (!hex) throw new Error(`unknown colour token: ${token}`)
  if (alphaPct === undefined) return hexToRgb(hex)
  if (surface.includes('/')) throw new Error(`surface must be opaque: ${surface}`)
  return composite(hexToRgb(hex), Number(alphaPct) / 100, resolveColour(theme, surface))
}

/** Contrast of `fg` on `bg` (either may carry `/NN`; both composite over `surface`). */
export const pairRatio = (theme: Map<string, string>, fg: string, bg: string, surface = 'bg-default'): number => {
  const background = resolveColour(theme, bg, surface)
  const [fgName, fgAlpha] = fg.split('/')
  const foreground =
    fgAlpha === undefined
      ? resolveColour(theme, fgName)
      : composite(resolveColour(theme, fgName), Number(fgAlpha) / 100, background)
  return contrastRatio(foreground, background)
}

// ─── Scanning ui/ source for colour classes ─────────────────────────────

/**
 * The string literals in a source file, comments removed first so a token
 * named in prose ("borrowed from bg-muted") is never read as a class.
 */
export const stringLiterals = (source: string): string[] => {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
  return [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3])
}

export type ColourClass = { kind: 'text' | 'bg'; variant: string; token: string; cls: string }

/** Splits `data-[state=on]:hover:text-x` into its variant chain and utility, ignoring `:` inside brackets. */
const splitVariant = (cls: string): [string, string] => {
  let depth = 0
  let last = -1
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] === '[') depth++
    else if (cls[i] === ']') depth--
    else if (cls[i] === ':' && depth === 0) last = i
  }
  return last === -1 ? ['', cls] : [cls.slice(0, last), cls.slice(last + 1)]
}

/**
 * The colour utilities in one class string. `text-<t>` / `bg-<t>` count only
 * when `<t>` (before any `/NN`) is a theme colour, so type roles
 * (`text-label`), alignment (`text-center`) and `bg-transparent` drop out.
 */
export const colourClasses = (classString: string, theme: Map<string, string>): ColourClass[] =>
  classString
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((cls): ColourClass[] => {
      const [variant, utility] = splitVariant(cls)
      const match = /^(text|bg)-([a-z0-9-]+(?:\/\d+)?)$/.exec(utility)
      if (!match) return []
      const token = match[2]
      if (!theme.has(token.split('/')[0])) return []
      return [{ kind: match[1] as 'text' | 'bg', variant, token, cls }]
    })

export type DerivedPair = { fg: string; bg: string; fgClass: string }

/**
 * The foreground/background pairs one class string implies:
 * - a text colour under variant V sits on the background of the same
 *   variant when the string has one, else on the string's unconditional
 *   background, else on `bg-default` (the surface every ui module paints);
 * - an unconditional text colour also sits on every variant background
 *   whose variant does not bring its own text colour (hover, highlighted).
 */
export const derivedPairs = (classString: string, theme: Map<string, string>): DerivedPair[] => {
  const classes = colourClasses(classString, theme)
  const texts = classes.filter((c) => c.kind === 'text')
  const bgs = classes.filter((c) => c.kind === 'bg')
  const base = bgs.filter((b) => b.variant === '').map((b) => b.token)
  const surfaces = base.length > 0 ? base : ['bg-default']
  const pairs: DerivedPair[] = []
  for (const text of texts) {
    const sameVariant = bgs.filter((b) => b.variant !== '' && b.variant === text.variant).map((b) => b.token)
    const under = sameVariant.length > 0 ? sameVariant : [...surfaces]
    if (text.variant === '') {
      for (const b of bgs) {
        if (b.variant !== '' && !texts.some((t) => t.variant === b.variant)) under.push(b.token)
      }
    }
    for (const bg of new Set(under)) pairs.push({ fg: text.token, bg, fgClass: text.cls })
  }
  return pairs
}

/** Every derived pair in a source file, deduplicated by `fg on bg`. */
export const sourcePairs = (source: string, theme: Map<string, string>): DerivedPair[] => {
  const seen = new Map<string, DerivedPair>()
  for (const literal of stringLiterals(source)) {
    for (const pair of derivedPairs(literal, theme)) {
      const key = `${pair.fg} on ${pair.bg}`
      if (!seen.has(key)) seen.set(key, pair)
    }
  }
  return [...seen.values()]
}
