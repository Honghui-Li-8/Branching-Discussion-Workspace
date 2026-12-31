import { type Ref, useId } from 'react'
import { Button } from '../ui/button'
import { FULLSCREEN_TOGGLE_ICONS, ICONS } from '../../lib/icons'
import { mergeControlProps, type MergeFlow } from '../merge/mergeFlowState'

type ConversationPanelHeaderProps = {
  topic: string
  conclusion: string
  isFullscreen: boolean
  onToggleFullScreen: () => void
  /** A12a (C1): below `lg` the panel always fills its region, so the toggle has nothing to do. */
  showFullscreenToggle?: boolean
  onClose: () => void
  /** Which merge controls show, and in what state; absent from both when omitted. */
  mergeFlow?: Pick<MergeFlow, 'merge' | 'cancel'>
  /** Merge, for the panel to return focus to once a cancel succeeds. */
  mergeButtonRef?: Ref<HTMLButtonElement>
  onInitiateMerge?: () => void
  onCancelMerge?: () => void
  /** The id for Merge's reason line, when another control (Send) links to it too. */
  mergeReasonId?: string
}

const NO_MERGE_FLOW: Pick<MergeFlow, 'merge' | 'cancel'> = { merge: { state: 'absent' }, cancel: { state: 'absent' } }

// A11c: merge controls never use native `disabled`, which drops focus. A
// disabled or busy control stays focusable with `aria-disabled`, links its
// visible reason as its description, and ignores activation (`mergeControlProps`).
const MERGE_CONTROL_STATE_CLASS = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-busy:cursor-wait'

export const ConversationPanelHeader = ({
  topic,
  conclusion,
  isFullscreen,
  onToggleFullScreen,
  showFullscreenToggle = true,
  onClose,
  mergeFlow = NO_MERGE_FLOW,
  mergeButtonRef,
  onInitiateMerge,
  onCancelMerge,
  mergeReasonId: sharedMergeReasonId,
}: ConversationPanelHeaderProps) => {
  const ownMergeReasonId = useId()
  const mergeReasonId = sharedMergeReasonId ?? ownMergeReasonId
  const cancelReasonId = useId()
  const { merge, cancel } = mergeFlow
  const FullscreenIcon = isFullscreen
    ? FULLSCREEN_TOGGLE_ICONS.default.shrink
    : FULLSCREEN_TOGGLE_ICONS.default.expand

  return (
    <header className="@container relative shrink-0 border-b border-border-default bg-bg-default px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        {/* The title keeps its natural width first; the conclusion shrinks three
            times as readily, so a long conclusion never squeezes the topic. */}
        <div className="flex min-w-0 grow items-start gap-2">
          {showFullscreenToggle ? (
            <Button
              variant="ghost"
              size="sm"
              className="mt-0.5 shrink-0 px-2"
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              onClick={onToggleFullScreen}
              aria-label="Toggle fullscreen conversation panel"
              aria-pressed={isFullscreen}
            >
              <FullscreenIcon className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
          <div className="min-w-0">
            <p className="m-0 text-caption font-medium uppercase tracking-wide text-text-muted">Topic</p>
            <h2
              className="mt-0.5 text-title font-medium text-text-default"
              style={{ overflowWrap: 'anywhere' }}
            >
              {topic}
            </h2>
          </div>
        </div>
        {/* Supplementary: shown only when the header itself is at least 32rem
            wide (A11d, R1-7), so a narrow docked panel never squeezes the topic
            beside the actions, whatever the viewport, while the default 560px
            docked panel still shows it (review F4). It is an excerpt of the
            last assistant message, which the message list below renders in
            full at every width, so hiding it loses nothing. The title
            attribute only restores clamped text when it shows. When it shows
            it keeps at least 8rem (walk W1): a long branch topic beside Merge
            and Close once shrank it to 0px, invisible yet still read by a
            screen reader. At 32rem the topic keeps ~8rem beside it too. An
            empty conclusion (not known, walk W4) renders nothing. */}
        {conclusion ? (
          <p
            className="m-0 hidden min-w-32 max-w-narrow shrink-[3] text-right text-caption text-text-muted @min-[32rem]:line-clamp-3"
            title={conclusion}
          >
            {conclusion}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          {merge.state !== 'absent' ? (
            <Button
              ref={mergeButtonRef}
              variant="secondary"
              size="sm"
              className={MERGE_CONTROL_STATE_CLASS}
              aria-label="Merge branch back to parent"
              {...mergeControlProps(merge, mergeReasonId, onInitiateMerge)}
            >
              <ICONS.merge className="h-4 w-4" aria-hidden="true" />
              {merge.state === 'busy' ? merge.label : 'Merge'}
            </Button>
          ) : null}
          {cancel.state !== 'absent' ? (
            <Button
              variant="ghost"
              size="sm"
              className={MERGE_CONTROL_STATE_CLASS}
              aria-label="Cancel merge proposal"
              {...mergeControlProps(cancel, cancelReasonId, onCancelMerge)}
            >
              {cancel.state === 'busy' ? cancel.label : 'Cancel merge'}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close conversation">
            Close
          </Button>
        </div>
      </div>
      {merge.state === 'disabled' && merge.reason ? (
        <p id={mergeReasonId} className="m-0 mt-1 text-right text-caption text-text-muted">
          {merge.reason}
        </p>
      ) : null}
      {cancel.state === 'disabled' && cancel.reason ? (
        <p id={cancelReasonId} className="m-0 mt-1 text-right text-caption text-text-muted">
          {cancel.reason}
        </p>
      ) : null}
    </header>
  )
}
