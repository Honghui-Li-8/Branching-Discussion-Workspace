---
status: accepted
---

# Node state vocabulary: status, transient request state, and conversation state are three things

A tree card shows a node's **status** — one of the seven persisted values (`open`, `exploring`,
`needs_approval`, `approved`, `deferred`, `closed`, `merged`), displayed with the product
glossary's labels (Open, Exploring, Needs Approval, Approved, Deferred, Closed, Merged). A card
carries a status pill only when the status is not the default `open`; a default badge on every
card is noise. Two other things that had been called "states" are not statuses and are never
shown as one. **Transient request state** — a branch being created, a message being sent, a
request that failed — is an overlay on the card or the message that clears when the request
resolves. **Conversation state** — *read-only* — is a property of a merged node's thread (the
composer is blocked, the banner says so) and is not a second node status; a merged node's card
says Merged, its conversation is read-only.

Three alternatives were rejected. A single "Merged (read-only)" state would re-coin two glossary
terms that already have exact live strings. An "unavailable" node state, listed once in a ticket,
described a disabled action's explanation copy, not a node; it is dropped as a state. Labelling
`needs_approval` "Pending" (as the reference frame does) would give one word three meanings —
the status, the transient request overlay, and the merge-generation *pending* mode the merge card
already uses — so the glossary's "Needs Approval" is kept.

## Consequences

- `TreeStatus` (`client/web/src/types/tree.ts`) is already the seven glossary labels; the card
  pill map uses it directly. "Pending" and "failed" are props on the card and message components,
  not members of that union.
- The sidebar Outline's copy ("open, exploring and pending") changes to "needs approval".
- The merge flow writes the status, decided 2026-10-03: starting a merge sets `needs_approval`
  once a pending proposal exists, cancelling it sets `exploring`, and approving sets `merged`.
  The earlier status is not remembered — that would be new stored data — so a cancelled branch
  reads Exploring even if it was Open. Proposals opened before the rule are not backfilled. No
  write overwrites `merged`, and a proposal cancelled or approved before its status is written
  leaves the status alone.
- The product-glossary row that said a "merged/closed" node's conversation is read-only is
  corrected to "merged": only `merged` is guarded in code, and a closed node still accepts
  messages.
