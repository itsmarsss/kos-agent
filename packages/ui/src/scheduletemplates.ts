/**
 * Whole jobs to start from.
 *
 * A blank prompt box asks the owner to invent the job that every assistant
 * is asked for first. These are written the way the owner would say them,
 * send their answer through notify (a job's reply otherwise stays in its
 * own thread), and say what to do when a calendar or mail tool is not
 * there, so they are useful before anything is wired and better after.
 */
export interface ScheduleTemplate {
  id: string;
  label: string;
  name: string;
  schedule: string;
  /** A self-prompt job's instruction. */
  prompt?: string;
  /** Or fixed tool calls, for a job that needs no model. */
  actions?: { tool: string; args: Record<string, unknown> }[];
}

export const TEMPLATES: readonly ScheduleTemplate[] = [
  {
    id: "brief",
    label: "Morning brief",
    name: "Morning brief",
    schedule: "30 7 * * 1-5",
    prompt: [
      "Write my morning brief and send it to me with notify, as one message.",
      "Today's calendar first: each event with its time and where, and the first thing I have to be at.",
      "Then mail from the last 24 hours that needs a reply or a decision from me, one line each: who, and what they want.",
      "Then anything KOS has scheduled for today or left unfinished.",
      "Under twelve lines, plain text, no headers. Leave out a section with nothing in it.",
      "If a calendar or mail tool is not available, say so in one line and go on with the rest.",
    ].join("\n"),
  },
  {
    id: "review",
    label: "Weekly review",
    name: "Weekly review",
    schedule: "0 8 * * 1",
    prompt: [
      "Write my weekly review and send it to me with notify, as one message.",
      "What happened last week across my projects and schedules: what ran, what failed, what I decided.",
      "What this week's calendar holds, if a calendar tool is available.",
      "Then up to three things worth deciding or doing first.",
      "Under twenty lines, plain text, no headers.",
    ].join("\n"),
  },
  {
    id: "watch",
    label: "Watch a page",
    name: "Watch: example.com",
    schedule: "0 */6 * * *",
    // One fixed call and no model: the browser reads the page and says what
    // changed, and tells the owner itself.
    actions: [{ tool: "browser.watch", args: { url: "https://example.com", tell: true } }],
  },
  {
    id: "script",
    label: "Run a script",
    name: "Run a script",
    schedule: "0 9 * * *",
    // A promoted script skill, picked below: no model turn, no ask.
    actions: [{ tool: "skills.run", args: { name: "" } }],
  },
  {
    id: "command",
    label: "Run a command",
    name: "Run a command",
    schedule: "0 */6 * * *",
    // A shell line in the workspace. It asks the first time; Always on that
    // ask remembers the program, and the runs after it are free.
    actions: [{ tool: "shell.run", args: { command: "echo hello" } }],
  },
];
