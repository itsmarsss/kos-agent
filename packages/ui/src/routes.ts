/** Hash routes for the ops UI. */

import { settingsPlace } from "./settingsindex.js";

/** What a phone's list of chats shows: everything, or one kind. */
export type ChatShow = "all" | "projects" | "chats" | "schedules";
const CHAT_KINDS: readonly string[] = ["projects", "chats", "schedules"] satisfies ChatShow[];

export type Route =
  | { name: "home" }
  | { name: "inbox"; id?: number; view?: "decided" }
  /** Everything dated: KOS's events, Google's, schedules' runs, tasks due. Its view and day are the address's query. */
  | { name: "calendar" }
  | { name: "projects" }
  /**
   * One project: its own page (what it holds, and the way into each), or
   * with `id` the chat of its open, its orchestrator's or an agent's, with
   * its panel beside it.
   */
  | { name: "project"; slug: string; id?: string }
  | { name: "crons"; job?: string }
  | { name: "memory" }
  | { name: "history"; /** A run to open in the pane: a link to it from a chat. */ run?: number }
  /**
   * `compose`: the landing, to start a new chat; on a phone, where the list is
   * the page until a chat is open, it is shown in the list's place. `show` is
   * the kind the phone's list is cut to and `archived` its page of archived
   * chats, in the address so Back and a reload land there.
   */
  | { name: "chats"; id?: string; compose?: true; show?: Exclude<ChatShow, "all">; archived?: true }
  | { name: "files"; path?: string }
  /** A tab of Settings, and the tab inside it (Connections' Channels). */
  | { name: "settings"; section?: string; sub?: string }
  /** What KOS has spent: tokens by model and by day, and the rates they cost. */
  | { name: "usage"; section?: "rates" }
  /** The vault: what KOS may fill in without seeing it. */
  | { name: "secrets" }
  /**
   * The blobs; `blob` is the one whose page is open, "new" for a blank
   * editor. `id` opens one of its threads other than its own: the work it
   * does for a project that asked.
   */
  | { name: "blobs"; blob?: string; id?: string }
  /** Coding sub-agents, the builds; `id` opens one's log. */
  | { name: "builds"; id?: number }
  | { name: "page"; id: string }
  /** Every artifact; `id` opens one full size. */
  | { name: "artifacts"; id?: string; trash?: true }
  /** An address that names no page: said so, never another page in its place. */
  | { name: "missing"; path: string };

/**
 * What the page transition is keyed on: the page that is open, not only
 * the route's name. The blobs index and a blob's own page are both "blobs",
 * and one project's page and another's are both "project", so keyed on the
 * name alone those swapped with no motion while every other change of page
 * faded. A chat opened inside a page keeps the page's key: the page stays,
 * its thread changes; so do a page's sub-pages (Runs' History, Schedules
 * and Builds), whose tabs would otherwise rise with the page under the finger.
 */
export function pageKeyOf(route: Route): string {
  switch (route.name) {
    case "blobs":
      return route.blob && route.blob !== "new" ? `blobs:${route.blob}` : "blobs";
    // A project's page and its chats are two pages; one of its chats to another is the same one.
    case "project":
      return route.id === undefined ? `project:${route.slug}` : `project:${route.slug}:chats`;
    case "artifacts":
      return route.id ? `artifacts:${route.id}` : route.trash ? "artifacts:trash" : "artifacts";
    // Runs' three sub-pages are one page: its bar and its tabs stay still as the tab changes.
    case "history":
    case "crons":
    case "builds":
      return "runs";
    default:
      return route.name;
  }
}

export function parseRoute(hash: string): Route {
  // A query on a hash route (#/memory?tab=log) is the page's own business;
  // it used to make the whole route unrecognised and land on the overview.
  const h = (hash.replace(/^#/, "").split("?")[0] ?? "") || "/";
  const path = h.startsWith("/") ? h : `/${h}`;
  // Opening KOS is opening a conversation: that is what it is for. The
  // overview is a page of its own now.
  if (path === "/" || path === "") return { name: "chats" };
  if (path === "/home" || path === "/overview") return { name: "home" };
  if (path === "/inbox") return { name: "inbox" };
  if (path === "/inbox/decided") return { name: "inbox", view: "decided" };
  // An approval by its number, waiting or decided, so a chat can link to it.
  const approval = path.match(/^\/inbox\/(\d+)$/);
  if (approval?.[1]) return { name: "inbox", id: Number(approval[1]) };
  if (path === "/calendar") return { name: "calendar" };
  if (path === "/projects") return { name: "projects" };
  const project = path.match(/^\/project\/([^/]+)(?:\/([^/]+))?$/);
  if (project?.[1]) {
    const slug = decodeURIComponent(project[1]);
    return project[2] ? { name: "project", slug, id: decodeURIComponent(project[2]) } : { name: "project", slug };
  }
  if (path === "/chats") {
    const query = new URLSearchParams(hash.split("?")[1] ?? "");
    if (query.get("view") === "archived") return { name: "chats", archived: true };
    const show = query.get("show") ?? "";
    return CHAT_KINDS.includes(show) ? { name: "chats", show: show as Exclude<ChatShow, "all"> } : { name: "chats" };
  }
  if (path === "/files") return { name: "files" };
  if (path === "/settings") return { name: "settings" };
  if (path === "/secrets") return { name: "secrets" };
  if (path === "/usage" || path === "/spend") return { name: "usage" };
  if (path === "/usage/rates") return { name: "usage", section: "rates" };
  // A tab of the seventeen there were lands where its settings went; a name no tab ever had is said not found.
  const settings = path.match(/^\/settings\/([a-z]+)(?:\/([a-z]+))?$/);
  if (settings?.[1]) {
    const place = settingsPlace(settings[1], settings[2]);
    if (place === "usage") return { name: "usage" };
    if (!place) return { name: "settings", section: settings[1] };
    return place.sub ? { name: "settings", section: place.tab, sub: place.sub } : { name: "settings", section: place.tab };
  }
  if (path === "/builds") return { name: "builds" };
  const build = path.match(/^\/builds\/(\d+)$/);
  if (build?.[1]) return { name: "builds", id: Number(build[1]) };
  const inboxOrBuild = path.match(/^\/(?:inbox|builds)\/[^/]+$/);
  if (inboxOrBuild) return { name: "missing", path };
  if (path === "/blobs" || path === "/agents") return { name: "blobs" };
  // A build's log was at /agents/<id> before builds had a page of their own;
  // a number there still opens that log.
  const oldBuild = path.match(/^\/agents\/(\d+)$/);
  if (oldBuild?.[1]) return { name: "builds", id: Number(oldBuild[1]) };
  // Blobs were agents first; a link from then still opens the blob.
  const blob = path.match(/^\/(?:blobs|agents)\/([^/]+)(?:\/([^/]+))?$/);
  if (blob?.[1]) {
    const name = decodeURIComponent(blob[1]);
    return blob[2] ? { name: "blobs", blob: name, id: decodeURIComponent(blob[2]) } : { name: "blobs", blob: name };
  }
  const file = path.match(/^\/files\/(.+)$/);
  if (file?.[1]) return { name: "files", path: decodeURIComponent(file[1]) };
  if (path === "/chats/new") return { name: "chats", compose: true };
  const chat = path.match(/^\/chats\/([^/]+)$/);
  if (chat?.[1]) return { name: "chats", id: decodeURIComponent(chat[1]) };
  // The label is what a reader sees, so it is what they type or bookmark.
  // Without these, /knowledge silently rendered Home.
  if (path === "/crons" || path === "/schedule") return { name: "crons" };
  // A job by name opens its drawer, so a schedule can be linked to from a chat.
  const job = path.match(/^\/(?:crons|schedule)\/([^/]+)$/);
  if (job?.[1]) return { name: "crons", job: decodeURIComponent(job[1]) };
  if (path === "/memory" || path === "/knowledge") return { name: "memory" };
  // Activity and Runs were two pages of the same thing. Their paths still
  // resolve, because a bookmark should not break when two pages become one.
  if (
    path === "/history" ||
    path === "/tools" ||
    path === "/activity" ||
    path === "/runs"
  ) {
    const run = Number(new URLSearchParams(hash.split("?")[1] ?? "").get("run"));
    return Number.isInteger(run) && run > 0 ? { name: "history", run } : { name: "history" };
  }
  // The trash, an address of its own so Back leaves it, as a view of the gallery: no artifact's id can take it.
  if (path === "/artifacts") return new URLSearchParams(hash.split("?")[1] ?? "").get("view") === "trash" ? { name: "artifacts", trash: true } : { name: "artifacts" };
  const artifact = path.match(/^\/artifacts\/([^/]+)$/);
  if (artifact?.[1]) return { name: "artifacts", id: decodeURIComponent(artifact[1]) };
  const page = path.match(/^\/page\/([^/]+)$/);
  if (page?.[1]) return { name: "page", id: decodeURIComponent(page[1]) };
  return { name: "missing", path };
}

export function hrefFor(route: Route): string {
  switch (route.name) {
    case "home":
      return "#/home";
    case "page":
      return `#/page/${encodeURIComponent(route.id)}`;
    case "artifacts":
      return route.id ? `#/artifacts/${encodeURIComponent(route.id)}` : route.trash ? "#/artifacts?view=trash" : "#/artifacts";
    case "project":
      return route.id
        ? `#/project/${encodeURIComponent(route.slug)}/${encodeURIComponent(route.id)}`
        : `#/project/${encodeURIComponent(route.slug)}`;
    case "chats":
      if (route.id) return `#/chats/${encodeURIComponent(route.id)}`;
      return route.compose ? "#/chats/new" : route.archived ? "#/chats?view=archived" : route.show ? `#/chats?show=${route.show}` : "#/chats";
    case "files":
      return route.path ? `#/files/${encodeURIComponent(route.path)}` : "#/files";
    case "blobs":
      if (!route.blob) return "#/blobs";
      return route.id ? `#/blobs/${encodeURIComponent(route.blob)}/${encodeURIComponent(route.id)}` : `#/blobs/${encodeURIComponent(route.blob)}`;
    case "builds":
      return route.id ? `#/builds/${route.id}` : "#/builds";
    case "crons":
      return route.job ? `#/schedule/${encodeURIComponent(route.job)}` : "#/schedule";
    case "inbox":
      return route.id !== undefined ? `#/inbox/${route.id}` : route.view === "decided" ? "#/inbox/decided" : "#/inbox";
    case "history":
      return route.run !== undefined ? `#/history?run=${route.run}` : "#/history";
    case "settings":
      return route.section ? `#/settings/${route.section}${route.sub ? `/${route.sub}` : ""}` : "#/settings";
    case "usage":
      return route.section ? "#/usage/rates" : "#/usage";
    case "missing":
      return `#${route.path}`;
    default:
      return `#/${route.name}`;
  }
}

/**
 * The sidebar's sections, by how often the owner goes there. Every day: the
 * work itself (Chats, the Inbox, the Calendar, Projects). The library: what
 * that work made and KOS remembers (Artifacts, Files, Memory). System: what
 * KOS keeps running and holds for you, visited when something needs a look
 * (Blobs, Runs, Secrets), folded away until then. The Overview is KOS's own
 * mark at the top, the home a logo is.
 */
export type NavSection = "home" | "daily" | "library" | "system";

/** What the sections are called over their entries; the everyday one needs no name. */
export const NAV_SECTIONS: Readonly<Record<Exclude<NavSection, "home" | "daily">, string>> = {
  library: "Library",
  system: "System",
};

/**
 * Every page the sidebar reaches, in its order, with its section.
 *
 * Eleven entries in one column read as a list to scan, not a place to
 * know: the owner called it messy. Seven stay in view, in two sections;
 * the four a day rarely needs fold under System, which opens itself while
 * one of them is the page. Nothing went: each is still a link here, a "Go
 * to" in the palette (built from this list), and a page by its address.
 * Labels name what you would go looking for, not the table the data happens
 * to live in.
 */
export const NAV: Array<{ route: Route; label: string; section: NavSection }> = [
  { route: { name: "home" }, label: "Overview", section: "home" },
  // Chats first because that is what KOS is for; the Inbox next, the one place everything waiting on you is listed.
  { route: { name: "chats" }, label: "Chats", section: "daily" },
  { route: { name: "inbox" }, label: "Inbox", section: "daily" },
  // Beside the Inbox: what needs you now, then what is coming. Gone while the calendar module is off.
  { route: { name: "calendar" }, label: "Calendar", section: "daily" },
  { route: { name: "projects" }, label: "Projects", section: "daily" },
  { route: { name: "artifacts" }, label: "Artifacts", section: "library" },
  { route: { name: "files" }, label: "Files", section: "library" },
  { route: { name: "memory" }, label: "Memory", section: "library" },
  // Blobs are the responsibilities KOS keeps for you: set up once, looked at when one asks.
  { route: { name: "blobs" }, label: "Blobs", section: "system" },
  // Builds, Schedule and History are one entry: all what KOS does on its own, none a daily visit.
  { route: { name: "history" }, label: "Runs", section: "system" },
  { route: { name: "secrets" }, label: "Secrets", section: "system" },
  // A report, not a setting: what KOS spent, and what each model costs.
  { route: { name: "usage" }, label: "Usage", section: "system" },
];

/** The Runs entry covers three routes; this says which. */
export const RUNS_ROUTES: ReadonlySet<Route["name"]> = new Set(["history", "crons", "builds"]);

/** The chat a route shows, by its conversation's id: a chat's, a project's chat when one is open (none on its own page), a blob's (its own unless another is open). */
export function chatShown(route: Route): string | undefined {
  if (route.name === "chats") return route.id;
  if (route.name === "project") return route.id;
  if (route.name === "blobs" && route.blob !== undefined && route.blob !== "new") return route.id ?? `agent:${route.blob}`;
  return undefined;
}

/** Maintenance, KOS's own project: where it repairs itself, kept at the chats rail's foot and out of Projects. */
export const MAINTENANCE_SLUG = "maintenance";

/** Whether a nav entry is the one the current route belongs to. */
export function navActive(item: Route, route: Route): boolean {
  if (item.name === "history") return RUNS_ROUTES.has(route.name);
  const maintenance = route.name === "project" && route.slug === MAINTENANCE_SLUG;
  if (item.name === "projects") {
    return (route.name === "projects" || route.name === "project") && !maintenance;
  }
  if (item.name === "chats") return route.name === "chats" || maintenance;
  // An older widget page is listed among the artifacts, tagged Widgets.
  if (item.name === "artifacts") return route.name === "artifacts" || route.name === "page";
  return item.name === route.name;
}

/**
 * How a page sits in the window, by what kind of page it is: one rule, so
 * no page picks its own margins.
 *
 * full: a workspace with its own panes (a chat, a project, a blob's page,
 * the files), edge to edge with no page head. list: a list or a manager
 * (the Overview, the Inbox, the indexes, Memory, Runs) and an artifact or
 * page open full size (a deck or a sheet wants the width), the whole width
 * inside the page gutter, Settings too, its page bar at the top as every
 * page's, its rail and pane under it.
 */
export type PageFrame = "full" | "list";

export function frameOf(route: Route): PageFrame {
  switch (route.name) {
    case "chats":
    case "files":
      return "full";
    // A project's own page is a list of what it holds; one of its chats, a workspace.
    case "project":
      return route.id === undefined ? "list" : "full";
    case "blobs":
      return route.blob !== undefined && route.blob !== "new" ? "full" : "list";
    default:
      return "list";
  }
}

/** What each route is called where a name for the page is needed: its tab's title, its main's name. */
const PAGE_NAMES: Record<Route["name"], string> = {
  home: "Overview",
  inbox: "Inbox",
  calendar: "Calendar",
  projects: "Projects",
  project: "Project",
  crons: "Schedule",
  memory: "Memory",
  history: "Runs",
  chats: "Chats",
  files: "Files",
  settings: "Settings",
  usage: "Usage",
  secrets: "Secrets",
  blobs: "Blobs",
  builds: "Builds",
  page: "Page",
  artifacts: "Artifacts",
  missing: "Not found",
};

/** A page's own name: the thing it shows when it shows one (a chat's title, a project's name), else the page's. */
export function pageName(route: Route, named?: string): string {
  return named?.trim() || PAGE_NAMES[route.name];
}

/** A page as a place to go back to, for "Back to …": the chat, the project, the folder by its name, else the page's name. */
export function placeWords(route: Route): string {
  if (route.name === "chats" && route.id) return "the chat";
  if (route.name === "chats" && route.archived) return "Archived";
  if (route.name === "project") return route.id ? "the chat" : "the project";
  if (route.name === "blobs" && route.blob && route.blob !== "new") return route.blob;
  if (route.name === "artifacts" && route.id) return "the artifact";
  if (route.name === "artifacts" && route.trash) return "the trash";
  if (route.name === "settings") return "Settings";
  if (route.name === "files" && route.path && route.path !== ".") return route.path.slice(route.path.lastIndexOf("/") + 1);
  return PAGE_NAMES[route.name];
}

/** The tab's title for a page, "Inbox · KOS"; KOS alone read as "K-OS" on every page, "K dash O S" to a screen reader. */
export function pageTitle(route: Route, named?: string, listening = false): string {
  // The microphone open is said first: a tab out of sight shows no more of its title than that.
  return `${listening ? "Listening · " : ""}${pageName(route, named)} · KOS`;
}
