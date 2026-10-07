import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { cn } from '../../lib/utils'
import { zIndex } from '../../theme/zIndex'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  style,
  ...props
}: DropdownMenuPrimitive.DropdownMenuContentProps) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'min-w-[180px] rounded-md border border-border-default bg-bg-default p-1 shadow-sm',
          'data-[state=open]:[animation:a05a-overlay-enter_var(--duration-overlay)_var(--ease-overlay-enter)]',
          'data-[state=closed]:[animation:a05a-overlay-exit_var(--duration-overlay)_var(--ease-overlay-exit)]',
          className,
        )}
        style={{ zIndex: zIndex.dropdownMenu, ...style }}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

// Text and highlight per item tone. Exported for the contrast ledger
// (ui/contrast.test.ts), which reads each pair from here, not from a copy.
// Destructive text is error-hover (A13): error-default on the highlighted
// fill (#fce9e9) was 4.13:1, under WCAG 1.4.3's 4.5:1; error-hover is
// 5.54:1 highlighted and 6.47:1 at rest.
export const MENU_ITEM_TONE_STYLES = {
  default: 'text-text-default data-[highlighted]:bg-bg-subtle',
  destructive: 'text-error-hover data-[highlighted]:bg-error-default/10',
} as const

export function DropdownMenuItem({
  className,
  destructive,
  ...props
}: DropdownMenuPrimitive.DropdownMenuItemProps & { destructive?: boolean }) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        'flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-label outline-none transition-colors',
        // ADR-0005's ring recipe, offset included: the highlight alone is
        // bg-subtle on white, 1.09:1, under WCAG 1.4.11's 3:1. Radix moves DOM
        // focus to the item, so :focus-visible shows the ring for keyboard
        // movement and not for pointer hover. Ring plus offset is 4px, which
        // the content's p-1 and the neighbours' py-1.5 hold; nothing clips.
        'focus-visible:ring-2 focus-visible:ring-accent-default focus-visible:ring-offset-2',
        MENU_ITEM_TONE_STYLES.default,
        destructive && MENU_ITEM_TONE_STYLES.destructive,
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export const DropdownMenuSeparator = ({
  className,
  ...props
}: DropdownMenuPrimitive.DropdownMenuSeparatorProps) => (
  <DropdownMenuPrimitive.Separator
    className={cn('my-1 h-px bg-border-default', className)}
    {...props}
  />
)
