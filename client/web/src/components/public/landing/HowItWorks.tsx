import { ICONS } from '../../../lib/icons'
import { Card, CardGrid } from './CardGrid'

// A07 — the two blocks this file supplies bodies for. The four steps are A02's
// approved proof language, Branch → Explore → Approve → Resume, in the
// glossary's terms; the use cases are the seed workspaces that exist today.
// Descriptive, not persuasive. FA-11: their titles are the signed-in app's
// example titles (`EXAMPLE_WORKSPACES`), and each says where it is after
// sign-in; App.routes.test.tsx checks the titles against the app's list.
//
// A08b split them: "How it works" (anchor id `features`) and "Use cases" are
// siblings now, each introduced by its own SectionHead, so neither owns a
// wrapper heading. The intro paragraph that used to open the section became the
// "How it works" subtitle — same sentence, one place.

const STEPS = [
  {
    icon: ICONS.branch,
    term: 'Branch',
    text: 'Select part of an assistant message and start a side conversation from it. The topic you branched from is untouched.',
  },
  {
    icon: ICONS.explore,
    term: 'Explore',
    text: 'Work inside the branch for as long as it is useful. It stays attached to the point it came from, so nothing is lost or mixed into the main thread.',
  },
  {
    icon: ICONS.approve,
    term: 'Approve and bring back',
    text: 'Ask for a conclusion, then edit it, request a revision or approve it. Approving merges it into the parent topic; "merge" is the supporting term you will see in the interface.',
  },
  {
    icon: ICONS.resume,
    term: 'Resume',
    text: 'The merged conclusion appears in the parent conversation, labelled with the branch it came from. The branch takes no new messages, but you can still branch from its replies.',
  },
] as const

const IN_CREATE_MENU = 'After sign-in: under New workspace › Start from example.'

const USE_CASES = [
  {
    title: 'Museum Evening Hours',
    text: 'The question "Should our town museum stay open late two evenings a week?" split into three branches: whether staff can cover the hours, who would visit, and what the evenings would offer. The staffing branch was concluded, approved and merged back into the main question.',
    where:
      'After sign-in: a sample workspace is in your sidebar, and more are under New workspace › Start from example.',
  },
  {
    title: 'Choose a Database',
    text: 'PostgreSQL on RDS, MongoDB Atlas and DynamoDB, each explored as its own branch with its own risks: operational burden, document-model fit, multi-document transactions.',
    where: IN_CREATE_MENU,
  },
  {
    title: 'Project Walkthrough',
    text: 'The architecture of this product as topics: the workspace tree and its conversations, the turn lifecycle and streaming, idempotency and retries, branch provenance.',
    where: IN_CREATE_MENU,
  },
] as const

// The step number stays visible text rather than a decorative badge: the order
// is the content here, and a screen reader that meets the cards out of order
// would otherwise have nothing to go on.
export const ProofSteps = () => (
  <CardGrid as="ol" columns={4}>
    {STEPS.map((step, index) => (
      <Card key={step.term} icon={step.icon} caption={`Step ${index + 1}`} title={step.term}>
        <p className="m-0 text-label text-text-secondary">{step.text}</p>
      </Card>
    ))}
  </CardGrid>
)

export const UseCases = () => (
  <CardGrid columns={3}>
    {USE_CASES.map((useCase) => (
      <Card
        key={useCase.title}
        title={useCase.title}
        footer={<p className="m-0 text-caption text-text-muted">{useCase.where}</p>}
      >
        <p className="m-0 text-label text-text-secondary">{useCase.text}</p>
      </Card>
    ))}
  </CardGrid>
)
