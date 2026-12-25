import { ComposerChips } from "@/features/conversations/components/composer-attachments";
import { EMPTY_DRAFT } from "@/features/conversations/store/chat-drafts";
import { START_DRAFT_KEY } from "@/features/conversations/store/clear-chat-drafts";

/** The pictures in the landing prompt box. Its own chunk, loaded with the first picture. */
export const LandingPictures = () => <ComposerChips draftKey={START_DRAFT_KEY} draft={EMPTY_DRAFT} markUp={false} />;
