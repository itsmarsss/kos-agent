import type { AskRule } from "./ask.js";
import { toolWords } from "./toolwords.js";

/**
 * What a remembered yes keeps, in one short line: which calls stop asking,
 * as wide as the rule is and no narrower. Consent, so it is on the card
 * beside the button at every size; where to take it back is in the tooltip.
 */

/** The verbs a tool's words start with, as "x stops asking" says them; a tool whose words start with another keeps its own name. */
const DOING: Readonly<Record<string, string>> = {
  Add: "Adding", Allow: "Allowing", Archive: "Archiving", Change: "Changing", Clear: "Clearing", Click: "Clicking", Close: "Closing", Comment: "Commenting",
  Copy: "Copying", Create: "Creating", Delete: "Deleting", Download: "Downloading", Duplicate: "Duplicating", Edit: "Editing", End: "Ending", Export: "Exporting",
  Fetch: "Fetching", Get: "Getting", Hand: "Handing", Link: "Linking", List: "Listing", Look: "Looking", Make: "Making", Merge: "Merging", Move: "Moving",
  Open: "Opening", Pause: "Pausing", Promote: "Promoting", Put: "Putting", React: "Reacting", Read: "Reading", Remove: "Removing", Rename: "Renaming",
  Reply: "Replying", Restore: "Restoring", Resume: "Resuming", Run: "Running", Save: "Saving", Search: "Searching", Send: "Sending", Set: "Setting",
  Share: "Sharing", Start: "Starting", Stop: "Stopping", Switch: "Switching", Test: "Testing", Update: "Updating", Upload: "Uploading", Use: "Using",
  Visit: "Visiting", Watch: "Watching", Work: "Working", Write: "Writing",
};

/** The tool's words as something done: "Writing a file"; the tool's own name where they do not start with a verb. */
function doing(tool: string): string {
  const [verb, ...rest] = toolWords(tool).split(" ");
  const said = DOING[verb!];
  return said ? [said, ...rest].join(" ") : tool;
}

/** `destination` names where a rule's `to:` scope sends, as the caller knows it. */
export function alwaysKeeps(rule: AskRule, destination: (what: string) => string): string {
  const forJob = rule.job !== undefined && rule.job !== null;
  const within = forJob ? " on this schedule" : rule.project ? ` in the project ${rule.project}` : "";
  const at = rule.scope?.indexOf(":") ?? -1;
  const kind = rule.scope === null ? "" : at < 0 ? rule.scope : rule.scope.slice(0, at);
  const what = rule.scope === null || at < 0 ? "" : rule.scope.slice(at + 1);
  const stops = (act: string, rest = ""): string => `${act} stops asking${within}${rest}.`;
  const pages = (where: string): string => `Clicking, typing and opening pages on ${what} in ${where} stop asking${within}. Running script there still asks.`;
  switch (kind) {
    case "":
      if (/^mcp\.[^.]+\.(send_email|email_send)$/.test(rule.tool)) return stops(`Sending email through ${rule.tool.split(".")[1]}`, ", to anyone");
      return stops(doing(rule.tool), ", whatever it is given");
    case "your-chrome":
      return pages("your Chrome");
    case "site":
      return pages("KOS's browser");
    case "dir":
      return stops(`${doing(rule.tool)} in ${what}, and in the folders under it,`);
    case "file":
      return stops(`${doing(rule.tool)}, ${what} alone,`);
    case "host":
      return stops(`Any request to ${what}`);
    case "cmd":
      return stops(`Running ${what} on its own`, "; a chain, a pipe, and a line KOS can see deletes, writes over a file or uses the network still ask");
    case "table":
      return rule.tool === "sql" ? stops(`Changing rows of ${what}`, "; removing them still asks") : stops(`${doing(rule.tool)}, ${what} alone,`);
    case "to":
      return stops(rule.tool === "notify" ? `Posting to ${destination(what)}` : `${doing(rule.tool)}, to ${destination(what)},`);
    default:
      return stops(`${doing(rule.tool)}, to the same place,`);
  }
}
