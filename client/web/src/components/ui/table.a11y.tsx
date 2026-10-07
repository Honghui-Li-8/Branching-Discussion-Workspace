// A13 — a11y fixtures for ui/table (registry: testing/uiFixtures.ts).
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'

const fixtures: UiModuleFixtures = {
  module: 'table',
  render: 'direct',
  openPrimitives: [],
  fixtures: [
    {
      name: 'header and body',
      audits: 'static',
      render: () => (
        <Table>
          <caption>Workspaces</caption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Name</TableHead>
              <TableHead scope="col">Branches</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Database selection</TableCell>
              <TableCell>4</TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Launch plan</TableCell>
              <TableCell>2</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      ),
    },
  ],
  keyboard: [{ kind: 'none', reason: "Static table markup; any control in a cell is the consumer's own." }],
}

export default fixtures
