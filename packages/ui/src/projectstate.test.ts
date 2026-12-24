import { describe, expect, it } from "vitest";

import type { Conversation, CronJob, Project } from "./api.js";
import { attentionOf, jobChip, blobsFor, chatsOf, failingJobs, groupWords, lastMoved, projectGroups, rowsWords, statusChip, tableWords, threadChip, threadsOf } from "./projectstate.js";

/**
 * What the Projects list, a project's page and its panel all read of a
 * project: one reading, so the three agree.
 */

const chat = (id: string, over: Partial<Conversation> = {}): Conversation => ({ id, userId: "owner", title: id, channel: null, createdAt: 1, updatedAt: 1, archived: false, brief: null, toolAllow: null, projectSlug: "garden", kind: "chat", ...over });
const job = (id: number, name: string, projectSlug: string | null = "garden"): CronJob => ({ id, name, schedule: "0 7 * * *", type: "self_prompt", enabled: true, projectSlug });
const project = (slug: string, name: string, over: Partial<Project> = {}): Project => ({ slug, name, type: "tracker", status: "active", lastTouchedAt: 1, ...over });

const ids = (list: readonly Conversation[]): string[] => list.map((c) => c.id);

describe("a project's threads", () => {
  const all = [
    chat("project:garden", { kind: "project", updatedAt: 9 }),
    chat("beds", { updatedAt: 3 }),
    chat("seeds", { updatedAt: 7 }),
    chat("old", { updatedAt: 8, archived: true }),
    chat("cron:4", { kind: "schedule", updatedAt: 6 }),
    chat("helper", { blob: "follow-ups", role: "follow-ups", updatedAt: 2 }),
    chat("later", { blob: "recap", role: "recap", updatedAt: 5 }),
    chat("put-away", { blob: "recap", role: "recap", updatedAt: 9, archived: true }),
    chat("loaves", { projectSlug: "bakery", updatedAt: 4 }),
    chat("mine", { projectSlug: null }),
  ];

  it("are its own and live: another project's, an archived one and a blob's work are not among them", () => {
    expect(ids(threadsOf(all, "garden"))).toEqual(["project:garden", "beds", "seeds", "cron:4"]);
    expect(ids(threadsOf(all, "bakery"))).toEqual(["loaves"]);
    expect(threadsOf(all, "nowhere")).toEqual([]);
  });

  it("lists its chats newest first, without its orchestrator, a schedule's thread or a blob's work", () => {
    expect(ids(chatsOf(all, "garden"))).toEqual(["seeds", "beds"]);
  });

  it("lists the blobs' work for it apart, newest first, the archived left out", () => {
    expect(ids(blobsFor(all, "garden"))).toEqual(["later", "helper"]);
    expect(blobsFor(all, "bakery")).toEqual([]);
  });

  it("last moved when the project or any of its threads did", () => {
    expect(lastMoved({ slug: "garden", lastTouchedAt: 4 }, all)).toBe(9);
    expect(lastMoved({ slug: "garden", lastTouchedAt: 40 }, all)).toBe(40);
    // A blob's work and an archived chat do not move it.
    expect(lastMoved({ slug: "bakery", lastTouchedAt: 1 }, [...all, chat("b", { projectSlug: "bakery", blob: "recap", updatedAt: 50 })])).toBe(4);
    expect(lastMoved({ slug: "empty", lastTouchedAt: 3 }, all)).toBe(3);
  });
});

describe("what a project wants of the owner", () => {
  const crons = [job(7, "Water the beds"), job(8, "Bake at dawn", "bakery")];
  const failing = new Map([[7, "the pump is offline"]]);
  const threads = [chat("waiting", { activity: "needs-you" }), chat("broke", { activity: "error" }), chat("busy", { activity: "working" })];

  it("says a failing schedule first, with which and why", () => {
    expect(attentionOf("garden", threads, crons, failing)).toEqual({ tone: "failed", word: "Schedule failing", why: "Water the beds: the pump is offline" });
    // Another project's failing schedule is not this one's.
    expect(attentionOf("bakery", [], crons, failing)).toBeNull();
  });

  it("then a chat waiting on them, a chat that failed, one at work, and nothing while all is quiet", () => {
    const none = new Map<number, string>();
    expect(attentionOf("garden", threads, crons, none)).toEqual({ tone: "needs", word: "Needs you" });
    expect(attentionOf("garden", threads.slice(1), crons, none)).toEqual({ tone: "failed", word: "Chat failed" });
    expect(attentionOf("garden", threads.slice(2), crons, none)).toEqual({ tone: "working", word: "Working" });
    expect(attentionOf("garden", [chat("quiet")], crons, none)).toBeNull();
  });

  it("does not count a blob's work or an archived chat", () => {
    const none = new Map<number, string>();
    expect(attentionOf("garden", [chat("helper", { blob: "recap", activity: "needs-you" }), chat("old", { archived: true, activity: "error" })], [], none)).toBeNull();
  });

  it("says one thread's state the same way, or nothing while it is quiet", () => {
    expect(threadChip({ activity: "needs-you" })).toEqual({ tone: "needs", word: "Needs you" });
    expect(threadChip({ activity: "error" })).toEqual({ tone: "failed", word: "Failed" });
    expect(threadChip({ activity: "working" })).toEqual({ tone: "working", word: "Working" });
    expect(threadChip({})).toBeNull();
  });
});

describe("a project's status as a chip", () => {
  it("says nothing of an active one, and any other in its word", () => {
    expect(statusChip("active")).toBeNull();
    expect(statusChip("archived")).toEqual({ tone: "off", word: "Archived" });
    expect(statusChip("dormant")).toEqual({ tone: "off", word: "Dormant" });
    // A status the words do not know is still said, as words.
    expect(statusChip("on_hold")).toEqual({ tone: "off", word: "On hold" });
  });
});

describe("a table by its name in words", () => {
  it("leaves its project's prefix off", () => {
    expect(tableWords("bakery_orders", "bakery")).toBe("Orders");
    expect(tableWords("bakery_standing_orders", "bakery")).toBe("Standing orders");
  });

  it("knows a hyphenated slug's prefix, written either way", () => {
    expect(tableWords("herb_garden_beds", "herb-garden")).toBe("Beds");
    expect(tableWords("herb-garden_beds", "herb-garden")).toBe("Beds");
  });

  it("keeps a name with no prefix, or another project's, whole", () => {
    expect(tableWords("items", "bakery")).toBe("Items");
    expect(tableWords("garden_beds", "bakery")).toBe("Garden beds");
    // The prefix is the slug and an underscore, not any name that starts with the slug.
    expect(tableWords("bakeryish", "bakery")).toBe("Bakeryish");
  });
});

describe("how many rows a table holds", () => {
  it("is said in words, one row apart from several, thousands grouped", () => {
    expect(rowsWords(0)).toBe("0 rows");
    expect(rowsWords(1)).toBe("1 row");
    expect(rowsWords(12)).toBe("12 rows");
    expect(rowsWords(12345)).toBe("12,345 rows");
  });

  it("says a table that could not be counted", () => {
    expect(rowsWords(-1)).toBe("Can't be read");
  });
});

describe("the projects as the list groups them", () => {
  const all = [
    project("maintenance", "Maintenance", { type: "system" }),
    project("old", "Old notes", { status: "archived" }),
    project("garden", "Garden", { description: "What grows where, and when to water it." }),
    project("resting", "Allotment", { status: "dormant" }),
    project("bakery", "Bakery", { type: "orders" }),
    project("fresh", "Zinnias", { status: "born" }),
  ];
  const shape = (groups: [string, Project[]][]): [string, string[]][] => groups.map(([group, items]) => [group, items.map((p) => p.name)]);

  it("orders the groups by status, active first and KOS's own last, each by name", () => {
    expect(shape(projectGroups(all, ""))).toEqual([
      ["active", ["Bakery", "Garden"]],
      ["born", ["Zinnias"]],
      ["dormant", ["Allotment"]],
      ["archived", ["Old notes"]],
      ["system", ["Maintenance"]],
    ]);
  });

  it("puts a status it does not know after the known ones and before KOS's own", () => {
    expect(shape(projectGroups([...all, project("paused", "Paused thing", { status: "on_hold" })], "")).map(([group]) => group)).toEqual(["active", "born", "dormant", "archived", "on_hold", "system"]);
  });

  it("searches the name, the slug, the kind and what it is for, whatever the case", () => {
    expect(shape(projectGroups(all, "  WATER "))).toEqual([["active", ["Garden"]]]);
    expect(shape(projectGroups(all, "orders"))).toEqual([["active", ["Bakery"]]]);
    expect(shape(projectGroups(all, "resting"))).toEqual([["dormant", ["Allotment"]]]);
    expect(shape(projectGroups(all, "zinn"))).toEqual([["born", ["Zinnias"]]]);
    expect(projectGroups(all, "zebra")).toEqual([]);
  });

  it("heads a group with its status in words, and KOS's own as its upkeep", () => {
    expect(["active", "archived", "system", "on_hold"].map(groupWords)).toEqual(["Active", "Archived", "KOS's upkeep", "On hold"]);
  });
});

describe("the jobs failing now", () => {
  it("are those kept under cron:<id>, each with what went wrong, or its label when nothing was said", () => {
    const failing = failingJobs([
      { key: "cron:7", label: "garden.water", error: "the pump is offline" },
      { key: "cron:12", label: "bakery.dawn", error: null },
      { key: "cron:13", label: "bakery.dusk" },
      { key: "channel:discord", label: "Discord", error: "no token" },
      { key: "cron:", label: "nothing" },
      { key: "cron:7b", label: "not a number" },
      { key: "xcron:9", label: "not a job" },
    ]);
    expect([...failing.entries()]).toEqual([
      [7, "the pump is offline"],
      [12, "bakery.dawn"],
      [13, "bakery.dusk"],
    ]);
    expect(failingJobs([]).size).toBe(0);
  });
});

describe("a schedule's state at its row", () => {
  const job = { id: 7, enabled: true };
  it("says failing first, then running, then off, and nothing while it only waits", () => {
    expect(jobChip({ ...job, running: true }, new Map([[7, "the pump is offline"]]))).toEqual({ tone: "failed", word: "Failed" });
    expect(jobChip({ ...job, running: true }, new Map())).toEqual({ tone: "working", word: "Running" });
    expect(jobChip({ ...job, enabled: false }, new Map())).toEqual({ tone: "off", word: "Off" });
    expect(jobChip(job, new Map())).toBeNull();
  });
});
