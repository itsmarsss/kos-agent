import { toast } from "@kos/kit";
import { ASK, type ChatMode } from "@kos/shared";
import { useEffect, useState } from "react";

import { api, ChatSettingsError, type Conversation } from "./api.js";

/** A refusal's first sentence, without its full stop: "KOS is halted. Resume it, then set Auto." is "KOS is halted". */
const firstSentence = (words: string): string => words.split(/\.(?:\s|$)/)[0]!.trim();

/**
 * The chat's mode as the composer shows it: what the list says (only a chat
 * in Auto carries one), or what the owner just chose until the list catches
 * up. Setting it goes to KOS, which tells every other surface showing the chat;
 * refused, the chip goes back and a toast says why.
 */
export function useChatMode(chat: Conversation | undefined, onChanged: () => void): [ChatMode, (mode: ChatMode) => void] {
  const [chosen, setChosen] = useState<{ id: string; mode: ChatMode } | null>(null);
  const listed = chat?.mode ?? ASK;
  // The list has read again since: it holds the truth, whichever surface set it.
  useEffect(() => setChosen(null), [chat?.mode?.mode, chat?.mode?.until, chat?.mode?.sessions]);
  const set = (mode: ChatMode): void => {
    if (!chat) return;
    setChosen({ id: chat.id, mode });
    void api.setChatMode(chat.id, mode).then(onChanged, (err: unknown) => {
      setChosen(null);
      // The chip goes back, so why is said: KOS's no (Auto while it is halted) in its first sentence, anything else as a failure.
      if (err instanceof ChatSettingsError && err.refusal.reason === "refused") toast.info(firstSentence(err.refusal.error));
      else toast.error(err);
    });
  };
  return [chosen && chosen.id === chat?.id ? chosen.mode : listed, set];
}
