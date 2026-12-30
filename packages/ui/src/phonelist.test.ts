import { describe, expect, it } from "vitest";

import type { Conversation, Project } from "./api.js";
import { listedChats, projectListed, shownArchive, type ListedChat } from "./phonelist.js";

const row = (name: string, kind: ListedChat["kind"], updatedAt: number, over: Partial<ListedChat> = {}): ListedChat => ({ id: name, name, kind, updatedAt, activity: "idle", unread: false, ...over });
const chat = (id: string, over: Partial<Conversation> = {}): Conversation => ({ id, userId: "owner", title: id, channel: null, createdAt: 1, updatedAt: 1, archived: false, brief: null, toolAllow: null, projectSlug: null, kind: "chat", ...over });
const names = (rows: ListedChat[]): string[] => rows.map((r) => r.name);

const ROWS = [
  row("Trains", "chat", 50),
  row("Garden", "project", 70, { holds: ["Tulip order"] }),
  row("KOS", "kos", 1),
  row("Flour order", "chat", 20, { activity: "needs-you" }),
  row("Discord", "surface", 60),
  row("Morning brief", "schedule", 90, { unread: true }),
];

describe("the phone's list of chats", () => {
  it("puts KOS first, then what needs the owner, then the newest, the projects among the chats", () => {
    expect(names(listedChats(ROWS, "all", ""))).toEqual(["KOS", "Flour order", "Garden", "Discord", "Trains"]);
  });

  it("shows a schedule among them only while it waits on the owner or has failed unseen", () => {
    const all = (over: Partial<ListedChat>): string[] => names(listedChats([ROWS[0]!, ROWS[2]!, row("Backup", "schedule", 5, over)], "all", ""));
    expect(all({ unread: true })).toEqual(["KOS", "Trains"]);
    expect(all({ activity: "working" })).toEqual(["KOS", "Trains"]);
    expect(all({ activity: "needs-you" })).toEqual(["KOS", "Backup", "Trains"]);
    expect(all({ activity: "error", unread: true })).toEqual(["KOS", "Backup", "Trains"]);
    // Seen: it is a schedule that failed, under its own chip.
    expect(all({ activity: "error" })).toEqual(["KOS", "Trains"]);
  });

  it("cuts to a kind, each in the same order", () => {
    expect(names(listedChats(ROWS, "projects", ""))).toEqual(["Garden"]);
    expect(names(listedChats(ROWS, "chats", ""))).toEqual(["KOS", "Flour order", "Discord", "Trains"]);
    expect(names(listedChats(ROWS, "schedules", ""))).toEqual(["Morning brief"]);
  });

  it("finds by name, a project by a chat inside it too, and a schedule in the whole list", () => {
    expect(names(listedChats(ROWS, "all", " order"))).toEqual(["Flour order", "Garden"]);
    expect(names(listedChats(ROWS, "all", "brief"))).toEqual(["Morning brief"]);
    expect(names(listedChats(ROWS, "chats", "tulip"))).toEqual([]);
  });

  it("says of a project what the thread that most wants the owner is at, and moves it by its chats, not its schedules", () => {
    const threads = [
      chat("project:garden", { kind: "project", projectSlug: "garden", updatedAt: 10 }),
      chat("tulips", { projectSlug: "garden", updatedAt: 30, activity: "working", unread: true }),
      chat("cron:4", { kind: "schedule", projectSlug: "garden", updatedAt: 99, activity: "error", unread: true }),
      chat("elsewhere", { updatedAt: 200 }),
    ];
    const got = projectListed("garden", "Garden", threads, (c) => c.activity);
    expect(got).toMatchObject({ id: "proj:garden", activity: "error", unread: true, updatedAt: 30, holds: ["tulips"], chat: { id: "project:garden" } });
    // Before it has a chat of its own, when it was last touched.
    expect(projectListed("move", "Moving", threads, (c) => c.activity, { slug: "move", lastTouchedAt: 7 } as Project)).toMatchObject({ activity: "idle", unread: false, updatedAt: 7 });
  });

  it("lists the archive newest first, and searches it", () => {
    const kept = [chat("Old lamp", { updatedAt: 1 }), chat("Gift ideas", { updatedAt: 5 })];
    expect(shownArchive(kept, "").map((c) => c.id)).toEqual(["Gift ideas", "Old lamp"]);
    expect(shownArchive(kept, "LAMP").map((c) => c.id)).toEqual(["Old lamp"]);
  });
});
