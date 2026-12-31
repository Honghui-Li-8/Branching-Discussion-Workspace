import { type KeyboardEvent, type RefObject, type SubmitEvent, useId } from "react";
import { Button } from "../ui/button";
import { mergeControlAria } from "../merge/mergeFlowState";
import type { ComposerSend } from "./composerState";
import { DEFAULT_COMPOSER_HINT } from "./conversationComposerConstants";


type ConversationComposerProps = {
  conversationModel: string;
  setConversationModel: (nextModel: string) => void;
  conversationInputText: string;
  onConversationInputChange: (nextValue: string) => void;
  onInputResize: () => void;
  onConversationKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Send's activation (click, Enter or Space on Send): the panel sends, or runs the state's refusal. */
  onConversationSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  conversationInputRef: RefObject<HTMLTextAreaElement | null>;
  /** Send's state, from `deriveComposer`. */
  send: ComposerSend;
  /** The element already showing Send's reason (the status line, or Merge's reason), so it is not shown twice. */
  sendReasonElsewhereId?: string | null;
  /** The box's placeholder: a hint the caller sets (a suggested input or follow-up); today's text by default. */
  hint?: string;
};

// A11d (H4): Send is never natively `disabled`, which would drop focus to the
// page. Unavailable is `aria-disabled` with its reason linked as Send's
// description; busy is `aria-busy` too, with the label kept as "Send" and the
// busy text on the status line (R1-9). Activation always reaches the panel,
// which refuses exactly as Enter does. The same treatment as the merge controls.
const SEND_STATE_CLASS = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-busy:cursor-wait focus-visible:ring-focus";

export const ConversationComposer = ({
  conversationModel,
  setConversationModel,
  conversationInputText,
  onConversationInputChange,
  onInputResize,
  onConversationKeyDown,
  onConversationSubmit,
  conversationInputRef,
  send,
  sendReasonElsewhereId = null,
  hint = DEFAULT_COMPOSER_HINT,
}: ConversationComposerProps) => {
  // Model picker UI is intentionally disabled for initial plumbing.
  // Keep these references to preserve wiring and satisfy strict TS no-unused checks.
  void conversationModel;
  void setConversationModel;
  const reasonId = useId();
  const reason = send.state === "disabled" ? (send.reason ?? null) : null;
  const showsReason = reason !== null && !sendReasonElsewhereId;

  return (
    <form
      className="shrink-0 border-t border-border-default bg-bg-default px-4 py-3"
      onSubmit={onConversationSubmit}
    >
      <div className="flex items-end gap-2">
        {/* At most ten lines (CHAT_INPUT_MAX_LINES), in rem; the panel sizes
            the box to its content within these bounds. */}
        <textarea
          ref={conversationInputRef}
          value={conversationInputText}
          onChange={(event) => onConversationInputChange(event.target.value)}
          onInput={onInputResize}
          onKeyDown={onConversationKeyDown}
          aria-label="Message"
          className="min-h-6 max-h-60 w-full resize-none rounded-md border border-border-default bg-bg-subtle px-3 py-2 text-body leading-6 text-text-default transition-colors focus:border-accent-default focus:bg-bg-default focus:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"
          placeholder={hint}
          rows={1}
        />
        <Button
          type="submit"
          size="sm"
          className={SEND_STATE_CLASS}
          {...mergeControlAria(send, sendReasonElsewhereId ?? reasonId)}
        >
          Send
        </Button>
      </div>
      {/* Not shown while the follow-up menu is open: its own "Type a
          follow-up first." sits just above, and the menu is where the user is
          (review F13). Still Send's description. Keyed to the panel's
          `data-conversation-panel`, not its element (A13 stage 2 made it a
          section). */}
      {showsReason ? (
        <p
          id={reasonId}
          className="m-0 mt-1 text-right text-caption text-text-muted [[data-conversation-panel]:has([data-followup-menu])_&]:hidden"
        >
          {reason}
        </p>
      ) : null}
    </form>
  );
};
