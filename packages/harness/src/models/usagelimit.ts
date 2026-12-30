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
const HIT = /^(?:[\w ]{0,20}error:?\s*)?you['’]?ve (?:hit|reached) your (?:([\w'’-]+(?: [\w-]+){0,2}) )?limit\b(.*)/is;
/** Its sentence where what is left to pay with is used up; another model may still answer. */
const OUT = /^(?:[\w ]{0,20}error:?\s*)?(?:you['’]re|your organization is|the organization you['’]re using is) out of (usage credits|extra usage)\b(.*)/is;
const RESETS = /\bresets (?:at )?([a-z0-9][a-z0-9:, ]{0,30}?)(?: \(([\w+/-]{1,40})\))?\s*(?:[.·]|$)/i;

/** The limits that are the whole account's; the engine calls the 5-hour one the session's. */
const WHOLE: Readonly<Record<string, string>> = { "": "Account", usage: "Account", session: "5-hour", "5-hour": "5-hour", weekly: "Weekly", "monthly spend": "Monthly spend", "org's monthly usage": "Org's monthly usage", "org's monthly spend": "Org's monthly spend", "channel's monthly spend": "Channel's monthly spend" };

/** The usage limit an error says was reached, or nothing for any other error. */
export function usageLimit(error: string, timezone?: string): UsageLimit | undefined {
  const said = error.trim();
  const out = OUT.exec(said);
  if (out) return { label: out[1]!.toLowerCase() === "extra usage" ? "Extra usage" : "Usage credits", everything: false, ...resetIn(out[2]!, timezone) };
  const hit = HIT.exec(said);
  if (!hit) return undefined;
  const name = (hit[1] ?? "").toLowerCase().replace(/’/g, "'");
  const whole = Object.hasOwn(WHOLE, name) ? WHOLE[name] : undefined;
  return { label: whole ?? hit[1]!, everything: whole !== undefined, ...resetIn(hit[2]!, timezone) };
}

function resetIn(rest: string, timezone: string | undefined): Pick<UsageLimit, "resets"> {
  const [, at, zone] = RESETS.exec(rest) ?? [];
  return at ? { resets: zone && zone !== timezone ? `${at} (${zone})` : at } : {};
}
