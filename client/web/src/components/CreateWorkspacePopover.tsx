import { useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Button } from './ui/button'
import { Separator } from './ui/separator'
import { ICONS } from '../lib/icons'
import { GUIDED_EXAMPLE_KEY, useGuidedExampleEntry } from './guidance/useGuidedExampleEntry'
import { useRegionVisibility } from './shell/useRegionVisibility'

/**
 * The sidebar's create entry (A10): the "New" trigger and its popover on the
 * popover primitive — Escape, outside click and focus return come from Radix.
 * Blank first, then the examples, Guided example leading (A09: it always
 * makes a fresh copy and starts the guide); one action at a time while pending.
 */
export const CreateWorkspacePopover = () => {
  const [open, setOpen] = useState(false)
  // A09 (M1): after a guided create the guide moves focus to its step text
  // once that renders, so the popover's return to its trigger must not win.
  const leaveFocusToGuideRef = useRef(false)
  // Closes on a successful create; a failure keeps it open to show the message.
  const {
    examples,
    createBlank,
    createFromExample,
    startFreshExample,
    pendingKey,
    isRequesting,
    error,
    clearError,
    isAvailable,
  } = useGuidedExampleEntry({
    onCreated: (_workspace, key) => {
      leaveFocusToGuideRef.current = key === GUIDED_EXAMPLE_KEY
      setOpen(false)
    },
  })

  const otherPending = (key: string) => pendingKey !== null && pendingKey !== key
  const sidebarHidden = useRegionVisibility('workspaces').hidden

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // The popover is the only surface for this request's outcome: while
        // its own create is in flight, Escape and outside clicks do not close
        // it, so a failure is never reported to a closed popover.
        if (!next && isRequesting) return
        setOpen(next)
        if (!next) clearError()
      }}
    >
      <PopoverTrigger asChild>
        <Button className="w-full" aria-label="Create workspace" disabled={!isAvailable}>
          <ICONS.create className="h-4 w-4" aria-hidden="true" />
          New workspace
        </Button>
      </PopoverTrigger>
      {/* A12c (R-03): on a short screen (720 × 450, 844 × 390) the list is
          taller than the room below the trigger; it takes the height Radix
          measures as available and scrolls inside, so no example is cut off. */}
      <PopoverContent
        align="start"
        aria-label="Create workspace"
        className="w-64 max-h-(--radix-popover-content-available-height) overflow-y-auto p-1"
        onCloseAutoFocus={(event) => {
          // A09 (M1): the guide focuses its step text after a guided create.
          // A12a: never return focus to a trigger in a hidden region.
          const leaveToGuide = leaveFocusToGuideRef.current
          leaveFocusToGuideRef.current = false
          if (leaveToGuide || sidebarHidden) event.preventDefault()
        }}
      >
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          onClick={createBlank}
          pending={pendingKey === 'blank'}
          disabled={otherPending('blank')}
        >
          <ICONS.create className="h-4 w-4" aria-hidden="true" />
          New blank workspace
        </Button>
        <Separator className="my-1" />
        <p className="m-0 px-2 pt-1 pb-1 text-caption font-medium uppercase tracking-wide text-text-muted">
          Start from example
        </p>
        {examples.map(({ key, title, description }) => (
          <Button
            key={key}
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start py-1.5 text-left"
            onClick={() => (key === GUIDED_EXAMPLE_KEY ? startFreshExample() : createFromExample(key))}
            pending={pendingKey === key}
            disabled={otherPending(key)}
          >
            {/* One child: the Button lays its children out as a row. */}
            <span className="flex min-w-0 flex-col items-start">
              <span className="text-label font-medium">{title}</span>
              <span className="text-caption font-normal text-text-muted">{description}</span>
            </span>
          </Button>
        ))}
        {error ? (
          <p role="alert" className="m-0 px-2 pt-1 pb-0.5 text-caption text-error-default">
            {error}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
