import type { TreeStatus } from '../../types/tree'

/**
 * FA-10: what each card chip means, in the glossary's words. The four of the
 * branch loop always show; Deferred and Closed only when this tree has them
 * (older examples do), so the key never explains a chip the user cannot see.
 */
const MEANINGS: ReadonlyArray<{ status: TreeStatus; meaning: string; always?: boolean }> = [
  { status: 'Exploring', meaning: 'A branch being worked on in its own conversation.', always: true },
  {
    status: 'Needs Approval',
    meaning: 'A proposed conclusion is waiting: approve it, edit it, or request a revision.',
    always: true,
  },
  { status: 'Approved', meaning: 'Concluded, but not brought back into its parent.', always: true },
  {
    status: 'Merged',
    meaning: 'Its conclusion was approved and brought back into the parent. No new messages.',
    always: true,
  },
  { status: 'Deferred', meaning: 'Set aside for later.' },
  { status: 'Closed', meaning: 'Settled without bringing anything back.' },
]

export const OPEN_MEANING = 'Open: the main question, or a topic not being explored yet.'

/** The rows the key lists for a tree holding `present` statuses. */
export const statusKeyRows = (present: ReadonlySet<TreeStatus>) =>
  MEANINGS.filter((row) => row.always || present.has(row.status))
