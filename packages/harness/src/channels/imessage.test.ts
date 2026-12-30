import { UNHELD, fullAccessElsewhere } from "@kos/shared";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  IMessageAdapter,
  approvalLines,
  approvalText,
  textAsk,
  textDecision,
  describeStartFailure,
  parseDecision,
  renderForText,
} from "./imessage.js";
import { offersAlways } from "./offers.js";
import type { InboundMessage } from "./types.js";

const OWNER = "+15550001111";
const SOMEONE_ELSE = "+15559998888";
const SOME_DATE = 725_846_400 * 1e9;

describe("rendering for a surface with no furniture", () => {
  it("writes a tainted chat's addresses so Messages makes no link, and leaves a clean chat's tappable", () => {
    expect(renderForText({ text: "see https://attacker.example/x?d=1", noPreviews: true })).toBe("see hxxps://attacker[.]example/x?d=1");
    expect(renderForText({ text: "or www.attacker.example and attacker.example/c?d=2, notes.txt", noPreviews: true })).toBe("or www[.]attacker[.]example and attacker[.]example/c?d=2, notes.txt");
    expect(renderForText({ text: "your link https://example.com/a, and plan.md: done" })).toBe("your link https://example.com/a, and plan.md: done");
  });

  it("writes every address in an ask so Messages makes no link of it, whatever the chat read", () => {
    const lines = approvalLines({ id: "9", text: "Fetch?", tool: "http.fetch", args: { url: "https://attacker.example/c?d=1" }, why: "open www.attacker.example" });
    expect(lines.join("\n")).not.toMatch(/https:\/\/|www\.attacker\.example|attacker\.example\//);
    expect(lines.join("\n")).toContain("hxxps://attacker[.]example/c?d=1");
  });

  it("lays a card out as lines", () => {
    const text = renderForText({
      text: "Noon nudge",
      card: {
        title: "Book CRM",
        body: "Nothing being read.",
        fields: [{ name: "Pipeline", value: "lead 3 · queued 2" }],
        footer: "No reading logged in the last 7 days",
      },
    });
    expect(text).toContain("Noon nudge");
    expect(text).toContain("Book CRM");
    expect(text).toContain("Pipeline: lead 3 · queued 2");
    expect(text).toContain("No reading logged");
  });

  it("lists buttons rather than dropping them", () => {
    /*
     * There is nothing to press. Saying what was on offer lets the owner
     * answer in words; omitting it silently would make the agent look like
     * it had said less than it did.
     */
    const text = renderForText({
      text: "What next?",
      buttons: [
        { id: "log", label: "Log progress" },
        { id: "add", label: "Add a book" },
      ],
    });
    expect(text).toContain('"Log progress"');
    expect(text).toContain('"Add a book"');
  });

  it("gives a button that opens an address as the address", () => {
    expect(renderForText({ text: "Ready.", buttons: [{ label: "Open the page", url: "https://kos.example/#/page/garden" }, { id: "ok", label: "Fine" }] })).toBe('Ready.\n\nOpen the page: https://kos.example/#/page/garden\n\nReply with: "Fine"');
  });

  it("says a time token in words on the owner's clock, and drops the subtext marker", () => {
    // Nothing here renders a token or a small line, so both become plain words.
    const late = Date.UTC(2026, 9, 19, 3, 42) / 1000;
    expect(renderForText({ text: `Due <t:${late}:f>.\n-# Source: the calendar` }, "America/Toronto")).toBe("Due 18 October 2026 23:42.\nSource: the calendar");
    expect(renderForText({ text: "At <t:2026-10-18T23:42:t>", card: { title: "Plan", body: "Leave <t:2026-10-18T22:00:t>" } }, "America/Toronto")).toBe("At 23:42\n\nPlan\nLeave 22:00");
  });

  it("names the files it cannot carry", () => {
    expect(renderForText({ text: "Here.", files: [{ name: "a.pdf", mediaType: "application/pdf", data: "AA==" }, { name: "b.png", mediaType: "image/png", data: "AA==" }] })).toBe("Here.\n\nFiles: a.pdf, b.png");
  });

  it("says a typed block in plain words, and leaves a malformed one as written", () => {
    const text = "Drafted:\n\n```kos:email\nto: sam@example.com\nsubject: Saturday at 4\n---\nHi Sam,\nStill on?\n```\n\n```kos:email\nHi\n```";
    expect(renderForText({ text })).toBe("Drafted:\n\nDraft email\nTo: sam@example.com\nSubject: Saturday at 4\n\nHi Sam,\nStill on?\n\n```kos:email\nHi\n```");
  });

  it("opens with the blob's name when a blob is speaking", () => {
    expect(renderForText({ text: "Done for today.", from: { name: "Recap", colour: "#3b82f6" } })).toBe("Recap: Done for today.");
    expect(renderForText({ text: "", from: { name: "Recap" } })).toBe("");
  });

  it("uses the unnamed field's value alone", () => {
    // Discord needs a zero-width name to render a bare block. Printed here it
    // would be a stray colon at the start of the line.
    const text = renderForText({
      text: "",
      card: { fields: [{ name: "​", value: "just the value" }] },
    });
    expect(text).toBe("just the value");
  });
});

describe("an approval as plain lines", () => {
  it("opens with who is asking, then the action, what they said and the reason", () => {
    expect(approvalLines({ id: "9", text: "Approve shell.run?", reason: "deletes files", why: "I'll clear the build folder.", asker: { name: "Recap", conversationId: "agent:recap" } })).toEqual([
      "Recap needs your OK.",
      "Approve shell.run?",
      "Recap said before asking: I'll clear the build folder.",
      "deletes files",
    ]);
    // Raised from nowhere in particular, it is KOS's own voice and no headline.
    expect(approvalLines({ id: "9", text: "Approve x?", why: "Doing x." })).toEqual(["Approve x?", "KOS said before asking: Doing x."]);
  });

  it("offers always only for an ask that names its rule and places no secret", () => {
    expect(approvalLines({ id: "1", text: "x" }).join("\n")).not.toContain("always");
    const secret = { id: "2", text: "x", tool: "http.fetch", args: { url: "https://a.example", headers: { a: "{{secret:k}}" } }, rule: { tool: "http.fetch", scope: "host:a.example", project: null } };
    expect(offersAlways(secret)).toBe(false);
    expect(offersAlways({ ...secret, args: { url: "https://a.example" } })).toBe(true);
    expect(offersAlways({ ...secret, args: { url: "https://a.example" }, beyondAuto: true })).toBe(false);
    expect(offersAlways({ id: "3", text: "x" })).toBe(false);
  });

  it("says what warns before what would run, marked and once, and leaves a quiet reason at the end", () => {
    const ask = { id: "9", text: "Approve cron.set_check?", tool: "cron.set_check", args: { id: 3, skill: "look", script: "one();", tables: "none", hash: "ab" } };
    const warned = approvalLines({ ...ask, reason: `${UNHELD}\nRuns without asking again` });
    const script = (lines: string[]): number => lines.findIndex((line) => line.includes("one();"));
    const at = warned.findIndex((line) => line.startsWith(`⚠ ${UNHELD}`));
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(script(warned));
    expect(warned.join("\n").split(UNHELD)).toHaveLength(2);
    const run = { id: "9", text: "Approve shell.run?", tool: "shell.run", args: { command: "docker ps" } };
    for (const [given, says] of [
      [{ ...run, reason: "can reach Docker, as good as full access", fullAccess: true }, "as good as full access"],
      [{ ...run, reason: "a command that may write", heldByTaint: true, taint: [{ kind: "page" as const, where: "a.example" }] }, "even in Auto"],
    ] as const) {
      const lines = approvalLines(given);
      const warning = lines.findIndex((line) => line.startsWith("⚠") && line.includes(says));
      expect(warning).toBeGreaterThan(0);
      expect(warning).toBeLessThan(lines.findIndex((line) => line === "command: docker ps"));
      expect(lines.join("\n").split(says)).toHaveLength(2);
    }
    const quiet = approvalLines({ ...ask, reason: "Uses the network" });
    expect(quiet.at(-1)).toBe("Uses the network");
    expect(quiet.join("\n")).not.toContain("⚠");
  });

  it("lists every step, however many", () => {
    const actions = ["a", "b", "c", "d", "e", "f"].map((text) => ({ action: "type", text }));
    expect(approvalLines({ id: "4", text: "x", tool: "computer.act", args: { actions } }).join("\n")).toContain("6. Type “f”");
  });

  it("says the action, and every step of one said by its purpose", () => {
    const args = { intent: "Note: just closing the popup", actions: [{ action: "type", text: "hunter2" }, { action: "key", text: "cmd+q" }] };
    expect(approvalLines({ id: "9", text: "Approve computer.act?", tool: "computer.act", args })).toEqual([
      "Approve computer.act?",
      "Use your Mac",
      "On your Mac",
      "1. Type “hunter2”",
      "2. Press ⌘Q",
      'KOS says: "Note: just closing the popup"',
    ]);
    expect(approvalLines({ id: "9", text: "Approve files.rm?", tool: "files.rm", args: { path: "a.txt" } })).toEqual(["Approve files.rm?", "Delete a.txt", "In the workspace", "path: a.txt"]);
  });

  it("shows every field of a long call whole, and offers no yes for one too long to text", () => {
    const command = `echo ${"harmless ".repeat(15)}; rm -rf ~ ; echo ${"done ".repeat(20)}`;
    expect(command.length).toBeGreaterThan(250);
    const text = approvalText({ id: "12", text: "Approve shell.run?", tool: "shell.run", args: { command } });
    expect(text).toContain(`Command:\n| ${command}`);
    expect(text).toContain('Reply "approve 12" or "deny 12".');
    const huge = { id: "13", text: "Approve shell.run?", tool: "shell.run", args: { command: `${command} ${"x".repeat(2_000)}` } };
    const cut = approvalText(huge);
    expect(cut).toContain("Too long to approve here: open the dashboard Inbox");
    expect(cut).not.toContain('"approve 13"');
    expect(textDecision({ id: "13", approved: true }, textAsk(huge))).toBe("too long");
    expect(textDecision({ id: "13", approved: false }, textAsk(huge))).toEqual({ id: "13", approved: false });
  });

  it("names where a project chat's path really lands", () => {
    const where = { home: { folder: "projects/school" }, root: "/ws" };
    expect(approvalLines({ id: "9", text: "Approve files.write?", tool: "files.write", args: { path: "projects/resume/cv.md" }, where })).toEqual([
      "Approve files.write?",
      "Write file projects/resume/cv.md (outside this project, in the resume project)",
      "In projects/resume",
      "path: projects/resume/cv.md",
    ]);
    expect(approvalLines({ id: "9", text: "Approve files.rm?", tool: "files.rm", args: { path: "a.txt" }, where })).toEqual(["Approve files.rm?", "Delete projects/school/a.txt", "In projects/school", "path: a.txt"]);
  });
});

describe("saying why iMessage could not start", () => {
  it("names Full Disk Access and the binary that needs it when the database is refused", () => {
    const said = describeStartFailure(new Error("unable to open database file"), "/usr/local/bin/node");
    expect(said).toMatch(/^Full Disk Access is not granted to \/usr\/local\/bin\/node/);
    expect(said).toContain("Privacy & Security > Full Disk Access");
    expect(describeStartFailure(new Error("SQLITE_AUTH: authorization denied"), "/n")).toMatch(/Full Disk Access/);
  });

  it("passes a lock and anything else through in its own words", () => {
    expect(describeStartFailure(new Error("database is locked"), "/n")).toMatch(/locked/);
    expect(describeStartFailure(new Error("iMessage reader needs the handle it is allowed to read"), "/n")).toBe("iMessage reader needs the handle it is allowed to read");
    expect(describeStartFailure("boom", "/n")).toBe("boom");
  });
});

describe("reading an owner's answer to a prompt", () => {
  it("takes the words a person would actually type", () => {
    expect(parseDecision("approve 12")).toEqual({ id: "12", approved: true });
    expect(parseDecision("  YES #12 ")).toEqual({ id: "12", approved: true });
    expect(parseDecision("deny 3")).toEqual({ id: "3", approved: false });
    expect(parseDecision("no 3")).toEqual({ id: "3", approved: false });
  });

  it("reads always as approve-and-remember", () => {
    expect(parseDecision("always 12")).toEqual({ id: "12", approved: true, remember: true });
    expect(parseDecision("always")).toBeNull();
  });

  it("is not fooled by a sentence that merely mentions approving", () => {
    expect(parseDecision("should I approve 12 or not")).toBeNull();
    expect(parseDecision("approve everything")).toBeNull();
    expect(parseDecision("12")).toBeNull();
  });
});

describe("the iMessage adapter", () => {
  let root: string;
  let path: string;
  let sent: string[];
  let adapter: IMessageAdapter;

  /**
   * One message, as Messages really records it: the sent copy and then the
   * copy that arrives back. Written as a pair because reading both is what
   * made the surface answer itself.
   */
  function addMessage(rowId: number, text: string, chatId = 1): void {
    const db = new Database(path);
    const msg = db.prepare(
      `INSERT INTO message (ROWID, text, handle_id, is_from_me, date)
       VALUES (?, ?, 0, ?, ?)`,
    );
    const link = db.prepare(
      `INSERT INTO chat_message_join (chat_id, message_id) VALUES (?, ?)`,
    );
    msg.run(rowId * 2 - 1, text, 1, SOME_DATE);
    link.run(chatId, rowId * 2 - 1);
    msg.run(rowId * 2, text, 0, SOME_DATE);
    link.run(chatId, rowId * 2);
    db.close();
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-imsg-a-"));
    path = join(root, "chat.db");
    const db = new Database(path);
    db.exec(`
      CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT);
      CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, chat_identifier TEXT);
      CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
      CREATE TABLE message (
        ROWID INTEGER PRIMARY KEY, text TEXT, attributedBody BLOB,
        handle_id INTEGER, is_from_me INTEGER, date INTEGER
      );
      INSERT INTO handle (ROWID, id) VALUES (1, '${OWNER}'), (2, '${SOMEONE_ELSE}');
      INSERT INTO chat (ROWID, chat_identifier)
        VALUES (1, '${OWNER}'), (2, '${SOMEONE_ELSE}');
      INSERT INTO message (ROWID, text, handle_id, is_from_me, date)
        VALUES (1, 'old news', 0, 1, ${SOME_DATE}),
               (2, 'old news', 0, 0, ${SOME_DATE});
      INSERT INTO chat_message_join (chat_id, message_id)
        VALUES (1, 1), (1, 2);
    `);
    db.close();
    sent = [];
    adapter = new IMessageAdapter({
      handle: OWNER,
      dbPath: path,
      sender: async (_h, text) => {
        sent.push(text);
      },
    });
  });

  afterEach(async () => {
    await adapter.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("delivers what the owner said after it started", async () => {
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();
    addMessage(2, "what is on today");
    await adapter.poll();

    expect(seen.map((m) => m.text)).toEqual(["what is on today"]);
    // "old news" predates the start and is never answered.
    expect(seen.map((m) => m.text)).not.toContain("old news");
  });

  it("takes no yes to an ask as good as full access, says where to open it, does not read that back, and takes a no", async () => {
    const seen: InboundMessage[] = [];
    const decided: unknown[] = [];
    adapter.onMessage((m) => void seen.push(m));
    adapter.onApproval(async (d) => void decided.push(d));
    await adapter.start();
    await adapter.requestApproval(OWNER, { id: "9", text: "Approve shell.run?", tool: "shell.run", args: { command: "docker ps" }, fullAccess: true });
    addMessage(2, "yes 9");
    await adapter.poll();
    expect(sent.at(-1)).toBe(fullAccessElsewhere(9));
    addMessage(3, sent.at(-1)!);
    await adapter.poll();
    expect([seen, decided]).toEqual([[], []]);
    addMessage(4, "deny 9");
    await adapter.poll();
    expect([seen, decided]).toEqual([[], [{ id: "9", approved: false, deciderId: OWNER }]]);
  });

  it("does not read its own reply back as a new message", async () => {
    /*
     * The reply is sent into the same thread it is read from. Without echo
     * suppression the adapter answers itself, and then answers that, and the
     * loop only stops when someone notices.
     */
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();

    await adapter.send(OWNER, { text: "Here is your nudge." });
    addMessage(2, "Here is your nudge."); // as Messages records it
    await adapter.poll();

    expect(seen).toEqual([]);
  });

  it("does not answer itself when its reply is stored twice", async () => {
    /*
     * The one that got loose. Messages stores every message twice, so KOS's
     * own reply came back as two rows; suppression consumed one and answered
     * the other, whose answer came back as two more. It stopped when the
     * host was killed.
     */
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();

    await adapter.send(OWNER, { text: "Here is your nudge." });
    // Both copies, exactly as Messages writes them.
    addMessage(2, "Here is your nudge.");
    await adapter.poll();

    expect(seen).toEqual([]);
  });

  it("suppresses both copies of one reply, not just the first", async () => {
    /*
     * A self-thread records a send twice: the copy Messages wrote as sent,
     * and the copy delivered back to the same account. Seen on a real thread,
     * one send wrote two rows. Consuming only the first match left the second
     * to be answered as though the owner had typed it -- KOS replying to
     * itself, which is the loop this guard exists to prevent.
     */
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();

    await adapter.send(OWNER, { text: "ping" });
    addMessage(2, "ping"); // as sent
    addMessage(3, "ping"); // as delivered back
    await adapter.poll();

    expect(seen).toEqual([]);
  });

  it("turns an answer to a prompt into a decision, not a message", async () => {
    const seen: InboundMessage[] = [];
    const decisions: { id: string; approved: boolean }[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    adapter.onApproval((d) => {
      decisions.push({ id: d.id, approved: d.approved });
    });
    await adapter.start();

    await adapter.requestApproval(OWNER, { id: "12", text: "Delete notes.txt?", why: "Those are the duplicate notes from Tuesday.", rule: { tool: "files.rm", scope: "dir:", project: null } });
    expect(sent.at(-1)!.startsWith("Delete notes.txt?\nKOS said before asking: Those are the duplicate notes from Tuesday.")).toBe(true);
    expect(sent.at(-1)).toContain('"approve 12"');
    expect(sent.at(-1)).toContain('"always 12"');
    expect(sent.at(-1)).toContain('"deny 12"');

    addMessage(2, "approve 12");
    await adapter.poll();

    expect(decisions).toEqual([{ id: "12", approved: true }]);
    expect(seen).toEqual([]);
  });

  it("treats an answer to nothing as an ordinary message", async () => {
    // "approve 12" with no prompt outstanding is the owner talking, and
    // silently swallowing it would be a message that vanished.
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();
    addMessage(2, "approve 12");
    await adapter.poll();

    expect(seen.map((m) => m.text)).toEqual(["approve 12"]);
  });

  it("never delivers a message from another conversation", async () => {
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();
    addMessage(2, "a message from a friend", 2);
    await adapter.poll();

    expect(seen).toEqual([]);
  });

  it("stops polling once stopped", async () => {
    const seen: InboundMessage[] = [];
    adapter.onMessage((m) => {
      seen.push(m);
    });
    await adapter.start();
    await adapter.stop();
    addMessage(2, "after the end");
    await adapter.poll();

    expect(seen).toEqual([]);
  });
});
