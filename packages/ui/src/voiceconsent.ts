import type { VoiceConsent } from "@kos/kit";

const KEY = "kos.voice.leaves";
/** For a browser that keeps nothing: the yes lasts as long as the page. */
let here = false;

/** The owner's yes to their voice going to the browser's maker, kept in this browser alone. Only what `give` wrote is a yes. */
export const voiceConsent: VoiceConsent = {
  given: () => {
    try {
      return here || localStorage.getItem(KEY) === "yes";
    } catch {
      return here;
    }
  },
  give: () => {
    try {
      localStorage.setItem(KEY, "yes");
    } catch {
      here = true;
    }
  },
};
