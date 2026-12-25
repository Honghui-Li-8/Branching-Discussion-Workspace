// A09 — the guide's words, in one place. Draft copy for R1 (spec "Steps",
// "Off-path states", "Dismiss, resume, complete").
//
// The guide names other tickets' controls by their visible labels, never by
// reaching into their surfaces. Those labels are constants here so A09b's
// journey run finds the real controls by the same strings: a rename in A11a,
// A11b or A11d breaks that run instead of leaving the guide naming a control
// that no longer exists.

import type { GuideStep } from './guidanceState'

/** The product controls the guide names (A11a, A11b, A11c, A11d), verbatim. */
export const PRODUCT_LABELS = {
  BRANCH_FROM_REPLY: 'Branch from this reply',
  BRANCH: 'Branch',
  BACK_TO_PARENT: 'Back to parent',
  MERGE: 'Merge',
  APPROVE: 'Approve and bring back',
  EDIT: 'Edit',
  REQUEST_REVISION: 'Request revision',
  ARRIVAL_MARK: 'Just brought back',
  /** The sidebar's create trigger (A10) and the guided item in its menu. */
  NEW_WORKSPACE: 'New workspace',
  GUIDED_EXAMPLE: 'Guided example',
} as const

/** The guide's suggestion; the user types it (the follow-up menu cannot be prefilled). */
export const SUGGESTED_FOLLOW_UP = 'What should the smallest first version include?'

/** Plain text, a control's label (shown strong) or an example the user may type (shown emphasised). */
export type CopyPart = string | { label: string } | { example: string }

const label = (text: string): CopyPart => ({ label: text })

/** The guide's own control names; each is the button's visible text and accessible name. */
export const GUIDE_ACTION_LABELS = {
  'try-guided-example': 'Try guided example',
  'new-blank-workspace': 'New blank workspace',
  'not-now': 'Not now',
  'open-main-topic': 'Open main topic',
  'open-branch': 'Open branch',
  'hide-guide': 'Hide guide',
  'show-guide': 'Show guide',
  'end-guide': 'End guide',
  'continue-on-your-own': 'Continue on your own',
  'start-fresh-example': 'Start a fresh example',
} as const

export const OFFER_TEXT = 'New here? Try the guided example — about three minutes on a short sample conversation.'

export const STEP_COPY: Record<GuideStep, CopyPart[]> = {
  1: [
    // A11d r1-20: the control is hidden until its reply is hovered or focused.
    'The last reply raises a question worth its own conversation. Hover over it, or Tab to it, to show ',
    label(PRODUCT_LABELS.BRANCH_FROM_REPLY),
    '; choose it, type a follow-up — for example ',
    { example: SUGGESTED_FOLLOW_UP },
    ' — and choose ',
    label(PRODUCT_LABELS.BRANCH),
    '.',
  ],
  2: [
    'You’re in a branch. The main topic is unchanged; ',
    label(PRODUCT_LABELS.BACK_TO_PARENT),
    ' returns to it. Ask another question here if you like. When you have an answer, choose ',
    label(PRODUCT_LABELS.MERGE),
    '.',
  ],
  3: [
    'Read the proposed conclusion. ',
    label(PRODUCT_LABELS.APPROVE),
    ' adds it to the main topic. ',
    label(PRODUCT_LABELS.EDIT),
    ' changes it first; ',
    label(PRODUCT_LABELS.REQUEST_REVISION),
    ' asks for a new one.',
  ],
  4: [
    'Brought back. The conclusion is in the main topic, marked ',
    label(PRODUCT_LABELS.ARRIVAL_MARK),
    '. That’s the whole loop: Branch, Explore, Approve, Resume.',
  ],
}

/** O1–O3: the user is somewhere else; one line and the way back. */
export const OFF_PATH_COPY: Record<GuideStep, string> = {
  1: 'Open the main topic to start.',
  2: 'Your branch is waiting.',
  3: 'Your branch is waiting.',
  4: 'Your conclusion was brought back.',
}

/** One-line closing notes: session-only, focused, gone on the next open. */
export const CLOSING_NOTES = {
  ended: `Guide ended. Start it again from ${PRODUCT_LABELS.NEW_WORKSPACE} › ${PRODUCT_LABELS.GUIDED_EXAMPLE}.`,
  declined: `The guided example is in ${PRODUCT_LABELS.NEW_WORKSPACE} whenever you want it.`,
  finished: `Guide finished. Start it again from ${PRODUCT_LABELS.NEW_WORKSPACE} › ${PRODUCT_LABELS.GUIDED_EXAMPLE}.`,
} as const

/** The hidden guide's one line: "Guide · Explore (2 of 4)", or "Guide · Done" once finished. */
export const chipText = (stepName: string, step: GuideStep, completed: boolean): string =>
  completed ? 'Guide · Done' : `Guide · ${stepName} (${step} of 4)`
