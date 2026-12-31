import {
  Compass,
  PlusCircle,
  GitBranch,
  ArrowLeftCircle,
  ChevronLeft,
  ChevronRight,
  GitPullRequestArrow,
  CheckCircle2,
  XCircle,
  RotateCw,
  RefreshCw,
  PencilLine,
  Copy,
  CopyPlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PanelTopClose,
  PanelTopOpen,
  PanelBottomClose,
  PanelBottomOpen,
  Expand,
  Shrink,
  Maximize2,
  Minimize2,
  Telescope,
  CornerDownLeft,
  AlertTriangle,
  User,
  MoreHorizontal,
  MoreVertical,
  Trash2,
  Menu,
  X,
  ZoomIn,
  ZoomOut,
  Scan,
  Info,
  type LucideIcon,
} from 'lucide-react';

/**
 * A05b's semantic icon-to-action mapping. One entry per product action
 * category, decided via the candidate-comparison process recorded in
 * docs/mvp-1.5/A05b-icon-system-and-selection.md. Import from here rather
 * than lucide-react directly, so every surface stays consistent and future
 * changes happen in one place.
 */
export const ICONS = {
  navigate: Compass,
  create: PlusCircle,
  branch: GitBranch,
  // A08b — the two halves of the loop A05b's list never named, because no
  // control carried them yet. `explore` is working inside a branch: Telescope,
  // not Search, because searching is finding a thing you can already name and
  // will want its own glyph. `resume` is the parent thread picking back up
  // where the merged conclusion lands: CornerDownLeft, not Play, which reads
  // as playback in a product that has no media.
  explore: Telescope,
  resume: CornerDownLeft,
  return: ArrowLeftCircle,
  merge: GitPullRequestArrow,
  approve: CheckCircle2,
  reject: XCircle,
  retry: RotateCw,
  refresh: RefreshCw,
  rename: PencilLine,
  copy: Copy,
  duplicate: CopyPlus,
  warning: AlertTriangle,
  account: User,
  delete: Trash2,
  // A06 — public-shell navigation. `menu` opens the narrow-screen navigation
  // sheet; `close` dismisses it. Plain X, not XCircle: `reject` is a decision,
  // this is a dismissal.
  menu: Menu,
  close: X,
  // FA-05 — the tree canvas's zoom controls. `fit` frames the whole tree: Scan's
  // corner brackets, not Maximize, which the panels already use for full screen.
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  fit: Scan,
  // FA-10 — opens the tree's status key: what each card chip means.
  info: Info,
} satisfies Record<string, LucideIcon>;

/**
 * Sidebar/panel collapse-expand, one pair per orientation. All four kept
 * live per owner review — pick whichever orientation the surface needs.
 */
export const PANEL_TOGGLE_ICONS = {
  left: { close: PanelLeftClose, open: PanelLeftOpen },
  right: { close: PanelRightClose, open: PanelRightOpen },
  top: { close: PanelTopClose, open: PanelTopOpen },
  bottom: { close: PanelBottomClose, open: PanelBottomOpen },
} satisfies Record<string, { close: LucideIcon; open: LucideIcon }>;

/**
 * A05b's navigation pair: back and forward between places (A12a's narrow
 * region bar; `ui/navigation.tsx`'s breadcrumb separator is the forward half).
 */
export const NAV_CHEVRON_ICONS = {
  back: ChevronLeft,
  forward: ChevronRight,
} satisfies Record<string, LucideIcon>;

/**
 * Fullscreen/expand toggle. Expand/Shrink is the default pair; Maximize2/
 * Minimize2 is kept as a valid alternate for contexts where it reads better
 * (both pairs were explicitly approved, not narrowed to one).
 */
export const FULLSCREEN_TOGGLE_ICONS = {
  default: { expand: Expand, shrink: Shrink },
  alternate: { expand: Maximize2, shrink: Minimize2 },
} satisfies Record<string, { expand: LucideIcon; shrink: LucideIcon }>;

/**
 * Overflow menu trigger. Both orientations kept live per owner review —
 * horizontal is the more common default, vertical for specific
 * vertical-menu contexts.
 */
export const OVERFLOW_ICONS = {
  horizontal: MoreHorizontal,
  vertical: MoreVertical,
} satisfies Record<string, LucideIcon>;

/**
 * Icons deliberately NOT covered by this mapping — kept as-is, not
 * migrated to Lucide. LoginPage.tsx's Google "G" logo stays as MUI's
 * GoogleIcon: Google's brand guidelines require their official logo mark
 * on "Sign in with Google" buttons, so no Lucide substitute is brand-compliant.
 */
export const ICON_EXCEPTIONS = {
  googleSignIn: 'Stays as @mui/icons-material GoogleIcon — brand requirement, not a Lucide candidate.',
} as const;
