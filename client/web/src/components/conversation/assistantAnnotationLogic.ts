export type AssistantAnnotationKind = 'suggestion' | 'branch' | 'suggestion-branch' | 'branch-origin'
export type AnnotationInteractionMode = 'edit' | 'select' | 'none'

export const ASSISTANT_ANNOTATION_KIND_PREFIX = 'assistant-kind:'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Persisted messages carry server UUIDs; streaming and optimistic ones do not.
 * Annotations, and so branching from a reply, exist only on persisted messages.
 */
export const isPersistedMessageId = (id: string): boolean => UUID_REGEX.test(id)

export const isAnnotationKind = (kind: string): kind is AssistantAnnotationKind =>
  kind === 'suggestion' || kind === 'branch' || kind === 'suggestion-branch' || kind === 'branch-origin'

export const parseAnnotationKindTag = (
  value?: string,
): AssistantAnnotationKind | null => {
  if (!value || !value.startsWith(ASSISTANT_ANNOTATION_KIND_PREFIX)) {
    return null
  }

  const nextKind = value.slice(ASSISTANT_ANNOTATION_KIND_PREFIX.length)
  return isAnnotationKind(nextKind) ? nextKind : null
}

export const resolveAnnotationKind = ({
  propertiesKind,
  legacyTagValue,
}: {
  propertiesKind?: unknown
  legacyTagValue?: string
}): AssistantAnnotationKind => {
  if (typeof propertiesKind === 'string' && isAnnotationKind(propertiesKind)) {
    return propertiesKind
  }

  const kindFromLegacyTag = parseAnnotationKindTag(legacyTagValue)
  return kindFromLegacyTag ?? 'branch'
}

export const getBranchActionKind = (
  currentKind: AssistantAnnotationKind,
): AssistantAnnotationKind =>
  currentKind === 'suggestion' ? 'suggestion-branch' : 'branch'

export const isDisplayOnlyAnnotationKind = (
  kind: AssistantAnnotationKind,
): boolean =>
  kind === 'branch-origin'

export const getAnnotationInteractionMode = ({
  kind,
  readOnly,
}: {
  kind: AssistantAnnotationKind
  readOnly: boolean
}): AnnotationInteractionMode => {
  if (readOnly) {
    return 'none'
  }

  return isDisplayOnlyAnnotationKind(kind) ? 'select' : 'edit'
}

export const shouldDeleteAnnotationOnDismiss = (
  annotationId: string,
  transientAnnotationIds: Set<string>,
  persistedAnnotationIds: Set<string>,
): boolean =>
  transientAnnotationIds.has(annotationId) || !persistedAnnotationIds.has(annotationId)

/**
 * Whether "Remove highlight" applies (A11e, R-07): only a saved suggestion. A
 * branch's highlight never: the server's delete also deletes the branch.
 *
 * The server branches from a saved suggestion by turning that same row into
 * the branch's annotation (final review M1), so "a suggestion" must be the
 * server's word, not the local store's: hydration is held while the menu is
 * open, so the store can still say "suggestion" after the row changed (final
 * review H1). `serverKind` is the row's kind in the server's latest list
 * (undefined when it is not there: fail closed). `unconfirmed` covers the time
 * before that list catches up with a branch that may have written.
 */
export const canRemoveHighlight = ({
  isSaved,
  kind,
  serverKind,
  unconfirmed,
}: {
  isSaved: boolean
  kind: AssistantAnnotationKind
  serverKind: AssistantAnnotationKind | undefined
  unconfirmed: boolean
}): boolean => isSaved && kind === 'suggestion' && serverKind === 'suggestion' && !unconfirmed

const SUGGESTION_OPENER_EXCERPT_LENGTH = 60

/**
 * The names of a reply's saved-suggestion controls, in order (A11e final review
 * M2): what each does and which text it is, the text cut to one short line as
 * the "Branch from this reply" description cuts its reply. The cut counts
 * characters (code points), so it never splits an emoji, and names that would
 * be the same (the same words saved twice, or texts that share their first
 * sixty characters) are numbered from the second: "… (2)" (final review L3).
 */
export const suggestionOpenerNames = (quotes: readonly string[]): string[] => {
  const seen = new Map<string, number>()
  return quotes.map((quote) => {
    const characters = Array.from(quote.replace(/\s+/g, ' ').trim())
    const excerpt =
      characters.length <= SUGGESTION_OPENER_EXCERPT_LENGTH
        ? characters.join('')
        : `${characters.slice(0, SUGGESTION_OPENER_EXCERPT_LENGTH).join('').trimEnd()}…`
    const name = `Open suggestion “${excerpt}”`
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    return count === 1 ? name : `${name} (${count})`
  })
}
