import type { TreeStatus } from '../../../types/tree'
import { OPEN_MEANING, statusKeyRows } from '../../tree/statusKey'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover'
import { STATUS_PILL } from '../../tree/treeUtils'
import { ICONS } from '../../../lib/icons'

/**
 * A small "Status key" button (an info icon, named for assistive technology)
 * above the zoom controls; the key opens above it as a non-modal popover (Escape or a click outside closes it, focus returns to
 * the button). Closed by default, so the canvas stays quiet.
 */
export const TreeStatusKey = ({ present }: { present: ReadonlySet<TreeStatus> }) => (
  <Popover>
    <PopoverTrigger asChild>
      <Button type="button" variant="secondary" size="sm" className="px-2" aria-label="Status key" title="Status key">
        <ICONS.info className="h-4 w-4 shrink-0" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent side="top" align="start" aria-label="Status key" className="w-72">
      <dl className="m-0 grid gap-2">
        {statusKeyRows(present).map(({ status, meaning }) => {
          const pill = STATUS_PILL[status]
          return pill ? (
            <div key={status} className="grid gap-1">
              <dt>
                <Badge status={pill.tone} className="uppercase tracking-wide">
                  {pill.label}
                </Badge>
              </dt>
              <dd className="m-0 text-caption text-text-secondary">{meaning}</dd>
            </div>
          ) : null
        })}
        <div className="grid gap-1">
          <dt className="text-caption font-medium text-text-default">No chip</dt>
          <dd className="m-0 text-caption text-text-secondary">{OPEN_MEANING}</dd>
        </div>
      </dl>
    </PopoverContent>
  </Popover>
)
