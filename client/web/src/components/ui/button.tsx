import type { ButtonHTMLAttributes } from 'react'
import { forwardRef } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/utils'
import { Spinner } from './skeleton'

// Exported so a link that must read as a button (the public shell's auth CTA)
// can share the recipe without becoming a <button>.
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-md text-label font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-default focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        // ADR-0007: white on accent-default is 3.95:1, under WCAG 1.4.3's 4.5:1
        // for text, so the primary fill starts one step down the ramp and each
        // state steps once more. accent-default stays the brand value for rings
        // and non-text UI at the 3:1 bar.
        primary: 'bg-accent-hover text-white hover:bg-accent-active active:bg-accent-strong',
        secondary:
          'border border-border-strong bg-bg-default text-text-default hover:bg-bg-subtle active:bg-bg-muted',
        ghost: 'text-text-default hover:bg-bg-subtle active:bg-bg-muted',
        // Owner-settled destructive treatment (option B from the trials):
        // real darker steps, now available as error-hover/error-active
        // tokens rather than the raw Tailwind red-700/800 hexes the trial
        // carried. The flat and CSS-filter comparison variants died with
        // the decision.
        destructive: 'bg-error-default text-white hover:bg-error-hover active:bg-error-active',
      },
      size: {
        sm: 'h-8 px-3 text-caption',
        md: 'h-9 px-4',
        lg: 'h-10 px-5',
      },
      pending: {
        // The disabled look, without native `disabled` (see Button below).
        // No `pointer-events-none`: the click guard below already blocks
        // activation, so the button stays hit-testable (the reachability
        // scan, and a pointer, find it) and the wait cursor actually shows.
        // Its hover and active fills are held at rest (compound variants below).
        // Two paths stay outside the click guard: handlers other than
        // `onClick` that a Radix `asChild` trigger merges in (menu and popover
        // triggers open on pointerdown/keydown), and `form.requestSubmit()`.
        // No consumer uses either; a pending trigger would need its own guard.
        true: 'relative cursor-wait opacity-50',
        false: '',
      },
    },
    // A13 review L1: a pending button does not react to the pointer, so its
    // hover and active fills are its resting fill.
    compoundVariants: [
      { variant: 'primary', pending: true, className: 'hover:bg-accent-hover active:bg-accent-hover' },
      { variant: 'secondary', pending: true, className: 'hover:bg-bg-default active:bg-bg-default' },
      { variant: 'ghost', pending: true, className: 'hover:bg-transparent active:bg-transparent' },
      { variant: 'destructive', pending: true, className: 'hover:bg-error-default active:bg-error-default' },
    ],
    defaultVariants: {
      variant: 'primary',
      size: 'md',
      pending: false,
    },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, pending, disabled, onClick, children, ...props }, ref) => {
    const isPending = pending === true
    return (
      <button
        ref={ref}
        className={cn(buttonVariants({ variant, size, pending, className }))}
        // Pending is aria-disabled, not native `disabled`: a browser moves focus
        // off a button that becomes disabled, so a keyboard user who pressed it
        // landed on <body> (A13 R12, seen in Chromium at S1). The guard below
        // makes activation a no-op instead. Enter, Space and a form's implicit
        // submission all reach a button as a click, so cancelling the click
        // also stops the submit.
        disabled={disabled}
        aria-disabled={isPending || undefined}
        aria-busy={isPending || undefined}
        {...props}
        onClick={(event) => {
          if (isPending) {
            event.preventDefault()
            return
          }
          onClick?.(event)
        }}
      >
        {/* Original label stays in the DOM (transparent, not display:none) so
            the button's own width is always driven by the idle-state
            content — pending never changes the button's size, regardless
            of how much shorter/longer the idle label is. opacity-0, not
            `invisible`: visibility:hidden drops the label from the
            accessibility tree, and the button was then named "Loading"
            (A10 flag; A-T3e §6). The spinner is decorative here; aria-busy
            carries the pending state. */}
        <span className={cn('inline-flex items-center gap-2', isPending && 'opacity-0')}>
          {children}
        </span>
        {isPending && (
          <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
            <Spinner tone="current" />
          </span>
        )}
      </button>
    )
  },
)
Button.displayName = 'Button'
