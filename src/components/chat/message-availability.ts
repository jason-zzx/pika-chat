import { createContext } from "react";

/** Which message-level operations are currently usable. These flip with every
 * turn (start/finish) and model pick, so they travel by context instead of by
 * callback-or-`undefined` props: a prop flip re-renders every memoized
 * `MessageItem` (and its Markdown); a context change re-renders only the
 * components that render the entries. */
export type MessageAvailability = {
  canEdit: boolean;
  canShare: boolean;
  canEditImage: boolean;
  canAddKnowledge?: boolean;
  canTranslate: boolean;
  assistantId?: string;
  topicId?: string;
};

// Everything available: a tree without a provider (tests, previews) gates
// purely on which callbacks it passed.
export const MessageAvailabilityContext = createContext<MessageAvailability>({
  canEdit: true,
  canShare: true,
  canEditImage: true,
  canTranslate: true,
});
