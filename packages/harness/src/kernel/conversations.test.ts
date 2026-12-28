import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Workspace } from "../store/workspace.js";
import { blobOf, ConversationStore, isProjectChat, titleFromText } from "./conversations.js";
import { SessionStore } from "./session.js";

describe("titleFromText", () => {
  it("uses the opening message", () => {
    expect(titleFromText("what did I spend on coffee")).toBe(
      "what did I spend on coffee",
    );
  });

  it("truncates on a word boundary", () => {
    const t = titleFromText("a".repeat(20) + " " + "b".repeat(80));
    expect(t.endsWith("…")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(61);
  });

  it("never holds a key or an address, since a title goes everywhere", () => {
    expect(titleFromText("email jane@example.com my password is hunter2 please")).toBe("email my please");
    expect(titleFromText("sk-ant-api03-abcdefghijklmnop")).toBe("New chat");
  });

  it("falls back for empty input", () => {
    expect(titleFromText("   ")).toBe("New chat");
  });
});

describe("ConversationStore", () => {
  let root: string;
  let ws: Workspace;
  let store: ConversationStore;
  let clock: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-conv-"));
    ws = Workspace.open(root);
    clock = 1000;
    store = new ConversationStore(ws.db, () => clock);
  });

  it("says when a chat is made, once", () => {
    const made: string[] = [];
    store.onCreated((id) => void made.push(id));
    store.create({ id: "project:garden", userId: "owner", title: "Garden" });
    store.create({ id: "project:garden", userId: "owner", title: "Garden" });
    expect(made).toEqual(["project:garden"]);
  });

  it("says when a chat's title changes, however it changes, and not when it does not", () => {
    const told: [string, string][] = [];
    store.onRenamed((id, title) => void told.push([id, title]));
    const c = store.create({ userId: "owner" });
    store.touch(c.id, "plan the garden");
    store.touch(c.id, "another message");
    store.rename(c.id, "Garden");
    store.rename(c.id, "Garden");
    expect(told).toEqual([[c.id, "plan the garden"], [c.id, "Garden"]]);
  });

  afterEach(() => {
    ws.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("remembers when the owner last read a thread", () => {
    const made = store.create({ userId: "owner", title: "Beds" });
    expect(made.readAt).toBeNull();
    clock = 2000;
    store.markRead(made.id);
    expect(store.get(made.id)?.readAt).toBe(2000);
    // Later activity is newer than the read, which is what unread means.
    clock = 3000;
    store.touch(made.id);
    const after = store.get(made.id)!;
    expect(after.updatedAt).toBeGreaterThan(after.readAt!);
  });

  it("counts what was there before read tracking as read", () => {
    const made = store.create({ userId: "owner", title: "Old" });
    ws.db.exec(`ALTER TABLE conversations DROP COLUMN read_at`);
    const upgraded = new ConversationStore(ws.db, () => clock);
    expect(upgraded.get(made.id)?.readAt).toBe(made.updatedAt);
  });

  it("calls a chat with no name yet New chat, one from before that included, until its first words, and never renames one the owner called that", () => {
    const old = store.create({ userId: "owner", title: "New conversation" });
    const called = store.create({ userId: "owner" });
    store.rename(called.id, "New conversation");
    const named = store.create({ userId: "owner", title: "Garden" });
    const upgraded = new ConversationStore(ws.db, () => clock);
    expect([old, called, named].map((c) => upgraded.get(c.id)?.title)).toEqual(["New chat", "New conversation", "Garden"]);
    upgraded.rename(called.id, "New chat");
    for (const c of [old, called, named]) upgraded.touch(c.id, "plan the trip");
    expect([old, called, named].map((c) => upgraded.get(c.id)?.title)).toEqual(["plan the trip", "New chat", "Garden"]);
  });

  it("keeps New chat as a name when a chat was called that as it was made", () => {
    const made = store.create({ userId: "owner", title: "New chat" });
    store.touch(made.id, "plan the trip");
    expect(store.get(made.id)?.title).toBe("New chat");
  });

  it("gives a workspace from before settings had a version the column, every chat at 0, its rows kept", () => {
    const made = store.create({ userId: "owner", title: "Old", brief: "Say less.", toolAllow: ["files"] });
    ws.db.exec(`ALTER TABLE conversations DROP COLUMN settings_version`);
    expect((ws.db.prepare(`PRAGMA table_info(conversations)`).all() as { name: string }[]).some((c) => c.name === "settings_version")).toBe(false);
    const upgraded = new ConversationStore(ws.db, () => clock);
    expect(upgraded.get(made.id)).toMatchObject({ title: "Old", brief: "Say less.", toolAllow: ["files"], settingsVersion: 0 });
    // Opened again, the column is there and is left alone.
    upgraded.rename(made.id, "New");
    expect(new ConversationStore(ws.db, () => clock).get(made.id)?.settingsVersion).toBe(1);
  });

  it("gives a workspace from before quick chats were marked the column, and takes none of its chats for one", () => {
    const made = store.create({ userId: "owner", title: "Old", brief: "Count." });
    ws.db.exec(`ALTER TABLE conversations DROP COLUMN quick`);
    const upgraded = new ConversationStore(ws.db, () => clock);
    expect(upgraded.get(made.id)).toMatchObject({ title: "Old", brief: "Count.", quick: false });
    expect(upgraded.quickSince("owner", clock)).toEqual([]);
    const quick = upgraded.create({ userId: "owner", title: "New", quick: true });
    expect(new ConversationStore(ws.db, () => clock).quickSince("owner", clock).map((c) => c.id)).toEqual([quick.id]);
  });

  it("moves a chat's settings version on every write to its name, brief or scope, and on no other", () => {
    const id = store.create({ userId: "owner" }).id;
    const version = (): number => store.get(id)!.settingsVersion;
    expect(version()).toBe(0);
    store.rename(id, "Named");
    expect(version()).toBe(1);
    store.configure(id, { brief: "Short answers." });
    store.configure(id, { toolAllow: [] });
    expect(version()).toBe(3);
    store.setBrief(id, "Shorter.");
    expect(version()).toBe(4);
    store.bumpSettings(id);
    expect(version()).toBe(5);
    // Reading it, a message in it, archiving and moving it are not settings.
    store.markRead(id);
    store.touch(id, "hello");
    store.setArchived(id, true);
    store.moveToProject(id, "garden");
    expect(version()).toBe(5);
    // A title adopted from the first message is a write to the name.
    const fresh = store.create({ userId: "owner" }).id;
    store.touch(fresh, "Plan the garden");
    expect(store.get(fresh)!.settingsVersion).toBe(1);
    store.touch(fresh, "and again");
    expect(store.get(fresh)!.settingsVersion).toBe(1);
  });

  it("writes several changes as one, or on a throw none of them", () => {
    const id = store.create({ userId: "owner", title: "Kept" }).id;
    expect(() =>
      store.atomically(() => {
        store.rename(id, "Half");
        store.configure(id, { toolAllow: [] });
        throw new Error("refused late");
      }),
    ).toThrow("refused late");
    expect(store.get(id)).toMatchObject({ title: "Kept", toolAllow: null, settingsVersion: 0 });
  });

  it("keeps a rename whose listener throws, says so, and tells the listeners after it", () => {
    const said: string[] = [];
    const told: string[] = [];
    const loud = new ConversationStore(ws.db, () => clock, (line) => void said.push(line));
    loud.onRenamed(() => {
      throw new Error("socket gone");
    });
    loud.onRenamed((_id, title) => void told.push(title));
    const id = loud.create({ userId: "owner", title: "Kept" }).id;
    expect(loud.rename(id, "Flour")?.title).toBe("Flour");
    // Inside several writes as one, the listener is told after the commit, and its throw fails none of them.
    loud.atomically(() => {
      loud.rename(id, "Flour order");
      loud.configure(id, { toolAllow: [] });
    });
    expect(loud.get(id)).toMatchObject({ title: "Flour order", toolAllow: [] });
    expect(told).toEqual(["Flour", "Flour order"]);
    expect(said).toHaveLength(2);
    expect(said[0]).toContain("socket gone");
  });

  it("moves a conversation into a project and out again", () => {
    const made = store.create({ userId: "owner", title: "Fix: Nightly" });
    expect(store.moveToProject(made.id, "maintenance")?.projectSlug).toBe("maintenance");
    expect(store.moveToProject(made.id, null)?.projectSlug).toBeNull();
  });

  it("creates conversations with distinct ids", () => {
    const a = store.create({ userId: "owner" });
    const b = store.create({ userId: "owner" });
    expect(a.id).not.toBe(b.id);
    expect(store.list("owner")).toHaveLength(2);
  });

  it("orders by most recently touched", () => {
    const a = store.create({ userId: "owner", title: "first" });
    clock = 2000;
    store.create({ userId: "owner", title: "second" });
    clock = 3000;
    store.touch(a.id);
    expect(store.list("owner").map((c) => c.title)).toEqual(["first", "second"]);
  });

  it("adopts a title from the first message, then leaves it alone", () => {
    const c = store.create({ userId: "owner" });
    store.touch(c.id, "help me plan the shoot");
    expect(store.get(c.id)?.title).toBe("help me plan the shoot");
    store.touch(c.id, "and also book a van");
    expect(store.get(c.id)?.title).toBe("help me plan the shoot");
  });

  it("keeps a renamed title across later messages", () => {
    const c = store.create({ userId: "owner", title: "Shoot" });
    store.touch(c.id, "something else entirely");
    expect(store.get(c.id)?.title).toBe("Shoot");
  });

  it("scopes lists to the user", () => {
    store.create({ userId: "owner" });
    store.create({ userId: "someone-else" });
    expect(store.list("owner")).toHaveLength(1);
  });

  it("hides archived conversations unless asked", () => {
    const c = store.create({ userId: "owner" });
    store.setArchived(c.id, true);
    expect(store.list("owner")).toHaveLength(0);
    expect(store.list("owner", { includeArchived: true })).toHaveLength(1);
  });

  it("deletes the transcript along with the conversation", () => {
    const sessions = new SessionStore(ws.db);
    const c = store.create({ userId: "owner" });
    sessions.record(c.id, [
      { role: "user", content: [{ type: "text", text: "hi" }] },
    ]);
    expect(sessions.get(c.id)).toHaveLength(1);

    expect(store.remove(c.id)).toBe(true);
    expect(sessions.get(c.id)).toEqual([]);
    expect(store.get(c.id)).toBeUndefined();
  });

  it("tracks an active conversation per surface", () => {
    const a = store.create({ userId: "owner" });
    const b = store.create({ userId: "owner" });
    store.setActive("discord", "owner", a.id);
    store.setActive("dashboard", "owner", b.id);
    // Two surfaces can sit on different conversations at the same time.
    expect(store.activeFor("discord", "owner")).toBe(a.id);
    expect(store.activeFor("dashboard", "owner")).toBe(b.id);
  });

  it("ignores a pointer at a deleted conversation", () => {
    const a = store.create({ userId: "owner" });
    store.setActive("discord", "owner", a.id);
    store.remove(a.id);
    expect(store.activeFor("discord", "owner")).toBeUndefined();
  });
});

describe("whose a thread is", () => {
  const blobs = new Set(["follow-ups"]);
  const standing = { blob: (name: string) => blobs.has(name) };

  it("keeps a blob's work for a project under the blob while the blob exists, and gives it back once it is gone", () => {
    // As a blob dispatched from Career was stored before, with no change to the row.
    const asked = { projectSlug: "interview_prep", role: "follow-ups" };
    expect(blobOf(asked, standing)).toBe("follow-ups");
    expect(isProjectChat(asked, "interview_prep", standing)).toBe(false);

    const own = { projectSlug: "interview_prep", role: null };
    expect(isProjectChat(own, "interview_prep", standing)).toBe(true);
    expect(isProjectChat(own, "garden", standing)).toBe(false);
    expect(blobOf(own, standing)).toBeNull();

    // The blob removed: nothing stands for it, so the thread is the project's again.
    blobs.delete("follow-ups");
    expect(blobOf(asked, standing)).toBeNull();
    expect(isProjectChat(asked, "interview_prep", standing)).toBe(true);
  });
});
