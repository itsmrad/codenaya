import { createStoredChoice } from "@/features/sandbox-preview/hooks/use-stored-choice";

const useQuietChoice = createStoredChoice(
  "codenaya:quiet-chat",
  (value): value is "on" | "off" => value === "on" || value === "off",
  "off",
);

/** Whether the chat leaves out finished technical steps. Kept in this browser, for every project. */
export const useQuietChat = () => {
  const [choice, setChoice] = useQuietChoice();
  const quiet = choice === "on";
  return { quiet, toggleQuiet: () => setChoice(quiet ? "off" : "on") };
};
