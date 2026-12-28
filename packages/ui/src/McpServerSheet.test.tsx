// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api, type McpServerInfo } from "./api.js";
import { McpServerSheet } from "./McpServerSheet.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const server = (is: string): McpServerInfo => ({ name: "mail", transport: "http", command: "https://mail.example.com/mcp", enabled: true, risk: "risky", floors: {}, projects: [], offers: [{ name: "read_mail", is, about: "Reads one message.", floor: "risky" }] });
const sheet = (is: string) => <McpServerSheet server={server(is)} state="" onClose={() => undefined} onSaved={() => undefined} />;

it("marks a tool Safe as it was drawn when pressed, not as it is by Save", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(sheet("one"));
  fireEvent.click(within(screen.getByRole("group", { name: "read_mail" })).getByRole("button", { name: "Safe" }));
  rerender(sheet("two"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, tools: { read_mail: "safe" }, saw: { read_mail: "one" } }));
});

it("shows what one that will not start printed, as plain text", () => {
  const { rerender } = render(sheet("one"));
  expect(screen.queryByText("What it printed")).toBeNull();
  rerender(<McpServerSheet server={{ ...server("one"), connected: false, error: "Connection closed", printed: "<b>no</b>\nlast" }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  const heading = screen.getByRole("heading", { name: "What it printed" });
  expect(heading.closest("section")!.querySelector("pre")!.textContent).toBe("<b>no</b>\nlast");
});

it("sends each tool as it was when the sheet opened, whatever came since", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(many({ read: "safe", send: "safe" }));
  rerender(many({ read: "safe", mail_send: "safe", send: "safe" }));
  press("send", "Off");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, tools: { send: "off" }, saw: { read: "read", send: "send" } }));
});

it("opens the whole of what a server says a tool does", () => {
  render(sheet("one"));
  const about = screen.getByRole("button", { name: "Reads one message." });
  expect(about.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(about);
  expect(about.getAttribute("aria-expanded")).toBe("true");
});

it("lets a command run outside the sandbox, saying what that opens, and never asks it of a URL", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { unmount } = render(sheet("one"));
  expect(screen.queryByRole("switch", { name: "Run outside the sandbox" })).toBeNull();
  unmount();
  render(<McpServerSheet server={{ ...server("one"), transport: "stdio", command: "npx a" }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  expect(screen.queryByRole("note")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Run outside the sandbox" }));
  expect(screen.getByRole("note").textContent).toContain("KOS's keys");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, outside: true, tools: {}, saw: { read_mail: "one" } }));
});

/** A server of several tools in the sheet; `floors` as each stands. */
const many = (floors: Record<string, "off" | "safe" | "risky">) => <McpServerSheet server={{ ...server("one"), offers: Object.entries(floors).map(([name, floor]) => ({ name, is: name, floor })) }} state="" onClose={() => undefined} onSaved={() => undefined} />;
const press = (group: string, word: string): boolean => fireEvent.click(within(screen.getByRole("group", { name: group })).getByRole("button", { name: word }));
const stands = (group: string): string | undefined => within(screen.getByRole("group", { name: group })).queryByRole("button", { pressed: true })?.textContent ?? undefined;

it("says which tools are new, changed or not listed now, each until it is set", () => {
  const offers = [{ name: "send", floor: "off" as const, unlisted: true }, { name: "mail_send", floor: "risky" as const, fresh: true }, { name: "read", floor: "risky" as const, changed: true }];
  render(<McpServerSheet server={{ ...server("one"), offers }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  const words = (): string[] => [...document.querySelectorAll(".mcp-tools > li")].map((li) => li.querySelector(".tag")?.textContent ?? "");
  expect(words()).toEqual(["Not listed now", "New", "Changed"]);
  for (const tool of ["mail_send", "read"]) press(tool, "Safe");
  press("send", "Asks");
  expect(words()).toEqual(["Not listed now", "", ""]);
  expect(stands("send")).toBe("Asks");
});

it("sets every tool at once, and leaves the off ones off unless all are", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  render(many({ read: "risky", send: "safe", wipe: "off" }));
  expect(stands("All")).toBeUndefined();
  press("All", "Safe");
  expect(["read", "send", "wipe"].map(stands)).toEqual(["Safe", "Safe", "Off"]);
  press("All", "Off");
  expect(["read", "send", "wipe", "All"].map(stands)).toEqual(["Off", "Off", "Off", "Off"]);
  press("All", "Asks");
  expect(["read", "send", "wipe", "All"].map(stands)).toEqual(["Asks", "Asks", "Asks", "Asks"]);
  press("wipe", "Off");
  press("All", "Asks");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, tools: { read: "risky", send: "risky", wipe: "off" }, saw: { read: "read", send: "send", wipe: "wipe" }, allAsk: true }));
});

it("says that there are too many tools to keep track of, and starts over from these on Save alone", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(sheet("one"));
  expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  rerender(<McpServerSheet server={{ ...server("one"), full: true }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  screen.getByText("Over 500 tools. New ones ask.");
  const pressed = (name: string): boolean => fireEvent.click(screen.getByRole("button", { name }));
  pressed("Start over");
  screen.getByText("Starts over when you save");
  pressed("Undo");
  screen.getByText("Over 500 tools. New ones ask.");
  pressed("Start over");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, tools: {}, saw: { read_mail: "one" }, over: true }));
});

it("offers no Safe for a tool the server does not list now, nor one with a star in its name, by itself or by All", () => {
  const offers = [{ name: "s*", is: "two", floor: "risky" as const }, { name: "send", floor: "off" as const, unlisted: true }, { name: "read", is: "one", floor: "off" as const }];
  render(<McpServerSheet server={{ ...server("one"), offers }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  expect(within(screen.getByRole("group", { name: "send" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Off", "Asks"]);
  expect(within(screen.getByRole("group", { name: "s*" })).queryByRole("button", { name: "Safe" })).toBeNull();
  press("send", "Asks");
  press("read", "Asks");
  press("All", "Safe");
  expect(["s*", "send", "read"].map(stands)).toEqual(["Asks", "Asks", "Safe"]);
});
