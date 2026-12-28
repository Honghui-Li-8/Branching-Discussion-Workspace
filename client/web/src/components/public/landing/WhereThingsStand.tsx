import { ICONS } from '../../../lib/icons'
import { Card, CardGrid, MarkedList } from './CardGrid'

// A07 — the "Where things stand" section (anchor id `roadmap`): what the
// product does today and the scope it is designed for, stated plainly (A02's
// Claims decision). The five scope items cover the owner-approved list from the
// 2026-09-15 decisions, reworded on 2026-12-28 to match ARCHITECTURE.md's
// "Design Scope And Trade-offs". A08b moved the changelog out into its own
// block, so this is the two lists and nothing else.
//
// A08b made them two cards with marked items. The check and the info mark are
// aria-hidden reinforcement: the card titles are what say which list is which,
// so neither colour nor icon is ever the only signal.

const WORKS_NOW = [
  'Branch a side conversation from any assistant message.',
  'Keep several branches open at once; each stays attached to where it started.',
  'Approve and bring back a conclusion, with edits and revision requests on the way.',
  'Merged branches stay in the tree; they take no new messages, but you can still branch from their replies.',
  'Sign in with Google; a sample workspace is in your sidebar, and more examples are under New workspace › Start from example.',
] as const

const DESIGN_SCOPE = [
  'Each workspace is private to the account that created it; sharing and collaboration are outside the current scope.',
  'Data is kept until it is removed by hand; there is no automatic expiry.',
  'The hosted review environment signs in with a cross-site session cookie. Chrome and Firefox accept it; Safari blocks it.',
  'Sessions are held in memory, so a restart or deploy of the API signs everyone out.',
  'The hosted environment is for trying the app; its data is review data, not long-term storage.',
] as const

export const WhereThingsStand = () => (
  <CardGrid columns={2}>
    <Card title="What works now">
      <MarkedList items={WORKS_NOW} icon={ICONS.approve} tone="success" />
    </Card>
    <Card title="Design scope">
      <MarkedList items={DESIGN_SCOPE} icon={ICONS.info} tone="accent" />
    </Card>
  </CardGrid>
)
