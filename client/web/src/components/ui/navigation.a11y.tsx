// A13 — a11y fixtures for ui/navigation (registry: testing/uiFixtures.ts).
// Pagination's glyph buttons carry no text, so the consumer names them; the
// missing built-in previous/next is recorded (R7), not fixed here.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Pagination,
  PaginationItem,
} from './navigation'

const fixtures: UiModuleFixtures = {
  module: 'navigation',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'breadcrumb',
      audits: 'static',
      render: () => (
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink href="/workspaces">Workspace</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbEllipsis />
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink href="/workspaces/db">Database selection</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Postgres vs MySQL</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      ),
    },
    {
      name: 'pagination, glyph buttons named',
      audits: 'static',
      render: () => (
        <Pagination>
          <PaginationItem aria-label="Previous page" disabled>
            ‹
          </PaginationItem>
          <PaginationItem active>1</PaginationItem>
          <PaginationItem>2</PaginationItem>
          <PaginationItem>3</PaginationItem>
          <PaginationItem aria-label="Next page">›</PaginationItem>
        </Pagination>
      ),
    },
  ],
  keyboard: [
    {
      kind: 'native',
      note: 'Breadcrumb links and pagination buttons are native Tab stops; no roving focus and no built-in previous/next (R7).',
    },
  ],
}

export default fixtures
