/** An account's usage limit, as the engine's error words it. */
export interface UsageLimit {
  /** Which one: "Weekly", "5-hour", a model's name. */
  label: string;
  /** When it resets, in the engine's words, with their time zone where it is not the owner's. */
  resets?: string;
  /** It stops every model of the account's, as far as its name says; one named after anything else may be one model's. */
  everything: boolean;
}

/** The subscription engine's own sentence, alone or after its "API Error:": "You've hit your weekly limit · resets Dec 8, 2pm (America/Toronto)". */
const HIT = /^(?:[\w ]{0,20}error:?\s*)?you['’]?ve (?:hit|reached) your (?:([\w-]+(?: [\w-]+){0,2}) )?limit\b(.*)/is;
const RESETS = /\bresets (?:at )?([a-z0-9][a-z0-9:, ]{0,30}?)(?: \(([\w+/-]{1,40})\))?\s*(?:[.·]|$)/i;

/** The limits that are the whole account's; the engine calls the 5-hour one the session's. */
const WHOLE: Readonly<Record<string, string>> = { "": "Account", usage: "Account", session: "5-hour", "5-hour": "5-hour", weekly: "Weekly", "monthly spend": "Monthly spend" };

/** The usage limit an error says was reached, or nothing for any other error. */
export function usageLimit(error: string, timezone?: string): UsageLimit | undefined {
  const hit = HIT.exec(error.trim());
  if (!hit) return undefined;
  const name = (hit[1] ?? "").toLowerCase();
  const whole = Object.hasOwn(WHOLE, name) ? WHOLE[name] : undefined;
  const [, at, zone] = RESETS.exec(hit[2]!) ?? [];
  return { label: whole ?? hit[1]!, everything: whole !== undefined, ...(at ? { resets: zone && zone !== timezone ? `${at} (${zone})` : at } : {}) };
}
