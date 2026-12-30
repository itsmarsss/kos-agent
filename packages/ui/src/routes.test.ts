import { describe, expect, it } from "vitest";

import { chatShown, hrefFor, NAV, navActive, pageKeyOf, parseRoute, placeWords, type Route } from "./routes.js";

describe("an approval's own address", () => {
  it("opens the inbox on that approval, and writes the link the same way", async () => {
    const { parseRoute, hrefFor } = await import("./routes.js");
    expect(parseRoute("#/inbox/290")).toEqual({ name: "inbox", id: 290 });
    expect(parseRoute("#/inbox")).toEqual({ name: "inbox" });
    expect(hrefFor({ name: "inbox", id: 290 })).toBe("#/inbox/290");
    expect(hrefFor({ name: "inbox" })).toBe("#/inbox");
    // What was decided is the Inbox's other sub-page, at an address of its own.
    expect(parseRoute("#/inbox/decided")).toEqual({ name: "inbox", view: "decided" });
    expect(hrefFor({ name: "inbox", view: "decided" })).toBe("#/inbox/decided");
  });
});

describe("what a page transition is keyed on", () => {
  it("tells the blobs index from a blob's page, one project from another and a project's page from its chats, and keeps a page across its own chats", () => {
    expect(pageKeyOf({ name: "blobs" })).toBe("blobs");
    expect(pageKeyOf({ name: "blobs", blob: "new" })).toBe("blobs");
    expect(pageKeyOf({ name: "blobs", blob: "recap" })).toBe("blobs:recap");
    expect(pageKeyOf({ name: "blobs", blob: "recap", id: "c1:owner" })).toBe("blobs:recap");
    expect(pageKeyOf({ name: "project", slug: "garden" })).toBe("project:garden");
    // A project's page and its chats are two pages; one of its chats to another, its orchestrator's included, is the same one.
    expect(pageKeyOf({ name: "project", slug: "garden", id: "c1" })).toBe("project:garden:chats");
    expect(pageKeyOf({ name: "project", slug: "garden", id: "project:garden" })).toBe("project:garden:chats");
    expect(pageKeyOf({ name: "project", slug: "books" })).toBe("project:books");
    expect(pageKeyOf({ name: "chats", id: "c1" })).toBe("chats");
    expect(["history", "crons", "builds"].map((name) => pageKeyOf({ name } as Route))).toEqual(["runs", "runs", "runs"]);
    expect(pageKeyOf({ name: "settings", section: "skills" })).toBe("settings");
  });
});

describe("parseRoute", () => {
  it("round-trips every nav destination", () => {
    for (const item of NAV) {
      expect(parseRoute(hrefFor(item.route))).toEqual(item.route);
    }
  });

  it("accepts the label a reader actually sees in the nav", () => {
    // The tabs read Knowledge, Schedule and Activity; the routes were named
    // after their tables, so those URLs silently rendered Home.
    expect(parseRoute("#/knowledge")).toEqual({ name: "memory" });
    // A settings tab is a place you can be sent to, so it has a hash; an old tab's lands where its settings went.
    expect(parseRoute("#/settings/security")).toEqual({ name: "settings", section: "security" });
    expect(parseRoute("#/settings/modules")).toEqual({ name: "settings", section: "extensions", sub: "modules" });
    expect(hrefFor({ name: "settings", section: "extensions", sub: "modules" })).toBe("#/settings/extensions/modules");
    expect(parseRoute("#/usage")).toEqual({ name: "usage" });
    // The Rates pane open, as Home's Set rates goes to it.
    expect(parseRoute("#/usage/rates")).toEqual({ name: "usage", section: "rates" });
    expect(hrefFor({ name: "usage", section: "rates" })).toBe("#/usage/rates");
    expect(hrefFor({ name: "usage" })).toBe("#/usage");
    expect(parseRoute("#/schedule")).toEqual({ name: "crons" });
    // A job by name, as an @schedule: chip links to it; built back the same way.
    expect(parseRoute("#/schedule/Email%20Amy%20Reminder")).toEqual({ name: "crons", job: "Email Amy Reminder" });
    expect(hrefFor({ name: "crons", job: "Email Amy Reminder" })).toBe("#/schedule/Email%20Amy%20Reminder");
    expect(parseRoute("#/activity")).toEqual({ name: "history" });
    // Activity and Runs became one page. Their paths still resolve, because a
    // bookmark should not break when two pages merge.
    expect(parseRoute("#/runs")).toEqual({ name: "history" });
    expect(parseRoute("#/tools")).toEqual({ name: "history" });
    expect(parseRoute("#/history")).toEqual({ name: "history" });
    // A run linked from a chat opens in the pane.
    expect(parseRoute("#/history?run=416")).toEqual({ name: "history", run: 416 });
    expect(parseRoute("#/history?run=x")).toEqual({ name: "history" });
    expect(hrefFor({ name: "history", run: 416 })).toBe("#/history?run=416");
  });

  it("opens a blob's work for a project on the blob's page, and back again", () => {
    const route = { name: "blobs", blob: "follow-ups", id: "cmwtr85gv2:owner" } as const;
    expect(hrefFor(route)).toBe("#/blobs/follow-ups/cmwtr85gv2%3Aowner");
    expect(parseRoute(hrefFor(route))).toEqual(route);
    expect(parseRoute("#/blobs/follow-ups")).toEqual({ name: "blobs", blob: "follow-ups" });
  });

  it("opens on a conversation, with the overview and inbox as pages", () => {
    expect(parseRoute("#/")).toEqual({ name: "chats" });
    expect(parseRoute("")).toEqual({ name: "chats" });
    expect(parseRoute("#/home")).toEqual({ name: "home" });
    expect(hrefFor({ name: "home" })).toBe("#/home");
    expect(parseRoute("#/inbox")).toEqual({ name: "inbox" });
    // A page's own query does not change which page it is.
    expect(parseRoute("#/memory?tab=log")).toEqual({ name: "memory" });
  });

  it("lights the Runs entry for all three of its routes, and Projects for a page", () => {
    expect(navActive({ name: "history" }, { name: "crons" })).toBe(true);
    expect(navActive({ name: "history" }, { name: "builds", id: 3 })).toBe(true);
    expect(navActive({ name: "blobs" }, { name: "blobs", blob: "research" })).toBe(true);
    expect(navActive({ name: "history" }, { name: "blobs" })).toBe(false);
    expect(navActive({ name: "projects" }, { name: "page", id: "x" })).toBe(false);
    expect(navActive({ name: "artifacts" }, { name: "page", id: "x" })).toBe(true);
    // A project's workspace is a place inside Projects, like one of its pages.
    expect(navActive({ name: "projects" }, { name: "project", slug: "x" })).toBe(true);
    // Maintenance is KOS's own, listed with the chats, not a project of the owner's.
    expect(navActive({ name: "projects" }, { name: "project", slug: "maintenance" })).toBe(false);
    expect(navActive({ name: "chats" }, { name: "project", slug: "maintenance" })).toBe(true);
    expect(navActive({ name: "chats" }, { name: "inbox" })).toBe(false);
  });

  it("opens one project's workspace by slug", () => {
    expect(parseRoute("#/project/kitchen_redo")).toEqual({ name: "project", slug: "kitchen_redo" });
    expect(hrefFor({ name: "project", slug: "kitchen_redo" })).toBe("#/project/kitchen_redo");
    expect(parseRoute(hrefFor({ name: "project", slug: "a b/c" }))).toEqual({ name: "project", slug: "a b/c" });
    // A chat inside the project: an agent's, or the orchestrator's by its own id.
    expect(parseRoute("#/project/kitchen_redo/c9%3Aowner")).toEqual({
      name: "project",
      slug: "kitchen_redo",
      id: "c9:owner",
    });
    expect(hrefFor({ name: "project", slug: "kitchen_redo", id: "c9:owner" })).toBe("#/project/kitchen_redo/c9%3Aowner");
    expect(parseRoute(hrefFor({ name: "project", slug: "kitchen_redo", id: "project:kitchen_redo" }))).toEqual({ name: "project", slug: "kitchen_redo", id: "project:kitchen_redo" });
    // The list and a workspace are different routes; a bare /project is neither.
    expect(parseRoute("#/project")).toEqual({ name: "missing", path: "/project" });
  });

  it("names the landing New chat asks for, which a phone shows in the list's place", () => {
    expect(parseRoute("#/chats/new")).toEqual({ name: "chats", compose: true });
    expect(hrefFor({ name: "chats", compose: true })).toBe("#/chats/new");
    expect(chatShown({ name: "chats", compose: true })).toBeUndefined();
  });

  it("keeps ids and paths through a round trip", () => {
    expect(parseRoute(hrefFor({ name: "chats", id: "primary:owner" }))).toEqual({
      name: "chats",
      id: "primary:owner",
    });
    expect(parseRoute(hrefFor({ name: "files", path: "notes/a b.md" }))).toEqual({
      name: "files",
      path: "notes/a b.md",
    });
    expect(parseRoute(hrefFor({ name: "page", id: "monthly_expense" }))).toEqual({
      name: "page",
      id: "monthly_expense",
    });
  });
});

describe("the chat a route shows", () => {
  it("names a chat's, a project's open chat's and a blob's own page's conversation, and none elsewhere", () => {
    expect(chatShown({ name: "chats", id: "primary:k" })).toBe("primary:k");
    // A project's own page shows no chat; its orchestrator's is at an address like any other of its chats.
    expect(chatShown({ name: "project", slug: "budget" })).toBeUndefined();
    expect(chatShown({ name: "project", slug: "budget", id: "project:budget" })).toBe("project:budget");
    expect(chatShown({ name: "project", slug: "budget", id: "agent:x" })).toBe("agent:x");
    expect(chatShown({ name: "blobs", blob: "noter" })).toBe("agent:noter");
    expect(chatShown({ name: "blobs", blob: "noter", id: "c1:owner" })).toBe("c1:owner");
    expect(chatShown({ name: "blobs", blob: "new" })).toBeUndefined();
    expect(chatShown({ name: "artifacts" })).toBeUndefined();
  });
});

describe("the frame a page sits in", () => {
  it("draws a workspace edge to edge, and a list, an artifact or settings in the gutter", async () => {
    const { frameOf } = await import("./routes.js");
    for (const route of [{ name: "chats" }, { name: "chats", id: "c1" }, { name: "project", slug: "garden", id: "project:garden" }, { name: "project", slug: "garden", id: "c1" }, { name: "files" }, { name: "blobs", blob: "recap" }] as const) {
      expect(frameOf(route)).toBe("full");
    }
    for (const route of [{ name: "home" }, { name: "inbox" }, { name: "projects" }, { name: "project", slug: "garden" }, { name: "artifacts" }, { name: "blobs" }, { name: "blobs", blob: "new" }, { name: "memory" }, { name: "history" }, { name: "crons" }, { name: "builds", id: 3 }, { name: "artifacts", id: "a1" }, { name: "page", id: "p1" }] as const) {
      expect(frameOf(route)).toBe("list");
    }
    for (const route of [{ name: "settings" }, { name: "settings", section: "you" }] as const) {
      expect(frameOf(route)).toBe("list");
    }
  });
});

describe("the nav's sections", () => {
  it("keeps seven in view and folds the four a day rarely needs, losing none", () => {
    const by = (section: string): string[] => NAV.filter((n) => n.section === section).map((n) => n.label);
    expect(by("daily")).toEqual(["Chats", "Inbox", "Calendar", "Projects"]);
    expect(by("library")).toEqual(["Artifacts", "Files", "Memory"]);
    expect(by("system")).toEqual(["Blobs", "Runs", "Secrets", "Usage"]);
    expect(by("home")).toEqual(["Overview"]);
    // Every page the nav had is still in it, so the palette, built from it, still goes to each.
    expect(NAV.map((n) => n.route.name).sort()).toEqual(["artifacts", "blobs", "calendar", "chats", "files", "history", "home", "inbox", "memory", "projects", "secrets", "usage"]);
  });
});

describe("a page as a place to go back to", () => {
  it("names the chat, the project, the folder or the page", () => {
    expect(placeWords(parseRoute("#/chats/c1"))).toBe("the chat");
    expect(placeWords(parseRoute("#/project/school/c1"))).toBe("the chat");
    expect(placeWords(parseRoute("#/project/school"))).toBe("the project");
    expect(placeWords(parseRoute("#/artifacts"))).toBe("Artifacts");
    expect(placeWords(parseRoute("#/home"))).toBe("Overview");
    expect(placeWords(parseRoute("#/files/projects/bakery"))).toBe("bakery");
    expect(placeWords(parseRoute("#/files"))).toBe("Files");
  });
});

describe("the artifacts' trash", () => {
  it("is a view of the gallery by its own address, and an artifact called trash is still that artifact", () => {
    expect(parseRoute("#/artifacts?view=trash")).toEqual({ name: "artifacts", trash: true });
    expect(hrefFor({ name: "artifacts", trash: true })).toBe("#/artifacts?view=trash");
    expect(parseRoute("#/artifacts/trash")).toEqual({ name: "artifacts", id: "trash" });
    expect(parseRoute(hrefFor({ name: "artifacts", id: "trash" }))).toEqual({ name: "artifacts", id: "trash" });
  });
});

describe("the phone's list of chats", () => {
  it("has its kind and its archive in the address, and what it does not know is the whole list", () => {
    expect(parseRoute("#/chats?show=projects")).toEqual({ name: "chats", show: "projects" });
    expect(hrefFor({ name: "chats", show: "schedules" })).toBe("#/chats?show=schedules");
    expect(parseRoute("#/chats?show=everything")).toEqual({ name: "chats" });
    expect(parseRoute("#/chats?view=archived")).toEqual({ name: "chats", archived: true });
    expect(hrefFor({ name: "chats", archived: true })).toBe("#/chats?view=archived");
    expect(placeWords({ name: "chats", archived: true })).toBe("Archived");
    // One page, whatever is on it: the archive is pushed over the list, not swapped for it.
    expect(pageKeyOf({ name: "chats", archived: true })).toBe(pageKeyOf({ name: "chats", show: "chats" }));
    expect(parseRoute("#/chats/archived")).toEqual({ name: "chats", id: "archived" });
  });
});
