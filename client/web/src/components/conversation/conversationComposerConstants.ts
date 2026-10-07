// Composer sizing and model constants. Kept out of ConversationComposer.tsx so that
// module exports only a component and Fast Refresh can hot-swap it cleanly.
export const CHAT_INPUT_MIN_HEIGHT = 24
export const CHAT_INPUT_MAX_LINES = 10
export const CHAT_INPUT_MAX_HEIGHT = CHAT_INPUT_MIN_HEIGHT * CHAT_INPUT_MAX_LINES
export const CHAT_MODELS = ['gpt-5', 'gpt-4o', 'gpt-4.1', 'gpt-4']

/**
 * The composer's placeholder when no hint is supplied (A11d, q-b). The panel
 * takes a `composerHint` (a suggested input or follow-up, later); the helper
 * line under an empty box ("Type a message first.") shows either way.
 */
export const DEFAULT_COMPOSER_HINT = 'Message...'
