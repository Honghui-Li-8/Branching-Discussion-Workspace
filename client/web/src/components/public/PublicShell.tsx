import { useId, useState, type ReactNode } from 'react'
import { useAppSelector } from '../../store/hooks'
import { selectAuthStatus } from '../../store/slices/authSlice'
import { ICONS } from '../../lib/icons'
import { cn } from '../../lib/utils'
import {
  CONTACT_URL,
  LEGAL_PAGES,
  PATHS,
  SECTIONS,
  sectionHref,
  type Section,
} from '../../routePaths'
import { buttonVariants } from '../ui/button'
import { Cluster, Container, Stack } from '../ui/layout'
import { Link } from '../ui/link'
import { BrandMark } from '../BrandMark'
import { SignInLink } from '../SignInLink'
import { SessionExpiredNotice } from './SessionExpiredNotice'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '../ui/sheet'

// A06 — the one shared public shell. Every public surface (landing, sign-in,
// not-found, bootstrap) renders inside it; the signed-in workspace does not.
//
// Anatomy, per the spec and A-T3e §4:
//   skip link  → first tabbable, visible on focus, targets the one `main`
//   header     → product identity, section navigation, auth-aware CTA
//                (near-black, owner decision 2026-08-10; `data-surface="dark"`
//                repoints the focus-ring offset so rings compose on it)
//   main       → single landmark, focusable so the skip link lands on it
//   footer     → section links, legal-page links (A08b), contact placeholder
//                (allowed until phase exit; A08 supplies the fact),
//                repository link, copyright
//
// Narrow widths (below `lg`, ADR-0004's canonical boundary) collapse the
// section navigation into the Sheet primitive, inheriting its focus trap,
// escape and scroll lock. The CTA stays in the header at every width.
//
// No copy lives here beyond labels: the product name, the A02 descriptor and
// the section labels routePaths.ts already owns.

const REPOSITORY_URL = 'https://github.com/Honghui-Li-8/Branching-Discussion-Workspace'

/** Footer link group: a list named by a visually hidden label (aria-labelledby). */
const FooterGroup = ({ label, children }: { label: string; children: ReactNode }) => {
  const id = useId()
  return (
    <div>
      <span id={id} className="sr-only">
        {label}
      </span>
      <Cluster as="ul" role="list" aria-labelledby={id} gap="6" className="list-none p-0">
        {children}
      </Cluster>
    </div>
  )
}

const headerLinkClasses = 'text-gray-200 hover:text-text-inverse focus-visible:ring-accent-wash'
// A13 (browser audit B-02): the link colour (#007e97) is 4.36:1 on the footer's
// `bg-subtle`, under 4.5:1. One step darker in the accent ramp is 5.82:1 there;
// hover goes darker again rather than back to the failing colour.
const footerLinkClasses = 'text-accent-active hover:text-accent-strong'

const AuthCta = ({ className }: { className?: string }) => {
  const authStatus = useAppSelector(selectAuthStatus)
  // While sign-in status is unknown the shell promises nothing: showing
  // either action would be the wrong-surface flash the root state machine
  // exists to prevent.
  if (authStatus === 'unknown') return null

  const ctaClassName = cn(
    buttonVariants({ variant: 'primary', size: 'sm' }),
    'no-underline hover:no-underline hover:text-white focus-visible:ring-accent-wash',
    className,
  )

  if (authStatus === 'authenticated') {
    return (
      <Link to={PATHS.root} underline="hover" className={ctaClassName}>
        Open workspace
      </Link>
    )
  }

  return (
    <SignInLink underline="hover" className={ctaClassName}>
      Sign in
    </SignInLink>
  )
}

const SectionLinks = ({
  sections,
  onNavigate,
  className,
}: {
  sections: readonly Section[]
  onNavigate?: () => void
  className?: string
}) => (
  <>
    {sections.map((section) => (
      <li key={section.id}>
        <Link to={sectionHref(section.id)} onClick={onNavigate} className={cn('inline-block py-2', className)}>
          {section.label}
        </Link>
      </li>
    ))}
  </>
)

export const PublicShell = ({ children }: { children: ReactNode }) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const authStatus = useAppSelector(selectAuthStatus)
  // Section anchors target the landing, and `/` resolves to the workspace for a
  // signed-in user — so for them the section navigation (header, sheet, footer)
  // would be dead links. The shell keeps identity, CTA and the footer facts.
  // Rendered only once the visitor is known to be signed out — like the CTA,
  // nothing is promised while status is unknown, so nothing flashes away.
  const showSections = authStatus === 'unauthenticated'
  const MenuIcon = ICONS.menu
  const CloseIcon = ICONS.close

  return (
    <div className="relative flex min-h-screen flex-col bg-bg-subtlest text-text-default">
      {/* Parked above the viewport until focused, then slides into view. Not
          sr-only: Tailwind's not-sr-only resets position to static, which
          would push the header down on focus instead of overlaying it. */}
      <Link
        to="#main"
        className="absolute left-4 top-0 z-50 -translate-y-full rounded-md bg-bg-default px-4 py-2 text-label text-text-default no-underline shadow-card transition-transform hover:no-underline focus:translate-y-4"
      >
        Skip to main content
      </Link>

      <header data-surface="dark" className="bg-gray-900 text-text-inverse">
        <Container>
          <Cluster justify="between" gap="4" className="py-3">
            <BrandMark tone="dark" />

            {showSections ? (
              <nav aria-label="Sections" className="hidden lg:block">
                <Cluster as="ul" role="list" gap="6" className="list-none p-0">
                  <SectionLinks sections={SECTIONS} className={headerLinkClasses} />
                </Cluster>
              </nav>
            ) : null}

            <Cluster gap="3">
              <AuthCta />

              {showSections ? (
              <Sheet open={isMenuOpen} onOpenChange={setIsMenuOpen}>
                <SheetTrigger
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'sm' }),
                    'text-text-inverse hover:bg-gray-700 hover:text-text-inverse focus-visible:ring-accent-wash lg:hidden',
                  )}
                  aria-label="Open navigation menu"
                >
                  <MenuIcon aria-hidden="true" focusable="false" className="size-5" />
                </SheetTrigger>
                <SheetContent aria-describedby={undefined}>
                  <Stack gap="4">
                    <Cluster justify="between">
                      <SheetTitle>Navigation</SheetTitle>
                      <SheetClose
                        className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}
                        aria-label="Close navigation menu"
                      >
                        <CloseIcon aria-hidden="true" focusable="false" className="size-5" />
                      </SheetClose>
                    </Cluster>
                    <SheetDescription className="sr-only">Sections of this page</SheetDescription>
                    <nav aria-label="Sections menu">
                      <Stack as="ul" role="list" gap="1" className="list-none p-0">
                        <SectionLinks sections={SECTIONS} onNavigate={() => setIsMenuOpen(false)} />
                      </Stack>
                    </nav>
                  </Stack>
                </SheetContent>
              </Sheet>
              ) : null}
            </Cluster>
          </Cluster>
        </Container>
      </header>

      <main id="main" tabIndex={-1} className="flex-1 outline-none">
        <SessionExpiredNotice />
        {children}
      </main>

      <footer className="border-t border-border-default bg-bg-subtle text-label text-text-secondary">
        <Container>
          <Stack gap="4" className="py-8">
            <nav aria-label="Footer">
              <Cluster gap="8" align="start">
                {/* The section links are the only members of this group, so it
                    goes when they do — a list named "Sections" that holds no
                    section link would misname what it contains (A-T3e). */}
                {showSections ? (
                  <FooterGroup label="Sections">
                    <SectionLinks sections={SECTIONS} className={footerLinkClasses} />
                  </FooterGroup>
                ) : null}
                <FooterGroup label="Project">
                  <li>
                    <Link href={REPOSITORY_URL} target="_blank" className={cn('inline-block py-2', footerLinkClasses)}>
                      GitHub
                    </Link>
                  </li>
                </FooterGroup>
                {/* Legal pages are routes, not landing anchors, so the group shows in every auth state. */}
                <FooterGroup label="Legal">
                  {LEGAL_PAGES.map((page) => (
                    <li key={page.path}>
                      <Link to={page.path} className={cn('inline-block py-2', footerLinkClasses)}>
                        {page.label}
                      </Link>
                    </li>
                  ))}
                </FooterGroup>
              </Cluster>
            </nav>
            <Cluster justify="between" gap="4">
              <p className="m-0 inline-flex items-center gap-2">
                <img src="/favicon.svg" alt="" aria-hidden="true" width={20} height={20} className="size-5" />
                Trellis — a branching discussion workspace
              </p>
              <p className="m-0 text-text-muted">
                <Link href={CONTACT_URL} target="_blank" className={footerLinkClasses}>
                  Contact via GitHub
                </Link>
              </p>
              <p className="m-0 text-text-muted">© {new Date().getFullYear()} Trellis</p>
            </Cluster>
          </Stack>
        </Container>
      </footer>
    </div>
  )
}
