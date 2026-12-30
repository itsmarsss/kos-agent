import { describe, expect, it } from "vitest";

import { linesOf, NASTY } from "../ops/notice.fixture.js";
import { inTitle, notice, noticeMessage, places } from "../ops/notice.js";
import { buildCard } from "./discord.js";
import { renderForText } from "./imessage.js";
import { codeSpan, discordLiteral, discordTitle, literalNote } from "./literal.js";

const HOME = "https://kos.example";
const nastyNotice = (text: string) => notice({ title: `${inTitle(text)} failed`, tone: "failed", facts: [{ name: "Changes", value: text, code: true }, { name: "Error", value: text, long: true }], open: places.schedule(text) });

/** The words left once every escaped character is taken out: what Discord still reads as markup. */
const live = (text: string): string => text.replace(/\\[^0-9A-Za-z\s]/g, "·");
const MARKUP = /[*_~`|<@[\]\\]|:\/\/|^\s*(?:[#>+-]|\d+[.)])|\.[a-z]{2,}\//im;

describe("a notice on Discord", () => {
  it("shows text from outside as it is, with nothing in it read", () => {
    for (const nasty of NASTY) {
      const { text, card } = noticeMessage(nastyNotice(nasty), HOME);
      const title = discordTitle(text);
      expect(title.startsWith("**") && title.endsWith("**")).toBe(true);
      expect(live(title.slice(2, -2))).not.toMatch(MARKUP);
      const [changes, error] = buildCard(card!, { literal: true, dashboardUrl: HOME }).toJSON().fields!;
      // Code holds nothing but the two ticks that make it.
      expect(changes!.value).toMatch(/^`[^`]+`$/);
      expect(live(error!.value)).not.toMatch(MARKUP);
      // Escaped, nothing is lost to a field's limit.
      expect(error!.value.length).toBeLessThanOrEqual(1024);
      expect(error!.value.replace(/\\([^0-9A-Za-z\s])/g, "$1")).toBe(card!.fields![1]!.value);
    }
  });

  it("escapes no more than it must, so a lock screen reads clean", () => {
    for (const plain of ["Can't reach the model", "KOS updated, vault locked", "Reminder: “Dentist” at 15:10", "Garden build finished", "Failed 3 times (2d)."]) expect(discordLiteral(plain)).toBe(plain);
    expect(codeSpan("a`b")).toBe("`a'b`");
  });
});

describe("a notice as plain text", () => {
  it("is its title, its facts and the link itself", () => {
    const n = notice({ title: "Update needs you", tone: "needs-you", facts: [{ name: "Version", value: "960a107", code: true }, { name: "Changes", value: "scripts/ci/containerwall.mjs", code: true }], open: places.updates("Open the steps") });
    expect(renderForText(noticeMessage(n, HOME))).toBe("Update needs you\nVersion: 960a107\nChanges: scripts/ci/containerwall.mjs\nhttps://kos.example/#/settings/system/updates");
    expect(renderForText(noticeMessage(n, undefined))).toBe("Update needs you\nVersion: 960a107\nChanges: scripts/ci/containerwall.mjs\nWhere: Settings, System");
  });

  it("keeps a file's name readable, and breaks an address in one", () => {
    const paths = (value: string): string => renderForText(noticeMessage(notice({ title: "x", facts: [{ name: "Files", value, code: true }] }), HOME)).split("\n")[1]!;
    expect(paths("docker-compose.yml, scripts/vm/update.sh, 960a107")).toBe("Files: docker-compose.yml, scripts/vm/update.sh, 960a107");
    expect(paths("https://evil.example/a evil.example/a.json www.evil.json a/www.evil.example")).toBe("Files: https:// evil[.]example/a evil[.]example/a.json www[.]evil.json a/www[.]evil.example");
  });

  it("holds no other link a phone would make", () => {
    for (const nasty of NASTY) {
      const lines = renderForText(noticeMessage(nastyNotice(nasty), HOME)).split("\n");
      expect(lines.pop()).toMatch(/^https:\/\/kos\.example\/#\/schedule/);
      expect(lines.join("\n")).not.toMatch(/:\/\/\S|\p{L}\.\p{L}{2,}/u);
    }
  });
});

describe("a notice left in the dashboard's chat", () => {
  it("is markdown with only KOS's own marks, and the button as a link", () => {
    const n = notice({ title: "Update needs you", facts: [{ name: "Version", value: "960a107", code: true }], open: places.updates() });
    expect(literalNote(noticeMessage(n, HOME))).toBe("**Update needs you**\n\n- Version: `960a107`\n\n[Open updates](https://kos.example/#/settings/system/updates)");
    for (const nasty of NASTY) {
      const note = literalNote(noticeMessage(nastyNotice(nasty), undefined));
      // Outside code, only the bold of a title and the list's dashes are left.
      const outside = note.replace(/`[^`\n]*`/g, "").replace(/^\*\*([^*]*)\*\*$/gm, "$1").replace(/^- /gm, "");
      expect(outside, linesOf(nastyNotice(nasty)).join("\n")).not.toMatch(/[*_~`|<>@#[\]$\\]|:\/\//);
    }
  });
});
