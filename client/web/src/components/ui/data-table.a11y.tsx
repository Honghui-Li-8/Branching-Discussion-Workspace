// A13 — a11y fixtures for ui/data-table (registry: testing/uiFixtures.ts).
// The table itself renders directly; its Columns menu is a Radix
// DropdownMenu, opened by its own keydown (Enter does not synthesize a click
// in jsdom). The menu is labelled by its trigger. Column visibility is shown
// visually only and the filter is named by its placeholder (recorded, R4);
// neither is a serious/critical axe rule.
import type { ColumnDef } from '@tanstack/react-table'

import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { DataTable } from './data-table'

type Workspace = { name: string; branches: number }

const COLUMNS: ColumnDef<Workspace, unknown>[] = [
  { accessorKey: 'name', header: 'Name' },
  { accessorKey: 'branches', header: 'Branches' },
]

const DATA: Workspace[] = [
  { name: 'Database selection', branches: 4 },
  { name: 'Launch plan', branches: 2 },
  { name: 'Hiring loop', branches: 7 },
]

const table = () => <DataTable columns={COLUMNS} data={DATA} filterColumn="name" filterPlaceholder="Filter workspaces…" />

const fixtures: UiModuleFixtures = {
  module: 'data-table',
  render: 'portal',
  openPrimitives: ['DropdownMenu'],
  fixtures: [
    { name: 'closed', audits: 'static', render: table },
    {
      name: 'columns menu, opened',
      audits: 'open',
      primitive: 'DropdownMenu',
      where: 'portal',
      render: table,
      open: ({ screen, fireEvent }) => {
        fireEvent.keyDown(screen.getByRole('button', { name: 'Columns' }), { key: 'Enter' })
      },
      proof: { role: 'menu', name: 'Columns' },
    },
  ],
  keyboard: [
    {
      // The Columns menu is Radix; that it stays open after a choice is our
      // own code, covered in data-table.test.tsx with the sort buttons. Radix
      // menus swallow Tab; Escape leaves (recorded, R15).
      kind: 'overlay',
      fixture: 'columns menu, opened',
      source: 'radix',
      trigger: { role: 'button', name: 'Columns' },
      openWith: 'Enter',
      initialFocus: { role: 'menuitem', name: 'name' },
      escapeCloses: true,
      returnsFocus: true,
      trapsTab: true,
    },
    {
      kind: 'native',
      note: 'Sort headers, Previous and Next are native buttons (data-table.test.tsx); Enter on a sort header is checked at S1.',
    },
  ],
}

export default fixtures
