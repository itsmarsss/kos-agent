import { withoutUnseen } from "@kos/shared";

/** The most kept of it as it comes, and of it shown. */
const KEPT = 16_000;
const LINES = 20;
const LONGEST = 4_000;

/** The end of what a server prints beside its answers, for the owner to read why it will not start: its own words, so for its sheet alone. */
export class Printed {
  private text = "";
  private cut = false;

  hear(chunk: Buffer | string): void {
    const all = this.text + chunk.toString();
    this.cut ||= all.length > KEPT;
    this.text = all.slice(-KEPT);
  }

  /** Its last lines as plain text, `scrub` taking the secrets out; nothing where it printed none. */
  last(scrub: (text: string) => string): string | undefined {
    // The first line of a cut text may be the end of a secret, which nothing would know; with no other, there is nothing to show.
    const first = this.text.indexOf("\n");
    if (this.cut && first < 0) return undefined;
    const whole = this.cut ? this.text.slice(first + 1) : this.text;
    const lines = whole
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .split(/\r?\n|\r/)
      .map((line) => withoutUnseen(line.replace(/\t/g, "  ")).trimEnd())
      .filter(Boolean);
    return scrub(lines.join("\n")).split("\n").slice(-LINES).join("\n").slice(-LONGEST) || undefined;
  }
}
