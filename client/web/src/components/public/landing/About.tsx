import { Link } from '../../ui/link'
import { Card, CardGrid } from './CardGrid'
import { sectionHref } from '../../../routePaths'

// A08 — the About section (anchor id `about`): the three cards from the
// reviewed Figma About page, in A02's plain voice, one short sentence each.
// The limitations card points at "Where things stand" rather than restating it.

const CARDS = [
  {
    title: 'Why branching',
    body: 'Follow a side question without losing the main thread: branch from any assistant reply, then bring back what is useful.',
  },
  {
    title: 'About this project',
    body: 'Trellis is a solo side project exploring a branching, mergeable interface for AI conversations.',
  },
  {
    title: 'Current limitations',
    body: 'Trellis is in early beta, so features and wording may still change.',
    link: { to: sectionHref('roadmap'), label: 'See where things stand' },
  },
] as const

export const About = () => (
  <CardGrid columns={3}>
    {CARDS.map((card) => (
      <Card
        key={card.title}
        title={card.title}
        footer={
          'link' in card ? (
            <p className="m-0 text-label">
              <Link to={card.link.to}>{card.link.label}</Link>
            </p>
          ) : undefined
        }
      >
        <p className="m-0 text-label text-text-secondary">{card.body}</p>
      </Card>
    ))}
  </CardGrid>
)
